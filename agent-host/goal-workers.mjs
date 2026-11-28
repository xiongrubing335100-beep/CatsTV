import { approvedGoalTask as approved, completeGoalScriptRows, GOAL_DELIVERY_KINDS, parseScriptGoalDraft, SCRIPT_GOAL_FIELDS } from './goal-delivery.mjs';
import { checkGoalDraft, normalizeGoalAcceptance } from './goal-rule-checks.mjs';
import { goalMediaWorkerRole, normalizeGoalMedia } from './goal-media.mjs';
import { pendingStoryboardBindings } from './goal-storyboard.mjs';

const readCanvas = Object.freeze(['canvas_get']);
const requestGeneration = Object.freeze([...readCanvas, 'canvas_generation_propose']);

export const GOAL_WORKER_ROLES = Object.freeze({
  generalist: { label: '通用专员', tools: readCanvas },
  writer: { label: '编剧', tools: readCanvas },
  director: { label: '导演', tools: readCanvas },
  visual: { label: '视觉设计', tools: requestGeneration },
  editor: { label: '剪辑', tools: requestGeneration },
  sound: { label: '声音设计', tools: requestGeneration },
  reviewer: { label: '审片', tools: readCanvas },
  layout: { label: '排版', tools: Object.freeze([...readCanvas, 'canvas_node_move', 'canvas_nodes_align']) },
});

export const GOAL_TEAM_LIMITS = Object.freeze({
  minTasks: 1, maxTasks: 8, maxTotalTasks: 12, maxConcurrency: 2, goalChars: 16000, titleChars: 80,
  instructionChars: 1200, outputChars: 20000, feedbackChars: 1200, maxOutputTokens: 4000, maxAttempts: 3,
});

export function resolveGoalTeamLimits(overrides = {}) {
  const limits = { ...GOAL_TEAM_LIMITS };
  for (const key of ['maxTasks', 'maxTotalTasks', 'maxConcurrency', 'maxAttempts', 'maxOutputTokens']) {
    const value = Number(overrides[key]);
    if (Number.isSafeInteger(value) && value > 0) limits[key] = value;
  }
  limits.maxTasks = Math.min(limits.maxTasks, limits.maxTotalTasks);
  limits.outputChars = limits.maxOutputTokens * 5;
  return limits;
}

const failPlan = message => Object.assign(new Error(message), { reason: 'invalid_goal_team' });
const safeWorkerFailure = Symbol('safeWorkerFailure');

// Only the host's sanitized, user-facing reasons may appear in a durable progress snapshot.
export function goalWorkerError(message) {
  return Object.assign(new Error(message.slice(0, 200)), { [safeWorkerFailure]: true });
}

function requiredText(value, maxLength, name) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > maxLength) throw failPlan(`${name}须为 1 至 ${maxLength} 个字符`);
  return text;
}

const terminalStates = new Set(['completed', 'failed', 'blocked', 'cancelled']);

function normalizeTask(item, maxTotalTasks, prior) {
  if (typeof item?.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(item.id)) {
    throw failPlan('任务 ID 最长 64 位，以字母或数字开头，可含下划线或短横线');
  }
  const { id, dependsOn = [] } = item;
  const mediaSpec = item.media ?? prior?.media;
  const role = item.role === undefined ? (prior?.role ?? goalMediaWorkerRole(mediaSpec) ?? 'generalist') : item.role;
  if (typeof role !== 'string' || !Object.hasOwn(GOAL_WORKER_ROLES, role)) throw failPlan(`任务 ${id} 的专员角色无效`);
  if (!Array.isArray(dependsOn) || dependsOn.length >= maxTotalTasks || new Set(dependsOn).size !== dependsOn.length) {
    throw failPlan(`任务 ${id} 的依赖须为无重复的任务 ID 列表`);
  }
  const priorKind = prior?.deliveryKind ?? prior?.deliveryRef?.kind;
  const deliveryKind = mediaSpec && !priorKind && GOAL_DELIVERY_KINDS.includes(item.deliveryKind) ? undefined : item.deliveryKind ?? priorKind;
  const readCanvas = item.readCanvas ?? prior?.readCanvas;
  if (readCanvas !== undefined && typeof readCanvas !== 'boolean') throw failPlan(`任务 ${id} 的 readCanvas 必须是布尔值`);
  if ((deliveryKind !== undefined && !GOAL_DELIVERY_KINDS.includes(deliveryKind)) ||
    (prior?.deliveryRef && prior.deliveryRef.kind !== deliveryKind)) throw failPlan(`任务 ${id} 的交付类型无效`);
  let acceptance, media;
  try {
    acceptance = normalizeGoalAcceptance(item.acceptance === undefined ? prior?.acceptance : item.acceptance);
    media = normalizeGoalMedia(mediaSpec, role, acceptance, deliveryKind);
  } catch (error) { throw failPlan(`任务 ${id} 的交付要求无效：${error.message}`); }
  const instruction = requiredText(item.instruction, GOAL_TEAM_LIMITS.instructionChars, '任务说明');
  const defaultTitle = item.role === undefined ? instruction.split('\n', 1)[0].slice(0, GOAL_TEAM_LIMITS.titleChars) : GOAL_WORKER_ROLES[role].label;
  const title = item.title === undefined ? (prior?.title ?? defaultTitle) : requiredText(item.title, GOAL_TEAM_LIMITS.titleChars, '任务标题');
  return {
    id, role, title, instruction, dependsOn: [...dependsOn],
    ...(deliveryKind ? { deliveryKind } : {}), ...(acceptance ? { acceptance } : {}),
    ...(media ? { media } : {}),
    ...(readCanvas === undefined ? {} : { readCanvas }),
    ...(prior?.deliveryRef ? { deliveryRef: structuredClone(prior.deliveryRef) } : {}),
  };
}

function dependencyOrder(byId) {
  const ordered = [], visiting = new Set(), visited = new Set();
  function visit(task) {
    if (visited.has(task.id)) return;
    if (visiting.has(task.id)) throw failPlan('协作计划中有循环依赖');
    visiting.add(task.id);
    for (const id of task.dependsOn) {
      const parent = byId.get(id);
      if (!parent) throw failPlan(`任务 ${task.id} 引用了不存在的依赖`);
      visit(parent);
    }
    visiting.delete(task.id);
    visited.add(task.id);
    ordered.push(task);
  }
  byId.forEach(visit);
  return ordered;
}

const hasOutput = task => typeof task?.output === 'string' && task.output.trim();

function preparePlan(input = [], previousTasks = [], reviseTaskIds = [], { maxTasks, maxTotalTasks }, { resumePending, resumeStoryboard, stoppedDrafts } = {}) {
  if (!Array.isArray(input) || !Array.isArray(reviseTaskIds) || !Array.isArray(previousTasks)
      || input.length > maxTasks || reviseTaskIds.length > maxTasks) {
    throw failPlan(`每批最多指定 ${maxTasks} 项任务，每个目标最多 ${maxTotalTasks} 项`);
  }
  // A reduced limit can restrict expansion without making saved work unusable.
  const goalCapacity = Math.max(maxTotalTasks, previousTasks.length);
  const history = new Map(previousTasks.map(task => [task.id, task]));
  const byId = new Map();
  for (const task of previousTasks) {
    if (byId.has(task.id) || (!terminalStates.has(task.status) && !task.media && !((resumePending || resumeStoryboard) && task.status === 'pending'))) {
      throw failPlan('上一批分工尚未结算或任务 ID 重复');
    }
    byId.set(task.id, { ...structuredClone(task), ...normalizeTask(task, goalCapacity) });
  }
  const requested = new Set();
  for (const item of input) {
    const task = normalizeTask(item, goalCapacity, history.get(item?.id));
    if (history.get(task.id)?.media) throw failPlan('已有媒体任务须通过原生成单查询或定向重试');
    if (requested.has(task.id)) throw failPlan(`分工中存在重复的任务 ID：${task.id}`);
    byId.set(task.id, task);
    requested.add(task.id);
  }
  for (const id of reviseTaskIds) {
    if (!history.has(id)) throw failPlan('指定返工的任务不存在');
    if (history.get(id)?.media) throw failPlan('已有媒体任务须通过原生成单查询或定向重试');
    requested.add(id);
  }
  if ((!requested.size && !resumePending && !resumeStoryboard) || requested.size > maxTasks || byId.size > goalCapacity) {
    throw failPlan(`每批须指定 1 至 ${maxTasks} 项任务，每个目标最多 ${maxTotalTasks} 项`);
  }
  const ordered = dependencyOrder(byId);
  const mediaKeys = ordered.filter(task => task.media).map(task => task.media.final ? '' : task.media.nodeId);
  if (new Set(mediaKeys).size !== mediaKeys.length) throw failPlan('每个媒体节点和本地成片只能关联一个任务');
  const reasons = new Map([...requested].map(id => [id, history.has(id) ? 'requested' : 'new']));
  // Replacing a task invalidates its downstream branch. An old, unaudited
  // predecessor must go through a real review before any new handoff.
  let size;
  do {
    size = reasons.size;
    for (const task of ordered) {
      if (!task.media && !stoppedDrafts?.has(task.id) && !reasons.has(task.id) && task.dependsOn.some(id => reasons.has(id))) {
        reasons.set(task.id, 'dependency_changed');
      }
    }
    for (const id of reasons.keys()) {
      for (const parentId of byId.get(id).dependsOn) {
        if (reasons.has(parentId) || approved(history.get(parentId))) continue;
        const parent = history.get(parentId);
        if (parent?.media && byId.get(id).media) continue;
        if (parent?.status !== 'completed' || !hasOutput(parent)) throw failPlan(`依赖任务 ${parentId} 没有可交接的成果`);
        reasons.set(parentId, 'legacy_review');
      }
    }
  } while (size !== reasons.size);

  const round = 1 + previousTasks.reduce((latest, task) => Math.max(latest, task.round ?? 1), 0);
  const work = new Map();
  for (const task of ordered) {
    const isResuming = task.status === 'pending' && (resumeStoryboard || (resumePending && !task.media));
    if ((reasons.has(task.id) || isResuming) && task.deliveryKind === 'script') {
      const unsupported = task.acceptance?.requiredFields?.filter(field => !SCRIPT_GOAL_FIELDS.includes(field));
      if (unsupported?.length) throw failPlan(`任务 ${task.id} 的分镜必填字段无效：${unsupported.join('、')}。可使用 ${SCRIPT_GOAL_FIELDS.join('、')}。`);
    }
    if (isResuming && !reasons.has(task.id)) {
      work.set(task.id, { reason: 'new', attempts: 0 });
      continue;
    }
    if (!reasons.has(task.id)) continue;
    const prior = history.get(task.id);
    const reason = reasons.get(task.id);
    work.set(task.id, { prior, reason, attempts: 0 });
    // Never expose an obsolete delivery as current while the new version is pending.
    delete task.output;
    delete task.artifactRefs;
    delete task.selfCheck;
    delete task.error;
    delete task.reworkReason;
    delete task.draftRuleReworkStopped;
    delete task.manualDraftNeedsReview;
    Object.assign(task, { round, status: 'pending', version: prior?.version ?? (prior && hasOutput(prior) ? 1 : 0),
      reviewHistory: structuredClone(prior?.reviewHistory ?? []), dependencyVersions: {} });
  }
  return { byId, ordered, work };
}

export function validateGoalTasks(tasks, previousTasks, reviseTaskIds, overrides) {
  const { byId, work } = preparePlan(tasks, previousTasks, reviseTaskIds, resolveGoalTeamLimits(overrides));
  return [...byId.values()].filter(task => work.has(task.id));
}

function startTask(task, ctx, parents) {
  task.dependencyVersions = Object.fromEntries(parents.map(parent => [parent.id, parent.version]));
  const { prior, reason } = ctx;
  const sameInputs = parents.every(parent => parent.version === (prior?.dependencyVersions?.[parent.id] ?? 1));
  if (reason === 'dependency_changed' && approved(prior) && sameInputs) {
    // A legacy parent needed a review only, and its accepted text did not change.
    Object.assign(task, structuredClone(prior));
    return;
  }
  ctx.attempts = 1;
  if (ctx.suppliedDraft !== undefined) {
    task.version++;
    task.reworkReason = 'requested';
    ctx.draft = ctx.suppliedDraft;
    task.status = 'reviewing';
    return;
  }
  if (reason === 'legacy_review' && sameInputs) {
    ctx.draft = prior.output;
    task.status = 'reviewing';
    return;
  }
  task.version++;
  task.status = prior ? 'revising' : 'running';
  if (prior) {
    task.reworkReason = reason === 'requested' ? 'requested' : 'dependency_changed';
    if (hasOutput(prior)) ctx.revision = { output: prior.output, feedback: reason === 'requested'
      ? '根据本次修改要求更新上一版交付。' : '上游成果已更新，请对照本次收到的依赖版本修订。' };
  }
}

function precheckDraft(task, output) {
  let rows;
  if (task.deliveryKind === 'script') {
    try { rows = parseScriptGoalDraft(output); }
    catch (error) { return { issues: [error.message] }; }
  }
  const issues = checkGoalDraft(output, task.acceptance, { rows });
  return { issues, reviewDraft: rows && !issues.length ? JSON.stringify({ rows: completeGoalScriptRows(rows) }) : output };
}

async function executeStage({ goal, task, ctx, parents, runWorker, runReviewer, signal, limits }) {
  const { id, role, title, instruction, dependsOn, round, version, dependencyVersions, acceptance, deliveryKind, media } = task;
  const dependencies = parents.map(parent => ({ id: parent.id, role: parent.role, output: parent.output,
    ...(parent.artifactRefs?.length ? { artifactRefs: parent.artifactRefs } : {}),
    ...(parent.media ? { media: { ...parent.media, taskId: parent.taskId } } : {}),
    ...(parent.deliveryRef && parent.deliveryRef.revision === parent.version ? { deliveryRef: { ...parent.deliveryRef } } : {}) }));
  // Reviewer history belongs to the durable record. Each model gets only this
  // assignment and its current inputs, even after many rounds of revisions.
  const assignment = { id, role, title, instruction, dependsOn: [...dependsOn], round, version, dependencyVersions: { ...dependencyVersions },
    ...(acceptance ? { acceptance } : {}), ...(deliveryKind ? { deliveryKind } : {}), ...(media ? { media } : {}) };
  const args = { goal, task: assignment, dependencies, signal, maxOutputTokens: limits.maxOutputTokens };
  try {
    if (task.status === 'reviewing') {
      if (ctx.suppliedDraft !== undefined && ctx.draft.length > limits.outputChars) {
        throw goalWorkerError(`手工稿超过 ${limits.outputChars} 字符，请缩短后再次保存。`);
      }
      const { issues, reviewDraft } = precheckDraft(task, ctx.draft);
      if (issues.length) return { id, review: { version, approved: false, verification: 'failed', source: 'rules',
        reasons: issues.slice(0, 12), feedback: issues.join('\n').slice(0, GOAL_TEAM_LIMITS.feedbackChars) } };
      const verdict = await runReviewer({ ...args, output: reviewDraft, draftResult: ctx.draftResult });
      if (typeof verdict?.approved !== 'boolean' || typeof verdict.feedback !== 'string' || !verdict.feedback.trim()
          || verdict.feedback.trim().length > GOAL_TEAM_LIMITS.feedbackChars) throw goalWorkerError('独立审核未返回有效的结论和意见');
      const { approved, feedback, verification, source, reasons, unchecked, pause, sameModel } = verdict;
      return { id, pause, reviewDraft, review: { version, approved, feedback: feedback.trim(),
        ...(typeof sameModel === 'boolean' ? { sameModel } : {}),
        ...(verification ? { verification, source, reasons, unchecked } : {}) } };
    }
    const draftResult = await runWorker({ ...args, ...(ctx.revision ? { revision: { ...ctx.revision } } : {}) });
    const output = typeof draftResult === 'string' ? draftResult : draftResult?.output;
    if (typeof output !== 'string' || !output.trim()) throw goalWorkerError('专员未返回交付内容');
    if (output.trim().length > limits.outputChars) throw goalWorkerError('专员交付内容过长，请将任务拆小后重试');
    return { id, draft: output.trim(), draftResult: typeof draftResult === 'object' ? draftResult : undefined };
  } catch (error) {
    return { id, error: error?.[safeWorkerFailure] ? error.message : task.status === 'reviewing'
      ? '独立审核失败，当前版本未获通过' : '专员模型调用失败，请检查模型连接后重试' };
  }
}

function applyResult(task, ctx, result, maxAttempts) {
  if (result.error !== undefined) {
    task.status = 'failed';
    task.error = result.error;
    return;
  }
  if (result.draft !== undefined) {
    if (task.media) {
      task.output = result.draft;
      task.artifactRefs = result.draftResult?.artifactRefs || [];
      ctx.awaitingMedia = true;
      return;
    }
    ctx.draft = result.draft;
    ctx.draftResult = result.draftResult;
    task.status = 'reviewing';
    return;
  }
  const priorReview = task.reviewHistory.at(-1);
  const scriptRuleFailure = task.deliveryKind === 'script' && result.review.source === 'rules' && !result.review.approved;
  const repeatedRuleFailure = scriptRuleFailure && ctx.attempts > 1 && priorReview?.source === 'rules' &&
    JSON.stringify(priorReview.reasons) === JSON.stringify(result.review.reasons);
  task.reviewHistory.push(result.review);
  if (result.review.approved) {
    delete task.manualDraftNeedsReview;
    task.output = result.reviewDraft;
    if (ctx.draftResult) {
      task.artifactRefs = ctx.draftResult.artifactRefs;
      task.selfCheck = ctx.draftResult.selfCheck;
    }
    if (ctx.suppliedDraft !== undefined && task.deliveryRef) task.deliveryRef = { ...task.deliveryRef, revision: task.version };
    task.status = 'completed';
  } else if (ctx.suppliedDraft !== undefined) {
    task.status = 'failed';
    task.error = result.review.verification === 'unchecked' ? `手工稿待复检：${result.review.feedback}` :
      `手工稿未通过审核，请修改后再复检：${result.review.feedback}`;
  } else if (result.pause) {
    task.status = 'failed';
    task.error = `必验项未核实，交付暂缓：${result.review.feedback}`;
  } else if (repeatedRuleFailure) {
    task.status = 'failed';
    task.draftRuleReworkStopped = true;
    task.error = `分镜连续未通过同一项规则，已停止自动返工：${result.review.feedback}`;
  } else if (ctx.attempts >= maxAttempts) {
    task.status = 'failed';
    if (scriptRuleFailure) task.draftRuleReworkStopped = true;
    task.error = `已提交 ${ctx.attempts} 稿，质检仍未通过：${result.review.feedback}`;
  } else {
    ctx.revision = { output: ctx.draft, feedback: result.review.feedback };
    ctx.attempts++;
    task.version++;
    task.reworkReason = 'review_feedback';
    task.status = 'revising';
  }
}

// One scheduler serializes durable snapshots and gates both kinds of model call.
export async function runGoalTeam({ goal, tasks, previousTasks, reviseTaskIds, suppliedDrafts, runWorker, runReviewer, onProgress, signal,
  limits: overrides, maxConcurrency, resumePending, resumeStoryboard, nodeBindings, stoppedDrafts }) {
  const limits = resolveGoalTeamLimits(overrides);
  maxConcurrency ??= limits.maxConcurrency;
  goal = requiredText(goal, GOAL_TEAM_LIMITS.goalChars, '协作目标');
  const { byId, ordered, work } = preparePlan(tasks, previousTasks, reviseTaskIds, limits, { resumePending, resumeStoryboard, stoppedDrafts });
  const deliveries = { tasks: ordered, nodeBindings };
  for (const [id, text] of Object.entries(suppliedDrafts ?? {})) {
    if (!reviseTaskIds?.includes(id) || !work.get(id)?.prior || typeof text !== 'string' || !text.trim()) {
      throw failPlan('已编辑的交付稿须属于指定的历史任务，并且有可审核的正文');
    }
    work.get(id).suppliedDraft = text;
    byId.get(id).manualDraftNeedsReview = true;
  }
  if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > limits.maxConcurrency) {
    throw failPlan(`并行数须为 1 至 ${limits.maxConcurrency}`);
  }
  if (typeof runWorker !== 'function' || typeof runReviewer !== 'function') throw new TypeError('需要创作专员和独立审核执行器');
  const active = new Map();
  const controller = new AbortController();
  let stop;
  const cancelled = new Promise(resolve => {
    stop = () => { controller.abort(); resolve(null); };
  });
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  const publish = async (status, waiting = {}) => {
    const snapshot = structuredClone({ goal, status, tasks: [...byId.values()], ...waiting });
    await onProgress?.(snapshot);
    return snapshot;
  };
  try {
    while (!controller.signal.aborted) {
      const ready = [];
      const awaitingStoryboard = [];
      for (const task of ordered) {
        const ctx = work.get(task.id);
        if (!ctx || ctx.awaitingMedia || terminalStates.has(task.status) || active.has(task.id)) continue;
        const parents = task.dependsOn.map(id => byId.get(id));
        if (task.status === 'pending') {
          const failed = parents.find(parent => terminalStates.has(parent.status) && !approved(parent));
          if (failed) {
            task.status = 'blocked';
            task.error = `依赖任务「${failed.title}」未通过审核`;
            continue;
          }
          if (!parents.every(approved)) continue;
          if (task.media && pendingStoryboardBindings(deliveries, task.id).length) {
            awaitingStoryboard.push(task.id);
            continue;
          }
          if (active.size + ready.length >= maxConcurrency) continue;
          startTask(task, ctx, parents);
        }
        if (!terminalStates.has(task.status) && active.size + ready.length < maxConcurrency) ready.push({ task, ctx, parents });
      }
      if (!ready.length && !active.size) {
        const awaitingMedia = [...byId.values()].some(task => task.media && task.status !== 'pending' && !terminalStates.has(task.status));
        return await publish(awaitingMedia || awaitingStoryboard.length ? 'running' : [...byId.values()].every(approved) ? 'completed' : 'failed', {
          ...(awaitingMedia ? { awaitingMedia } : {}), ...(awaitingStoryboard.length ? { awaitingStoryboard } : {}),
        });
      }
      await publish('running');
      for (const step of ready) {
        if (controller.signal.aborted) break;
        active.set(step.task.id, executeStage({ ...step, goal, runWorker, runReviewer, signal: controller.signal, limits }));
      }
      const result = await Promise.race([cancelled, ...active.values()]);
      if (!result || controller.signal.aborted) break;
      active.delete(result.id);
      applyResult(byId.get(result.id), work.get(result.id), result, limits.maxAttempts);
    }
    for (const id of work.keys()) {
      const task = byId.get(id);
      if (!terminalStates.has(task.status)) task.status = 'cancelled';
    }
    return await publish('cancelled');
  } finally {
    signal?.removeEventListener('abort', stop);
    if (active.size) controller.abort();
  }
}
