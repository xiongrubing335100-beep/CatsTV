import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { BACKGROUND_CONTEXT as CTX } from '@earendil-works/chord/context';
import { createOperationBridge } from './operation-bridge.mjs';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';

const propose = { id: 'propose', name: 'canvas_generation_propose', args: { nodeIds: ['shot'], kind: 'image' } };
const configure = { id: 'configure', name: 'canvas_node_configure', args: { nodeId: 'shot', kind: 'image', patch: { size: '9:16' }, expectedRevision: 1 } };
const input = { turnId: 'proposal-turn', requestId: 'proposal-request', revisionBefore: 1, content: 'Prepare the next batch for confirmation.' };
const acceptedText = brief => JSON.stringify({ checks: brief.acceptance.filter(({ id }) => id)
  .map(({ id }) => ({ id, status: 'pass', evidence: brief.deliverable.draft })) });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

// Real official provider adapter, Durable SQLite/scheduler and operation bridge.
// Only the model and Go HTTP business boundary are local, synthetic stand-ins.
async function fixture(t, { calls = [propose], reject = false, isError = false, beforeProposal, completeTurn, onRequest, mixedGoal = false,
  linkedStoryboard = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'beeftv-proposal-yield-'));
  const draftNode = { id: 'draft', type: 'text', metadata: { content: '' } };
  const state = { posts: [], issued: 0, revision: 1, completions: [], models: [], draftNode };
  let storyboard;
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/ops') {
      const ids = ['canvas.generation.propose', 'canvas.node.configure', ...(mixedGoal ? ['canvas.node.update'] : []),
        ...(linkedStoryboard ? ['canvas.script.row.update'] : [])];
      res.end(JSON.stringify({ code: 0, data: { ops: ids.map(id => ({
        id, summary: id, assistantModes: ['canvas', 'full-access'], readOnly: id.endsWith('propose'), replay: 'safe',
        params: { type: 'object', properties: { canvasId: { type: 'string' }, nodeIds: { type: 'array', items: { type: 'string' } },
          nodeId: { type: 'string' }, kind: { type: 'string' }, expectedRevision: { type: 'integer' }, patch: { type: 'object' } } },
      })) } })); return;
    }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); state.posts.push({ url: req.url, ...body });
    if (req.url.endsWith('propose')) {
      await beforeProposal?.();
      if (reject) { res.writeHead(412); res.end(JSON.stringify({ code: 412, reason: 'generation_dependencies_not_ready', msg: 'Reference is not ready' })); return; }
      res.end(JSON.stringify({ code: 0, data: { result: { proposalId: `gp-${++state.issued}`, kind: 'image', nodeIds: body.params.nodeIds,
        model: 'fixture', modelKey: 'beeftv::fixture', note: 'Confirm the next batch',
        ...(body.specialist ? { order: { actor: body.specialist } } : {}),
        source: { canvasId: 'canvas', canvasRevision: state.revision, modelConfigRevision: 1 } } } })); return;
    }
    if (mixedGoal && req.url === '/ops/canvas.node.update') {
      if (body.params.expectedRevision !== state.revision) {
        res.writeHead(409).end(JSON.stringify({ code: 409, reason: 'revision_conflict' }));
        return;
      }
      draftNode.metadata.content = body.params.patch.content;
      res.end(JSON.stringify({ code: 0, data: { result: { canvasId: 'canvas', revision: ++state.revision, nodeId: 'draft', node: draftNode } } }));
      return;
    }
    if (linkedStoryboard && req.url === '/ops/canvas.script.row.update') {
      storyboard = { id: 'board', type: 'script', metadata: { storyboard: { rows: [{ imageNodeId: 'shot' }] } } };
      res.end(JSON.stringify({ code: 0, data: { result: { canvasId: 'canvas', revision: ++state.revision, nodeId: 'board' } } }));
      return;
    }
    assert.equal(req.url, '/ops/canvas.node.configure');
    res.end(JSON.stringify({ code: 0, data: { result: { canvasId: 'canvas', revision: ++state.revision, nodeId: 'shot',
      node: { id: 'shot', type: 'image', metadata: body.params.patch } } } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const bridge = createOperationBridge({ opsUrl: `http://127.0.0.1:${server.address().port}`, hostToken: 'synthetic', turnBudgetContext: new AsyncLocalStorage() });
  await bridge.loadDescriptors();
  let active;
  const open = async (recovering = false) => {
    active = await modelFixture(directory, 'fixture', ['fixture'], async body => {
      state.models.push(body);
      return await onRequest?.(body, state.models.length) || (state.models.length === 1 ? { toolCalls: calls } : { reply: 'Processed every result.' });
    }, {
      buildTools: (...args) => bridge.buildTools(...args).map(tool => !isError || tool.label !== 'canvas.generation.propose' ? tool : {
        ...tool, execute: async (...args) => ({ ...await tool.execute(...args), isError: true }),
      }),
      ...(mixedGoal || linkedStoryboard ? { readCanvas: async () => ({ id: 'canvas', revision: state.revision,
        nodes: storyboard ? [draftNode, storyboard] : [draftNode], connections: [] }) } : {}),
      completeTurn: async data => { await completeTurn?.(data, recovering); state.completions.push(data); },
    });
    return active;
  };
  const result = { state, current: await open(), async reopen() { await active.close(); result.current = await open(true); return result.current; } };
  t.after(async () => { await active.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(directory, { recursive: true, force: true }); });
  return result;
}

test('successful proposal ends through official control without a summary request, after Go acknowledgement', { timeout: 30000 }, async t => {
  const completing = deferred(), acknowledge = deferred();
  t.after(() => acknowledge.resolve());
  const f = await fixture(t, { completeTurn: async () => { completing.resolve(); await acknowledge.promise; } });
  const { store } = f.current;
  const entry = await store.createSession('canvas');
  const submission = await store.submit(entry, input);
  let returned = false;
  const waiting = store.wait(entry, submission).then(record => { returned = true; return record; });
  await completing.promise;
  assert.equal((await submission.status(CTX)).status, 'done');
  assert.equal(returned, false, 'Go acknowledgement still gates the public result');
  const pending = await store.history('canvas', entry.sessionId);
  assert.equal(pending.turns.length, 0);
  assert.equal(pending.active.requestId, input.requestId);
  acknowledge.resolve();
  const record = await waiting;
  assert.equal(f.state.models.length, 1, 'no final model summary request');
  assert.equal(record.reply, '', 'a successful tool-only answer needs no invented assistant summary');
  assert.equal(record.error, null); assert.equal(record.cancelled, false); assert.equal(record.status, 'done');
  assert.equal(record.proposals[0].proposalId, 'gp-1'); assert.equal(record.proposals[0].source.canvasRevision, 1);
  assert.deepEqual(record.toolCalls.map(call => [call.tool, call.isError]), [['canvas.generation.propose', false]]);
  assert.deepEqual(f.state.completions.map(item => item.record.proposals), [record.proposals]);
  const replay = await store.submit(entry, input);
  assert.equal(replay.id, submission.id);
  assert.deepEqual((await store.wait(entry, replay)).proposals, record.proposals);
  assert.equal(f.state.issued, 1); assert.equal(f.state.models.length, 1); assert.equal(f.state.completions.length, 1);
  const history = await store.history('canvas', entry.sessionId);
  assert.equal(history.active, null); assert.deepEqual(history.turns[0].proposals, record.proposals);
});

test('writes and plan_update before proposing persist without a post-proposal model request', { timeout: 30000 }, async t => {
  const plan = { goal: 'Create the next shot', items: [{ id: 'shot', title: 'Generate the first frame', status: 'needs_user' }] };
  const f = await fixture(t, { onRequest: async (_, count) => count === 1
    ? { reply: '已按你的要求把首帧画幅调整为 9:16，并更新了制作方案。', toolCalls: [configure, { id: 'plan', name: 'plan_update', args: plan }] }
    : count === 2 ? { toolCalls: [propose] } : { reply: 'Unexpected post-proposal summary.' } });
  const { store } = f.current, entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, input));
  assert.equal(f.state.models.length, 2);
  assert.equal(record.reply, '已按你的要求把首帧画幅调整为 9:16，并更新了制作方案。');
  assert.equal(record.error, null);
  assert.equal(record.proposals.length, 1); assert.deepEqual(record.plan.items, plan.items);
  assert.equal(record.proposals[0].source.canvasRevision, 2);
  assert.equal(record.change.revisionAfter, 2); assert.deepEqual(record.change.updatedNodeIds, ['shot']);
  assert.deepEqual(f.state.completions[0].record.change, record.change);
  assert.equal(f.state.completions[0].record.reply, '已按你的要求把首帧画幅调整为 9:16，并更新了制作方案。');
  const history = await store.history('canvas', entry.sessionId);
  assert.deepEqual(history.plan.items, plan.items); assert.deepEqual(history.turns[0].plan.items, plan.items);
  assert.equal(history.turns[0].reply, '已按你的要求把首帧画幅调整为 9:16，并更新了制作方案。');
  assert.match(f.state.models[1].tools.find(tool => tool.function.name === 'canvas_generation_propose').function.description, /plan_update 与本调用同一次响应发出/);
});

for (const failure of ['rejected', 'error-result']) {
  test(`a ${failure} proposal still returns to the model`, { timeout: 30000 }, async t => {
    const f = await fixture(t, { reject: failure === 'rejected', isError: failure === 'error-result' });
    const { store } = f.current, entry = await store.createSession('canvas');
    const record = await store.wait(entry, await store.submit(entry, input));
    assert.equal(f.state.models.length, 2); assert.equal(record.reply, 'Processed every result.');
    if (failure === 'rejected') { assert.equal(record.proposals.length, 0); assert.equal(record.toolCalls[0].isError, true); }
    assert.equal(f.state.completions.length, 1);
  });
}

test('a mixed proposal and write round executes the remaining tool and keeps the next model request', { timeout: 30000 }, async t => {
  const f = await fixture(t, { calls: [propose, configure] });
  const { store } = f.current, entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, input));
  assert.equal(f.state.models.length, 2); assert.equal(f.state.posts.length, 2);
  assert.equal(record.proposals.length, 1); assert.equal(record.change.revisionAfter, 2);
  assert.deepEqual(record.change.updatedNodeIds, ['shot']); assert.equal(record.error, null);
});

test('a completed direct Super Agent answer does not require a specialist', { timeout: 30000 }, async t => {
  const reply = '当前画布为空，没有节点。';
  const f = await fixture(t, { onRequest: async () => ({ reply }) });
  const { store } = f.current, entry = await store.createSession('canvas');
  const content = '只在对话里告诉我当前画布有几个节点。';
  const record = await store.wait(entry, await store.submit(entry, { ...input, agentMode: 'super', content, userText: content }));
  assert.equal(record.reply, reply);
  assert.equal(record.error, null);
  assert.equal(record.goalTeam, undefined);
  assert.equal(f.state.models.length, 1);
  assert.deepEqual(f.state.posts, []);
});

test('storyboard words in a mixed Super Agent request do not override tool choice', { timeout: 30000 }, async t => {
  const f = await fixture(t, { onRequest: async () => ({ reply: '请提供需要复用的素材。' }) });
  const { store } = f.current, entry = await store.createSession('canvas');
  const content = '制作一份三镜分镜表和一张海报，复用我提供的素材。';
  await store.wait(entry, await store.submit(entry, { ...input, agentMode: 'super', content, userText: content }));
  const [request] = f.state.models;
  assert.ok(request.tools.some(tool => tool.function.name === 'canvas_node_configure'));
  assert.equal(request.tool_choice?.function?.name, undefined);
  assert.equal(f.state.models.length, 1);
});

test('a specialist proposal leaves the coordinator able to save and bind the accepted text in the same turn', { timeout: 30000 }, async t => {
  const output = '港口雾中响起潮铃。';
  const tasks = [{ id: 'writer', title: '写港口潮铃文稿', instruction: '写一句文稿', deliveryKind: 'text' },
    { id: 'visual', title: '准备港口画面确认单', instruction: '给画面提交待确认单', media: { kind: 'image', nodeId: 'shot' } }];
  const f = await fixture(t, { mixedGoal: true, onRequest(body) {
    const brief = body.messages.filter(message => message.role === 'user').map(message => {
      try { return JSON.parse(message.content); } catch { return null; }
    }).find(item => item?.deliverable?.phase);
    const repliedTo = id => body.messages.some(message => message.role === 'tool' && message.tool_call_id === id);
    if (brief) {
      if (brief.deliverable.phase === 'review') return { reply: acceptedText(brief) };
      const imageTask = brief.deliverable.media?.nodeId === 'shot';
      if (imageTask && !repliedTo(propose.id)) return { toolCalls: [propose] };
      return { reply: JSON.stringify({ output: imageTask ? '生成单待确认。' : output, artifactRefs: [], selfCheck: [] }) };
    }
    if (!repliedTo('team')) return { toolCalls: [{ id: 'team', name: 'goal_team_run', args: { tasks } }] };
    if (!repliedTo('write')) return { toolCalls: [{ id: 'write', name: 'canvas_node_update', args: { nodeId: 'draft', expectedRevision: 1, patch: { content: output } } }] };
    if (!repliedTo('bind')) return { toolCalls: [{ id: 'bind', name: 'goal_delivery_bind', args: { deliveries: [{ taskId: 'writer', nodeId: 'draft', revision: 1, kind: 'text' }] } }] };
    return { reply: '文稿已写入画布，生成单待确认。' };
  } });
  const { store } = f.current;
  const entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, { ...input, agentMode: 'super', userText: '交付文稿并提交画面生成单。' }));
  assert.equal(record.error, null);
  assert.equal(record.proposals[0].specialist.taskId, 'visual');
  assert.deepEqual(record.goalTeam.tasks[0].deliveryRef, { nodeId: 'draft', kind: 'text', revision: 1 });
  assert.deepEqual(record.goalTeam.tasks[1].artifactRefs, [{ kind: 'proposal', id: record.proposals[0].proposalId }]);
  assert.deepEqual(f.state.posts.map(post => post.url), ['/ops/canvas.generation.propose', '/ops/canvas.node.update']);
});

test('the coordinator cannot bypass the approved storyboard and typed media plan with a standalone proposal', { timeout: 30000 }, async t => {
  const tasks = [{ id: 'board', role: 'director', instruction: '写一镜台灯亮起的分镜', deliveryKind: 'script' },
    { id: 'look', role: 'visual', instruction: '准备镜头图', dependsOn: ['board'], media: { kind: 'image', nodeId: 'shot' } }];
  const f = await fixture(t, { mixedGoal: true, onRequest(body) {
    const brief = body.messages.filter(message => message.role === 'user').map(message => {
      try { return JSON.parse(message.content); } catch { return null; }
    }).find(item => item?.deliverable?.phase);
    if (brief) return { reply: brief.deliverable.phase === 'review' ? '{"pass":true,"reasons":[],"unchecked":[]}' :
      '{"rows":[{"durationSeconds":1,"plotDescription":"台灯亮起"}]}' };
    const repliedTo = id => body.messages.some(message => message.role === 'tool' && message.tool_call_id === id);
    if (!repliedTo('team')) return { toolCalls: [{ id: 'team', name: 'goal_team_run', args: { tasks } }] };
    if (!repliedTo(propose.id)) return { toolCalls: [propose] };
    return { reply: '分镜已保存。' };
  } });
  const { store } = f.current;
  const entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, { ...input, agentMode: 'super', userText: '审核分镜并准备生成。' }));
  assert.equal(record.proposals.length, 0);
  assert.equal(f.state.issued, 0);
  assert.equal(record.errorReason, 'goal_delivery_incomplete');
  assert.doesNotMatch(record.reply, /分镜已保存/);
  const rejected = record.toolCalls.find(call => call.tool === 'canvas.generation.propose');
  assert.equal(rejected.isError, true);
  assert.match(rejected.error, /goal_delivery_save_script.*board.*revision/);
});

test('a storyboard linked this turn cannot be used to bypass the goal plan and report a false proposal', { timeout: 30000 }, async t => {
  let reminders = 0;
  const f = await fixture(t, { linkedStoryboard: true, onRequest(body, count) {
    if (count === 1) return { toolCalls: [{ id: 'link', name: 'canvas_script_row_update', args: { nodeId: 'board', expectedRevision: 1 } }] };
    if (count === 2) return { toolCalls: [propose] };
    if (body.messages.some(message => JSON.stringify(message.content).includes('待补的媒体生成单'))) reminders++;
    return { reply: '生成单已创建。' };
  } });
  const { store } = f.current;
  const entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, { ...input, agentMode: 'super', userText: '审核分镜并准备生成。' }));
  assert.equal(f.state.issued, 0);
  assert.equal(record.errorReason, 'goal_media_proposal_incomplete');
  assert.doesNotMatch(record.reply, /生成单已创建/);
  assert.equal(reminders, 1);
});

test('an approved deliverable gets one recovery prompt if the model yields without binding it', { timeout: 30000 }, async t => {
  const output = '潮铃在全片第七秒响起。';
  const tasks = [{ id: 'cue', role: 'writer', instruction: '记录潮铃时间', deliveryKind: 'text' }];
  let handoffs = 0;
  const f = await fixture(t, { mixedGoal: true, onRequest(body) {
    const brief = body.messages.filter(message => message.role === 'user').map(message => {
      try { return JSON.parse(message.content); } catch { return null; }
    }).find(item => item?.deliverable?.phase);
    if (brief) return { reply: brief.deliverable.phase === 'review' ? acceptedText(brief) :
      JSON.stringify({ output, artifactRefs: [], selfCheck: [] }) };
    const repliedTo = id => body.messages.some(message => message.role === 'tool' && message.tool_call_id === id);
    if (!repliedTo('team')) return { toolCalls: [{ id: 'team', name: 'goal_team_run', args: { tasks } }] };
    if (!repliedTo('write')) {
      if (++handoffs <= 2) return { reply: '稿件已通过质检。' };
      return { toolCalls: [{ id: 'write', name: 'canvas_node_update', args: { nodeId: 'draft', expectedRevision: 1, patch: { content: output } } }] };
    }
    if (!repliedTo('bind')) return { toolCalls: [{ id: 'bind', name: 'goal_delivery_bind', args: { deliveries: [{ taskId: 'cue', nodeId: 'draft', revision: 1, kind: 'text' }] } }] };
    return { reply: '稿件已保存到画布。' };
  } });
  const { store } = f.current;
  const entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, { ...input, agentMode: 'super', userText: '把审核后的潮铃时间写到画布。' }));
  assert.equal(record.error, null);
  assert.equal(handoffs, 3);
  assert.deepEqual(record.goalTeam.tasks[0].deliveryRef, { nodeId: 'draft', kind: 'text', revision: 1 });
  assert.deepEqual(f.state.posts.map(post => post.url), ['/ops/canvas.node.update']);
});

test('an accepted supplement at the proposal boundary completes before the host settles', { timeout: 30000 }, async t => {
  const proposing = deferred(), release = deferred(), supplementRequested = deferred(), supplementReply = deferred();
  t.after(() => { release.resolve(); supplementReply.resolve(); });
  const f = await fixture(t, { beforeProposal: async () => { proposing.resolve(); await release.promise; },
    onRequest: async (body, count) => { if (count === 2) { supplementRequested.resolve(); await supplementReply.promise; return { reply: 'Applied the new requirement.' }; } } });
  const { store } = f.current, entry = await store.createSession('canvas');
  const submission = await store.submit(entry, input);
  const waiting = store.wait(entry, submission);
  waiting.catch(() => {});
  await proposing.promise;
  await store.supplement(entry, { requestId: 'new-requirement', content: 'Use a landscape frame.', input: { message: 'Use a landscape frame.' } });
  release.resolve(); await supplementRequested.promise;
  assert.equal(f.state.completions.length, 0, 'original done is not enough while accepted input is running');
  assert.equal((await submission.status(CTX)).status, 'done', 'the official final boundary splits the accepted input into its next run');
  assert.match(JSON.stringify(f.state.models[1].messages), /Use a landscape frame/);
  supplementReply.resolve();
  const record = await waiting;
  assert.equal(record.reply, 'Applied the new requirement.'); assert.deepEqual(record.supplements, ['Use a landscape frame.']);
  assert.equal(record.proposals.length, 1); assert.equal(record.error, null); assert.equal(f.state.completions.length, 1);
});

test('Stop during a proposal remains cancelled and cannot become a successful terminal proposal', { timeout: 30000 }, async t => {
  const proposing = deferred(), release = deferred();
  t.after(() => release.resolve());
  const f = await fixture(t, { beforeProposal: async () => { proposing.resolve(); await release.promise; } });
  const { store } = f.current, entry = await store.createSession('canvas');
  const submission = await store.submit(entry, input);
  const waiting = store.wait(entry, submission);
  await proposing.promise;
  await store.fenceStop(entry, input.requestId);
  const stopped = store.stop(entry, input.requestId);
  release.resolve(); await stopped;
  const record = await waiting;
  assert.equal(record.cancelled, true); assert.equal(record.status, 'unanswered');
  assert.equal(f.state.models.length, 1); assert.equal(record.error, null);
});

test('reopen after a failed Go completion only acknowledges the durable result and preserves the proposal', { timeout: 30000 }, async t => {
  const f = await fixture(t, { completeTurn: async (_, recovering) => { if (!recovering) throw new Error('Go acknowledgement unavailable'); } });
  let { store } = f.current;
  let entry = await store.createSession('canvas');
  const sessionId = entry.sessionId;
  const submission = await store.submit(entry, input);
  await assert.rejects(store.wait(entry, submission), /Go acknowledgement unavailable/);
  assert.equal((await submission.status(CTX)).status, 'done'); assert.equal(f.state.models.length, 1);
  const expected = structuredClone(entry.turn.proposals);
  ({ store } = await f.reopen());
  entry = await store.ensureSession('canvas', sessionId);
  const recovered = await store.recover(entry);
  const record = await store.wait(entry, recovered);
  assert.equal(f.state.models.length, 1); assert.equal(f.state.issued, 1);
  assert.deepEqual(record.proposals, expected); assert.equal(record.error, null); assert.equal(record.cancelled, false);
  assert.equal(f.state.completions.length, 1); assert.deepEqual(f.state.completions[0].record.proposals, expected);
  const replay = await store.submit(entry, input);
  assert.equal(replay.id, recovered.id); assert.deepEqual((await store.wait(entry, replay)).proposals, expected);
});

test('plan_update sent in the same response as a successful proposal ends the turn without a summary request', { timeout: 30000 }, async t => {
  const plan = { goal: 'Create the next shot', items: [{ id: 'shot', title: 'Generate the first frame', status: 'needs_user' }] };
  const f = await fixture(t, { calls: [{ id: 'plan', name: 'plan_update', args: plan }, propose] });
  const { store } = f.current, entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, input));
  assert.equal(f.state.models.length, 1, 'no extra request after plan_update + proposal');
  assert.equal(record.proposals.length, 1); assert.deepEqual(record.plan.items, plan.items);
  assert.equal(record.error, null); assert.equal(record.status, 'done');
});

test('plan_update beside a rejected proposal does not end the turn', { timeout: 30000 }, async t => {
  const plan = { goal: 'Create the next shot', items: [{ id: 'shot', title: 'Generate the first frame', status: 'needs_user' }] };
  const f = await fixture(t, { reject: true, calls: [{ id: 'plan', name: 'plan_update', args: plan }, propose] });
  const { store } = f.current, entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, input));
  assert.equal(f.state.models.length, 2, 'the model must see the rejected proposal');
  assert.equal(record.proposals.length, 0); assert.equal(record.reply, 'Processed every result.');
});

test('plan_update without a proposal in the response keeps the normal continuation', { timeout: 30000 }, async t => {
  const plan = { goal: 'Plan only', items: [{ id: 'shot', title: 'Think', status: 'done' }] };
  const f = await fixture(t, { calls: [{ id: 'plan', name: 'plan_update', args: plan }] });
  const { store } = f.current, entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, input));
  assert.equal(f.state.models.length, 2); assert.equal(record.reply, 'Processed every result.');
});

test('the same-response marker is rewritten by every response: a later plan_update alone does not end the turn', { timeout: 30000 }, async t => {
  const done = { goal: 'Plan only', items: [{ id: 'shot', title: 'Think', status: 'done' }] };
  const f = await fixture(t, { reject: true, onRequest: async (_, count) => count === 1
    ? { toolCalls: [{ id: 'plan1', name: 'plan_update', args: done }, propose] }
    : count === 2 ? { toolCalls: [{ id: 'plan2', name: 'plan_update', args: done }] } : { reply: 'Processed every result.' } });
  const { store } = f.current, entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, input));
  assert.equal(f.state.models.length, 3, 'the rejected proposal and the plan-only round both go back to the model');
  assert.equal(record.proposals.length, 0); assert.equal(record.reply, 'Processed every result.');
});

test('proposal listed before plan_update in the same response still ends the turn', { timeout: 30000 }, async t => {
  const plan = { goal: 'Create the next shot', items: [{ id: 'shot', title: 'Generate the first frame', status: 'needs_user' }] };
  const f = await fixture(t, { calls: [propose, { id: 'plan', name: 'plan_update', args: plan }] });
  const { store } = f.current, entry = await store.createSession('canvas');
  const record = await store.wait(entry, await store.submit(entry, input));
  assert.equal(f.state.models.length, 1); assert.equal(record.proposals.length, 1); assert.deepEqual(record.plan.items, plan.items);
});

for (const changesOriginal of [true, false]) {
  const title = changesOriginal ? 'a text handoff cannot overwrite a user edit at the newest revision' :
    'a markdown handoff can finish after an unrelated canvas edit when the original body still matches';
  test(title, { timeout: 30000 }, async t => {
    const output = '雾散了，船开了。';
    const kind = changesOriginal ? 'text' : 'markdown';
    const manual = '用户在审稿期间写的新正文。';
    let attempted = false;
    const f = await fixture(t, { mixedGoal: true, onRequest(body) {
      const brief = body.messages.filter(message => message.role === 'user').map(message => {
        try { return JSON.parse(message.content); } catch { return null; }
      }).find(item => item?.deliverable?.phase);
      if (brief?.deliverable.phase === 'work') return { reply: JSON.stringify({ output, artifactRefs: [], selfCheck: [] }) };
      if (brief?.deliverable.phase === 'review') {
        if (changesOriginal) f.state.draftNode.metadata.content = manual;
        f.state.revision = 2;
        return { reply: acceptedText(brief) };
      }
      const repliedTo = id => body.messages.some(message => message.role === 'tool' && message.tool_call_id === id);
      if (!repliedTo('draft-team')) return { toolCalls: [{ id: 'draft-team', name: 'goal_team_run',
        args: { tasks: [{ id: 'copy', instruction: '写卡片正文', deliveryKind: kind }] } }] };
      if (!repliedTo('late-write')) {
        attempted = true;
        return { toolCalls: [{ id: 'late-write', name: 'canvas_node_update',
          args: { nodeId: 'draft', expectedRevision: f.state.revision, patch: { content: output } } }] };
      }
      if (changesOriginal) return { reply: '原卡在审稿期间有变更。' };
      if (!repliedTo('bind-draft')) return { toolCalls: [{ id: 'bind-draft', name: 'goal_delivery_bind',
        args: { deliveries: [{ taskId: 'copy', nodeId: 'draft', kind, revision: 1 }] } }] };
      return { reply: output };
    } });
    f.state.draftNode.type = kind;
    if (changesOriginal) f.state.draftNode.metadata.content = '本轮准入时的原卡正文。';
    const { store } = f.current;
    const entry = await store.createSession('canvas');
    const userText = '写这张原卡并请独立审稿。';
    const record = await store.wait(entry, await store.submit(entry, {
      ...input, userText, content: userText, agentMode: 'super', nodeHandoff: kind, selectedNodeIds: ['draft'],
    }));
    assert.equal(attempted, true, 'the main assistant really attempted the fallback after review');
    assert.equal(record.goalTeam.tasks[0].reviewHistory.at(-1).approved, true);
    const writeAttempt = record.toolCalls.find(call => call.tool === 'canvas.node.update');
    assert.equal(writeAttempt?.args.expectedRevision, 2);

    if (changesOriginal) {
      assert.equal(f.state.draftNode.metadata.content, manual);
      assert.equal(f.state.revision, 2);
      assert.deepEqual(f.state.posts.map(post => post.url), [], 'neither automatic nor fallback write reached the canvas');
      assert.match(writeAttempt?.error, /原卡正文.*手动修改/u);
      assert.equal(record.goalTeam.tasks[0].deliveryRef, undefined);
    } else {
      assert.equal(f.state.draftNode.metadata.content, output);
      assert.equal(f.state.revision, 3);
      assert.deepEqual(f.state.posts.map(post => post.url), ['/ops/canvas.node.update']);
      assert.deepEqual(record.goalTeam.tasks[0].deliveryRef, { nodeId: 'draft', kind, revision: 1 });
    }
  });
}
