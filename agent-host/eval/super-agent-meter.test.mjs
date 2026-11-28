import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSuperAgentMeter, readSuperAgentModel } from './super-agent-meter.mjs';

test('real evaluation refuses a missing model or a paid run without explicit prices and a budget', () => {
  assert.throws(() => readSuperAgentModel({ env: {}, budgetCny: 1 }), { code: 'model_unconfigured' });
  const env = { BEEFTV_SUPER_AGENT_EVAL_URL: 'https://example.org/v1', BEEFTV_SUPER_AGENT_EVAL_MODEL: 'test',
    BEEFTV_SUPER_AGENT_EVAL_KEY: 'fixture', BEEFTV_EVAL_PRICE_IN: '2', BEEFTV_EVAL_PRICE_OUT: '8' };
  assert.throws(() => readSuperAgentModel({ env }), { code: 'budget_unconfigured' });
  assert.throws(() => readSuperAgentModel({ env: { ...env, BEEFTV_EVAL_PRICE_IN: '' }, budgetCny: 1 }), { code: 'price_unconfigured' });
  assert.throws(() => readSuperAgentModel({ env, budgetCny: 1, freeLocal: true }), { code: 'invalid_free_provider' });
  assert.equal(readSuperAgentModel({ env, budgetCny: 1 }).budget.limit, 1);
});

test('concurrent request admission waits for the first measured request to consume the budget', async () => {
  const env = { BEEFTV_SUPER_AGENT_EVAL_URL: 'https://example.org/v1', BEEFTV_SUPER_AGENT_EVAL_MODEL: 'test',
    BEEFTV_SUPER_AGENT_EVAL_KEY: 'fixture', BEEFTV_EVAL_PRICE_IN: '1', BEEFTV_EVAL_PRICE_OUT: '1' };
  const { budget } = readSuperAgentModel({ env, budgetCny: 0.000002 });
  const meter = createSuperAgentMeter({ budget, maxRequests: 5 });
  const requests = [];
  const twoTokens = JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } });
  const first = meter.submit('story', async () => { requests.push('first'); return twoTokens; });
  const second = meter.submit('story', async () => { requests.push('second'); return twoTokens; });
  await first;
  await assert.rejects(second, { code: 'aborted_budget' });
  assert.deepEqual(requests, ['first']);
  assert.equal(meter.measure('story').costCny, 0.000002);
});

test('missing usage stops the paid run, with no fabricated price or tokens', async () => {
  const meter = createSuperAgentMeter({ budget: { enabled: true, reached: () => false }, maxRequests: 5 });
  await meter.submit('story', async () => '{"choices":[]}');
  await assert.rejects(meter.submit('story', async () => assert.fail('must never dispatch')), { code: 'budget_usage_unknown' });
  assert.deepEqual(meter.measure('story'), { requestCount: 1, usageRequestCount: 0, costedRequestCount: 0, usage: null, costCny: null });
});

test('a final request that exhausts the budget is recorded, including a one-request overshoot', async () => {
  const env = { BEEFTV_SUPER_AGENT_EVAL_URL: 'https://example.org/v1', BEEFTV_SUPER_AGENT_EVAL_MODEL: 'test',
    BEEFTV_SUPER_AGENT_EVAL_KEY: 'fixture', BEEFTV_EVAL_PRICE_IN: '1', BEEFTV_EVAL_PRICE_OUT: '1' };
  const { budget } = readSuperAgentModel({ env, budgetCny: 0.000001 });
  const meter = createSuperAgentMeter({ budget, maxRequests: 4 });
  await meter.submit('story', async () => JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  assert.equal(meter.stopReason, 'aborted_budget');
  assert.equal(meter.measure('story').costCny, 0.000002);
});

test('partial or inconsistent counters are not substituted for paid usage', async () => {
  for (const usage of [
    { prompt_tokens: 1 }, { prompt_tokens: 1.5, completion_tokens: 2 }, { prompt_tokens: -1, completion_tokens: 2 },
    { prompt_tokens: 1, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 2 } },
  ]) {
    const meter = createSuperAgentMeter({ budget: { enabled: true, reached: () => false }, maxRequests: 3 });
    await meter.submit('story', async () => JSON.stringify({ usage }));
    assert.equal(meter.stopReason, 'budget_usage_unknown');
    assert.equal(meter.measure('story').costCny, null);
  }
});
