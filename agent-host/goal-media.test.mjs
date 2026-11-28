import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGoalMediaTool, reconcileGoalMedia, requireGoalRenderInputs } from './goal-media.mjs';
import { runGoalTeam } from './goal-workers.mjs';

test('only saved, reviewed media completes a goal task, and a retry keeps successful sibling identities', () => {
  const task = (id, kind) => ({ id, version: 1, status: 'running', media: { nodeId: id, kind }, reviewHistory: [] });
  const team = { status: 'running', tasks: [task('first', 'image'), task('second', 'image'),
    { ...task('video', 'video'), dependsOn: ['second'], acceptance: { media: { durationMs: 15000 }, checks: [
      { id: 'visual', required: false, instruction: '检查画面' },
    ] } }] };
  const result = (nodeId, taskId, phase, media, quality) => ({ nodeId, taskId, kind: team.tasks.find(item => item.id === nodeId).media.kind,
    outcome: { phase }, media, quality });
  const first = result('first', 'img-1', 'ready', { width: 320, height: 180 }, { verification: 'verified' });
  let view = reconcileGoalMedia(team, { proposals: [{ targets: [first, result('second', 'img-2', 'failed')] }] });
  assert.deepEqual(view.tasks.map(t => [t.status, t.taskId]), [['completed', 'img-1'], ['failed', 'img-2'], ['blocked', undefined]]);
  const saved = view.tasks[0];
  view = reconcileGoalMedia(view, { proposals: [{ targets: [first, result('second', 'img-retry', 'fetching')] }] });
  assert.equal(view.status, 'running');
  assert.equal(view.tasks[1].status, 'running');
  const video = result('video', 'clip-1', 'ready', { durationMs: 15000 });
  const completed = result('second', 'img-retry', 'ready', { width: 320, height: 180 }, { verification: 'verified' });
  view = reconcileGoalMedia(view, { proposals: [{ targets: [first, completed, video] }] });
  assert.equal(view.tasks[2].status, 'blocked', 'a configured rule has no authoritative verdict yet');
  view = reconcileGoalMedia(view, { proposals: [{ targets: [first, completed, { ...video, quality: { verification: 'verified' } }] }] });
  assert.deepEqual(view.tasks[0], saved);
  assert.equal(view.status, 'failed');
  assert.equal(view.tasks[2].status, 'blocked');
  assert.equal(view.tasks[2].reviewHistory.at(-1).verification, 'unchecked');
  assert.equal(view.tasks[2].reviewHistory.at(-1).approved, false);
  assert.equal(view.tasks[1].version, 2);
});

test('unavailable required metadata cannot release a downstream task', () => {
  const team = { tasks: [{ id: 'voice', version: 1, status: 'running', media: { nodeId: 'voice', kind: 'audio' },
    acceptance: { media: { hasAudio: true } } }] };
  const target = { nodeId: 'voice', kind: 'audio', taskId: 'saved', outcome: { phase: 'ready' }, media: {},
    quality: { verification: 'unchecked', unchecked: [{ id: 'audioTrack', reason: '没有可核实的音轨信息' }] } };
  const actual = reconcileGoalMedia(team, { proposals: [{ targets: [target] }] });
  assert.equal(actual.tasks[0].status, 'blocked');
  assert.equal(actual.tasks[0].reviewHistory[0].approved, false);
});

test('an accepted media task releases queued non-media work without running the generator again', async () => {
  const image = { id: 'image', title: '首帧', role: 'visual', instruction: '制作首帧', version: 1, status: 'running',
    media: { nodeId: 'image', kind: 'image' } };
  const caption = { id: 'caption', title: '字幕', role: 'writer', instruction: '根据首帧写字幕', status: 'pending',
    dependsOn: ['image'], version: 0, reviewHistory: [] };
  const ready = { nodeId: 'image', kind: 'image', taskId: 'stored', outcome: { phase: 'ready' }, media: { width: 320, height: 180 },
    quality: { verification: 'verified' } };
  const synced = reconcileGoalMedia({ status: 'running', tasks: [image, caption] }, { proposals: [{ targets: [ready] }] });
  assert.equal(synced.pendingAfterMedia, true);
  const seen = [];
  const complete = await runGoalTeam({ goal: '完成首帧和字幕', previousTasks: synced.tasks, resumePending: true,
    runWorker: ({ task, dependencies }) => {
      seen.push(task.id);
      assert.equal(dependencies[0].media.taskId, 'stored');
      return '港口起雾';
    }, runReviewer: () => ({ approved: true, feedback: '通过' }) });
  assert.deepEqual(seen, ['caption']);
  assert.equal(complete.status, 'completed');
});

test('a submitted order without further admission settles unsubmitted branches', () => {
  const tasks = ['failed-image', 'good-image', 'unsubmitted-video'].map(id => ({ id, status: 'running',
    media: { nodeId: id, kind: id.endsWith('image') ? 'image' : 'video' } }));
  tasks[2].dependsOn = ['good-image'];
  const targets = [{ ...tasks[0].media, taskId: 'failed', outcome: { phase: 'failed' } },
    { ...tasks[1].media, taskId: 'saved', outcome: { phase: 'ready' }, media: { width: 320, height: 180 },
      quality: { verification: 'verified' } }, tasks[2].media];
  const pending = reconcileGoalMedia({ tasks }, { proposals: [{ status: 'submitted', awaitingAdmission: true, targets }] });
  assert.equal(pending.tasks[2].status, 'running');
  const closed = reconcileGoalMedia(pending, { proposals: [{ status: 'submitted', awaitingAdmission: false, targets }] });
  assert.deepEqual(closed.tasks.map(t => t.status), ['failed', 'completed', 'blocked']);
  assert.equal(closed.awaitingMedia, false);
  assert.equal(closed.status, 'failed');
});

test('a ready image without a quality result cannot be used in a render', () => {
  const image = { id: 'image', media: { nodeId: 'image', kind: 'image' } };
  const final = { id: 'final', media: { kind: 'video', final: true }, dependsOn: [image.id] };
  const target = { ...image.media, taskId: 'image-job', media: { width: 864 }, outcome: { phase: 'ready' } };
  const synced = reconcileGoalMedia({ tasks: [image, final] }, { proposals: [{ targets: [target] }] });
  assert.equal(synced.tasks[0].reviewHistory.at(-1).verification, 'unchecked');
  assert.throws(() => requireGoalRenderInputs(synced), /还没有通过验收/);
  const legacy = { ...image, taskId: target.taskId, status: 'completed', version: 1,
    reviewHistory: [{ approved: true, verification: 'verified', version: 1 }] };
  assert.throws(() => requireGoalRenderInputs({ tasks: [legacy, final] }), /还没有通过验收/);
});

test('a verified final survives a missing observation and becomes stale when a source job is replaced', () => {
  const image = { id: 'image', media: { nodeId: 'image', kind: 'image' } };
  const final = { id: 'final', media: { kind: 'video', final: true }, dependsOn: [image.id] };
  const imageTarget = { ...image.media, taskId: 'image-job', media: { width: 864 }, outcome: { phase: 'ready' },
    quality: { verification: 'verified' } };
  const finalTarget = { nodeId: 'saved-final', taskId: 'render-job', media: { width: 864 }, outcome: { phase: 'ready' },
    quality: { verification: 'verified' } };
  const report = target => ({ proposals: [{ targets: [target] }] });
  const team = { tasks: [image, final], finalRender: { nodeId: finalTarget.nodeId, taskId: finalTarget.taskId,
    inputs: [{ id: image.id, version: 1, taskId: imageTarget.taskId }] } };
  const saved = reconcileGoalMedia(team, report(imageTarget), finalTarget);
  assert.equal(saved.tasks[1].status, 'completed');
  const next = reconcileGoalMedia(saved, report(imageTarget));
  assert.equal(next.tasks[1].status, 'completed');
  assert.deepEqual(next.finalRender, team.finalRender);
  const replaced = reconcileGoalMedia(next, report({ ...imageTarget, taskId: 'image-retry', outcome: { phase: 'running' } }));
  assert.equal(replaced.tasks[1].status, 'pending');
  assert.equal(replaced.finalRender, undefined);
});

test('a resumed turn verifies the same render using its original persisted receipt', async () => {
  const producer = { id: 'source', version: 1, taskId: 'source-job', status: 'completed', media: { nodeId: 'source', kind: 'video' },
    reviewHistory: [{ version: 1, approved: true, verification: 'verified', backendVerified: true }] };
  const final = { id: 'final', media: { kind: 'video', final: true }, dependsOn: ['source'], acceptance: { media: { durationMs: 5000 } } };
  const team = { mediaSourceTurnId: 'proposal-turn', finalRender: { nodeId: 'final-node', taskId: 'render-job', renderTurnId: 'render-turn',
    inputs: [{ id: producer.id, version: producer.version, taskId: producer.taskId }] }, tasks: [producer, final] };
  const doc = { active: { turnId: 'resumed-turn', agentMode: 'super', goalSourceTurnId: 'proposal-turn' }, turns: [] };
  let removed = false;
  const tool = createGoalMediaTool({
    entry: { turn: { turnId: 'resumed-turn' }, canvasId: 'canvas', sessionId: 'session' },
    state: async () => doc, update: async (_, mutate) => mutate(doc),
    goalRevisionSource: () => ({ turnId: 'proposal-turn', goalTeam: team }),
    readGoalMedia: async ({ sourceTurnId }) => {
      assert.equal(sourceTurnId, 'proposal-turn');
      return { proposals: [] };
    },
    checkGoalRender: async ({ signal, ...receipt }) => {
      assert.deepEqual(receipt, { canvasId: 'canvas', sessionId: 'session', turnId: 'resumed-turn', renderTurnId: 'render-turn',
        nodeId: 'final-node', taskId: 'render-job', rules: { durationMs: 5000 } });
      if (removed) throw Object.assign(new Error('binding changed'), { reason: 'render_binding_changed' });
      return { nodeId: 'final-node', taskId: 'render-job', outcome: { phase: 'ready' }, media: { durationMs: 5000 },
        quality: { verification: 'verified' } };
    },
  });
  for (let i = 0; i < 2; i++) {
    await tool.execute('sync-' + i, {}, undefined, { reportProgress: async () => {} });
    assert.equal(doc.active.goalTeam.tasks[1].status, 'completed');
  }
  removed = true;
  await tool.execute('sync-deleted', {}, undefined, { reportProgress: async () => {} });
  assert.equal(doc.active.goalTeam.tasks[1].status, 'pending');
  assert.equal(doc.active.goalTeam.finalRender, undefined);
});

test('only a backend order or in-flight target counts as media waiting', () => {
  const task = { id: 'asset', media: { nodeId: 'asset', kind: 'video' }, status: 'pending' };
  const team = { tasks: [task] };
  const observe = proposal => reconcileGoalMedia(team, { proposals: [proposal] });
  assert.equal(reconcileGoalMedia(team, {}).awaitingMedia, false);
  assert.equal(observe({ status: 'pending', targets: [task.media] }).awaitingApproval, true);
  assert.equal(observe({ status: 'submitted', awaitingAdmission: true, targets: [task.media] }).awaitingMedia, true);
  for (const phase of ['running', 'fetching', 'retrievable']) {
    assert.equal(observe({ status: 'submitted', targets: [{ ...task.media, taskId: 'job', outcome: { phase } }] }).awaitingMedia, true);
  }
});
