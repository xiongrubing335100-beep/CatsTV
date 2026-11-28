import { approvedGoalTask, goalTaskBindings, verifyDelivery } from './goal-delivery.mjs';

export function storyboardPrerequisites(tasks, { mediaNodeIds, taskId }) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const requested = new Set(mediaNodeIds);
  const pending = tasks.filter(task => task.id === taskId || requested.has(task.media?.nodeId)).flatMap(task => task.dependsOn || []);
  const visited = new Set();
  const scripts = [];
  while (pending.length) {
    const id = pending.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    const task = byId.get(id);
    if (task?.deliveryKind === 'script') scripts.push(task);
    pending.push(...(task?.dependsOn || []));
  }
  return scripts;
}

export function pendingStoryboardBindings(team, taskId) {
  return storyboardPrerequisites(team.tasks, { taskId, mediaNodeIds: [] }).filter(task => approvedGoalTask(task) &&
    !goalTaskBindings(team, task).some(ref => ref.kind === 'script' && ref.revision === task.version));
}

export function requireBoundStoryboards(tasks, nodes, scope) {
  const scripts = storyboardPrerequisites(tasks, scope);
  for (const task of scripts) {
    const refs = goalTaskBindings({ tasks }, task);
    if (!approvedGoalTask(task) || !refs.some(ref => ref.kind === 'script' && ref.revision === task.version &&
      verifyDelivery(task, nodes?.find(node => node.id === ref.nodeId), 'script'))) {
      throw new Error(`分镜「${task.title}」缺少与当前画布一致的已验收稿次和节点绑定，暂不能继续媒体提案。`);
    }
  }
}
