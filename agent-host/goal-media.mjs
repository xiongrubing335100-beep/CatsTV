import { approvedGoalTask } from './goal-delivery.mjs';

export const GOAL_MEDIA_TOOL = 'goal_media_sync';
const nodeId = { type: 'string', minLength: 1, maxLength: 128, pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]*$' };
const workerMediaKinds = { visual: ['image', 'video'], editor: ['video'], sound: ['audio'] };
export const GOAL_MEDIA_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['kind'],
  description: '媒体交付。已有目标节点传 nodeId；本地时间线成片使用 kind=video、final=true，由交付回执关联节点。',
  properties: { kind: { type: 'string', enum: ['image', 'audio', 'video'] }, nodeId, final: { const: true } },
};

const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
export const MEDIA_ACCEPTANCE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { durationMs: integer(1, 86400000), durationToleranceMs: integer(0, 86400000),
    width: integer(1, 16384), height: integer(1, 16384), hasAudio: { type: 'boolean' },
    aspectRatio: { type: 'string', maxLength: 9, pattern: '^[1-9][0-9]{0,3}:[1-9][0-9]{0,3}$' } },
};

export function goalMediaWorkerRole(media) {
  if (media?.kind === 'video' && media.final === true) return 'editor';
  return Object.keys(workerMediaKinds).find(role => workerMediaKinds[role].includes(media?.kind));
}

export function normalizeGoalMedia(value, role, acceptance, deliveryKind) {
  if (value === undefined) {
    if (acceptance?.media) throw new Error('媒体验收须关联媒体任务');
    return undefined;
  }
  const { kind, nodeId: id, final } = value ?? {};
  if (!workerMediaKinds[role]?.includes(kind) || deliveryKind ||
    Object.keys(value).some(key => !['kind', 'nodeId', 'final'].includes(key)) ||
    (final === true ? role !== 'editor' || id !== undefined : final !== undefined ||
      typeof id !== 'string' || id.length > nodeId.maxLength || !new RegExp(nodeId.pattern).test(id))) {
    throw new Error('媒体须匹配专员角色，关联生成节点或声明本地成片');
  }
  const { durationMs, durationToleranceMs, width, height, aspectRatio, hasAudio } = acceptance?.media ?? {};
  if ((durationToleranceMs !== undefined && (durationMs === undefined || durationToleranceMs > durationMs)) ||
    (kind === 'image' && (durationMs !== undefined || hasAudio !== undefined)) ||
    (kind === 'audio' && (width !== undefined || height !== undefined || aspectRatio !== undefined))) {
    throw new Error('媒体验收字段与媒体类型或时长不符');
  }
  if (acceptance && ['timecodes', 'requiredFields', 'minChars', 'maxChars'].some(key => key in acceptance)) {
    throw new Error('文字稿验收规则不能用于媒体交付');
  }
  return final ? { kind, final } : { kind, nodeId: id };
}

const unfinished = new Set(['pending', 'running', 'reviewing', 'revising']);
const targetKey = ({ nodeId, kind }) => JSON.stringify([nodeId, kind]);
const finalKey = 'final';

export function pendingGoalProposalHandoff(active, proposals) {
  const handoff = active?.goalProposalHandoff;
  if (!handoff || handoff.epoch !== (active.intentEpoch || 0)) return [];
  const covered = new Set((proposals || []).filter(proposal => proposal.specialist).flatMap(proposal => [
    ...proposal.nodeIds.map(nodeId => targetKey({ nodeId, kind: proposal.kind })),
    ...(proposal.production?.targets || []).map(targetKey),
  ]));
  return handoff.targets.filter(target => !covered.has(targetKey(target)));
}

function mediaReview(task, target, version) {
  const quality = target.quality || { verification: 'unchecked', unchecked: [{
    id: 'media', reason: '当前缺少可核实的媒体验收结果',
  }] };
  const checks = task.acceptance?.checks || [];
  const missing = quality.unchecked || [];
  const unchecked = [...missing, ...checks.filter(({ id }) => !missing.some(item => item.id === id)).map(({ id }) => ({
    id, reason: '当前没有对实际媒体进行此项定性核实',
  }))];
  const reasons = quality.reasons || [];
  const verification = quality.verification === 'failed' ? 'failed' : unchecked.length ? 'unchecked' : quality.verification;
  const approved = verification === 'verified';
  return { version, source: 'rules', approved, reasons, unchecked,
    verification, ...(approved ? { backendVerified: true } : {}),
    feedback: [...reasons, ...unchecked.map(check => check.reason)].join('\n').slice(0, 1200) ||
      '已核对保存的媒体与已声明的客观要求。' };
}

function inputIdentity(task) {
  return { id: task.id, version: task.version, ...(task.taskId ? { taskId: task.taskId } : {}) };
}

export function finalRenderReceipt(team, receipt, turnId) {
  const final = team?.tasks.find(task => task.media?.final);
  if (!final) return;
  const inputs = final.dependsOn.map(id => team.tasks.find(task => task.id === id));
  if (!inputs.every(approvedGoalTask)) return;
  return { nodeId: receipt.nodeId, taskId: receipt.taskId, renderTurnId: turnId, inputs: inputs.map(inputIdentity) };
}

function invalidateRenderTask(task, reason) {
  const { taskId, ...rest } = task;
  return { ...rest, ...(taskId ? { version: (task.version || 0) + 1 } : {}), status: 'pending', error: reason };
}

function observedTask(task, target, parents, admissionClosed) {
  if (!target?.taskId && task.status === 'failed' && !task.taskId) return task;
  if (!target && approvedGoalTask(task) && parents.every(approvedGoalTask)) return task;
  const changed = target?.taskId && target.taskId !== task.taskId;
  const version = changed && task.taskId ? task.version + 1 : Math.max(task.version || 0, Number(Boolean(target?.taskId)));
  const next = { ...task, version, status: 'running' };
  delete next.error;
  if (target?.taskId) next.taskId = target.taskId;
  next.dependencyVersions = Object.fromEntries(parents.filter(approvedGoalTask).map(parent => [parent.id, parent.version]));
  const phase = target?.outcome?.phase;
  const failed = parents.find(parent => ['failed', 'blocked', 'cancelled'].includes(parent?.status));
  if (target?.bindingState === 'target_changed') {
    next.status = 'failed';
    next.error = '画布节点已与本次生成任务解除关联';
    if (target.quality?.verification === 'unchecked') {
      const verdict = mediaReview(task, target, version);
      const history = task.reviewHistory || [];
      if (JSON.stringify(history.at(-1)) !== JSON.stringify(verdict)) next.reviewHistory = [...history, verdict];
    }
  } else if (['failed', 'cancelled'].includes(phase)) {
    next.status = 'failed';
    next.error = target.outcome.reason || '当前媒体生成任务失败';
  } else if (failed) {
    next.status = 'blocked';
    next.error = `依赖任务「${failed.title || failed.id}」未通过验收`;
  } else if (admissionClosed && !target?.taskId) {
    next.status = 'blocked';
    next.error = '原生成单已停止推进，本目标尚未提交生成';
  } else if (target?.taskId && phase === 'ready' && (target.media || target.quality?.verification === 'unchecked') &&
    parents.every(approvedGoalTask)) {
    const verdict = mediaReview(task, target, version);
    next.status = verdict.approved ? 'completed' : verdict.verification === 'unchecked' ? 'blocked' : 'failed';
    const history = task.reviewHistory || [];
    if (JSON.stringify(history.at(-1)) !== JSON.stringify(verdict)) next.reviewHistory = [...history, verdict];
    if (!verdict.approved) next.error = verdict.feedback;
  }
  return JSON.stringify(next) === JSON.stringify(task) ? task : next;
}

export function reconcileGoalMedia(team, result, final) {
  const proposals = result?.proposals || [];
  const targets = new Map(proposals.flatMap(proposal => proposal.targets || [])
    .map(target => [targetKey(target), target]));
  const closedTargets = new Set(proposals.filter(proposal => proposal.status === 'submitted' && proposal.awaitingAdmission === false)
    .flatMap(proposal => (proposal.targets || []).map(targetKey)));
  const pendingTargets = new Set(proposals.filter(proposal => proposal.status === 'submitted' && proposal.awaitingAdmission === true)
    .flatMap(proposal => (proposal.targets || []).filter(target => !target.taskId).map(targetKey)));
  if (final) targets.set(finalKey, final);
  const byId = new Map(team.tasks.map(task => [task.id, task]));
  const updated = new Map();
  let finalRender = team.finalRender;
  function resolve(id) {
    if (updated.has(id)) return updated.get(id);
    const task = byId.get(id);
    if (!task) return task;
    const parents = (task.dependsOn || []).map(resolve);
    let next = task;
    if (task.media?.final && finalRender && (parents.some(parent => !approvedGoalTask(parent)) ||
      !finalRender.inputs.every(input => {
        const parent = parents.find(item => item?.id === input.id);
        return parent?.version === input.version && parent?.taskId === input.taskId;
      }) || finalRender.inputs.length !== parents.length)) {
      finalRender = undefined;
      next = invalidateRenderTask(task, '上游媒体已更新，成片需重新交付');
    } else if (task.media) {
      const key = task.media.final ? finalKey : targetKey(task.media);
      next = observedTask(task, targets.get(key), parents, closedTargets.has(key));
    } else if (task.status === 'pending') {
      const failed = parents.find(parent => ['failed', 'blocked', 'cancelled'].includes(parent?.status));
      if (failed) next = { ...task, status: 'blocked', error: `依赖任务「${failed.title || failed.id}」未通过验收` };
    }
    updated.set(id, next);
    return next;
  }
  const tasks = team.tasks.map(task => resolve(task.id));
  const awaitingApproval = proposals.some(proposal => proposal.status === 'pending');
  const unfinishedMedia = tasks.filter(task => task.media && unfinished.has(task.status));
  const awaitingMedia = unfinishedMedia.some(task => {
    const key = task.media.final ? finalKey : targetKey(task.media);
    return pendingTargets.has(key) || ['running', 'fetching', 'retrievable'].includes(targets.get(key)?.outcome?.phase);
  });
  const pendingAfterMedia = tasks.some(task => !task.media && task.status === 'pending' && (task.dependsOn || []).map(resolve).every(approvedGoalTask));
  const failed = tasks.some(task => ['failed', 'blocked', 'cancelled'].includes(task.status));
  const { finalRender: _oldRender, ...previous } = team;
  return { ...previous, ...(finalRender ? { finalRender } : {}), tasks,
    status: awaitingMedia || awaitingApproval || pendingAfterMedia ? 'running' : failed ? 'failed' : unfinishedMedia.length ? 'running' :
      tasks.every(approvedGoalTask) ? 'completed' : team.status,
    awaitingMedia, awaitingApproval, mediaObserved: true, pendingAfterMedia };
}

export function requireGoalRenderInputs(team) {
  const final = team?.tasks.find(task => task.media?.final);
  if (!final) return;
  const byId = new Map(team.tasks.map(task => [task.id, task]));
  if (!final.dependsOn.every(id => approvedGoalTask(byId.get(id)))) throw new Error('成片所需的媒体还没有通过验收');
}

export function createGoalMediaTool({ entry, state, update, readGoalMedia, checkGoalRender, goalRevisionSource }) {
  return { name: GOAL_MEDIA_TOOL, label: GOAL_MEDIA_TOOL, description: '同步原生成单中实际回填的媒体并运行客观验收。交付本地成片后再次调用。',
    readOnly: true, replay: 'safe', parameters: { type: 'object', additionalProperties: false, properties: {} },
    async execute(_id, _args, signal, { reportProgress }) {
      const turnId = entry.turn.turnId;
      const { active, turns } = await state(entry, { goalTurnId: turnId });
      if (active?.turnId !== turnId || active.agentMode !== 'super') throw new Error('当前回合未开启目标协作');
      const source = active.goalSourceTurnId && goalRevisionSource(turns, active.goalSourceTurnId);
      const team = active.goalTeam || source?.goalTeam;
      if (!team?.mediaSourceTurnId) throw new Error('当前目标没有媒体生产计划');
      const result = await readGoalMedia({ turnId, sourceTurnId: team.mediaSourceTurnId, canvasId: entry.canvasId, signal });
      const synced = reconcileGoalMedia({ ...team, ...(source && !active.goalTeam ? { sourceTurnId: source.turnId } : {}) }, result);
      const finalTask = synced.tasks.find(task => task.media?.final);
      const receipt = synced.finalRender;
      let current = synced;
      if (finalTask && receipt) {
        try {
          const final = await checkGoalRender({ turnId, canvasId: entry.canvasId, nodeId: receipt.nodeId, taskId: receipt.taskId,
            renderTurnId: receipt.renderTurnId, sessionId: entry.sessionId, rules: finalTask.acceptance?.media || {}, signal });
          current = reconcileGoalMedia(synced, result, final);
        } catch (error) {
          if (error.reason !== 'render_binding_changed') throw error;
          const { finalRender: _removed, ...remaining } = synced;
          current = { ...remaining, status: 'running', tasks: synced.tasks.map(task =>
            task.id === finalTask.id ? invalidateRenderTask(task, '成片节点已变化，成片需重新交付') : task) };
        }
      }
      await update(entry, doc => {
        if (doc.active?.turnId !== turnId) throw new Error('目标协作所属回合已结束');
        doc.active.goalTeam = current;
      });
      await reportProgress({ stage: 'delegating', goalTeam: current });
      return { content: [{ type: 'text', text: JSON.stringify(current) }] };
    },
  };
}
