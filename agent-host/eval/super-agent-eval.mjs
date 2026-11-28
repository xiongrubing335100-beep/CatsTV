import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { createSuperAgentMeter, readSuperAgentModel, startSuperAgentModelProxy } from './super-agent-meter.mjs';
import { evaluateSuperAgentScenario, resolveSuperAgentScenarios } from './super-agent-scenarios.mjs';
import { publicSuperAgentStop, renderSuperAgentMarkdown, summarizeSuperAgentRuns } from './super-agent-report.mjs';

const providerKeys = ['BEEFTV_SUPER_AGENT_EVAL_URL', 'BEEFTV_SUPER_AGENT_EVAL_MODEL', 'BEEFTV_SUPER_AGENT_EVAL_KEY'];
const setOfStableStatuses = new Set(['completed', 'failed', 'blocked', 'cancelled']);
const codec = value => encodeURIComponent(value);
const terminalOf = (stream, type) => stream.split('\n').map(line => {
  try { return JSON.parse(line); } catch { return null; }
}).findLast(event => event?.type === type);

export function summarizeGoalDrafts(turns) {
  const authored = new Map();
  const manuallyReviewed = new Set();
  for (const turn of turns) {
    const manuallyEdited = turn.end?.goalRevision?.editedNode?.taskId;
    for (const task of turn.end?.goalTeam?.tasks || []) {
      if (task.media || typeof task.id !== 'string') continue;
      const key = version => JSON.stringify([task.id, version]);
      if (manuallyEdited === task.id && Number.isSafeInteger(task.version)) manuallyReviewed.add(key(task.version));
      const observed = task.reviewHistory || [];
      for (const review of observed) {
        if (!Number.isSafeInteger(review.version) || review.version < 1 || manuallyReviewed.has(key(review.version))) continue;
        authored.set(key(review.version), { task, version: review.version, approved: review.approved === true });
      }
      if (setOfStableStatuses.has(task.status) && task.version > 0 && !manuallyReviewed.has(key(task.version)) && !authored.has(key(task.version))) {
        authored.set(key(task.version), { task, version: task.version, approved: false });
      }
    }
  }
  const data = [...authored.values()];
  const originals = data.filter(item => item.version === 1);
  return { firstPass: originals.length ? originals.every(item => item.approved) : null,
    draftAttempts: data.length || null, reworkCount: data.length ? data.filter(item => item.version > 1).length : null };
}

async function startHost(config, proxy, model, maxPerTurn) {
  const env = { ...process.env };
  for (const key of providerKeys) delete env[key];
  // The child only receives the ephemeral local proxy credential.
  Object.assign(env, { BEEFTV_AGENT_PORT: String(config.port), BEEFTV_AGENT_INSTANCE_NONCE: config.nonce,
    BEEFTV_AGENT_DATA_DIR: config.dataDir, BEEFTV_OPS_URL: config.backend + '/api',
    BEEFTV_AGENT_HOST_TOKEN: config.hostToken, BEEFTV_AGENT_BASE_URL: proxy.baseUrl, BEEFTV_AGENT_API_KEY: proxy.token,
    BEEFTV_AGENT_MODEL: model.model, BEEFTV_AGENT_API: 'openai-completions',
    BEEFTV_AGENT_MAX_REQUESTS_PER_TURN: String(maxPerTurn), BEEFTV_AGENT_TOTAL_REQUEST_BUDGET: '0',
    ...(model.freeLocal ? { BEEFTV_AGENT_CONTEXT_WINDOW: env.BEEFTV_AGENT_CONTEXT_WINDOW || '16384', BEEFTV_AGENT_MAX_TOKENS: '1536',
      BEEFTV_AGENT_GOAL_MAX_TOKENS: '1536' } : {}) });
  delete env.BEEFTV_AGENT_GOAL_REVIEWER_MODEL;
  const endpoint = `http://127.0.0.1:${config.port}`;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], { env, stdio: 'ignore' });
  const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
  const stop = async () => {
    if (child.exitCode === null) child.kill();
    await Promise.race([exited, delay(2000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
  };
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(endpoint + '/health', { headers: { 'X-Beeftv-Instance-Nonce': config.nonce },
        signal: AbortSignal.timeout(350) });
      if (response.ok) return stop;
    } catch {}
    if (child.exitCode !== null) break;
    await delay(100);
  }
  await stop();
  throw new Error('eval_host_unavailable');
}

function client(config) {
  return async function request(route, body) {
    try {
      const response = await fetch(config.backend + route, { method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json', 'X-Beeftv-Ui-Session': config.uiToken },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(route === '/api/assistant/chat' ? 480000 : 10000) });
      if (!response.ok) throw new Error('eval_route_failed');
      return await (route === '/api/assistant/chat' ? response.text() : response.json());
    } catch (error) {
      if (route === '/api/assistant/chat' && error.name === 'TimeoutError') throw new Error('eval_turn_timeout');
      throw new Error('eval_route_failed');
    }
  };
}

async function runScenario(request, scenario, canvasId, meter) {
  const path = '/__eval/canvases/' + codec(canvasId);
  const turns = [];
  let sessionId;
  let canvas = await request(path, { create: true });
  for (const spec of scenario.turns) {
    if (meter.stopReason) break;
    const turn = { id: spec.id };
    turns.push(turn);
    const related = spec.manualEdit || spec.revision;
    let goalRevision;
    if (related) {
      const source = turns.find(item => item.id === related.sourceTurnId)?.end;
      const taskId = spec.manualEdit?.taskId ?? spec.revision.upstream;
      const exact = source?.goalTeam?.tasks?.find(task => task.id === taskId);
      if (!source?.turnId || !exact?.deliveryRef?.nodeId) continue;
      goalRevision = { sourceTurnId: source.turnId, taskIds: [taskId] };
      if (spec.manualEdit) {
        const { nodeId, kind } = exact.deliveryRef;
        if (kind !== spec.manualEdit.kind) continue;
        canvas = await request(path, { nodeId, kind, content: spec.manualEdit.content, revision: canvas.revision });
        goalRevision.editedNode = { taskId, nodeId };
      }
    }
    turn.canvasBefore = canvas;
    const stream = await request('/api/assistant/chat', { canvasId, sessionId, agentMode: 'super',
      permissionMode: goalRevision?.editedNode ? 'full-access' : 'canvas', message: spec.message, goalRevision });
    turn.end = terminalOf(stream, 'turn_end');
    if (!turn.end) throw new Error('eval_turn_incomplete');
    sessionId = turn.end?.sessionId || terminalOf(stream, 'session')?.sessionId || sessionId;
    turn.canvasAfter = canvas = await request(path);
  }
  return { turns, canvas };
}

function evaluateCase(scenario, evidence, meter, meterId) {
  const { checks, qa, prechecks } = evaluateSuperAgentScenario(scenario, evidence);
  const counts = checks.filter(check => !check.id.endsWith(':creative-quality')).reduce((totals, { status }) => {
    totals[status] = (totals[status] || 0) + 1;
    return totals;
  }, {});
  const terminal = evidence.turns.some(turn => turn.end);
  return { id: scenario.id, status: !terminal && meter.stopReason ? 'blocked' : counts.fail ? 'fail' :
      !terminal || counts.unavailable ? 'unchecked' : 'pass', reasonCode: meter.stopReason,
    checks: counts, creativeReview: checks.some(check => check.id.endsWith(':creative-quality')) ? 'unchecked' : undefined,
    ...summarizeGoalDrafts(evidence.turns), ...meter.measure(meterId), qa, prechecks };
}

async function saveReport(out, data, options) {
  const summary = summarizeSuperAgentRuns(data);
  await mkdir(out, { recursive: true, mode: 0o700 });
  await writeFile(path.join(out, 'super-agent-p4.md'), renderSuperAgentMarkdown(summary, options) + '\n', { mode: 0o600 });
  await writeFile(path.join(out, 'super-agent-p4.json'), JSON.stringify({ mode: options.mode,
    ...(options.stopReason ? { stopReason: options.stopReason } : {}), ...summary }, null, 2) + '\n', { mode: 0o600 });
}

async function main(argv) {
  const { values } = parseArgs({ args: argv, options: {
    config: { type: 'string' }, scenario: { type: 'string', default: 'all' }, runs: { type: 'string', default: '1' },
    out: { type: 'string' }, 'budget-cny': { type: 'string' }, 'free-local': { type: 'boolean' },
    'max-requests': { type: 'string', default: '300' }, 'preflight': { type: 'boolean' },
  } });
  if (!values.out) throw new Error('eval_output_required');
  const scenarios = resolveSuperAgentScenarios(values.scenario);
  const requestedRuns = Number(values.runs);
  const maxRequests = Number(values['max-requests']);
  if (!Number.isSafeInteger(requestedRuns) || requestedRuns < 1 || requestedRuns > 20 ||
    !Number.isSafeInteger(maxRequests) || maxRequests < 1) throw new Error('eval_limits_invalid');
  const config = values.config ? JSON.parse(await readFile(values.config, 'utf8')) : null;
  const mode = config?.fixture === true ? 'fixture' : 'real';
  const options = { mode, freeLocal: values['free-local'] };
  const rows = [];
  const skipped = new Set();
  for (let run = 1; run <= requestedRuns; run++) for (const scenario of scenarios) skipped.add(`${run}:${scenario.id}`);
  let proxy, stopHost;
  try {
    const model = readSuperAgentModel({ freeLocal: options.freeLocal, budgetCny: values['budget-cny'] === undefined ?
      undefined : Number(values['budget-cny']) });
    if (values.preflight) return;
    if (!config) throw new Error('eval_backend_missing');
    let activeCase;
    const meter = createSuperAgentMeter({ budget: model.budget, freeLocal: model.freeLocal, maxRequests });
    proxy = await startSuperAgentModelProxy(model, meter, () => activeCase);
    stopHost = await startHost(config, proxy, model, config.maxPerTurn || 24);
    const request = client(config);
    const progressLog = path.join(values.out, 'super-agent-p4.md');
    for (let run = 1; run <= requestedRuns && !options.stopReason && !meter.stopReason; run++) {
      for (const scenario of scenarios) {
        if (meter.stopReason) break;
        activeCase = `${run}:${scenario.id}`;
        try {
          const evidence = await runScenario(request, scenario, `p4-${run}-${scenario.id}`, meter);
          await meter.drain();
          rows.push(evaluateCase(scenario, evidence, meter, activeCase));
        } catch (error) {
          await meter.drain();
          // The API can keep running after a dropped observer. Stop this host
          // before any later model request could be attributed to a new case.
          options.stopReason = publicSuperAgentStop(meter.stopReason || error.message);
          rows.push({ id: scenario.id, status: 'blocked', reasonCode: options.stopReason, ...meter.measure(activeCase) });
        }
        skipped.delete(activeCase);
        await saveReport(values.out, rows, { ...options, stopReason: options.stopReason || meter.stopReason });
        console.log(`P4 ${scenario.id} ${rows.at(-1).status}`);
        if (options.stopReason) break;
        activeCase = undefined;
      }
    }
    options.stopReason ||= meter.stopReason;
    console.log(`P4 report: ${progressLog}`);
  } catch (error) {
    options.stopReason = publicSuperAgentStop(error.code || error.message);
    process.exitCode = 1;
  } finally {
    await stopHost?.();
    await proxy?.close();
    if (!values.preflight || options.stopReason) {
      for (const key of skipped) rows.push({ id: key.slice(key.indexOf(':') + 1), status: 'blocked', reasonCode: options.stopReason });
      await saveReport(values.out, rows, options);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2)).catch(() => {
    console.error('Super Agent 评测启动失败，请检查参数和输出目录。');
    process.exitCode = 1;
  });
}
