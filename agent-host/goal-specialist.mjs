import { createHash } from 'node:crypto';
import { runAgentLoop } from '@earendil-works/pi-agent-core';
import { goalWorkerError } from './goal-workers.mjs';
import { spendToolStep } from './request-budget.mjs';
import { scriptDraftSchema } from './goal-delivery.mjs';

export const GOAL_SPECIALIST_TOOL_STEPS = 6;

// The loopback Qwen runner supports grammar-constrained JSON. Other channels
// continue to use the prompt and the same host-side validation.
export function localStoryboardDraftFormat(model, brief, tools) {
  if (tools.length || model.api !== 'openai-completions' || !/^qwen3-/i.test(model.id) ||
      !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//u.test(model.baseUrl || '') ||
      brief.deliverable?.phase !== 'work' || brief.deliverable?.kind !== 'script') return;
  const rules = brief.acceptance.find(item => item.rules)?.rules;
  return { type: 'json_schema', json_schema: { name: 'storyboard', strict: true,
    schema: scriptDraftSchema(rules?.requiredFields, rules?.storyboard) } };
}

// Model text may contain fences or explanatory prose. Parse an object without
// treating a brace inside a quoted value as the end of the object.
export function goalResultObject(text) {
  let start = -1, depth = 0, quoted = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (!depth) {
      if (char === '{') { start = i; depth = 1; }
    } else if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { /* Look for the next object. */ }
    }
  }
  return null;
}

const refKey = ({ kind, id }) => `${kind}:${id}`;
const maxArtifactRefs = 64;

export function createSpecialistArtifacts(upstreamRefs) {
  const verified = new Set();
  const written = new Map();
  const observe = (kind, id, write = false) => {
    if ((kind !== 'node' && kind !== 'proposal') || typeof id !== 'string' || !id || id.length > 160) return;
    const ref = { kind, id };
    verified.add(refKey(ref));
    if (write) written.set(refKey(ref), ref);
  };
  for (const { deliveryRef, artifactRefs = [] } of upstreamRefs) {
    observe('node', deliveryRef?.nodeId);
    for (const { kind, id } of artifactRefs) observe(kind, id);
  }
  return {
    onReceipt(operation, result) {
      switch (operation) {
        case 'canvas.get':
          for (const node of result?.canvas?.nodes || []) observe('node', node?.id);
          break;
        case 'canvas.node.move':
          observe('node', result?.nodeId, true);
          break;
        case 'canvas.nodes.align':
          for (const id of result?.updatedNodeIds || []) observe('node', id, true);
          break;
        case 'canvas.generation.propose':
          observe('proposal', result?.proposalId, true);
          break;
      }
    },
    parse(text, deliveryKind) {
      const result = goalResultObject(text) ?? {};
      if (deliveryKind === 'script' && Array.isArray(result.rows)) {
        return { output: JSON.stringify(result), artifactRefs: [], selfCheck: [] };
      }
      const { artifactRefs = deliveryKind === 'script' ? [] : undefined, selfCheck = deliveryKind === 'script' ? [] : undefined } = result;
      const output = deliveryKind === 'script' && result.output && typeof result.output === 'object'
        ? JSON.stringify(result.output) : result.output;
      if (typeof output !== 'string' || !output.trim() || !Array.isArray(artifactRefs) || artifactRefs.length > maxArtifactRefs ||
          !Array.isArray(selfCheck) || selfCheck.length > 12 || selfCheck.some(item => typeof item !== 'string' || !item.trim() || item.length > 300)) {
        if (deliveryKind === 'script' && text.trim()) return { output: text.trim(), artifactRefs: [], selfCheck: [] };
        throw goalWorkerError('专员未返回有效的交付结果');
      }
      const refs = new Map(written);
      for (const { kind, id } of artifactRefs.filter(ref => (ref?.kind === 'node' || ref?.kind === 'proposal') && typeof ref.id === 'string')) {
        const ref = { kind, id };
        if (verified.has(refKey(ref))) refs.set(refKey(ref), ref);
      }
      return { output: output.trim(), artifactRefs: [...refs.values()].slice(0, maxArtifactRefs), selfCheck: selfCheck.map(item => item.trim()) };
    },
  };
}

// Each invocation starts a new Pi context containing one TaskBrief. Pi owns
// the tool-call loop, argument validation and unknown-tool rejection.
export async function runGoalSpecialist({ model, models, prompt, brief, tools, identity, guard, budget, signal, maxOutputTokens }) {
  let toolSteps = 0, denied;
  const responseFormat = localStoryboardDraftFormat(model, brief, tools);
  const scopedTools = tools.map(tool => ({ ...tool,
    execute(toolCallId, args, toolSignal) {
      const opKey = createHash('sha256').update(JSON.stringify([...identity, toolSteps, toolCallId])).digest('hex').slice(0, 32);
      return tool.execute(`specialist:${opKey}`, args, toolSignal);
    },
  }));
  const config = {
    model, maxTokens: Math.min(model.maxTokens || maxOutputTokens, maxOutputTokens), maxRetries: 0, timeoutMs: 180000,
    toolExecution: 'sequential', convertToLlm: messages => messages,
    prepareRequest: () => guard(signal),
    async beforeToolCall() {
      if (denied) return { block: true, reason: denied };
      await guard(signal);
    },
    finishTurn: () => denied ? { action: 'end' } : undefined,
  };
  const messages = await runAgentLoop([
    { role: 'system', content: prompt, timestamp: Date.now() },
    { role: 'user', content: JSON.stringify(brief), timestamp: Date.now() },
  ], { messages: [], tools: scopedTools }, config, event => {
    if (event.type !== 'tool_execution_start' || denied) return;
    const step = spendToolStep(budget);
    if (!step.allowed) {
      budget.failure = step;
      denied = step.message;
    } else if (++toolSteps > GOAL_SPECIALIST_TOOL_STEPS) {
      denied = `单次专员工具步骤达到上限（${GOAL_SPECIALIST_TOOL_STEPS}）`;
    }
  }, signal, (activeModel, context, options) => models.streamSimple(activeModel, context, responseFormat ? {
    ...options,
    onPayload: async (payload, currentModel) => {
      const body = (await options?.onPayload?.(payload, currentModel)) ?? payload;
      return { ...body, response_format: responseFormat, chat_template_kwargs: { ...body.chat_template_kwargs, enable_thinking: false } };
    },
  } : options));
  await guard(signal);
  if (denied) throw goalWorkerError(denied);
  const message = messages.findLast(item => item.role === 'assistant');
  if (message?.stopReason === 'length') throw goalWorkerError('模型输出已达上限，本稿未经验收');
  if (message?.stopReason !== 'stop') throw goalWorkerError(budget?.failure?.message || '模型未完成回复');
  return message.content.filter(part => part.type === 'text').map(part => part.text).join('\n').trim();
}
