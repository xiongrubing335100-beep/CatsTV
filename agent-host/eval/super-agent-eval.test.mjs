import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeGoalDrafts } from './super-agent-eval.mjs';

test('draft accounting deduplicates carried history and keeps manual edits out of author attempts', () => {
  const drafts = [{ version: 1, approved: false }, { version: 2, approved: true }];
  const original = { id: 'story', version: 2, status: 'completed', reviewHistory: drafts };
  const edited = { ...original, version: 3, reviewHistory: [...drafts, { version: 3, approved: true }] };
  const end = (tasks, goalRevision) => ({ end: { goalTeam: { tasks }, goalRevision } });
  assert.deepEqual(summarizeGoalDrafts([end([original]), end([original]), end([edited, {
    id: 'video', version: 1, status: 'completed', media: { kind: 'video' },
  }], { editedNode: { taskId: 'story' } }), end([edited])]),
  { firstPass: false, draftAttempts: 2, reworkCount: 1 });
  assert.deepEqual(summarizeGoalDrafts([]), { firstPass: null, draftAttempts: null, reworkCount: null });
});
