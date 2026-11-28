import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAssistantMessageEventStream, getCurrentTools } from '@earendil-works/pi-ai';
import { createGoalTeamTool, goalRevisionSource, settleGoalTeam, validGoalRevision } from './goal-team-tool.mjs';
import { createGoalDeliveryTool } from './goal-delivery.mjs';

const tasks = [
  { id: 'story', role: 'writer', instruction: '写一句故事前提' },
  { id: 'shots', role: 'director', instruction: '把前提拆成分镜', dependsOn: ['story'] },
];
const verdict = (pass = true, reason = '符合要求', unchecked = []) => JSON.stringify({ pass, reasons: [reason], unchecked });
const textVerdict = ({ checklist, output }, decide = () => ({})) => JSON.stringify({ checks: checklist.filter(item => item.id)
  .map(({ id }) => ({ id, status: 'pass', evidence: output, ...decide(id) })) });
const accepted = request => request.kind === 'review' && !request.task.media && request.task.kind !== 'script'
  ? textVerdict(request) : verdict();

function fixture(mode, review = accepted, nodes = [], onWork) {
  const active = { agentMode: mode, turnId: 'turn', userText: '创作一段悬疑短片',
    modelRef: { provider: 'test', modelId: 'current' } };
  const doc = { active, turns: [] };
  const entry = { turn: { turnId: 'turn' }, generation: {}, log: [] };
  const calls = [], progress = [], operations = [];
  const toolNames = ['canvas_get', 'canvas_generation_propose', 'canvas_node_move', 'canvas_nodes_align', 'canvas_nodes_create'];
  const models = {
    getModel: (provider, id) => provider === 'test' && ['current', 'review-only'].includes(id) ? { id, maxTokens: 500 } : undefined,
    streamSimple: (model, context, options) => {
      const brief = JSON.parse(context.messages.find(message => message.role === 'user').content);
      const { phase: kind, taskId: id, revision: version, revisionDraft, draft: output, ...task } = brief.deliverable;
      const request = { kind, task: { ...task, id, version }, output, revision: revisionDraft,
        dependencies: brief.upstreamRefs, checklist: brief.acceptance, goal: brief.goal, context: task.context, userUpdates: task.userUpdates };
      const call = { request, model, context, options, brief, tools: getCurrentTools(context.messages) };
      calls.push({ ...call, context: structuredClone(context) });
      const content = kind === 'review' ? review(request) : onWork?.(call) ?? JSON.stringify({ output: `${id} 的交付物`, artifactRefs: [], selfCheck: [] });
      const stream = createAssistantMessageEventStream();
      const message = { role: 'assistant', model: model.id, provider: 'test', api: 'openai-completions', timestamp: Date.now(),
        stopReason: typeof content === 'string' ? 'stop' : 'toolUse', content: typeof content === 'string' ? [{ type: 'text', text: content }] : content };
      stream.push({ type: 'done', reason: message.stopReason, message });
      return stream;
    },
  };
  const tool = createGoalTeamTool({ entry, getModels: () => models, state: async () => doc, readCanvas: async () => ({ nodes }),
    specialistTools: (_actor, onReceipt) => toolNames.map(name => ({ name, description: name, parameters: { type: 'object', properties: {} },
      execute: async (callId, args) => {
        operations.push({ name, callId, args });
        if (name === 'canvas_get') onReceipt('canvas.get', { canvas: { nodes } });
        if (name === 'canvas_node_move') onReceipt('canvas.node.move', { nodeId: 'moved' });
        return { content: [{ type: 'text', text: name }] };
      } })),
    update: async (_, mutate) => mutate(doc), authorization: async (_entry, id) => assert.equal(id, entry.turn.turnId) });
  const execute = (id = '1', args = { context: '故事发生在车站', tasks }) => tool.execute(id, args, new AbortController().signal,
    { reportProgress: async event => progress.push(event) });
  return { execute, active, doc, calls, progress, entry, operations };
}

test('专员使用本轮模型和有限上下文，同轮再次调用复用真实结果', async () => {
  const f = fixture('super');
  const reply = await f.execute();
  assert.deepEqual(f.calls.map(x => [x.request.kind, x.request.task.id]), [['work', 'story'], ['review', 'story'], ['work', 'shots'], ['review', 'shots']]);
  for (const call of f.calls) {
    assert.deepEqual(call.context.messages.map(message => message.role), ['system', 'user']);
    assert.deepEqual(Object.keys(call.brief).sort(), ['acceptance', 'deliverable', 'goal', 'tools', 'upstreamRefs']);
    assert.deepEqual(call.tools.map(tool => tool.name), call.request.kind === 'review' ? [] : ['canvas_get']);
    assert.equal(call.model.id, 'current');
    assert.equal(call.options.maxTokens, 500);
    assert.equal(call.options.maxRetries, 0);
    assert.ok(call.options.signal instanceof AbortSignal);
    assert.equal(call.request.goal, f.active.userText);
    assert.equal(call.request.context, '故事发生在车站');
  }
  assert.equal(f.calls[2].request.dependencies[0].output, 'story 的交付物');
  assert.equal(f.progress.at(-1).goalTeam.status, 'completed');
  assert.equal(f.active.goalTeam.tasks[0].reviewHistory[0].sameModel, true);
  assert.deepEqual(JSON.parse(reply.content[0].text), f.active.goalTeam);
  assert.deepEqual(await f.execute(), reply);
  assert.deepEqual(await f.execute('same-plan-new-call'), reply);
  assert.equal(f.calls.length, 4);
  await f.execute('third-batch', { tasks: [{ id: 'sound', role: 'sound', instruction: '补齐声音设计', dependsOn: ['shots'] }] });
  assert.equal(f.calls.at(-2).request.dependencies[0].output, 'shots 的交付物');
  assert.deepEqual(f.calls.at(-2).tools.map(tool => tool.name), ['canvas_get']);
  assert.deepEqual(f.active.goalTeam.tasks.map(t => t.id), ['story', 'shots', 'sound']);
});

test('a scoped context-check agent and reviewer are told to keep evidence separate from the draft', async () => {
  const f = fixture('super', textVerdict);
  f.active.goalNodeScope = { nodeId: 'original', kind: 'text' };
  f.active.textHandoffContext = '原卡旧稿：天已经亮了。\n用户明确引用：灯还亮着。';
  f.active.textHandoffReferences = '用户明确引用：灯还亮着。';
  await f.execute('scope', { tasks: [{ id: 'context', title: '查前情', instruction: '从原文摘出事实', readCanvas: false,
    acceptance: { requiredFields: ['original_text'] } },
  { id: 'draft', title: '写稿', instruction: '依据核对结果写旁白', deliveryKind: 'text', readCanvas: false,
    acceptance: { requiredFields: ['plotDescription'] } }] });
  const [research, reviewer, author] = f.calls;
  assert.match(research.context.messages[0].content, /不代写后续稿件/);
  assert.match(reviewer.context.messages[0].content, /原文没有的情节/);
  assert.deepEqual(research.brief.upstreamRefs, []);
  assert.match(reviewer.brief.deliverable.context, /灯还亮着/);
  assert.doesNotMatch(reviewer.brief.deliverable.context, /天已经亮了/);
  assert.equal(author.brief.upstreamRefs[0].id, 'context');
  assert.match(research.brief.deliverable.context, /灯还亮着/);
});

test('exact extraction and sentence count gate release before the independent reviewer', async () => {
  const original = '等晚归的人。';
  const twoSentences = '雾灯照着石阶。潮声响了，归人未到。';
  const f = fixture('super', textVerdict, [{ id: 'source', type: 'text', metadata: { content: original } }], ({ request }) => {
    const output = request.task.version === 1 ? '这不是合格的稿子。' : request.task.id === 'source-check' ? original : twoSentences;
    return JSON.stringify({ output, artifactRefs: [], selfCheck: [] });
  });
  f.active.goalNodeScope = { nodeId: 'target', kind: 'text' };
  f.active.userText = '从 @[node:source] 逐字摘录一句原文，然后写一份两句的新旁白。';
  await f.execute('test-text-evidence', { tasks: [{ id: 'source-check', title: '核对前情', instruction: '摘录原文' },
    { id: 'draft', title: '写稿', instruction: '写两句新的旁白', deliveryKind: 'text' }] });
  assert.deepEqual(f.active.goalTeam.tasks.map(item => item.output), [original, twoSentences]);
  assert.deepEqual(f.active.goalTeam.tasks.map(item => item.reviewHistory.map(review => review.source)),
    [['rules', 'reviewer'], ['rules', 'reviewer']]);
  const rejection = f.progress.find(({ goalTeam }) => goalTeam.tasks[1].status === 'revising')
    .goalTeam.tasks[1].reviewHistory[0];
  assert.deepEqual(rejection, JSON.parse(JSON.stringify(rejection)));
});

test('scoped text requires separate evidence for both locations and revises a muddled first draft', async () => {
  const correct = '钥匙在窗台上，厨房里有热汤。回来了就喝一碗。';
  const muddled = '钥匙在窗台和厨房，热汤 ready 了。回来就暖和。';
  let reviewCalls = 0;
  const f = fixture('super', request => {
    if (++reviewCalls === 1) return verdict();
    return JSON.stringify({ checks: request.checklist.filter(item => item.id).map(({ id }) => ({
      id, status: 'pass', evidence: id === 'source-location-1' ? '钥匙在窗台上' :
        id === 'source-location-2' ? '厨房里有热汤' : correct,
    })) });
  }, [], ({ request }) => JSON.stringify({ output: request.task.version === 1 ? muddled : correct, artifactRefs: [], selfCheck: [] }));
  f.active.goalNodeScope = { nodeId: 'target', kind: 'text' };
  f.active.userText = '写两句给晚归家人的便条。告诉对方钥匙在窗台和厨房有热汤，语气像平常说话。请安排写作和独立审稿。';
  await f.execute('test-facts', { tasks: [{ id: 'draft', title: '写便条', instruction: '写便条', deliveryKind: 'text' }] });
  const [task] = f.active.goalTeam.tasks;
  assert.equal(task.output, correct);
  assert.deepEqual(task.reviewHistory.map(({ source, approved }) => [source, approved]), [['rules', false], ['reviewer', true]]);
  assert.equal(reviewCalls, 2);
  assert.match(task.reviewHistory[1].feedback, /钥匙在窗台上/u);
  assert.match(task.reviewHistory[1].feedback, /厨房里有热汤/u);
});

test('an overall approval or a made-up quotation does not verify a scoped draft', async () => {
  let reviewCalls = 0;
  const f = fixture('super', () => ++reviewCalls % 2 ? verdict() :
    JSON.stringify({ checks: [{ id: 'requirements', status: 'pass', evidence: '稿件从未写过的话。' }] }));
  f.active.goalNodeScope = { nodeId: 'target', kind: 'text' };
  await f.execute('test-no-evidence', { tasks: [{ id: 'draft', title: '写稿', instruction: '写一句原稿', deliveryKind: 'text' }] });
  await f.execute('test-no-evidence-replan', { reviseTaskIds: ['draft'],
    tasks: [{ id: 'another', title: '重写', instruction: '重写一句', deliveryKind: 'text' }] });
  const [task] = f.active.goalTeam.tasks;
  assert.equal(task.status, 'failed');
  assert.equal(task.version, 1);
  assert.equal(task.reviewHistory[0].verification, 'unchecked');
  assert.deepEqual(f.calls.map(({ request }) => request.kind), ['work', 'review', 'review', 'review']);
  assert.equal(f.active.goalTeam.tasks.length, 1);
});

test('review omissions are filled on the same draft using only the outstanding checklist', async () => {
  const draft = '钥匙在窗台，厨房里有热汤。回来喝一碗。';
  let reviews = 0;
  const f = fixture('super', request => {
    const { checks } = JSON.parse(textVerdict(request));
    if (++reviews === 1) return JSON.stringify({ checks: checks.slice(0, 2) });
    if (reviews === 2) return JSON.stringify({ checks: checks.slice(0, 1) });
    return JSON.stringify({ checks });
  }, [], () => JSON.stringify({ output: draft, artifactRefs: [], selfCheck: [] }));
  f.active.goalNodeScope = { nodeId: 'target', kind: 'text' };
  f.active.userText = '写两句给晚归家人的便条。告诉对方钥匙在窗台和厨房里有热汤。';
  await f.execute('test-fill-review', { tasks: [{ id: 'draft', title: '写便条', instruction: '写便条', deliveryKind: 'text' }] });
  assert.deepEqual(f.calls.map(({ request }) => [request.kind, request.task.version]), [
    ['work', 1], ['review', 1], ['review', 1], ['review', 1],
  ]);
  assert.deepEqual(f.calls.slice(1).map(({ request }) => request.checklist.map(({ id }) => id)), [
    ['requirements', 'source-location-1', 'source-location-2', 'source-sentences'],
    ['source-location-2', 'source-sentences'], ['source-sentences'],
  ]);
  assert.ok(f.calls.slice(1).every(({ request }) => request.output === draft));
  assert.ok(!f.progress.some(({ goalTeam }) => goalTeam.tasks[0].status === 'revising'));
  const [task] = f.active.goalTeam.tasks;
  assert.equal(task.output, draft);
  assert.equal(task.reviewHistory.length, 1);
  assert.match(task.reviewHistory[0].feedback, /原稿补审 2 次/u);
});

test('a real content issue found during the follow-up review goes back to the writer', async () => {
  let firstReview = true;
  const f = fixture('super', request => {
    const { checks } = JSON.parse(textVerdict(request));
    if (firstReview) {
      firstReview = false;
      return JSON.stringify({ checks: checks.filter(({ id }) => id !== 'no-time') });
    }
    if (request.task.version === 1) return JSON.stringify({ checks: [
      { id: 'no-time', status: 'fail', evidence: '六点就开门。', reason: '原稿给出了时间，用户要求省略时间。' },
    ] });
    return JSON.stringify({ checks });
  }, [], ({ request }) => JSON.stringify({ output: request.task.version === 1 ? '六点就开门。' : '门开着，早点来。', artifactRefs: [], selfCheck: [] }));
  f.active.goalNodeScope = { nodeId: 'target', kind: 'text' };
  f.active.userText = '写一句邀请，省略时间。';
  await f.execute('test-confirmed-flaw', { tasks: [{ id: 'draft', title: '写邀请', instruction: '写邀请', deliveryKind: 'text',
    acceptance: { checks: [{ id: 'no-time', instruction: '省略时间' }] } }] });
  assert.deepEqual(f.calls.map(({ request }) => [request.kind, request.task.version]), [
    ['work', 1], ['review', 1], ['review', 1], ['work', 2], ['review', 2],
  ]);
  assert.deepEqual(f.active.goalTeam.tasks[0].reviewHistory.map(({ version, verification }) => [version, verification]),
    [[1, 'failed'], [2, 'verified']]);
});

test('scoped review ignores old-card evidence and supplements the new draft in place', async () => {
  const old = '取车单在书桌抽屉。到店门口等我。';
  const draft = '我出门晨跑了，门卡在玄关的小碟子里。保温壶里有温水。';
  let reviews = 0;
  const f = fixture('super', request => {
    const { checks } = JSON.parse(textVerdict(request));
    if (++reviews === 1) checks[0] = { id: 'requirements', status: 'fail', evidence: old, reason: '写成了送修便条。' };
    return JSON.stringify({ checks });
  }, [{ id: 'target', type: 'text', metadata: { content: old } }],
  () => JSON.stringify({ output: draft, artifactRefs: [], selfCheck: [old] }));
  f.active.goalNodeScope = { nodeId: 'target', kind: 'text' };
  f.active.textHandoffContext = `原卡资料：${old}`;
  f.active.textHandoffReferences = '已连线参考：室友需要用门卡。';
  f.active.userText = '写两句晨跑便条，把审过的正文写回当前文字卡。';
  await f.execute('test-pinned-review', { context: old, tasks: [
    { id: 'draft', title: '晨跑便条', instruction: '写便条', readCanvas: true, deliveryKind: 'text' },
  ] });
  const [task] = f.active.goalTeam.tasks;
  const followUp = f.calls.filter(({ request }) => request.kind === 'review');
  assert.equal(task.output, draft);
  assert.equal(task.version, 1);
  assert.equal(f.calls.filter(({ request }) => request.kind === 'work').length, 1);
  assert.deepEqual(followUp.map(({ request }) => request.checklist.map(({ id }) => id)), [
    ['requirements', 'source-sentences'], ['requirements'],
  ]);
  for (const { brief, tools } of followUp) {
    assert.equal(brief.deliverable.draft, draft);
    assert.equal(brief.deliverable.context, f.active.textHandoffReferences);
    assert.ok(!JSON.stringify(brief).includes(old));
    assert.deepEqual(tools, []);
  }
});

test('留两句 is enforced before writing back and is independently reviewed', async () => {
  const one = '蓝伞在车后座，接送卡在书包前袋，放学后先回家。';
  const two = '蓝伞在车后座，接送卡在书包前袋。放学后先回家。';
  const f = fixture('super', textVerdict, [], ({ request }) =>
    JSON.stringify({ output: request.task.version === 1 ? one : two, artifactRefs: [], selfCheck: [] }));
  f.active.goalNodeScope = { nodeId: 'target', kind: 'text' };
  f.active.userText = '给去接孩子的家人留两句，说蓝色雨伞在车后座，接送卡在书包前袋，放学后先回家。把审过的正文写回当前文字卡。';
  await f.execute('test-leave-two', { tasks: [{ id: 'draft', title: '接孩子便条', instruction: '写便条', deliveryKind: 'text' }] });
  const [task] = f.active.goalTeam.tasks;
  assert.equal(task.output, two);
  assert.deepEqual(task.reviewHistory.map(({ version, source }) => [version, source]), [[1, 'rules'], [2, 'reviewer']]);
  const [review] = f.calls.filter(({ request }) => request.kind === 'review');
  assert.equal(review.request.output, two);
  assert.ok(review.request.checklist.some(({ id, instruction }) => id === 'source-sentences' && instruction === '正文为 2 句。'));
});

test('scoped reviews retain original scene cues and keep planner checks for individual review', async () => {
  const f = fixture('super', textVerdict);
  f.active.goalNodeScope = { nodeId: 'target', kind: 'text' };
  f.active.userText = '画面里有雾灯和潮声，归人还没出现。语气克制。把成稿写回当前文字卡。';
  await f.execute('source-cues', { tasks: [{ id: 'draft', title: '写旁白', instruction: '写旁白',
    acceptance: { maxChars: 1, checks: [{ id: 'stay-quiet', instruction: '语气克制' }, { id: 'night-tone', instruction: '用内敛的语气呈现夜景' }] } }] });
  const brief = f.calls.find(call => call.request.kind === 'review').brief;
  assert.deepEqual(brief.acceptance.map(item => item.id), ['requirements', 'source-scene-1', 'source-scene-2', 'stay-quiet', 'night-tone']);
  assert.equal(f.active.goalTeam.tasks[0].deliveryKind, 'text');
  assert.equal(f.active.goalTeam.tasks[0].status, 'completed');
});

const toolCall = (name, id = 'reused-id') => ({ type: 'toolCall', name, id, arguments: {} });

test('a planned video waits for its approved script binding and resumes once with only frozen checks', async () => {
  const f = fixture('super', undefined, [], ({ request, context }) => {
    if (request.task.id === 'board') return JSON.stringify({ rows: [{ durationSeconds: 1, plotDescription: '台灯亮起' }] });
    const attempts = context.messages.filter(message => message.role === 'toolResult').length;
    if (attempts < 2) return [{
      ...toolCall('canvas_generation_propose', `video-order-${attempts}`), arguments: {
        kind: 'video', nodeIds: ['lamp'], mediaChecks: { lamp: { hasAudio: false }, hallucinated: { width: 1 } },
      },
    }];
    return JSON.stringify({ output: '等待确认', artifactRefs: [], selfCheck: [] });
  });
  const plan = [{ id: 'board', role: 'director', instruction: '一镜台灯亮起', deliveryKind: 'script' },
    { id: 'video', title: '准备台灯亮起视频', instruction: '准备台灯视频', dependsOn: ['board'], deliveryKind: 'script',
      media: { kind: 'video', nodeId: 'lamp' }, acceptance: { media: { durationMs: 920, hasAudio: true } } }];
  const first = JSON.parse((await f.execute('plan', { tasks: plan, context: '灯罩采用暖色光。' })).content[0].text);
  assert.deepEqual(first.awaitingStoryboard, ['video']);
  assert.deepEqual(first.tasks.map(task => task.status), ['completed', 'pending']);
  assert.deepEqual(f.calls.map(call => call.request.task.id), ['board', 'board']);
  await f.execute('too-early', {});
  assert.equal(f.calls.length, 2);
  const board = f.active.goalTeam.tasks[0];
  board.deliveryRef = { kind: 'script', nodeId: 'bound-board', revision: board.version };
  await f.execute('resume', {});
  assert.equal(f.calls[2].request.dependencies[0].deliveryRef.nodeId, 'bound-board');
  assert.equal(f.calls[2].request.context, '灯罩采用暖色光。');
  assert.equal(f.active.goalTeam.awaitingStoryboard, undefined);
  assert.deepEqual(f.operations.map(op => op.args.mediaChecks), [{ lamp: { durationMs: 920, hasAudio: true } }]);
  await f.execute('once-more', {});
  assert.equal(f.operations.length, 1);
});

test('an operational goal creates a named assignment with scoped tools without choosing a profession', async () => {
  const result = JSON.stringify({ output: 'BK-108 和 BK-110 待跟进，负责人未提供。', artifactRefs: [], selfCheck: [] });
  const f = fixture('super', undefined, [], () => result);
  f.active.userText = '整理待跟进的客服工单。';
  await f.execute('support-tickets', { tasks: [{ id: 'tickets', title: '客服工单跟进整理', instruction: '整理工单并保留编号' }] });
  assert.equal(f.active.goalTeam.status, 'completed');
  assert.deepEqual(f.calls.map(call => call.request.kind), ['work', 'review']);
  assert.equal(f.calls[0].request.task.title, '客服工单跟进整理');
  assert.deepEqual(f.calls[0].tools.map(tool => tool.name), ['canvas_get']);
  assert.equal(f.active.goalTeam.tasks[0].reviewHistory[0].approved, true);
});

test('Pi executes only role tools and hands downstream only verified artifacts, without the main conversation', async () => {
  const result = refs => JSON.stringify({ output: '布置完成', artifactRefs: refs, selfCheck: ['节点位置已检查'] });
  const f = fixture('super', undefined, [], ({ context, request }) => {
    if (request.task.id === 'shots') return result([]);
    const receipts = context.messages.filter(message => message.role === 'toolResult');
    if (!receipts.length) return [toolCall('canvas_nodes_create'), toolCall('canvas_node_move', 'allowed')];
    assert.equal(receipts[0].isError, true);
    assert.equal(receipts[1].isError, false);
    return result([{ kind: 'node', id: 'made-up' }, { kind: 'node', id: 'moved' }]);
  });
  f.doc.turns.push({ userText: 'MAIN_HISTORY_ONLY' });
  await f.execute('layout', { tasks: [{ ...tasks[0], role: 'layout' }, tasks[1]] });
  assert.equal(f.active.goalTeam.status, 'completed');
  assert.deepEqual(f.operations.map(call => call.name), ['canvas_node_move']);
  assert.deepEqual(f.active.goalTeam.tasks[0].artifactRefs, [{ kind: 'node', id: 'moved' }]);
  assert.deepEqual(f.active.goalTeam.tasks[0].selfCheck, ['节点位置已检查']);
  assert.deepEqual(f.calls[0].tools.map(tool => tool.name), ['canvas_get', 'canvas_node_move', 'canvas_nodes_align']);
  assert.deepEqual(f.calls.find(call => call.request.task.id === 'shots').brief.upstreamRefs[0].artifactRefs, [{ kind: 'node', id: 'moved' }]);
  assert.ok(f.calls.every(call => !JSON.stringify(call.context).includes('MAIN_HISTORY_ONLY')));
  assert.ok(f.calls.filter(call => call.request.kind === 'review').every(call => call.tools.length === 0));
});

test('forbidden calls consume the goal tool budget before further tools can run', async () => {
  const f = fixture('super', undefined, [], () => [toolCall('canvas_nodes_create'), toolCall('canvas_node_move', 'allowed')]);
  f.entry.budget = { goal: { scope: 'goal', toolSteps: 0, maxToolSteps: 1 } };
  await f.execute('budget', { tasks: [{ ...tasks[0], role: 'layout' }] });
  assert.equal(f.entry.budget.goal.toolSteps, 1);
  assert.equal(f.entry.budget.goal.failure.reason, 'goal_tool_step_budget_exhausted');
  assert.equal(f.active.goalTeam.tasks[0].status, 'failed');
  assert.match(f.active.goalTeam.tasks[0].error, /工具步骤达到上限/);
  assert.deepEqual(f.operations, []);
});

test('独立审核可退回作者；无有效 JSON 的审核不放行下游', async () => {
  const feedback = '补上故事结尾';
  const f = fixture('super', request => textVerdict(request, () => request.task.id === 'story' && request.task.version === 1
    ? { status: 'fail', reason: feedback } : {}));
  await f.execute();
  const story = f.calls.filter(c => c.request.task.id === 'story');
  assert.deepEqual(story.map(c => c.request.kind), ['work', 'review', 'work', 'review']);
  assert.match(story[2].request.revision.feedback, /补上故事结尾.*story 的交付物/u);
  assert.deepEqual(f.active.goalTeam.tasks[0].reviewHistory.map(x => x.approved), [false, true]);
  const broken = fixture('super', () => '这稿非常好');
  await broken.execute();
  assert.equal(broken.active.goalTeam.status, 'failed');
  assert.deepEqual(broken.active.goalTeam.tasks.map(t => t.status), ['failed', 'blocked']);
  assert.deepEqual(broken.active.goalTeam.tasks[0].reviewHistory.map(review => [review.version, review.approved]), [[1, false]]);
  assert.ok(!broken.active.goalTeam.tasks[0].output);
});

test('质检接受带代码围栏或前后说明的 JSON，保留意见内的引号和花括号', async () => {
  const feedback = '第三镜满足「保留 {原文}」和 "潮铃" 的要求';
  const response = request => textVerdict(request, () => ({ evidence: feedback }));
  const f = fixture('super', query => query.task.id === 'story'
    ? '```json\n' + response(query) + '\n```' : '说明 {请看结论}。验收如下：\n' + response(query) + '\n以上。',
  [], () => JSON.stringify({ output: feedback, artifactRefs: [], selfCheck: [] }));
  await f.execute();
  assert.deepEqual(f.active.goalTeam.tasks.map(t => [t.status, t.reviewHistory[0].feedback]),
    [['completed', `通过 · 总体要求 · ${feedback}`], ['completed', `通过 · 总体要求 · ${feedback}`]]);
  assert.equal(f.calls.length, 4);
});

test('导演直接交付结构化镜头，独立质检后保留可写入画布的稿件', async () => {
  const row = { durationSeconds: 5, plotDescription: '灯亮起。', camera: '固定机位' };
  const f = fixture('super', review => {
    assert.equal(JSON.parse(review.output).rows[0].camera, '固定机位');
    return verdict();
  }, [], () => JSON.stringify({ output: { rows: [row] }, artifactRefs: [], selfCheck: [] }));
  await f.execute('structured', { tasks: [{ ...tasks[1], dependsOn: [], deliveryKind: 'script', acceptance: {
    requiredFields: ['camera'], timecodes: { totalSeconds: 5 },
  } }] });
  const [result] = f.active.goalTeam.tasks;
  assert.equal(result.status, 'completed');
  assert.deepEqual(f.calls.map(c => c.request.kind), ['work', 'review']);
  assert.equal(JSON.parse(result.output).rows[0].durationSeconds, 5);
});

test('同一种分镜格式错误连续出现时停下，同一回合重新派工也不重启该任务', async () => {
  const f = fixture('super', undefined, [], ({ request }) => JSON.stringify({
    output: request.task.id === 'shots' ? '镜一 0–5 秒，起雾。' : '潮声', artifactRefs: [], selfCheck: [],
  }));
  const shots = { ...tasks[1], deliveryKind: 'script' };
  await f.execute('broken-script', { tasks: [tasks[0], shots] });
  const shotCalls = () => f.calls.filter(c => c.request.task.id === 'shots');
  const shotTask = () => f.active.goalTeam.tasks.find(t => t.id === 'shots');
  assert.deepEqual(shotCalls().map(c => [c.request.kind, c.request.task.version]), [['work', 1], ['work', 2]]);
  assert.match(shotTask().error, /连续/);
  const feedback = shotTask().error;
  await f.execute('changed-context', { context: '再次尝试', reviseTaskIds: ['shots'],
    tasks: [{ id: 'sound', role: 'sound', instruction: '独立提供声音说明' }] });
  assert.equal(shotCalls().length, 2);
  assert.equal(shotTask().error, feedback);
  assert.equal(f.active.goalTeam.tasks.find(t => t.id === 'sound').status, 'completed');
  await f.execute('changed-upstream', { reviseTaskIds: ['story'] });
  assert.equal(f.active.goalTeam.tasks.find(t => t.id === 'story').version, 2);
  assert.equal(shotCalls().length, 2);
  assert.equal(shotTask().error, feedback);
  const next = fixture('super', undefined, [], () => JSON.stringify({
    output: { rows: [{ durationSeconds: 5, plotDescription: '港口起雾。' }] }, artifactRefs: [], selfCheck: [],
  }));
  next.doc.turns.push({ turnId: 'prior-turn', agentMode: 'super', goalTeam: f.active.goalTeam });
  await next.execute('user-revision', { previousGoalTurnId: 'prior-turn', reviseTaskIds: ['shots'] });
  assert.equal(next.active.goalTeam.tasks.find(t => t.id === 'shots').status, 'completed');
});

test('质检格式无效时复核同一稿一次，成功后才交给下游', async () => {
  let reviews = 0;
  const f = fixture('super', query => query.task.id === 'story' && ++reviews === 1
    ? '{"pass":"true"}' : textVerdict(query));
  await f.execute();
  const calls = f.calls.map(({ request }) => [request.kind, request.task.id, request.task.version]);
  assert.deepEqual(calls, [['work', 'story', 1], ['review', 'story', 1], ['review', 'story', 1], ['work', 'shots', 1], ['review', 'shots', 1]]);
  assert.equal(f.active.goalTeam.tasks[0].reviewHistory.length, 1);
});

test('两次格式错误后仍核对首稿，下游仅在第三次审稿通过后开始', async () => {
  let reviews = 0;
  const f = fixture('super', query => query.task.id === 'story' && ++reviews <= 2
    ? '生成了说明，缺少质检结论' : textVerdict(query));
  await f.execute();
  assert.deepEqual(f.active.goalTeam.tasks[0].reviewHistory.map(review => [review.version, review.approved]), [[1, true]]);
  assert.equal(f.calls.filter(({ request }) => request.kind === 'review' && request.task.id === 'story' && request.task.version === 1).length, 3);
  assert.equal(f.active.goalTeam.tasks[1].dependencyVersions.story, 1);
});

test('必验项未核实暂缓交付，可选项未核实则保留证据并交给下游', async () => {
  for (const required of [true, false]) {
    const unchecked = [{ id: 'reference', reason: '未提供参考素材' }];
    const f = fixture('super', query => textVerdict(query, id => id === 'reference'
      ? { status: 'unchecked', evidence: unchecked[0].reason } : {}));
    f.entry.reviewerModelRef = { provider: 'test', modelId: 'review-only' };
    const check = { id: 'reference', instruction: '与参考素材核对', required };
    await f.execute('checklist', { tasks: [{ ...tasks[0], acceptance: { checks: [check] } }, tasks[1]] });
    const [story, shots] = f.active.goalTeam.tasks;
    assert.equal(story.status, required ? 'failed' : 'completed');
    assert.equal(shots.status, required ? 'blocked' : 'completed');
    assert.equal(story.reviewHistory.length, 1);
    assert.equal(story.reviewHistory[0].verification, 'unchecked');
    assert.deepEqual(story.reviewHistory[0].unchecked, unchecked);
    assert.equal(story.reviewHistory[0].approved, !required);
    assert.ok(f.calls[1].request.checklist[0].required);
    assert.deepEqual(f.calls[1].request.checklist[1], check);
    const storyCalls = f.calls.filter(({ request }) => request.task.id === 'story');
    assert.deepEqual(storyCalls.map(call => call.model.id), ['current', 'review-only', 'review-only', 'review-only']);
    assert.deepEqual(f.calls.slice(storyCalls.length).map(call => call.model.id), required ? [] : ['current', 'review-only']);
  }
});

test('配置的质检模型不可用时保留未核实状态，仍先执行确定规则', async () => {
  const f = fixture('super');
  f.entry.reviewerModelRef = { provider: 'test', modelId: 'missing' };
  await f.execute('review-unavailable', { tasks: [tasks[0], { ...tasks[1], id: 'empty', dependsOn: [], acceptance: { minChars: 50 } }] });
  const [story, invalid] = f.active.goalTeam.tasks;
  assert.match(story.error, /质检模型不可用/);
  assert.equal(story.reviewHistory.at(-1).verification, 'unchecked');
  assert.equal(invalid.reviewHistory.at(-1).source, 'rules');
  assert.ok(f.calls.every(call => call.request.kind === 'work'));
});

test('历史返工沿用原目标并更新下游，普通新目标独立', async () => {
  const source = fixture('super'); await source.execute();
  const original = structuredClone(source.active);
  const next = fixture('super');
  next.doc.turns.push(original);
  next.active.goalRevision = { sourceTurnId: original.turnId, taskIds: ['story'] };
  next.active.userText = '把结局改为重逢';
  assert.ok(validGoalRevision(next.active.goalRevision, next.doc.turns));
  assert.equal(validGoalRevision({ sourceTurnId: 'other', taskIds: ['story'] }, next.doc.turns), false);
  await next.execute('revision', { tasks: [] });
  assert.equal(next.active.goalTeam.goal, original.userText);
  assert.deepEqual(next.active.goalTeam.tasks.map(t => t.version), [2, 2]);
  assert.ok(next.calls.every(c => c.request.userUpdates.includes(next.active.userText)));
  assert.deepEqual(original.goalTeam.tasks.map(t => t.version), [1, 1]);
  const fresh = fixture('super'); fresh.doc.turns.push(original);
  await fresh.execute('independent', { tasks: [tasks[0]] });
  assert.deepEqual(fresh.active.goalTeam.tasks.map(t => t.version), [1]);
  assert.equal(fresh.active.goalTeam.sourceTurnId, undefined);
});

test('普通回合拒绝派工，中断后只交付成功结果', async () => {
  const f = fixture(undefined);
  await assert.rejects(f.execute, /未开启目标协作/);
  assert.equal(f.calls.length, 0);
  const team = { goal: '短片', status: 'running', tasks: [
    { id: 'a', status: 'completed', output: '已写完' }, { id: 'b', status: 'running' }, { id: 'c', status: 'pending' },
  ] };
  assert.deepEqual(settleGoalTeam(team).tasks.map(t => t.status), ['completed', 'failed', 'blocked']);
  assert.deepEqual(settleGoalTeam(team, true).tasks.map(t => t.status), ['completed', 'cancelled', 'cancelled']);
  f.active.agentMode = 'super';
  f.active.goalTeam = team;
  assert.equal(JSON.parse((await f.execute()).content[0].text).status, 'failed');
  assert.equal(f.calls.length, 0);
});

test('从旧卡返工只接续同一目标最新进度，保留后续新增任务', async () => {
  const start = fixture('super'); await start.execute();
  const first = { ...structuredClone(start.active), turnId: 't1' };
  const extended = fixture('super'); extended.doc.turns.push(first);
  await extended.execute('extend', { previousGoalTurnId: 't1', tasks: [{ id: 'look', role: 'visual', instruction: '独立色彩设计' }] });
  const second = { ...structuredClone(extended.active), turnId: 't2' };
  const unrelated = { ...structuredClone(first), turnId: 'other' };
  const next = fixture('super'); next.doc.turns.push(first, second, unrelated);
  next.active.goalRevision = { sourceTurnId: 't1', taskIds: ['story'] };
  await next.execute('rewrite', {});
  assert.equal(goalRevisionSource(next.doc.turns, 't1').turnId, 't2');
  assert.equal(next.active.goalTeam.sourceTurnId, 't2');
  assert.deepEqual(next.active.goalTeam.tasks.map(t => [t.id, t.version]), [['story', 2], ['shots', 2], ['look', 1]]);
});

test('自动续跑沿用已绑定的目标，即使有另一个更新的目标', async () => {
  const original = fixture('super'); await original.execute();
  const source = { ...structuredClone(original.active), turnId: 'origin' };
  const other = { ...structuredClone(source), turnId: 'other' };
  other.goalTeam.goal = '另一个目标';
  const resumed = fixture('super');
  resumed.doc.turns.push(source, other);
  resumed.active.continuationId = 'receipt';
  resumed.active.goalSourceTurnId = source.turnId;
  resumed.active.userText = '【自动继续】';
  const reply = await resumed.execute('resume', { previousGoalTurnId: 'latest' });
  assert.equal(JSON.parse(reply.content[0].text).goal, source.goalTeam.goal);
  assert.equal(resumed.calls.length, 0);
});

test('已绑定的手工稿由宿主读取并直接自检，随机节点不能替换交付物', async () => {
  const start = fixture('super'); await start.execute();
  const first = { ...structuredClone(start.active), turnId: 't1' };
  first.goalTeam.tasks[0].deliveryRef = { nodeId: 'node-a', kind: 'text', revision: 1 };
  const savedText = '  用户在画布上保存的实际文本\n';
  const next = fixture('super', undefined, [{ id: 'node-a', type: 'text', metadata: { content: savedText } }]);
  next.doc.turns.push(first);
  const revision = { sourceTurnId: 't1', taskIds: ['story'], editedNode: { taskId: 'story', nodeId: 'node-a' } };
  assert.ok(validGoalRevision(revision, next.doc.turns));
  assert.equal(validGoalRevision({ ...revision, editedNode: { ...revision.editedNode, nodeId: 'other' } }, next.doc.turns), false);
  assert.equal(validGoalRevision(revision, [first, { turnId: 'ordinary', change: { updatedNodeIds: ['node-a'] } }]), false);
  next.active.goalRevision = revision;
  await next.execute('edit', {});
  assert.equal(next.calls[0].request.kind, 'review');
  assert.equal(next.calls[0].request.output, savedText);
  assert.equal(next.calls[1].request.dependencies[0].output, next.calls[0].request.output);
  assert.deepEqual(next.active.goalTeam.tasks[0].deliveryRef, { nodeId: 'node-a', kind: 'text', revision: 2 });
});

for (const [scenario, review] of [
  ['质检退回', request => textVerdict(request, () => ({ status: 'fail', reason: '补上结尾' }))],
  ['质检请求中断', () => { throw new Error('scripted interruption'); }],
]) {
  test(`手工稿${scenario}后停在本轮，用户再次保存后可复检同一个节点`, async () => {
    const start = fixture('super'); await start.execute();
    const first = { ...structuredClone(start.active), turnId: 't1' };
    first.goalTeam.nodeBindings = [{ taskId: 'story', nodeId: 'node-a', version: 1 }];
    const edit = { taskId: 'story', nodeId: 'node-a' };
    const next = fixture('super', review,
      [{ id: edit.nodeId, type: 'text', metadata: { content: '第一次手改' } }]);
    next.doc.turns.push(first);
    next.active.goalRevision = { sourceTurnId: first.turnId, taskIds: [edit.taskId], editedNode: edit };
    const rejected = await next.execute('reject', {});
    assert.deepEqual(await next.execute('auto-rewrite', { reviseTaskIds: [edit.taskId] }), rejected);
    assert.deepEqual(next.calls.map(({ request }) => request.kind), ['review']);

    const failed = { ...structuredClone(next.active), turnId: 't2' };
    assert.equal(failed.goalTeam.nodeBindings[0].version, 1);
    const retry = fixture('super', undefined, [{ id: edit.nodeId, type: 'text', metadata: { content: '修正结尾后保存' } }]);
    retry.doc.turns.push(first, failed);
    retry.active.goalRevision = { sourceTurnId: failed.turnId, taskIds: [edit.taskId], editedNode: edit };
    assert.equal(validGoalRevision(retry.active.goalRevision, retry.doc.turns), true);
    await retry.execute('explicit-edit', {});
    assert.equal(retry.calls[0].request.output, '修正结尾后保存');
    assert.equal(retry.active.goalTeam.tasks[0].status, 'completed');
    assert.equal(retry.active.goalTeam.tasks[0].version, 3);
  });
}

test('manual re-review keeps the earlier receipt until the saved draft passes and uses the original acceptance plan', async () => {
  const start = fixture('super');
  await start.execute('begin', { tasks: [{ ...tasks[0], acceptance: { minChars: 6 } }, tasks[1],
    { id: 'look', role: 'visual', instruction: '独立的色彩卡' }] });
  const first = { ...structuredClone(start.active), turnId: 't1' };
  first.goalTeam.tasks[0].deliveryRef = { nodeId: 'node-a', kind: 'text', revision: 1 };
  const edit = { taskId: 'story', nodeId: 'node-a' };
  const node = { id: edit.nodeId, type: 'text', metadata: { content: '短稿' } };
  const next = fixture('super', undefined, [node]);
  next.doc.turns.push(first);
  next.active.goalRevision = { sourceTurnId: first.turnId, taskIds: [edit.taskId], editedNode: edit };
  await next.execute('edit', { tasks: [{ ...tasks[0], acceptance: {} }], reviseTaskIds: ['look'] });
  const [failed, blocked, look] = next.active.goalTeam.tasks;
  assert.deepEqual(next.calls, []);
  assert.equal(failed.deliveryRef.revision, 1);
  assert.equal(failed.reviewHistory.at(-1).source, 'rules');
  assert.equal(blocked.status, 'blocked');
  assert.deepEqual(look, first.goalTeam.tasks[2]);
});

test('an edit made during review defers binding and downstream model calls until the newest saved draft is read', async () => {
  const start = fixture('super'); await start.execute();
  const first = { ...structuredClone(start.active), turnId: 't1' };
  first.goalTeam.tasks[0].deliveryRef = { nodeId: 'node-a', kind: 'text', revision: 1 };
  const edit = { taskId: 'story', nodeId: 'node-a' };
  const node = { id: edit.nodeId, type: 'text', metadata: { content: '第一次保存' } };
  const next = fixture('super', request => {
    node.metadata.content = '第二次保存';
    return textVerdict(request);
  }, [node]);
  next.doc.turns.push(first);
  next.active.goalRevision = { sourceTurnId: first.turnId, taskIds: [edit.taskId], editedNode: edit };
  await next.execute('edit', {});
  const failed = { ...structuredClone(next.active), turnId: 't2' };
  assert.equal(failed.goalTeam.tasks[0].reviewHistory.at(-1).verification, 'unchecked');
  assert.equal(failed.goalTeam.tasks[0].deliveryRef.revision, 1);
  assert.deepEqual(next.calls.map(({ request }) => request.kind), ['review']);
  const retry = fixture('super', undefined, [node]);
  retry.doc.turns.push(first, failed);
  retry.active.goalRevision = { ...next.active.goalRevision, sourceTurnId: failed.turnId };
  await retry.execute('retry', {});
  assert.equal(retry.active.goalTeam.tasks[0].deliveryRef.revision, 3);
  assert.equal(retry.active.goalTeam.tasks[0].output, '第二次保存');
});

test('undo restores the earlier goal binding as the active source for a hand edit', async () => {
  const start = fixture('super'); await start.execute();
  const first = { ...structuredClone(start.active), turnId: 't1' };
  first.goalTeam.tasks[0].deliveryRef = { nodeId: 'node-a', kind: 'text', revision: 1 };
  const newer = { ...structuredClone(first), turnId: 't2', undone: true, change: { updatedNodeIds: ['node-a'] } };
  newer.goalTeam.sourceTurnId = 't1';
  newer.goalTeam.tasks[0].version = 2;
  newer.goalTeam.tasks[0].deliveryRef.revision = 2;
  const edit = { taskId: 'story', nodeId: 'node-a' };
  const revision = { sourceTurnId: 't1', taskIds: [edit.taskId], editedNode: edit };
  const node = { id: edit.nodeId, type: 'text', metadata: { content: '在恢复的节点上手工修改' } };
  const next = fixture('super', undefined, [node]);
  next.doc.turns.push(first, newer);
  assert.equal(goalRevisionSource(next.doc.turns, 'latest')?.turnId, 't1');
  assert.equal(validGoalRevision(revision, next.doc.turns), true);
  next.active.goalRevision = revision;
  await next.execute('edit-restored', {});
  assert.equal(next.active.goalTeam.tasks[0].output, node.metadata.content);
  assert.equal(next.active.goalTeam.sourceTurnId, 't1');
});

test('a descendant of an undone source cannot be selected or used for a hand edit', async () => {
  const f = fixture('super'); await f.execute();
  const root = { ...structuredClone(f.active), turnId: 'discarded-source', undone: true };
  const child = { ...structuredClone(f.active), turnId: 'child' };
  child.goalTeam.sourceTurnId = root.turnId;
  child.goalTeam.tasks[0].deliveryRef = { nodeId: 'stale', kind: 'text', revision: 1 };
  const separate = { ...structuredClone(f.active), turnId: 'independent' };
  const turns = [separate, root, child];
  assert.equal(goalRevisionSource(turns, 'latest')?.turnId, separate.turnId);
  assert.equal(goalRevisionSource(turns, child.turnId), undefined);
  assert.equal(validGoalRevision({ sourceTurnId: child.turnId, taskIds: ['story'],
    editedNode: { taskId: 'story', nodeId: 'stale' } }, turns), false);
});

test('an explicit retry in a new turn keeps the successful independent delivery', async () => {
  const output = text => JSON.stringify({ output: text, artifactRefs: [], selfCheck: [] });
  const first = fixture('super', undefined, [], ({ request }) =>
    request.task.id === 'retry-me' ? 'invalid worker reply' : output('保留的交付'));
  await first.execute('first-batch', { tasks: [
    { id: 'retry-me', role: 'generalist', instruction: '读取故障日志后整理结论' },
    { id: 'keep', role: 'generalist', instruction: '保留独立审核完成的文本' },
  ] });
  const source = { ...structuredClone(first.active), turnId: 'original' };
  const saved = source.goalTeam.tasks.find(task => task.id === 'keep');
  assert.equal(source.goalTeam.tasks.find(task => task.id === 'retry-me').status, 'failed');
  const retry = fixture('super', undefined, [], () => output('续做已修复'));
  retry.doc.turns.push(source);
  retry.active.goalRevision = { sourceTurnId: 'original', taskIds: ['retry-me'] };
  await retry.execute('retry', {});
  await retry.execute('retry', {});
  assert.deepEqual(retry.calls.map(call => call.request.task.id), ['retry-me', 'retry-me']);
  assert.equal(retry.active.goalTeam.status, 'completed');
  assert.deepEqual(retry.active.goalTeam.tasks.find(task => task.id === 'keep'), saved);
});

test('binding a preexisting node creates a new review source without rewriting the node', async () => {
  const f = fixture('super'); await f.execute();
  const task = f.active.goalTeam.tasks[0];
  const node = { id: 'existing', type: 'text', metadata: { content: task.output } };
  const tool = createGoalDeliveryTool({ entry: f.entry, state: async () => f.doc, readCanvas: async () => ({ nodes: [node] }),
    update: async (_, mutate) => mutate(f.doc), authorization: async () => {} });
  await tool.execute('binding', { deliveries: [{ taskId: task.id, nodeId: node.id, kind: 'text', revision: task.version }] }, undefined,
    { reportProgress: async () => {} });
  const turn = { ...f.active, toolCalls: f.entry.log };
  const turns = [{ turnId: 'normal', change: { createdNodeIds: [node.id] } }, turn];
  assert.equal(validGoalRevision({ sourceTurnId: turn.turnId, taskIds: [task.id], editedNode: { taskId: task.id, nodeId: node.id } }, turns), true);
});

test('a task conversation reuses its own instructions without forwarding them to other specialists', async () => {
  const sound = { id: 'sound', role: 'sound', instruction: '整理声音设计' };
  const start = fixture('super');
  await start.execute('goal', { tasks: [...tasks, sound] });
  const original = structuredClone(start.active);

  const first = fixture('super');
  first.entry.turn.turnId = first.active.turnId = 'story-followup';
  first.doc.turns.push(original);
  first.active.goalRevision = { scope: 'task', sourceTurnId: original.turnId, taskIds: ['story'] };
  first.active.userText = '故事专员的追问';
  await first.execute('scoped', { tasks: [{ id: 'extra', role: 'writer', instruction: '意外增加任务' }],
    reviseTaskIds: ['story', 'sound'], context: '未选中专员不应读取这段指令' });
  assert.deepEqual(first.active.goalTeam.tasks.map(task => [task.id, task.version]), [['story', 2], ['shots', 2], ['sound', 1]]);
  assert.ok(first.calls.filter(c => c.request.task.id === 'story').every(c => c.request.userUpdates.includes(first.active.userText)));
  assert.ok(first.calls.filter(c => c.request.task.id === 'shots').every(c => !c.request.userUpdates?.includes(first.active.userText) && !c.request.context));

  const second = fixture('super');
  second.entry.turn.turnId = second.active.turnId = 'sound-followup';
  second.doc.turns.push(original, structuredClone(first.active));
  second.active.goalRevision = { scope: 'task', sourceTurnId: original.turnId, taskIds: ['sound'] };
  second.active.userText = '声音专员的追问';
  await second.execute('sound-scope', {});
  assert.ok(second.calls.every(c => c.request.task.id === 'sound' &&
    c.request.userUpdates.includes(second.active.userText) && !c.request.userUpdates.includes(first.active.userText)));

  const third = fixture('super');
  third.entry.turn.turnId = third.active.turnId = 'story-again';
  third.doc.turns.push(original, structuredClone(first.active), structuredClone(second.active));
  third.active.goalRevision = { scope: 'task', sourceTurnId: original.turnId, taskIds: ['story'] };
  third.active.userText = '继续故事任务';
  await third.execute('repeat-scope', {});
  assert.ok(third.calls.filter(c => c.request.task.id === 'story').every(c => c.request.userUpdates.includes(first.active.userText) &&
    c.request.userUpdates.includes(third.active.userText) && !c.request.userUpdates.includes(second.active.userText)));
});

for (const kind of ['text', 'markdown', undefined]) {
  test(`main chat ${kind ?? 'untyped text'} supplements malformed reviews on the same draft`, async () => {
    let reviewCount = 0;
    const f = fixture('super', request => {
      if (++reviewCount === 1) return '审稿输出格式不对';
      if (reviewCount === 2) return '{"checks":false}';
      return JSON.stringify({ checks: request.checklist.map(({ id }) => ({ id, status: 'pass', evidence: '旧卡上才有这句话。' })) });
    });
    await f.execute('main-text-review', { tasks: [{ id: 'copy', instruction: '写一条公告', readCanvas: true, deliveryKind: kind }] });
    await f.execute('retry-unverified-draft', { reviseTaskIds: ['copy'] });
    const work = f.calls.filter(({ request }) => request.kind === 'work');
    const reviews = f.calls.filter(({ request }) => request.kind === 'review');
    assert.deepEqual(work.map(({ request }) => request.task.version), [1]);
    assert.deepEqual(reviews.map(({ request, tools }) => [request.task.version, request.output, tools.map(tool => tool.name)]),
      Array.from({ length: 3 }, () => [1, 'copy 的交付物', []]));
    const [task] = f.active.goalTeam.tasks;
    assert.equal(task.status, 'failed');
    assert.equal(task.version, 1);
    assert.equal(task.reviewHistory.at(-1).verification, 'unchecked');
  });
}

test('scoped text review retains a paraphrased coordinator check', async () => {
  const f = fixture('super', textVerdict);
  f.active.goalNodeScope = { nodeId: 'original', kind: 'text' };
  f.active.userText = '写一句公告，让读者知道活动在周六早上。';
  const check = { id: 'source-sentences', instruction: '明确写出周六上午举办活动。', required: true };
  await f.execute('paraphrased-check', { tasks: [{ id: 'copy', instruction: '写活动公告', deliveryKind: 'text', acceptance: { checks: [check] } }] });
  const reviewer = f.calls.find(({ request }) => request.kind === 'review');
  assert.ok(reviewer.request.checklist.some(item => item.id === check.id && item.instruction === check.instruction && item.required));
  assert.equal(new Set(reviewer.request.checklist.map(item => item.id)).size, 3);
});

test('an optional text finding is kept without returning the accepted draft to the writer', async () => {
  const f = fixture('super', ({ checklist, output }) => JSON.stringify({ checks: checklist.filter(item => item.id)
    .map(({ id }) => ({ id, status: id === 'rhyme' ? 'fail' : 'pass', evidence: output,
      ...(id === 'rhyme' ? { reason: '该句无韵脚。' } : {}) })) }));
  f.active.goalNodeScope = { nodeId: 'original', kind: 'text' };
  const check = { id: 'rhyme', instruction: '有余力时押韵', required: false };
  f.active.userText = `写成一句。${check.instruction}。`;
  await f.execute('optional-check', { tasks: [{ id: 'copy', instruction: '写活动公告', deliveryKind: 'text', acceptance: { checks: [check] } }] });
  const [task] = f.active.goalTeam.tasks;
  assert.equal(task.status, 'completed');
  assert.equal(task.version, 1);
  assert.equal(task.reviewHistory.at(-1).approved, true);
  assert.doesNotMatch(task.reviewHistory.at(-1).feedback, /退回/u);
  assert.match(task.reviewHistory.at(-1).feedback, /可选未满足.*该句无韵脚/u);
});

test('a request to omit a quoted phrase does not turn the phrase into a mandatory inclusion', async () => {
  const f = fixture('super');
  f.active.goalNodeScope = { nodeId: 'original', kind: 'text' };
  f.active.userText = '写一句公告，不要包含「永远免费」。';
  await f.execute('omit-quoted-phrase', { tasks: [{ id: 'copy', instruction: '写一句公告', deliveryKind: 'text' }] });
  const [draft] = f.active.goalTeam.tasks;
  assert.equal(draft.status, 'completed');
  assert.equal(draft.version, 1);
  assert.ok(f.calls.find(({ request }) => request.kind === 'review').request.checklist.every(({ id }) => id !== 'source-phrase'));
});
