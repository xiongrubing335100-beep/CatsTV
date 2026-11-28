import assert from 'node:assert/strict';
import test from 'node:test';
import { renderSuperAgentMarkdown, summarizeSuperAgentRuns } from './super-agent-report.mjs';

test('one-shot and draft metrics retain failed, zero-count, and unmeasured runs', () => {
  const summary = summarizeSuperAgentRuns([
    { firstPass: true, draftAttempts: 1, reworkCount: 0 },
    { firstPass: false, draftAttempts: 3, reworkCount: 2 },
    { firstPass: null, draftAttempts: null, reworkCount: null },
  ]);

  assert.equal(summary.runCount, 3);
  assert.deepEqual(summary.oneShotPass, { count: 1, denominator: 2, rate: 0.5 });
  assert.deepEqual(summary.draftAttempts, { known: 2, total: 4, mean: 2 });
  assert.deepEqual(summary.rework, { known: 2, total: 2, mean: 1 });
});

test('rule and QA rates expose the actual opportunity and verdict denominators', () => {
  const summary = summarizeSuperAgentRuns([{
    prechecks: [
      { eligible: true, intercepted: true }, { intercepted: false }, { eligible: true },
      { eligible: false, intercepted: true },
    ],
    qa: [
      { humanVerdict: 'pass', qaVerdict: 'fail' },
      { humanVerdict: 'pass', qaVerdict: 'pass' },
      { humanVerdict: 'pass', qaVerdict: 'unknown' },
      { humanVerdict: 'fail', qaVerdict: 'pass' },
      { humanVerdict: 'fail', qaVerdict: 'fail' },
      { humanVerdict: 'fail', qaVerdict: null },
      { humanVerdict: null, qaVerdict: 'fail' },
    ],
  }]);

  assert.deepEqual(summary.rulePrecheck, { eligible: 3, count: 1, denominator: 2, rate: 0.5 });
  assert.deepEqual(summary.qa, {
    labeled: 6,
    compared: 4,
    falsePositive: { count: 1, denominator: 2, rate: 0.5 },
    falseNegative: { count: 1, denominator: 2, rate: 0.5 },
  });
});

test('partial metering reports measured request coverage and a subtotal, leaving the total unknown', () => {
  const summary = summarizeSuperAgentRuns([
    { requestCount: 2, usageRequestCount: 1, costedRequestCount: 1,
      usage: { promptTokens: 800, completionTokens: 100 }, costCny: 0.25 },
    { requestCount: 1, usageRequestCount: 1, costedRequestCount: 1,
      usage: { promptTokens: 200, completionTokens: 0 }, costCny: 0 },
    { requestCount: 1, usageRequestCount: 0, costedRequestCount: 0,
      usage: { missing: true, promptTokens: 0, completionTokens: 0 }, costCny: null },
  ]);

  assert.deepEqual(summary.usage, {
    promptTokens: null, completionTokens: null,
    knownPromptTokens: 1_000, knownCompletionTokens: 100, knownRuns: 2, knownRequests: 2,
  });
  assert.deepEqual(summary.cost, { totalCny: null, knownCny: 0.25, knownRuns: 2, knownRequests: 2 });
  assert.equal(summary.requestCount, 4);
  const markdown = renderSuperAgentMarkdown(summary, { mode: 'real' });
  assert.match(markdown, /费用估算.*未知.*0\.25.*2\/4 个请求/u);
  assert.match(markdown, /输入 Token.*未知.*1000.*2\/4 个请求/u);
});

test('fixture and unknown metrics do not imply evaluated QA or tracked cost', () => {
  const summary = summarizeSuperAgentRuns([{}]);
  assert.equal(summary.qa.falsePositive.rate, null);
  assert.equal(summary.qa.falseNegative.rate, null);
  assert.equal(summary.usage.knownPromptTokens, null);
  assert.equal(summary.cost.knownCny, null);
  const markdown = renderSuperAgentMarkdown(summary, { mode: 'fixture' });
  assert.match(markdown, /fixture.*离线/u);
  assert.match(markdown, /QA 误报率.*样本不足.*0\/0/u);
  assert.match(markdown, /费用估算.*未知/u);
});

test('a real metered zero remains known', () => {
  const summary = summarizeSuperAgentRuns([{
    requestCount: 1,
    usageRequestCount: 1,
    costedRequestCount: 1,
    usage: { promptTokens: 0, completionTokens: 0 },
    costCny: 0,
  }]);
  assert.equal(summary.usage.promptTokens, 0);
  assert.equal(summary.usage.completionTokens, 0);
  assert.equal(summary.cost.totalCny, 0);
  assert.match(renderSuperAgentMarkdown(summary, { mode: 'real', freeLocal: true }), /声明为免费的本地模型/u);
});

test('summary and Markdown only emit fixed scenario names, status, and numeric metrics', () => {
  const secret = 'internal-secret-text';
  const summary = summarizeSuperAgentRuns([
    { id: 'short-drama-storyboard', status: 'pass', reply: secret, reasonCode: secret, sessionId: secret },
    { id: secret, status: secret, reasonCode: secret, authorization: secret, costCny: secret },
  ]);
  const markdown = renderSuperAgentMarkdown(summary, { mode: secret, stopReason: 'aborted_budget' });
  assert.doesNotMatch(JSON.stringify(summary), new RegExp(secret, 'u'));
  assert.doesNotMatch(markdown, new RegExp(secret, 'u'));
  assert.match(markdown, /short-drama-storyboard.*通过/u);
  assert.match(markdown, /累计费用达到预算上限/u);
});
