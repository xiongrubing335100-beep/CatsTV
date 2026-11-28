import fs from 'node:fs';
import path from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { createModels } from '@earendil-works/pi-ai/models';
import { parseHostBaseUrlEnv, providerRegistration, providerUnavailableReason, resolveHostModelRequestUrl } from './canvas-turn.mjs';
import { createDurableTurnBudget } from './durable-turn-budget.mjs';
import { createDurableRequestBudget } from './durable-request-budget.mjs';
import { budgetError, spendModelRequest } from './request-budget.mjs';
import { adaptMediaRequest, trustedMediaSources } from './media-content.mjs';
import { nativeSourceKey } from './native-history.mjs';
import { fetchModelWithProgressIdle } from './model-stream-idle.mjs';
import { createDispatchDiagnostics } from './dispatch-diagnostics.mjs';
import { resolveGoalTeamLimits } from './goal-workers.mjs';
import { GOAL_SPECIALIST_TOOL_STEPS } from './goal-specialist.mjs';

const PROVIDER_ID = 'beeftv';

export function createModelDispatch({ dataDir, runId, modelId, api, ops, nativePartStore, turnBudgetContext }) {
  const env = process.env;
  const { baseUrl, isRaw } = parseHostBaseUrlEnv(env.BEEFTV_AGENT_BASE_URL || '');
  const apiKey = env.BEEFTV_AGENT_API_KEY || '';
  const reviewerModelId = (env.BEEFTV_AGENT_GOAL_REVIEWER_MODEL || '').trim();
  // The SDK includes thinking tokens in the model's output ceiling.
  const maxTokens = Number(env.BEEFTV_AGENT_MAX_TOKENS || 16384);
  const contextWindow = Number(env.BEEFTV_AGENT_CONTEXT_WINDOW || 200000);
  const maxRequests = Number(env.BEEFTV_AGENT_MAX_REQUESTS_PER_TURN || 40);
  const maxToolSteps = Number(env.BEEFTV_AGENT_MAX_TOOL_STEPS_PER_TURN || 40);
  const goalLimits = resolveGoalTeamLimits({
    maxTasks: env.BEEFTV_AGENT_GOAL_MAX_TASKS,
    maxTotalTasks: env.BEEFTV_AGENT_GOAL_MAX_TOTAL_TASKS,
    maxConcurrency: env.BEEFTV_AGENT_GOAL_MAX_CONCURRENCY,
    maxAttempts: env.BEEFTV_AGENT_GOAL_MAX_ATTEMPTS,
    maxOutputTokens: env.BEEFTV_AGENT_GOAL_MAX_TOKENS,
  });
  const goalRequestOverride = Number(env.BEEFTV_AGENT_GOAL_MAX_REQUESTS_PER_TURN);
  const maxGoalRequests = limits => Number.isSafeInteger(goalRequestOverride) && goalRequestOverride > 0
    ? goalRequestOverride : limits.maxTotalTasks * limits.maxAttempts * 3;
  const maxGoalToolSteps = limits => limits.maxTotalTasks * limits.maxAttempts * GOAL_SPECIALIST_TOOL_STEPS;
  const agentDir = path.join(dataDir, 'pi-agent');
  fs.mkdirSync(agentDir, { recursive: true });
  const diagnostics = createDispatchDiagnostics(path.join(dataDir, 'agent-requests.jsonl'), runId);
  const lifetimeBudget = createDurableRequestBudget({ limit: Number(env.BEEFTV_AGENT_TOTAL_REQUEST_BUDGET || 0),
    file: path.join(dataDir, 'agent-request-budget.json') });
  const baseOrigin = baseUrl ? new URL(baseUrl).origin : '';
  const realFetch = globalThis.fetch;
  let reason = '';
  let model;
  let runtime;
  let dispatched = 0;
  let lastOutbound = null;

  async function initialize() {
    reason = providerUnavailableReason({ modelId, baseUrl, apiKey, api });
    if (reason) return;
    try {
      runtime = await ModelRuntime.create({ authPath: path.join(agentDir, 'auth.json'), modelsPath: null, refreshOnCreate: false });
      const registration = providerRegistration({ api, baseUrl, modelId, maxTokens, contextWindow });
      if (reviewerModelId && reviewerModelId !== modelId) {
        registration.models.push(...providerRegistration({ api, baseUrl, modelId: reviewerModelId, maxTokens, contextWindow }).models);
      }
      runtime.registerProvider(PROVIDER_ID, registration);
      model = runtime.getModel(PROVIDER_ID, modelId);
      reason = model ? '' : 'model_not_configured';
    } catch (error) {
      reason = 'model_not_configured';
      console.error(`agent-host: 模型初始化失败 ${error?.message || error}`);
    }
  }

  function runWithBudget(entry, fn, scope) {
    if (!entry.budget) {
      const limits = resolveGoalTeamLimits(entry.goalTeamLimits ?? goalLimits);
      entry.budget = createDurableTurnBudget(entry, { maxRequests, maxToolSteps, maxGoalRequests: maxGoalRequests(limits), maxGoalToolSteps: maxGoalToolSteps(limits) });
    }
    const { budget } = entry;
    const goal = scope === 'goal' || turnBudgetContext.getStore() === budget.goal;
    const active = goal ? budget.goal : budget;
    Object.assign(active, { sessionId: entry.sessionId, nativeHistory: entry.nativeHistory, generation: entry.generation,
      turnId: entry.turn.turnId, canvasId: entry.canvasId, requestId: entry.input?.requestId });
    if (goal) active.unpinnedSignatures = budget.unpinnedSignatures;
    return turnBudgetContext.run(active, fn);
  }

  function getModels(entry) {
    entry.goalTeamLimits = resolveGoalTeamLimits(entry.goalTeamLimits ?? goalLimits);
    if (reviewerModelId) entry.reviewerModelRef ??= { provider: PROVIDER_ID, modelId: reviewerModelId };
    const models = createModels();
    const provider = runtime?.getProvider(PROVIDER_ID);
    if (provider) {
      const budgeted = fn => (...args) => runWithBudget(entry, () => fn.call(provider, ...args));
      models.setProvider({ ...provider, stream: budgeted(provider.stream), streamSimple: budgeted(provider.streamSimple) });
    }
    return models;
  }

  async function authorizeMedia(source, budget) {
    if (!budget?.turnId || !budget.canvasId) throw new Error('media_authorization_missing');
    if (!budget.sessionId) {
      const { result } = await ops.opsRequest('POST', '/ops/media.overview', { params: { canvasId: source.canvasId,
        ...(source.nodeId ? { nodeId: source.nodeId } : { assetId: source.assetId }), resourceId: source.resourceId } }, undefined, budget.turnId);
      return result;
    }
    const pinned = budget.nativeHistory?.origins.get(`${source.toolCallId}:${nativeSourceKey(source)}`);
    if (!pinned || (source.originTurnId && source.originTurnId !== pinned.originTurnId)) throw new Error('native_history_requires_reference');
    const { toolCallId, originTurnId, ...nativeSource } = source;
    await ops.opsRequest('POST', `/assistant/runtime/turns/${encodeURIComponent(pinned.originTurnId)}/bind-session`,
      { sessionId: budget.sessionId, historical: pinned.historical, currentTurnId: budget.turnId, source: nativeSource });
    return ops.opsRequest('POST', `/assistant/runtime/turns/${encodeURIComponent(budget.turnId)}/native-rehydrate`,
      { sessionId: budget.sessionId, originTurnId: pinned.originTurnId, source: nativeSource });
  }

  // Reserve quota at actual dispatch and retain the shared durable lifetime limit for all roles.
  globalThis.fetch = async (input, options = {}) => {
    const raw = typeof input === 'string' ? input : input.url;
    const resolvedRaw = resolveHostModelRequestUrl(raw, { baseUrl, isRaw, api });
    if (resolvedRaw !== raw) input = typeof input === 'string' ? resolvedRaw : new Request(resolvedRaw, input);
    let parsed;
    try { parsed = new URL(resolvedRaw); } catch { parsed = null; }
    if (!baseOrigin || parsed?.origin !== baseOrigin) return realFetch(input, options);
    const budget = turnBudgetContext.getStore();
    let mediaKind = '素材';
    let requestModel = null;
    try {
      if (options.body) {
        const payload = JSON.parse(options.body);
        const mediaOptions = { api, modelId, nativePartStore, unpinnedSignatures: budget?.unpinnedSignatures };
        for (const source of trustedMediaSources(payload, mediaOptions)) {
          mediaKind = source.mediaKind;
          const actual = await authorizeMedia(source, budget);
          if (actual.source.version !== source.version) throw new Error('media_content_changed');
        }
        const adapted = adaptMediaRequest(payload, mediaOptions);
        requestModel = adapted?.model || null;
        options = { ...options, body: JSON.stringify(adapted) };
      }
    } catch (error) {
      const failure = { reason: error.reason || 'native_history_unavailable', message: `历史${mediaKind}已不可用，请在新对话重新添加这份素材后再试。` };
      if (budget) budget.failure = failure;
      return new Response(JSON.stringify({ error: { message: failure.message, type: 'invalid_request_error', code: failure.reason } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    if (budget?.generation?.aborted || options.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    if (budget?.generation && !budget.generation.durable) budget.generation.modelEpoch = budget.generation.intentEpoch;
    const turn = spendModelRequest(budget);
    if (!turn.allowed) {
      budget.failure = turn;
      throw budgetError(turn);
    }
    const lifetime = lifetimeBudget.reserve();
    if (!lifetime.allowed) {
      if (budget) { budget.requests -= 1; budget.failure = lifetime; }
      throw budgetError(lifetime);
    }
    lastOutbound = { at: new Date().toISOString(), dispatchIndex: ++dispatched, origin: parsed.origin, path: parsed.pathname,
      model: requestModel, turnId: budget?.turnId, canvasId: budget?.canvasId, sessionId: budget?.sessionId, requestId: budget?.requestId };
    diagnostics.record(lastOutbound);
    return fetchModelWithProgressIdle(input, options, { fetch: realFetch });
  };

  function status() {
    return { ok: !reason, reason: reason || undefined, model: model?.id || modelId, api, baseUrl: model?.baseUrl || baseUrl,
      requests: { dispatched, perTurnRequests: maxRequests, perTurnToolSteps: maxToolSteps, perTurnGoalRequests: maxGoalRequests(goalLimits),
        perTurnGoalToolSteps: maxGoalToolSteps(goalLimits),
        lifetimeBudget: lifetimeBudget.limit, lifetimeUsed: lifetimeBudget.used }, lastOutbound };
  }

  return { initialize, getModels, status, runWithBudget, get reason() { return reason; },
    getModelRef: () => ({ provider: PROVIDER_ID, modelId }) };
}
