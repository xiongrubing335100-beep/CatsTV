import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateSuperAgentScenario, resolveSuperAgentScenarios, superAgentScenarios } from './super-agent-scenarios.mjs';

test('selects the configured scenarios and rejects unknown IDs', () => {
  assert.equal(superAgentScenarios.length, 13);
  assert.deepEqual(resolveSuperAgentScenarios('media-pipeline, short-drama-storyboard').map(scenario => scenario.id),
    ['media-pipeline', 'short-drama-storyboard']);
  assert.throws(() => resolveSuperAgentScenarios('short-drama-storyboard,typo'), /typo/);
});

test('scores verified shot constraints from the persisted bound node and separates creative review', () => {
  const [scenario] = resolveSuperAgentScenarios('short-drama-storyboard');
  const rows = [4, 5, 6].map(durationSeconds => ({ durationSeconds, plotDescription: '船靠岸', camera: '固定镜位' }));
  rows[1].dialogue = '先把钥匙放下。';
  const task = {
    id: 'storyboard', version: 1, status: 'completed', output: JSON.stringify({ rows }),
    reviewHistory: [{ version: 1, approved: true, verification: 'verified' }],
    deliveryRef: { nodeId: 'shots', kind: 'script', revision: 1 },
  };
  const end = { turnId: 'runtime-turn', goalTeam: { status: 'completed', tasks: [task] } };
  const canvasAfter = { nodes: [{ id: 'shots', type: 'script', metadata: { storyboard: { rows: structuredClone(rows) } } }] };
  const evidence = { turns: [{ id: 'draft', end, canvasAfter }] };
  const byId = result => Object.fromEntries(result.checks.map(check => [check.id, check.status]));
  assert.equal(byId(evaluateSuperAgentScenario(scenario, evidence))['draft:storyboard:structure'], 'pass');
  assert.equal(byId(evaluateSuperAgentScenario(scenario, evidence))['draft:creative-quality'], 'unavailable');
  canvasAfter.nodes[0].metadata.storyboard.rows[0].durationSeconds = 7;
  const drift = byId(evaluateSuperAgentScenario(scenario, evidence));
  assert.equal(drift['draft:storyboard:binding'], 'fail');
  assert.equal(drift['draft:storyboard:structure'], 'fail');
  delete evidence.turns[0].canvasAfter;
  assert.equal(byId(evaluateSuperAgentScenario(scenario, evidence))['draft:storyboard:structure'], 'unavailable');
});

test('a following heading cannot satisfy an empty required section', () => {
  const [scenario] = resolveSuperAgentScenarios('advertisement-script');
  const evaluate = content => {
    const node = { id: 'ad-node', type: 'markdown', metadata: { content } };
    const task = { id: 'ad', status: 'completed', version: 1, output: content,
      deliveryRef: { nodeId: node.id, kind: 'markdown', revision: 1 }, reviewHistory: [{ version: 1, approved: true }] };
    const end = { turnId: 'ad', goalTeam: { tasks: [task] } };
    const evidence = { turns: [{ id: 'draft', end, canvasAfter: { nodes: [node] } }] };
    return evaluateSuperAgentScenario(scenario, evidence).checks.find(check => check.id === 'draft:ad:structure').status;
  };
  assert.equal(evaluate('## 开场\n折线灯放在桌面。\n## 演示\n手折灯臂，再开暖白。\n## 收束\n桌上只留一本书。'), 'pass');
  assert.equal(evaluate('## 开场\n## 演示\n折线灯开暖白。\n## 收束\n桌上只留一本书。'), 'fail');
});

test('opening a pending media proposal does not give credit for a rendered output', () => {
  const [scenario] = resolveSuperAgentScenarios('media-pipeline');
  const targets = [{ kind: 'video', nodeId: 'video-a', referenceNodeIds: [], parameters: { seconds: '5' } }];
  const order = { status: 'pending', targets };
  const end = { turnId: 'media', proposals: [{ proposalId: 'proposal', order }] };
  const evidence = { turns: [{ id: 'draft', end }] };
  const statuses = () => Object.fromEntries(evaluateSuperAgentScenario(scenario, evidence).checks.map(check => [check.id, check.status]));
  assert.equal(statuses()['media:confirmation-plan'], 'pass');
  assert.equal(statuses()['media:rendered-output'], 'unavailable');
  order.status = 'submitted';
  assert.equal(statuses()['media:confirmation-plan'], 'fail');
});

test('joins manual ground truth to the exact saved text and new revision only', () => {
  const [scenario] = resolveSuperAgentScenarios('manual-edit-recheck');
  const binding = { nodeId: 'notice-node', kind: 'text', revision: 1 };
  const exactCanvas = content => ({ nodes: [{ id: 'notice-node', type: 'text', metadata: { content } }] });
  const first = { id: 'draft', end: { turnId: 'r-initial', goalTeam: { tasks: [{ id: 'notice', version: 1, deliveryRef: binding }] } } };
  const [badFormat, wrongFact, corrected] = scenario.turns.slice(1);
  const history = [];
  const reviewed = (spec, version, source, approved, overrideContent) => {
    const content = overrideContent ?? spec.manualEdit.content;
    history.push({ version, source, approved, verification: approved ? 'verified' : 'failed' });
    const previous = version === 2 ? 'r-initial' : `r-${version - 1}`;
    const end = { turnId: `r-${version}`, goalRevision: { sourceTurnId: previous, taskIds: ['notice'],
      editedNode: { nodeId: 'notice-node', taskId: 'notice' } }, goalTeam: { sourceTurnId: previous, tasks: [{ id: 'notice',
      status: approved ? 'completed' : 'failed', version, manualDraftNeedsReview: !approved,
      deliveryRef: { ...binding, revision: approved ? version : 1 }, reviewHistory: [...history], ...(approved ? { output: content } : {}),
    }] } };
    return { id: spec.id, end, canvasBefore: exactCanvas(content), canvasAfter: exactCanvas(content) };
  };
  const turns = [first, reviewed(badFormat, 2, 'rules', false), reviewed(wrongFact, 3, 'reviewer', false),
    reviewed(corrected, 4, 'reviewer', true)];
  const evaluated = evaluateSuperAgentScenario(scenario, { turns });
  assert.deepEqual(evaluated.prechecks.map(({ eligible, intercepted }) => [eligible, intercepted]), [[true, true], [true, false], [true, false]]);
  assert.deepEqual(evaluated.qa.map(({ humanVerdict, qaVerdict }) => [humanVerdict, qaVerdict]),
    [['fail', null], ['fail', 'fail'], ['pass', 'pass']]);

  turns[3].canvasBefore = exactCanvas(`${corrected.manualEdit.content}（未核对的额外文字）`);
  const mismatch = evaluateSuperAgentScenario(scenario, { turns });
  assert.deepEqual(mismatch.qa.map(({ humanVerdict, qaVerdict }) => [humanVerdict, qaVerdict]).at(-1), [null, null]);
  assert.equal(mismatch.checks.find(check => check.id === `${corrected.id}:manual-review`).status, 'fail');
});
