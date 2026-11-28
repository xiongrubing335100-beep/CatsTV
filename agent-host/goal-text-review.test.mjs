import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewTextDraft, sourceTextChecks } from './goal-text-review.mjs';

test('a paragraph length limit is not enforced on the entire draft', () => {
  const partial = sourceTextChecks('第一段最多30字，第二段展开原因。写进原卡。');
  assert.equal(partial.limit, undefined);
  assert.ok(!partial.checks.some(({ id }) => id === 'source-length'));
  assert.equal(sourceTextChecks('写两段。全文最多30字。').limit, 30);
});

test('a cited issue is retained without restarting the author while another required check is unverified', async () => {
  const output = '六点开门。';
  const checklist = [
    { id: 'time', instruction: '省略时间', required: true },
    { id: 'tone', instruction: '语气亲切', required: true },
  ];
  const attempts = [];
  const verdict = await reviewTextDraft({ output, checklist, facts: [], feedbackLimit: 1000, ask: async (_prompt, pending) => {
    attempts.push(pending.map(({ id }) => id));
    return JSON.stringify({ checks: pending.some(({ id }) => id === 'time')
      ? [{ id: 'time', status: 'fail', evidence: output, reason: '正文仍有时间。' }] : [] });
  } });
  assert.deepEqual(attempts, [['time', 'tone'], ['tone'], ['tone']]);
  assert.equal(verdict.approved, false);
  assert.equal(verdict.pause, true);
  assert.equal(verdict.verification, 'unchecked');
  assert.match(verdict.reasons[0], /正文仍有时间/u);
});
