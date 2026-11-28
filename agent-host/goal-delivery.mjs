import { createHash } from 'node:crypto';
import { isTextGoalNode } from './goal-node-scope.mjs';

export const GOAL_DELIVERY_TOOL = 'goal_delivery_bind';
export const GOAL_SCRIPT_SAVE_TOOL = 'goal_delivery_save_script';
export const GOAL_DELIVERY_KINDS = Object.freeze(['text', 'markdown', 'script']);

// Writable row fields from the canvas script tool. Runtime IDs, shot numbers and asset links belong to the canvas.
const scriptTextFields = new Set(['plotDescription', 'dialogue', 'narrativeIntent', 'viewerPOV', 'performanceBlocking',
  'shotSize', 'emotion', 'lightingAndAtmosphere', 'audioEffects', 'camera', 'motion', 'timeBeats',
  'imageGenerationPrompt', 'videoMotionPrompt', 'continuityOut', 'negativePrompt']);
const scriptListFields = new Set(['mustHave', 'optionalDetails']);
const scriptDefaults = Object.fromEntries([...Array.from(scriptTextFields, field => [field, '']),
  ...Array.from(scriptListFields, field => [field, []])]);
export const SCRIPT_GOAL_FIELDS = Object.freeze(['durationSeconds', ...scriptTextFields, ...scriptListFields]);
export function scriptDraftSchema(requiredFields, storyboard) {
  const properties = { durationSeconds: { type: 'number', minimum: 1, maximum: 60 },
    ...Object.fromEntries([...scriptTextFields].map(field => [field, { type: 'string' }])),
    ...Object.fromEntries([...scriptListFields].map(field => [field, { type: 'array', items: { type: 'string' } }])) };
  const required = [...new Set(['durationSeconds', 'plotDescription', ...(requiredFields || [])])];
  const item = { type: 'object', additionalProperties: false, properties, required };
  const durations = storyboard?.shotDurations;
  const rows = { type: 'array', minItems: durations?.length || 1, maxItems: durations?.length || 24 };
  if (durations?.length) {
    const dialogueByShot = new Map((storyboard.exactDialogue || []).map(({ shot, text }) => [shot, text]));
    rows.prefixItems = durations.map((duration, index) => {
      const dialogue = dialogueByShot.get(index + 1);
      return { ...item, properties: { ...properties, durationSeconds: { const: duration },
        ...(dialogue === undefined ? {} : { dialogue: { const: dialogue } }) },
      required: dialogue === undefined || required.includes('dialogue') ? required : [...required, 'dialogue'] };
    });
  } else {
    rows.items = item;
  }
  return { type: 'object', additionalProperties: false, required: ['rows'], properties: { rows } };
}
export const SCRIPT_DRAFT_INSTRUCTIONS = `分镜表是一个只含 rows 的对象。保持镜头顺序，每镜填写 durationSeconds（1 至 60 的数字）和非空 plotDescription。附加文字字段可用 ${[...scriptTextFields].join('、')}，文字列表字段可用 ${[...scriptListFields].join('、')}。必填项使用 acceptance 中的字段名，画布会填充镜号和节点 ID。`;

export function parseScriptGoalDraft(text) {
  let draft;
  try { draft = JSON.parse(text.replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1')); }
  catch { throw new Error('分镜稿须为包含 rows 的 JSON'); }
  if (!Array.isArray(draft?.rows) || !draft.rows.length || Object.keys(draft).length !== 1) {
    throw new Error('分镜稿须包含非空的 rows 列表');
  }
  return draft.rows.map((row, index) => {
    const shot = `第 ${index + 1} 镜`;
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`${shot}须为一个对象`);
    if (!Number.isFinite(row.durationSeconds) || row.durationSeconds < 1 || row.durationSeconds > 60) {
      throw new Error(`${shot}的 durationSeconds 须为 1 至 60 秒`);
    }
    if (typeof row.plotDescription !== 'string' || !row.plotDescription.trim()) throw new Error(`${shot}缺少 plotDescription`);
    // The canvas assigns row identifiers and shot numbers after the draft passes review.
    const { id: _id, shotNumber: _shotNumber, ...writable } = row;
    for (const [key, value] of Object.entries(writable)) {
      if (key === 'durationSeconds') continue;
      if (scriptTextFields.has(key) && typeof value === 'string') continue;
      if (scriptListFields.has(key) && Array.isArray(value) && value.every(item => typeof item === 'string')) continue;
      throw new Error(`${shot}的 ${key} 不是有效的分镜行字段`);
    }
    return writable;
  });
}

export function completeGoalScriptRows(rows) {
  return rows.map(row => ({ ...scriptDefaults, ...row }));
}

export function approvedGoalTask(task) {
  const verdict = task?.reviewHistory?.at(-1);
  const verifiedMedia = verdict?.verification === 'verified' &&
    (verdict.backendVerified === true || Object.keys(task?.acceptance?.media || {}).length > 0);
  return task?.status === 'completed' && (task.media ? Boolean(task.taskId) : typeof task.output === 'string' && !!task.output.trim()) &&
    verdict?.approved === true && verdict.version === task.version &&
    (task.media ? verifiedMedia : verdict.verification !== 'failed');
}

export function goalTaskBindings(team, task) {
  const ref = task.deliveryRef;
  if (ref) return [ref];
  return (team?.nodeBindings || []).filter(binding => binding.taskId === task.id)
    .map(({ nodeId, version }) => ({ nodeId, revision: version }));
}

export function pendingCanvasDeliveries(active) {
  if (active?.permissionMode === 'read-only') return [];
  return (active?.goalTeam?.tasks || []).filter(task => task.deliveryKind && approvedGoalTask(task) &&
    !goalTaskBindings(active.goalTeam, task).some(ref => ref.revision === task.version && (!ref.kind || ref.kind === task.deliveryKind)));
}

export function verifyDelivery(task, node, kind) {
  if (node?.type !== kind || (task.deliveryKind && task.deliveryKind !== kind)) return false;
  if (kind !== 'script') return node.metadata?.content === task.output;
  if (task.deliveryKind !== 'script') return false;
  const actual = node.metadata?.storyboard?.rows;
  const expected = completeGoalScriptRows(parseScriptGoalDraft(task.output));
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  const saved = completeGoalScriptRows(actual);
  return expected.every((row, index) =>
    Object.entries(row).every(([key, value]) => JSON.stringify(saved[index][key]) === JSON.stringify(value)));
}

const textHash = content => createHash('sha256').update(content, 'utf8').digest('hex');

export function scopedTextHash(canvas, scope) {
  const node = canvas?.nodes?.find(candidate => candidate.id === scope.nodeId);
  if (node?.type !== scope.kind) return undefined;
  const content = node.metadata?.content ?? '';
  return typeof content === 'string' ? textHash(content) : undefined;
}

function approvedScopedDraft(task, kind) {
  return task.deliveryKind === kind && approvedGoalTask(task) && task.reviewHistory.at(-1)?.source === 'reviewer';
}

export async function guardScopedGoalTextWrite(active, scope, args, readCanvas) {
  const tasks = active?.goalTeam?.tasks;
  if (!tasks?.length) return;
  const approved = tasks.find(task => approvedScopedDraft(task, scope.kind) && task.output === args.patch.content);
  if (!approved) throw new Error('请先通过独立审稿，再把放行稿原样写入原卡。');

  const canvas = await readCanvas();
  const currentHash = scopedTextHash(canvas, scope);
  if (!currentHash || !Number.isSafeInteger(canvas.revision)) throw new Error('无法核对原卡正文，已暂停写回。');
  const alreadySaved = currentHash === textHash(approved.output);
  if (!alreadySaved && canvas.revision !== active.revisionBefore && currentHash !== active.textHandoffBaseHash) {
    throw new Error('原卡正文在本轮审稿期间已被手动修改，请先确认是否覆盖再写入。');
  }
  // Go checks the snapshot revision at commit. Replaying an already-saved
  // write may reuse an older revision, but a future revision can never match.
  if (!Number.isSafeInteger(args.expectedRevision) || args.expectedRevision > canvas.revision ||
      (!alreadySaved && args.expectedRevision !== canvas.revision)) {
    throw new Error('画布版本已变化，请重新读取原卡后再写入。');
  }
}

export async function deliverScopedGoalText({ active, readCanvas, write, bind, signal }) {
  const scope = active?.goalNodeScope;
  const team = active?.goalTeam;
  if (!isTextGoalNode(scope) || active.stopped || active.permissionMode === 'read-only' || team?.status !== 'completed') return false;
  const drafts = team.tasks.filter(task => task.deliveryKind === scope.kind);
  if (drafts.length !== 1) return false;
  const [draft] = drafts;
  if (!approvedScopedDraft(draft, scope.kind)) return false;
  const refs = goalTaskBindings(team, draft);
  if (refs.length) return refs.some(ref => ref.nodeId === scope.nodeId && ref.revision === draft.version);
  const canvas = await readCanvas();
  const original = canvas?.nodes?.find(node => node.id === scope.nodeId);
  if (original?.type !== scope.kind) return false;
  signal?.throwIfAborted();
  if (!verifyDelivery(draft, original, scope.kind)) {
    if (!Number.isSafeInteger(canvas.revision) || canvas.revision !== active.revisionBefore) return false;
    await write(`approved-text:${active.turnId}:${draft.id}:${draft.version}`, {
      nodeId: scope.nodeId, expectedRevision: canvas.revision, patch: { content: draft.output },
    });
  }
  signal?.throwIfAborted();
  await bind({ taskId: draft.id, nodeId: scope.nodeId, kind: scope.kind, revision: draft.version });
  return true;
}

function activeDeliveryTeam(entry, active) {
  const team = active?.goalTeam;
  const waitingForMedia = team?.awaitingStoryboard?.length || team?.awaitingMedia || team?.awaitingApproval;
  if (active?.turnId !== entry.turn.turnId || active.agentMode !== 'super' || active.stopped || entry.generation.aborted ||
      !team || team.status === 'cancelled' || (team.status === 'running' && !waitingForMedia)) {
    throw new Error('当前回合没有可落地的目标协作');
  }
  return team;
}

function approvedDelivery(team, taskId, revision) {
  const task = team.tasks.find(item => item.id === taskId);
  if (!approvedGoalTask(task) || task.version !== revision) throw new Error(`任务 ${taskId} 的指定稿次尚未验收或已过期`);
  return task;
}

function checkedDeliveryRef(team, task, nodeId, kind, nodes) {
  const refs = goalTaskBindings(team, task);
  if (refs.length && !refs.some(ref => ref.nodeId === nodeId && (!ref.kind || ref.kind === kind))) {
    throw new Error(`任务 ${task.id} 已绑定到其他节点`);
  }
  if (team.tasks.some(other => other !== task && goalTaskBindings(team, other).some(ref => ref.nodeId === nodeId))) {
    throw new Error(`节点 ${nodeId} 已属于另一项交付`);
  }
  if (!verifyDelivery(task, nodes.get(nodeId), kind)) throw new Error(`节点 ${nodeId} 的类型或内容与任务 ${task.id} 的已验收稿不一致`);
  return { nodeId, kind, revision: task.version };
}

export function createGoalDeliveryTool({ entry, state, update, authorization, readCanvas }) {
  return {
    name: GOAL_DELIVERY_TOOL, label: GOAL_DELIVERY_TOOL, readOnly: false, replay: 'unsafe',
    description: '将本轮已验收的稿次绑定到当前画布中已保存的真实节点。先用画布工具写入交付物，再用回执 nodeId 绑定。返工时必须更新原节点。',
    parameters: { type: 'object', additionalProperties: false, required: ['deliveries'], properties: {
      deliveries: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', additionalProperties: false,
        required: ['taskId', 'nodeId', 'kind', 'revision'], properties: {
          taskId: { type: 'string', minLength: 1 }, nodeId: { type: 'string', minLength: 1 },
          kind: { type: 'string', enum: GOAL_DELIVERY_KINDS }, revision: { type: 'integer', minimum: 1 },
        } } },
    } },
    async execute(toolCallId, { deliveries }, signal, { reportProgress }) {
      const started = Date.now();
      if (entry.generation.permissionMode === 'read-only') throw new Error('本轮助手只能读取画布');
      if (!Array.isArray(deliveries) || !deliveries.length || deliveries.length > 8 || deliveries.some(item =>
        typeof item?.taskId !== 'string' || !item.taskId || typeof item.nodeId !== 'string' || !item.nodeId ||
        !GOAL_DELIVERY_KINDS.includes(item.kind) || !Number.isSafeInteger(item.revision) || item.revision < 1) ||
        new Set(deliveries.map(item => item.taskId)).size !== deliveries.length ||
        new Set(deliveries.map(item => item.nodeId)).size !== deliveries.length) throw new Error('每批须提供 1 至 8 项唯一的任务与节点绑定');
      activeDeliveryTeam(entry, (await state(entry)).active);
      const turnId = entry.turn.turnId;
      await authorization(entry, turnId);
      const canvas = await readCanvas(entry, signal, turnId);
      if (!Array.isArray(canvas?.nodes)) throw new Error('无法读取当前画布');
      const nodes = new Map(canvas.nodes.map(node => [node.id, node]));
      await update(entry, doc => {
        signal?.throwIfAborted();
        const team = activeDeliveryTeam(entry, doc.active);
        const targets = deliveries.map(({ taskId, nodeId, kind, revision }) => {
          const task = approvedDelivery(team, taskId, revision);
          return { task, ref: checkedDeliveryRef(team, task, nodeId, kind, nodes) };
        });
        for (const { task, ref } of targets) task.deliveryRef = ref;
        if (team.nodeBindings?.length) {
          const boundTaskIds = new Set(deliveries.map(item => item.taskId));
          team.nodeBindings = team.nodeBindings.filter(binding => !boundTaskIds.has(binding.taskId));
          if (!team.nodeBindings.length) delete team.nodeBindings;
        }
      });
      const bound = deliveries.map(({ taskId, nodeId, kind, revision }) => ({ taskId, nodeId, kind, revision }));
      entry.log?.push({ tool: GOAL_DELIVERY_TOOL, toolCallId, args: { deliveries: bound }, isError: false, ms: Date.now() - started });
      const { active } = await state(entry);
      const currentTeam = active?.turnId === turnId ? active.goalTeam : undefined;
      if (!signal?.aborted && currentTeam) await reportProgress({ stage: 'delegating', goalTeam: currentTeam });
      return { content: [{ type: 'text', text: JSON.stringify({ bound,
        ...(currentTeam?.awaitingStoryboard?.length ? { nextAction: '待依赖的分镜均已绑定后，调用 goal_team_run({}) 继续原媒体任务。' } : {}),
      }) }] };
    },
  };
}

export function createGoalScriptSaveTool({ entry, state, update, authorization, readCanvas, writeScript }) {
  const scriptTask = (team, taskId, revision) => {
    const task = approvedDelivery(team, taskId, revision);
    if (task.deliveryKind !== 'script') throw new Error('指定任务没有已验收的结构化分镜稿。');
    return task;
  };
  return {
    name: GOAL_SCRIPT_SAVE_TOOL, label: GOAL_SCRIPT_SAVE_TOOL, readOnly: false, replay: 'safe',
    description: '首次交付已验收的 1 至 8 镜分镜。传 goal_team_run 返回的 taskId 和 revision 即可保存原稿并绑定；重复调用返回原节点。',
    parameters: { type: 'object', additionalProperties: false, required: ['taskId', 'revision'], properties: {
      taskId: { type: 'string', minLength: 1, description: '专员任务 ID' }, revision: { type: 'integer', minimum: 1, description: '任务的 version' },
    } },
    async execute(toolCallId, { taskId, revision }, signal, { reportProgress }) {
      const started = Date.now();
      if (entry.generation.permissionMode === 'read-only') throw new Error('本轮助手只能读取画布');
      const { turnId } = entry.turn;
      await authorization(entry, turnId);
      const team = activeDeliveryTeam(entry, (await state(entry)).active);
      const task = scriptTask(team, taskId, revision);
      const refs = goalTaskBindings(team, task);
      const current = await readCanvas(entry, signal, turnId);
      if (!Array.isArray(current?.nodes) || !Number.isSafeInteger(current.revision) || current.revision < 1) throw new Error('无法核实当前画布版本');
      let ref;
      if (refs.length) {
        const saved = refs.find(item => item.revision === revision);
        if (!saved) throw new Error('返工稿须更新原分镜节点并用 goal_delivery_bind 绑定新稿次。');
        ref = checkedDeliveryRef(team, task, saved.nodeId, 'script', new Map(current.nodes.map(node => [node.id, node])));
      } else {
        const rows = parseScriptGoalDraft(task.output);
        if (rows.length > 8) throw new Error('超过 8 镜的已验收稿须使用分镜工具分批写入，再调用 goal_delivery_bind。');
        const key = JSON.stringify([taskId, revision]);
        let expectedRevision;
        await update(entry, ({ active }) => {
          signal?.throwIfAborted();
          const currentTeam = activeDeliveryTeam(entry, active);
          const approved = scriptTask(currentTeam, taskId, revision);
          if (approved.output !== task.output || goalTaskBindings(currentTeam, approved).length) throw new Error('交付已变化，请重新读取任务。');
          active.goalScriptSaves ||= {};
          expectedRevision = active.goalScriptSaves[key] ??= current.revision;
        });
        let receipt;
        try {
          receipt = await writeScript(`approved-script:${turnId}:${key}`, { expectedRevision, script: { title: task.title || '分镜', rows } }, signal);
        } catch (error) {
          // A definite CAS rejection has no Go receipt. An unknown outcome must keep the original request.
          if (['revision_conflict', 'stale_revision'].includes(error.reason)) await update(entry, ({ active }) => {
            if (active?.turnId === turnId && active.goalScriptSaves?.[key] === expectedRevision) delete active.goalScriptSaves[key];
          });
          throw error;
        }
        if (typeof receipt?.nodeId !== 'string' || !receipt.nodeId) throw new Error('分镜写入缺少真实节点回执');
        const saved = await readCanvas(entry, signal, turnId);
        if (!Array.isArray(saved?.nodes)) throw new Error('保存后未能读取分镜节点');
        const nodes = new Map(saved.nodes.map(node => [node.id, node]));
        await update(entry, ({ active }) => {
          signal?.throwIfAborted();
          const latest = activeDeliveryTeam(entry, active);
          const approved = scriptTask(latest, taskId, revision);
          ref = checkedDeliveryRef(latest, approved, receipt.nodeId, 'script', nodes);
          approved.deliveryRef = ref;
          delete active.goalScriptSaves[key];
        });
      }
      const bound = { taskId, ...ref };
      entry.log?.push({ tool: GOAL_SCRIPT_SAVE_TOOL, toolCallId, args: { taskId, revision }, isError: false, ms: Date.now() - started });
      if (!signal?.aborted) {
        const { active } = await state(entry);
        if (active?.turnId === turnId) await reportProgress({ stage: 'delegating', goalTeam: active.goalTeam });
      }
      return { content: [{ type: 'text', text: JSON.stringify({ bound }) }] };
    },
  };
}
