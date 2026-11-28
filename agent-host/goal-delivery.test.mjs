import assert from 'node:assert/strict';
import test from 'node:test';
import * as delivery from './goal-delivery.mjs';
const { createGoalDeliveryTool, pendingCanvasDeliveries } = delivery;

const text = '同一段交付文字';
const script = { rows: [{ durationSeconds: 2, plotDescription: '停船', mustHave: ['潮铃'] },
  { durationSeconds: 4.5, plotDescription: '开灯' }] };
const task = (id, output = text, version = 1, approved = true) => ({ id, output, version,
  status: approved ? 'completed' : 'failed', reviewHistory: [{ version, approved }] });
const node = (id, type = 'text', content = text) => ({ id, type, metadata: type === 'script'
  ? { storyboard: { rows: content } } : { content } });

function fixture(tasks, nodes) {
  const doc = { active: { turnId: 'turn', agentMode: 'super', goalTeam: { status: 'completed', tasks } }, turns: [] };
  const entry = { canvasId: 'canvas', turn: { turnId: 'turn' }, generation: {} };
  const progress = [];
  const tool = createGoalDeliveryTool({ entry, state: async () => doc, update: async (_, mutate) => mutate(doc),
    readCanvas: async () => ({ nodes }), authorization: async (_, turnId) => assert.equal(turnId, 'turn') });
  const bind = (...deliveries) => tool.execute('bind', { deliveries }, undefined, { reportProgress: item => progress.push(item) });
  return { bind, doc, progress };
}

test('a scoped text handoff saves and binds the exact reviewed draft without another model decision', async () => {
  const draft = { ...task('draft'), deliveryKind: 'text', reviewHistory: [{ version: 1, approved: true, source: 'reviewer' }] };
  const active = { revisionBefore: 8, turnId: 'turn', goalNodeScope: { nodeId: 'original', kind: 'text' },
    goalTeam: { status: 'completed', tasks: [task('research'), draft] } };
  const calls = [];
  const options = { active, readCanvas: async () => ({ revision: 8, nodes: [node('original', 'text', '旧稿')] }),
    write: async (...args) => calls.push(args), bind: async args => calls.push(args) };
  assert.equal(await delivery.deliverScopedGoalText(options), true);
  assert.equal(calls[0][0], 'approved-text:turn:draft:1');
  assert.deepEqual(calls[0][1], { nodeId: 'original', expectedRevision: 8, patch: { content: text } });
  assert.deepEqual(calls[1], { taskId: 'draft', nodeId: 'original', kind: 'text', revision: 1 });
  calls.length = 0;
  assert.equal(await delivery.deliverScopedGoalText({ ...options, readCanvas: async () => ({
    revision: 9, nodes: [node('original', 'text', '用户改过的稿')] }) }), false);
  assert.deepEqual(calls, []);
});

test('explicit IDs distinguish identically worded deliverables and support all three node kinds', async () => {
  const rows = script.rows.map((row, index) => ({ id: `row-${index}`, shotNumber: index + 1, dialogue: '', ...row }));
  const tasks = [task('a'), task('b'), { ...task('shots', JSON.stringify(script)), deliveryKind: 'script' }];
  const { bind, progress } = fixture(tasks, [node('text-a'), node('markdown-b', 'markdown'), node('shots', 'script', rows)]);
  const bindings = [{ taskId: 'a', nodeId: 'text-a', kind: 'text', revision: 1 },
    { taskId: 'b', nodeId: 'markdown-b', kind: 'markdown', revision: 1 },
    { taskId: 'shots', nodeId: 'shots', kind: 'script', revision: 1 }];
  await bind(...bindings);
  await bind(...bindings);
  const refs = bindings.map(({ taskId, ...ref }) => ref);
  assert.deepEqual(tasks.map(item => item.deliveryRef), refs);
  assert.deepEqual(progress.at(-1).goalTeam.tasks.map(item => item.deliveryRef), refs);
});

test('stale, unapproved, mismatched and missing nodes cannot partially bind a batch', async () => {
  const tasks = [task('a'), task('b', text, 2), task('c', text, 1, false),
    { ...task('shots', JSON.stringify(script)), deliveryKind: 'script' }];
  const { bind } = fixture(tasks, [node('first'), node('second', 'text', '编辑后的稿'),
    node('shots', 'script', [...script.rows].reverse())]);
  const valid = { taskId: 'a', nodeId: 'first', kind: 'text', revision: 1 };
  for (const bad of [
    { ...valid, taskId: 'b', nodeId: 'second' },
    { ...valid, taskId: 'b', nodeId: 'second', revision: 2 },
    { ...valid, taskId: 'b', nodeId: 'missing', revision: 2 },
    { ...valid, taskId: 'c', nodeId: 'second' },
    { ...valid, taskId: 'shots', nodeId: 'shots', kind: 'script' },
    { ...valid, taskId: 'b', revision: 2 },
  ]) await assert.rejects(bind(valid, bad));
  assert.ok(tasks.every(item => !item.deliveryRef));
});

test('a revised approved deliverable rebinds its original node without changing independent refs', async () => {
  const prior = { nodeId: 'first', kind: 'text', revision: 1 };
  const independent = { nodeId: 'other', kind: 'text', revision: 1 };
  const tasks = [{ ...task('a', text, 2), deliveryRef: prior }, { ...task('color'), deliveryRef: independent }];
  const { bind } = fixture(tasks, [node('first'), node('other'), node('unused')]);
  const actual = { taskId: 'a', nodeId: 'first', revision: 2, kind: 'text' };
  await assert.rejects(bind({ ...actual, nodeId: 'other' }));
  await assert.rejects(bind({ ...actual, nodeId: 'unused' }));
  await bind(actual);
  assert.deepEqual(tasks[0].deliveryRef, { ...prior, revision: 2 });
  assert.equal(tasks[1].deliveryRef, independent);
});

test('a saved script with unreviewed values in omitted draft fields cannot bind', async () => {
  const approved = { ...task('shots', JSON.stringify(script)), deliveryKind: 'script' };
  const { bind } = fixture([approved], [node('shots', 'script', [{ ...script.rows[0], dialogue: '多写的台词' }, script.rows[1]])]);
  await assert.rejects(bind({ taskId: 'shots', nodeId: 'shots', kind: 'script', revision: 1 }), /不一致/);
  assert.equal(approved.deliveryRef, undefined);
});

test('settlement distinguishes approved work from an outstanding canvas binding', async () => {
  const required = { ...task('shots', text, 2), deliveryKind: 'text', deliveryRef: { nodeId: 'shots', kind: 'text', revision: 1 } };
  const other = task('text-only');
  const { doc, bind } = fixture([required, other], [node('shots')]);
  assert.deepEqual(pendingCanvasDeliveries(doc.active).map(item => item.id), ['shots']);
  assert.deepEqual(pendingCanvasDeliveries({ ...doc.active, permissionMode: 'read-only' }), []);
  await bind({ taskId: 'shots', nodeId: 'shots', kind: 'text', revision: 2 });
  assert.deepEqual(pendingCanvasDeliveries(doc.active), []);
});

function approvedScriptFixture({ loseReceipt = false, rejected = false, waiting = false } = {}) {
  const accepted = { ...task('shots', JSON.stringify(script), 1, !rejected), title: '渡口分镜', deliveryKind: 'script' };
  const team = waiting ? { status: 'running', awaitingStoryboard: ['video'], tasks: [accepted, { id: 'video', status: 'pending' }] }
    : { status: 'completed', tasks: [accepted] };
  const doc = { active: { turnId: 'turn', agentMode: 'super', goalTeam: team } };
  const entry = { turn: { turnId: 'turn' }, generation: {} };
  const nodes = [], writes = [], receipts = new Map();
  const tool = delivery.createGoalScriptSaveTool({ entry, state: async () => doc, update: async (_, mutate) => mutate(doc),
    authorization: async () => {}, readCanvas: async () => ({ nodes, revision: 4 + nodes.length }),
    async writeScript(key, params) {
      writes.push([key, params]);
      if (receipts.has(key)) return receipts.get(key);
      assert.equal(params.expectedRevision, 4);
      assert.deepEqual(params.script, { title: accepted.title, rows: script.rows });
      assert.equal(params.nodeId, undefined);
      assert.equal(params.rowIds, undefined);
      nodes.push(node('saved', 'script', params.script.rows));
      const receipt = { nodeId: 'saved' };
      receipts.set(key, receipt);
      if (loseReceipt) throw new Error('write committed but response was lost');
      return receipt;
    } });
  const save = (callId, revision = 1) => tool.execute(callId, { taskId: accepted.id, revision }, undefined, { reportProgress() {} });
  return { accepted, entry, nodes, save, writes, team };
}

test('an approved script can be saved while its downstream media task is waiting for that binding', async () => {
  const { accepted, save, team, writes } = approvedScriptFixture({ waiting: true });
  await save('handoff');
  assert.deepEqual(accepted.deliveryRef, { nodeId: 'saved', kind: 'script', revision: 1 });
  assert.equal(team.tasks[1].status, 'pending');
  assert.equal(writes.length, 1);
});

test('an explicit save writes the exact approved storyboard, binds it and reuses the original node', async () => {
  const { accepted, nodes, save, writes } = approvedScriptFixture();
  await save('first');
  await save('second');
  assert.equal(writes.length, 1);
  assert.equal(nodes.length, 1);
  assert.deepEqual(accepted.deliveryRef, { nodeId: 'saved', kind: 'script', revision: 1 });
});

test('an ambiguous write reuses the same operation key and frozen canvas revision even under another tool call', async () => {
  const { accepted, nodes, save, writes } = approvedScriptFixture({ loseReceipt: true });
  await assert.rejects(save('first'), /response was lost/);
  assert.equal(accepted.deliveryRef, undefined);
  await save('second');
  assert.deepEqual(writes[0], writes[1]);
  assert.equal(nodes.length, 1);
  assert.equal(accepted.deliveryRef.nodeId, 'saved');
});

test('an unapproved or stale screenplay cannot be materialized', async () => {
  const rejected = approvedScriptFixture({ rejected: true });
  await assert.rejects(rejected.save('first'), /尚未验收/);
  assert.equal(rejected.writes.length, 0);
  const accepted = approvedScriptFixture();
  await assert.rejects(accepted.save('first', 2), /已过期/);
  accepted.entry.generation.permissionMode = 'read-only';
  await assert.rejects(accepted.save('second'), /只能读取/);
  assert.equal(accepted.writes.length, 0);
});

test('a text write cannot use a future revision even when the original already shows the approved draft', async () => {
  const scope = { nodeId: 'original', kind: 'markdown' };
  const revision = 8;
  const active = { revisionBefore: revision, goalTeam: { tasks: [
    { ...task('draft'), deliveryKind: 'markdown', reviewHistory: [{ version: 1, approved: true, source: 'reviewer' }] },
  ] } };
  const readCanvas = async () => ({ revision, nodes: [node('original', 'markdown', text)] });
  const args = { expectedRevision: revision + 1, patch: { content: text } };
  await assert.rejects(delivery.guardScopedGoalTextWrite(active, scope, args, readCanvas), /画布版本已变化/u);
});
