import test from 'node:test';
import assert from 'node:assert/strict';
import { bindGoalNode, goalNodeDirection, retryTextConfirmation, verifyGoalNodeWrite } from './goal-node-scope.mjs';

test('reconsider a confirmation about proceeding while preserving a concrete request for missing input', () => {
  const answer = text => ({ content: [{ type: 'text', text }] });
  assert.equal(retryTextConfirmation(answer('<user_action>请确认是否将审过的标语写回当前卡片？</user_action>')), true);
  assert.equal(retryTextConfirmation(answer('是否需要额外指定语气或受众？')), true);
  assert.equal(retryTextConfirmation(answer('<user_action>这张卡想写给谁？</user_action>')), false);
  assert.equal(retryTextConfirmation(answer('<user_action>我没有看到你提到的原文。请贴出你要改的那两句。</user_action>')), false);
});

test('a one-click handoff can edit its original card, reference a neighbour and quote only that card', () => {
  const scope = bindGoalNode({ agentMode: 'super', nodeHandoff: 'image', selectedNodeIds: ['image-card'] });
  verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.node.configure', { nodeId: 'image-card', kind: 'image', patch: { prompt: '港口夜雾' } });
  verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.edge.create', { fromNodeId: 'text-card', toNodeId: 'image-card' });
  verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.generation.propose', { kind: 'image', nodeIds: ['image-card'] });
  assert.throws(() => verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.generation.propose', { kind: 'image', nodeIds: ['image-card'], productionNodeIds: ['image-card', 'other'] }));
  assert.throws(() => verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.node.configure', { canvasId: 'other-canvas', nodeId: 'image-card', kind: 'image' }));
  assert.throws(() => verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.nodes.create', { nodes: [] }));
  assert.throws(() => bindGoalNode({ agentMode: 'super', nodeHandoff: 'image', selectedNodeIds: ['one', 'two'] }));
});

test('a text card handoff can write text but cannot rename, resize or propose media', () => {
  const scope = bindGoalNode({ agentMode: 'super', nodeHandoff: 'text', selectedNodeIds: ['text-card'] });
  verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.node.update', { nodeId: 'text-card', patch: { content: '雾灯亮着。' } });
  for (const patch of [{ title: '改名' }, { width: 700 }]) {
    assert.throws(() => verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.node.update', { nodeId: 'text-card', patch }));
  }
  assert.throws(() => verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.generation.propose', { kind: 'image', nodeIds: ['text-card'] }));
});

test('a media task follow-up can change the original draft without creating another order', () => {
  const scope = bindGoalNode({ agentMode: 'super' }, { media: { nodeId: 'video-card', kind: 'video' } });
  verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.node.configure', { nodeId: 'video-card', kind: 'video', patch: { prompt: '改为固定镜头' } });
  assert.throws(() => verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.node.configure', { nodeId: 'sibling', kind: 'video' }));
  assert.throws(() => verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.generation.propose', { kind: 'video', nodeIds: ['video-card'] }));
});

test('a text handoff can edit directly and uses an independent reviewer when requested', () => {
  const scope = bindGoalNode({ agentMode: 'super', nodeHandoff: 'text', selectedNodeIds: ['draft'] });
  const guidance = goalNodeDirection(scope, true);
  assert.match(guidance, /直接调用 canvas_node_update/);
  assert.match(guidance, /独立审稿[^。]*goal_team_run/);
  assert.match(guidance, /expectedRevision/);
  assert.throws(() => verifyGoalNodeWrite(scope, 'canvas-a', 'canvas.node.update', { nodeId: 'another', patch: { content: 'x' } }));
});
