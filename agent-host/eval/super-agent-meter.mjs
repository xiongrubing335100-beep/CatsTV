import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createCnyBudget, extractUsage } from './usage.mjs';

const failure = code => Object.assign(new Error(code), { code });
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const maxBody = 4 * 1024 * 1024;

export function readSuperAgentModel({ env = process.env, budgetCny, freeLocal = false } = {}) {
  const origin = env.BEEFTV_SUPER_AGENT_EVAL_URL?.trim();
  const model = env.BEEFTV_SUPER_AGENT_EVAL_MODEL?.trim();
  if (!origin || !model) throw failure('model_unconfigured');
  let upstream;
  try { upstream = new URL(origin); } catch { throw failure('model_endpoint_invalid'); }
  const local = localHosts.has(upstream.hostname);
  if (upstream.username || upstream.password || upstream.search || upstream.hash ||
    !(upstream.protocol === 'https:' || (local && upstream.protocol === 'http:'))) throw failure('model_endpoint_invalid');
  if (freeLocal && (!local || budgetCny !== undefined)) throw failure('invalid_free_provider');
  if (!freeLocal && !(Number.isFinite(budgetCny) && budgetCny > 0)) throw failure('budget_unconfigured');
  const apiKey = env.BEEFTV_SUPER_AGENT_EVAL_KEY?.trim();
  if (!freeLocal && !apiKey) throw failure('model_unconfigured');
  let budget;
  try {
    budget = createCnyBudget({ budgetCny, priceIn: env.BEEFTV_EVAL_PRICE_IN,
      priceCache: env.BEEFTV_EVAL_PRICE_CACHE, priceOut: env.BEEFTV_EVAL_PRICE_OUT });
  } catch { throw failure('price_unconfigured'); }
  upstream.pathname = upstream.pathname.replace(/\/$/u, '') + '/chat/completions';
  return { upstream, model, apiKey, budget, freeLocal };
}

export function createSuperAgentMeter({ budget, maxRequests, freeLocal = false }) {
  let queue = Promise.resolve();
  let stopReason;
  let requestCount = 0;
  const cases = new Map();
  const tally = id => {
    if (!cases.has(id)) cases.set(id, { requests: 0, used: 0, costed: 0, input: 0, output: 0, cost: 0 });
    return cases.get(id);
  };
  return {
    get stopReason() { return stopReason; },
    submit(id, dispatch) {
      const attempt = queue.then(async () => {
        if (!stopReason && budget.reached()) stopReason = 'aborted_budget';
        if (!stopReason && requestCount >= maxRequests) stopReason = 'aborted_request_limit';
        if (stopReason) throw failure(stopReason);
        requestCount++;
        const observed = tally(id);
        observed.requests++;
        let text;
        try { text = await dispatch(); }
        catch (error) {
          stopReason = 'provider_failed';
          throw error;
        }
        const usage = extractUsage(text, { requireComplete: true });
        if (freeLocal) observed.costed++;
        const complete = !usage.missing && [usage.promptTokens, usage.cachedTokens, usage.completionTokens].every(value =>
          Number.isSafeInteger(value) && value >= 0) && usage.cachedTokens <= usage.promptTokens;
        if (!complete) {
          if (budget.enabled) stopReason = 'budget_usage_unknown';
          return;
        }
        observed.used++;
        observed.input += usage.promptTokens;
        observed.output += usage.completionTokens;
        if (budget.enabled) {
          const previous = budget.spent;
          budget.addCost({ uncachedInput: Math.max(0, usage.promptTokens - usage.cachedTokens),
            cacheRead: usage.cachedTokens, output: usage.completionTokens });
          observed.cost += budget.spent - previous;
          observed.costed++;
          if (budget.reached()) stopReason = 'aborted_budget';
        }
      });
      queue = attempt.catch(() => {});
      return attempt;
    },
    drain: () => queue,
    measure(id) {
      const item = tally(id);
      return { requestCount: item.requests, usageRequestCount: item.used, costedRequestCount: item.costed,
        usage: item.used ? { promptTokens: item.input, completionTokens: item.output } : null,
        costCny: item.costed ? item.cost : null };
    },
  };
}

export async function startSuperAgentModelProxy(model, meter, currentCase) {
  const token = randomBytes(24).toString('hex');
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(403).end();
      return;
    }
    try {
      const id = currentCase();
      if (!id) throw failure('case_not_active');
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > maxBody) throw failure('model_request_too_large');
        chunks.push(chunk);
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString());
      payload.model = model.model;
      if (payload.stream) payload.stream_options = { ...payload.stream_options, include_usage: true };
      await meter.submit(id, async () => {
        const upstream = await fetch(model.upstream, { method: 'POST', redirect: 'error',
          headers: { 'content-type': 'application/json', ...(model.apiKey ? { authorization: `Bearer ${model.apiKey}` } : {}) },
          body: JSON.stringify(payload), signal: AbortSignal.timeout(150000) });
        if (!upstream.ok || !upstream.body) {
          await upstream.body?.cancel();
          throw failure('provider_failed');
        }
        res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'application/json' });
        const decoder = new TextDecoder();
        let captured = '';
        let bytes = 0;
        for await (const chunk of upstream.body) {
          bytes += chunk.length;
          if (bytes <= maxBody) captured += decoder.decode(chunk, { stream: true });
          res.write(chunk);
        }
        return bytes <= maxBody ? captured + decoder.decode() : '';
      });
      res.end();
    } catch (error) {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      if (!res.headersSent || res.statusCode === 502) res.end(JSON.stringify({ error: { message: error.code === 'aborted_budget' ? 'aborted_budget' : 'eval_model_unavailable' } }));
      else res.end();
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, token,
    close: () => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); } };
}
