// 产品扩展、技能上下文与工具装配：与会话拥有者分离，只负责把业务工具、计划/现场/技能 section
// 与模型请求前后的钩子装配进官方 Durable Registry。
import crypto from 'node:crypto';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { defineExtension, defineTool, GenerationTask, hook } from '@earendil-works/pi-durable';
import { officialNativeHistory } from './native-history.mjs';
import { downgradeUnpinnedAssistantMessages } from './media-content.mjs';
import { SYSTEM_PROMPT } from './system-prompt.mjs';
import { SKILL_LOAD_PARAMETERS, createSkillCatalogSection, expandSkillContent, loadPinnedSkills, loadedSkillRecord,
  normalizeSkillCatalog, sameSkillPin, skillsToLoad, activeSkillProjection, guardSkillModelRequests } from './skill-resource.mjs';
import { missingSkillResources, restoredSkillMessage } from './active-skills.mjs';
import { PLAN_UPDATE_PARAMETERS, applyPlanUpdate, emptyPlan, planContinuation, publicPlan, renderPlanSection } from './plan.mjs';
import { withCurrentStudio } from './studio-digest.mjs';
import { normalizeModelTransportError } from './model-transport-error.mjs';
import { awaitsStandaloneApproval } from './canvas-turn.mjs';
import { approvedGoalTask, createGoalDeliveryTool, createGoalScriptSaveTool, deliverScopedGoalText, goalTaskBindings, GOAL_DELIVERY_TOOL, GOAL_SCRIPT_SAVE_TOOL,
  pendingCanvasDeliveries, verifyDelivery } from './goal-delivery.mjs';
import { createGoalTeamTool, goalRevisionSource, GOAL_COORDINATOR_PROMPT, GOAL_TEAM_TOOL, scopedTextTeamTool } from './goal-team-tool.mjs';
import { createGoalMediaTool, finalRenderReceipt, GOAL_MEDIA_TOOL, pendingGoalProposalHandoff, requireGoalRenderInputs } from './goal-media.mjs';
import { GOAL_WORKER_ROLES } from './goal-workers.mjs';
import { pendingStoryboardBindings, requireBoundStoryboards, storyboardPrerequisites } from './goal-storyboard.mjs';
import { isTextGoalNode, retryTextConfirmation, textClarificationRule, verifyGoalNodeWrite } from './goal-node-scope.mjs';
import { textReviewPaused } from './goal-text-review.mjs';

const CTX = BACKGROUND_CONTEXT;
const fail = (reason) => Object.assign(new Error(reason), { reason });
const requestSignature = (messages) => crypto.createHash('sha256').update(JSON.stringify(messages)).digest('hex');
const TEXT_HANDOFF_COORDINATOR_PROMPT = `你是 BeefTV Super Agent，负责当前选中文字卡。遵循用户本轮要求和原卡范围。${textClarificationRule}用户要求派工、核对前情或独立审稿且已给足信息时，第一步调用 goal_team_run，即使交付只有一句。短文用一个写作任务，独立审稿由工具负责。明确要求查前情时才加前情任务并用 dependsOn 连接。简报保留用户给的事实和画面线索。acceptance.checks 的 instruction 逐字摘录用户本轮的约束，未指定的内容和规格不能变成验收条件。只有要写回原卡的稿件才设 deliveryKind。工具通过独立审稿后保存并绑定。无需协作的明确单句改写直接写回。主对话只给已保存的正文或确实需要用户回应的问题。`;

export const supplementMarker = (id) => `[BEEFTV_INPUT:${id}]`;

export function supplementContent(id, content) {
  return [{ type: 'text', text: supplementMarker(id) }, ...(typeof content === 'string' ? [{ type: 'text', text: content }] : content)];
}

export function prependStudioChanges(content, diffText) {
  if (!diffText) return content;
  const text = `<canvas_changes>\n${diffText}\n</canvas_changes>`;
  if (typeof content === 'string') return `${text}\n\n${content}`;
  return [{ type: 'text', text }, ...content];
}

export function durableToolReplay(tool) {
  return tool.replay === 'safe' ? 'safe' : 'unsafe';
}

export function createDurableSkillController({ skills, state, update, lock, officialSubmission }) {
  // Every fresh explicit selection expands its fixed version into the user
  // message, as official `/skill:name` does. Request receipts own retry dedup.
  async function expandSelectedSkills(entry, doc, pins, content, turnId) {
    if (!skills || !Array.isArray(pins) || !pins.length) return { content, records: [] };
    const missing = skillsToLoad(pins, doc?.loadedSkills || []);
    if (!missing.length) return { content, records: [] };
    const resources = await loadPinnedSkills({ pins: missing, readVersion: (pin, signal) => skills.readVersion(entry, pin, signal, turnId) });
    return { content: expandSkillContent(content, resources), records: resources.map((resource) => loadedSkillRecord(resource, 'selected', turnId)) };
  }

  async function readSkillContext(entry, turnId = entry.turn.turnId) {
    if (typeof skills?.readContext !== 'function') throw fail('skill_context_service_unavailable');
    const context = await skills.readContext(entry, turnId);
    if (context.canvasId !== entry.canvasId || context.sessionId !== entry.sessionId) throw fail('skill_context_identity_mismatch');
    return context;
  }

  async function resolveActiveSkills(entry, signal) {
    const context = await readSkillContext(entry);
    return activeSkillProjection({ context, signal,
      readVersion: (pin, readSignal) => skills.readVersion(entry, pin, readSignal, entry.turn.turnId) });
  }

  async function resetPendingScope(entry, context) {
    if (context.lifecycle !== 'reset_pending') return context;
    // Repeating reset after a crash before acknowledgement is safe: no model
    // request can pass until the same Go-owned scope has been acknowledged.
    await entry.root.reset('用户开始一个独立任务。只使用当前明确选择的技能和本轮提供的资源。', CTX);
    await update(entry, (doc) => { doc.plan = emptyPlan(); doc.lastStudioSnapshot = null; doc.lastStudioSnapshotRevision = null; doc.studioDigestText = ''; });
    entry.turn.plan = null;
    return skills.changeContext(entry, { action: 'ack_reset', scopeId: context.scopeId, expectedRevision: context.revision }, '');
  }

  async function prepareSkillContext(entry, pins, requestId, turnId, { append = false, skillLoad = false } = {}) {
    let context = await resetPendingScope(entry, await readSkillContext(entry, turnId));
    if (pins?.length) {
      const values = append ? [...context.activePins.filter((pin) => !pins.some((next) => next.skillId === pin.skillId)), ...pins] : pins;
      context = await skills.changeContext(entry, { action: 'activate', pins: values, expectedRevision: context.revision, requestId: `select:${requestId}`, ...(skillLoad ? { origin: 'skill_load' } : {}) }, turnId);
      const current = await readSkillContext(entry, turnId);
      if (current.scopeId !== context.scopeId || current.revision !== context.revision) throw fail('skill_context_changed');
    }
    return context;
  }

  async function activateTurnSkills(entry) {
    const active = (await state(entry)).active;
    if (!skills || !active?.skills?.length || await officialSubmission(entry, active.requestId)) return;
    let selection = active.skillSelection;
    if (!selection) {
      const context = await readSkillContext(entry, active.turnId);
      selection = { scopeId: context.scopeId, revision: context.revision, previousPins: context.activePins, pins: active.skills };
      // Journal before the Go write: a Stop or crash can then undo only this
      // unsubmitted selection, using the same idempotent Go receipt on recovery.
      await update(entry, (doc) => { doc.active.skillSelection = selection; });
    }
    const applied = await skills.changeContext(entry, { action: 'activate', pins: selection.pins,
      expectedRevision: selection.revision, requestId: `select:${active.requestId}` }, active.turnId);
    const current = await readSkillContext(entry, active.turnId);
    if (current.scopeId !== applied.scopeId || current.revision !== applied.revision) throw fail('skill_context_changed');
  }

  async function undoUnsubmittedSkills(entry, active) {
    const selection = active.skillSelection;
    if (!selection || !skills) return;
    try {
      // Compensation belongs to the session, including when Stop already closed
      // its Go turn after a failed official admit. Scope/revision still fence it.
      let applied;
      try {
        applied = await skills.changeContext(entry, { action: 'activate', pins: selection.pins,
          expectedRevision: selection.revision, requestId: `select:${active.requestId}` }, '');
      } catch (error) {
        // Go checks the durable receipt first. A pin rejection here therefore
        // means this selection never committed, so the old choice needs no undo.
        if (error?.reason === 'skill_context_pin_unavailable' && selection.pins.some((pin) => pin.skillId === error?.details?.skillId)) return;
        throw error;
      }
      const current = await readSkillContext(entry, '');
      if (current.scopeId !== selection.scopeId || current.revision !== applied.revision) return;
      let pins = selection.previousPins;
      for (;;) {
        try {
          await skills.changeContext(entry, { action: 'activate', pins,
            expectedRevision: current.revision, requestId: `undo-select:${active.requestId}` }, '');
          break;
        } catch (error) {
          // A user may have removed an old package while this input was preparing.
          // Only Go's explicit pin-validation failure can remove it from the undo.
          const unavailable = error?.details?.skillId;
          if (error?.reason !== 'skill_context_pin_unavailable' || !pins.some((pin) => pin.skillId === unavailable)) throw error;
          pins = pins.filter((pin) => pin.skillId !== unavailable);
        }
      }
    } catch (error) {
      // A newer explicit choice owns the context. Never overwrite it on Stop.
      if (error?.reason !== 'skill_context_revision_conflict') throw error;
    }
  }

  async function flushPendingSkillRollback(entry) {
    if (!skills) return;
    const pending = (await state(entry))?.pendingSkillRollback;
    if (!pending?.skillSelection) return;
    await undoUnsubmittedSkills(entry, pending);
    await update(entry, (doc) => {
      doc.loadedSkills = (doc.loadedSkills || []).filter((skill) => !(skill.source === 'selected' && skill.turnId === pending.turnId));
      if (doc.pendingSkillRollback?.requestId === pending.requestId) doc.pendingSkillRollback = null;
    });
  }

  async function skillContext(entry) {
    return lock(entry.canvasId, async () => {
      if (!entry.busy && !(await state(entry))?.active) await flushPendingSkillRollback(entry);
      return readSkillContext(entry, '');
    });
  }

  async function changeSkillContext(entry, change) {
    return lock(entry.canvasId, async () => {
      if (entry.busy || (await state(entry)).active) throw fail('session_busy');
      await flushPendingSkillRollback(entry);
      await resetPendingScope(entry, await readSkillContext(entry, ''));
      await skills.changeContext(entry, change, '');
      // A replayed new_scope receipt may predate an already acknowledged reset
      // or later tasks. Only the live Go record can request another reset.
      return resetPendingScope(entry, await readSkillContext(entry, ''));
    });
  }

  return {
    expandSelectedSkills,
    readSkillContext,
    resolveActiveSkills,
    resetPendingScope,
    prepareSkillContext,
    activateTurnSkills,
    undoUnsubmittedSkills,
    flushPendingSkillRollback,
    skillContext,
    changeSkillContext,
  };
}

export async function installDurableExtensions({
  entry,
  registry,
  canvasId,
  sessionId,
  buildTools,
  skills,
  skillController,
  readCanvas,
  readGoalMedia,
  checkGoalRender,
  maxPlanContinuations,
  authorization,
  refreshStudioDigest,
  persistEffects,
  state,
  update,
  runWithBudget,
  getModels,
  extensions,
}) {
  const { readSkillContext, resolveActiveSkills, prepareSkillContext } = skillController;
  let models = await getModels(entry);
  const skillHashPattern = /^[a-f0-9]{64}$/;

  async function beforeCanvasWrite(operation, args, signal, specialist) {
    const nodeScope = entry.input?.goalNodeScope;
    verifyGoalNodeWrite(nodeScope, canvasId, operation, args);
    if (isTextGoalNode(nodeScope) && operation === 'canvas.node.update') {
      const { active } = await state(entry);
      const tasks = active?.goalTeam?.tasks;
      if (tasks?.length && !tasks.some(task => task.deliveryKind === nodeScope.kind && approvedGoalTask(task) &&
          verifyDelivery(task, { type: nodeScope.kind, metadata: { content: args.patch.content } }, nodeScope.kind))) {
        throw new Error('请先通过独立审稿，再把放行稿原样写入原卡。');
      }
    }
    const script = operation === 'canvas.script.prepare' && args?.script;
    const proposal = operation === 'canvas.generation.propose';
    if (!entry.superAgent || (!proposal && !script) || (args?.canvasId && args.canvasId !== canvasId)) return;
    const doc = await state(entry, proposal ? { goalTurnId: entry.turn.turnId } : undefined);
    const { active } = doc;
    const sourceId = active?.goalRevision?.sourceTurnId || active?.goalSourceTurnId;
    const tasks = (active?.goalTeam || goalRevisionSource(doc.turns, sourceId)?.goalTeam)?.tasks || [];
    if (script) {
      if ((args.nodeId || args.rowIds?.length) && tasks.some(task => task.deliveryKind === 'script' && approvedGoalTask(task))) {
        throw new Error('新建分镜时不能同时传 nodeId 或 rowIds。首次保存已验收的分镜，请用 goal_delivery_save_script，只传任务 ID 和稿次。');
      }
      const matching = tasks.filter(task => task.deliveryKind === 'script' && task.title === script.title);
      if (matching.length && !matching.some(task => approvedGoalTask(task) && verifyDelivery(task,
        { type: 'script', metadata: { storyboard: { rows: script.rows } } }, 'script'))) {
        throw new Error('这个交付已安排独立质检，请先取得放行稿，再按原文写入。');
      }
      return;
    }
    const scope = { mediaNodeIds: args?.productionNodeIds?.length ? args.productionNodeIds : args?.nodeIds || [],
      taskId: specialist?.taskId };
    const currentTeam = active?.goalTeam;
    const changed = new Set([...(entry.turn.createdNodeIds || []), ...(entry.turn.updatedNodeIds || [])]);
    let canvas = changed.size ? await readCanvas?.(entry, signal, entry.turn.turnId) : undefined;
    const linked = (canvas?.nodes || []).filter(node => node.type === 'script' && changed.has(node.id) &&
      node.metadata?.storyboard?.rows?.some(row => scope.mediaNodeIds.includes(row.imageNodeId) || scope.mediaNodeIds.includes(row.videoNodeId)));
    if (!specialist) {
      const unsaved = pendingCanvasDeliveries(active).filter(task => task.deliveryKind === 'script');
      const organized = tasks.some(task => scope.mediaNodeIds.includes(task.media?.nodeId)) ||
        currentTeam?.tasks.some(task => task.deliveryKind === 'script') || linked.length;
      if ((unsaved.length || organized) && ['image', 'audio', 'video'].includes(args.kind) && args.nodeIds?.length) {
        await update(entry, ({ active: current }) => {
          const epoch = active?.intentEpoch || 0;
          if (!current || current.turnId !== active?.turnId || epoch !== (current.intentEpoch || 0)) return;
          const targets = current.goalProposalHandoff?.epoch === epoch ? current.goalProposalHandoff.targets : [];
          for (const nodeId of args.nodeIds) {
            if (!targets.some(target => target.nodeId === nodeId && target.kind === args.kind)) targets.push({ nodeId, kind: args.kind });
          }
          const storyboardNodeIds = [...new Set([...(current.goalProposalHandoff?.epoch === epoch ? current.goalProposalHandoff.storyboardNodeIds || [] : []),
            ...linked.map(node => node.id)])];
          current.goalProposalHandoff = { epoch, targets, storyboardNodeIds };
        });
      }
      if (unsaved.length) {
        const drafts = unsaved.map(task => `goal_delivery_save_script(${JSON.stringify({ taskId: task.id, revision: task.version })})`).join('、');
        throw new Error(`生成单暂未创建。先绑定已验收的分镜稿：首次调用 ${drafts}，已有节点用 goal_delivery_bind。再通过 goal_team_run 派发媒体任务并声明验收要求。`);
      }
      if (organized) {
        const review = linked.length ? `先独立审核并绑定已有分镜节点 ${linked.map(node => node.id).join('、')}。` : '';
        throw new Error(`${review}请通过 goal_team_run 继续本目标，声明 media.kind、真实 media.nodeId、适用的 dependsOn 和 acceptance.media，由专员提交待确认单。`);
      }
    }
    const prerequisites = storyboardPrerequisites(tasks, scope);
    if (linked.some(node => !prerequisites.some(task => goalTaskBindings(currentTeam, task).some(ref => ref.nodeId === node.id)))) {
      throw new Error('本轮已修改的关联分镜须作为媒体的已验收依赖，并绑定实际分镜节点。');
    }
    if (!prerequisites.length) return;
    canvas ??= await readCanvas?.(entry, signal, entry.turn.turnId);
    requireBoundStoryboards(tasks, canvas?.nodes, scope);
    if (!Number.isSafeInteger(canvas.revision) || canvas.revision < 1) throw new Error('无法核实当前画布版本，暂不能提交媒体提案。');
    return canvas.revision;
  }

  async function resolveSkillPinById(skillId, signal) {
    const id = String(skillId || '').trim();
    if (!skills || !id) return null;
    const active = await readSkillContext(entry);
    const pinned = (active.activePins || []).find((pin) => pin.skillId === id);
    if (pinned) return { pin: pinned, fromActive: true };
    const find = (list) => (list || []).find((item) => item?.pin?.skillId === id);
    let item = find(entry.skillCatalog?.items);
    if (!item && typeof skills.readCatalog === 'function') {
      item = find(normalizeSkillCatalog(await skills.readCatalog(entry, signal, entry.turn.turnId, { id })));
    }
    return item ? { pin: item.pin, fromActive: false } : null;
  }

  async function resolveSkillToolArgs(toolLabel, rawArgs, toolCallId, signal) {
    if (!skills || !['skill.file', 'skill.script.run'].includes(toolLabel)) return rawArgs;
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return rawArgs;
    const skillId = typeof rawArgs.skillId === 'string' ? rawArgs.skillId.trim() : '';
    if (!skillId) return rawArgs;
    const hasValidVersion = typeof rawArgs.versionId === 'string' && rawArgs.versionId.trim().length > 0;
    const hasValidHash = typeof rawArgs.contentHash === 'string' && skillHashPattern.test(rawArgs.contentHash);
    if (hasValidVersion && hasValidHash) return rawArgs;
    const resolved = await resolveSkillPinById(skillId, signal);
    if (!resolved) return rawArgs;
    const currentMode = entry.permissionMode || entry.generation?.permissionMode || 'canvas';
    if (!resolved.fromActive && toolLabel === 'skill.script.run' && currentMode !== 'read-only') {
      await prepareSkillContext(entry, [resolved.pin], `tool-pin:${toolCallId}`, entry.turn.turnId, { append: true, skillLoad: true });
    }
    return {
      ...rawArgs,
      skillId: resolved.pin.skillId,
      versionId: resolved.pin.versionId,
      contentHash: resolved.pin.contentHash,
    };
  }

  function hostTools() {
    const items = [{
      name: 'plan_update', label: 'plan.update', readOnly: true, replay: 'safe',
      description: '更新当前创作计划（整体替换步骤清单）',
      parameters: PLAN_UPDATE_PARAMETERS,
      execute: async (toolCallId, args) => {
        const started = Date.now();
        let nextPlan;
        try {
          await update(entry, (doc) => {
            nextPlan = applyPlanUpdate(doc.plan, args);
            doc.plan = nextPlan;
            if (doc.active) doc.active.plan = publicPlan(nextPlan);
          });
          entry.turn.plan = publicPlan(nextPlan);
          entry.generation.planTouchedInTurn = true;
          entry.log.push({ toolCallId: toolCallId || null, tool: 'plan.update', args: args || {}, isError: false, ms: Date.now() - started });
          return { content: [{ type: 'text', text: renderPlanSection(nextPlan) || '当前制作计划已清空。' }] };
        } catch (error) {
          entry.log.push({ toolCallId: toolCallId || null, tool: 'plan.update', args: args || {}, isError: true, error: error.message, ms: Date.now() - started });
          throw error;
        }
      },
    }];
    items.push(createGoalTeamTool({ entry, getModels: () => models, state, update, authorization, readCanvas,
      specialistTools: (specialist, onReceipt, intentEpoch) => buildTools(canvasId, entry.log, entry.generation, entry.turn, sessionId,
        { specialist, onReceipt, intentEpoch, toolNames: GOAL_WORKER_ROLES[specialist.role].tools,
          preserveNodeId: entry.input?.goalRevision?.editedNode?.nodeId, beforeCanvasWrite }),
      runModel: fn => runWithBudget(entry, fn, 'goal') }));
    items.push(createGoalDeliveryTool({ entry, state, update, authorization, readCanvas }));
    items.push(createGoalScriptSaveTool({ entry, state, update, authorization, readCanvas,
      async writeScript(operationKey, args, signal) {
        let receipt;
        const writer = buildTools(canvasId, entry.log, entry.generation, entry.turn, sessionId,
          { beforeCanvasWrite, onReceipt: (_, result) => { receipt = result; } }).find(tool => tool.label === 'canvas.script.prepare');
        if (!writer) throw new Error('当前画布没有分镜写入工具。');
        await writer.execute(operationKey, args, signal);
        return receipt;
      } }));
    if (readGoalMedia && checkGoalRender) items.push(createGoalMediaTool({ entry, state, update, readGoalMedia, checkGoalRender, goalRevisionSource }));
    if (skills) {
      items.push({
        name: 'skill_load', label: 'skill.load', readOnly: false, replay: 'safe',
        description: '按技能目录 id 加载已安装技能正文',
        parameters: SKILL_LOAD_PARAMETERS,
        execute: async (_toolCallId, args, signal) => {
          const resolved = await resolveSkillPinById(args?.id, signal);
          if (!resolved) throw fail('skill_not_installed: 技能目录里没有这个 id');
          const [resource] = await loadPinnedSkills({ pins: [resolved.pin], signal,
            readVersion: (pin, readSignal) => skills.readVersion(entry, pin, readSignal, entry.turn.turnId) });
          await prepareSkillContext(entry, [resolved.pin], `tool:${_toolCallId}`, entry.turn.turnId, { append: true, skillLoad: true });
          await update(entry, (doc) => {
            const loaded = doc.loadedSkills || [];
            if (!loaded.some((record) => sameSkillPin(record, resource.pin))) doc.loadedSkills = [...loaded, loadedSkillRecord(resource, 'tool', entry.turn.turnId)];
          });
          return { content: [{ type: 'text', text: expandSkillContent('按上面技能的步骤继续当前任务。', [resource]) }] };
        },
      });
    }
    return items;
  }

  const baseHostTools = [...buildTools(canvasId, entry.log, entry.generation, entry.turn, sessionId, { beforeCanvasWrite }), ...hostTools()];
  entry.readOnlyToolNames = new Set(
    baseHostTools.filter((tool) => tool.readOnly === true && tool.label !== 'canvas.generation.propose' && tool.label !== 'skill.script.run').map((tool) => tool.name),
  );
  const tools = baseHostTools.map((tool) => defineTool({
    name: tool.name, description: tool.description + (tool.label === 'canvas.generation.propose'
      ? '。成功提案会结束本轮；plan_update 与本调用同一次响应发出。'
      : tool.label === 'skill.script.run'
        ? '。首次运行需用户确认并结束本轮；plan_update 可与本调用同一次响应发出。'
        : ''), parameters: tool.parameters,
    replay: durableToolReplay(tool), executionMode: 'sequential',
    ...(['media.overview', 'media.inspect', 'media.check', 'media.review'].includes(tool.label)
      ? { outputLimits: { maxBytes: 64 * 1024 * 1024, maxLines: 100000 } }
      : tool.label === GOAL_TEAM_TOOL
        ? { outputLimits: { maxBytes: 512 * 1024, maxLines: 10000 } }
      : ['skill.load', 'skill.file'].includes(tool.label)
        ? { outputLimits: { maxBytes: 128 * 1024, maxLines: 4000 } }
        : {}),
    execute: async (args, api, context) => {
      if (entry.generation.aborted) throw fail('aborted');
      if (entry.generation.pendingInputError) throw fail(entry.generation.pendingInputError.reason);
      if (entry.generation.pendingInput?.state === 'pending') throw fail('supplement_preparation_pending');
      await authorization(entry, entry.turn.turnId);
      try {
        const editedNodeId = entry.input?.goalRevision?.editedNode?.nodeId;
        const targetCanvasId = typeof args?.canvasId === 'string' ? args.canvasId.trim() : '';
        if (editedNodeId && !tool.readOnly && (!targetCanvasId || targetCanvasId === entry.canvasId) &&
          (args?.nodeId === editedNodeId || (tool.label === 'canvas.nodes.align' && args?.nodeIds?.includes(editedNodeId)) || tool.label === 'canvas.document.commit')) {
          throw new Error('当前回合只复检用户手工保存的节点，请保留该节点，反馈需要人工修改的内容。');
        }
        const proposalCount = entry.turn.proposals.length;
        let renderTeam;
        if (entry.superAgent && tool.label === 'canvas.timeline.deliver') {
          const doc = await state(entry, { goalTurnId: entry.turn.turnId });
          const sourceId = doc.active?.goalSourceTurnId;
          renderTeam = doc.active?.goalTeam || (sourceId && goalRevisionSource(doc.turns, sourceId)?.goalTeam);
          requireGoalRenderInputs(renderTeam);
        }
        const revisionBeforeTool = entry.turn.revisionAfter;
        const pendingScriptProposalCount = (entry.turn.scriptProposals || []).filter((item) => item?.status === 'pending').length;
        const resolvedArgs = await resolveSkillToolArgs(tool.label, args, String(api.taskId), context.abortSignal);
        // Bridge tools return {content}; Durable's ToolExecutionResult names it output.
        const { content, ...result } = await runWithBudget(entry, () => tool.execute(String(api.taskId), resolvedArgs, context.abortSignal,
          { executeTool: (name, params, options) => api.executeTool(name, params, context, options),
            reportProgress: (progress) => api.details({ beeftvProgress: progress }, context) }));
        let textDelivered = false;
        if (tool.label === GOAL_TEAM_TOOL && !result.isError && isTextGoalNode(entry.input?.goalNodeScope) && typeof readCanvas === 'function' &&
            !entry.generation.pendingInput && entry.generation.intentEpoch === entry.generation.modelEpoch) {
          const { active } = await state(entry);
          const writer = baseHostTools.find(candidate => candidate.name === 'canvas_node_update');
          const binder = baseHostTools.find(candidate => candidate.name === GOAL_DELIVERY_TOOL);
          if (writer && binder) {
            textDelivered = await deliverScopedGoalText({ active, signal: context.abortSignal,
              readCanvas: () => readCanvas(entry, context.abortSignal, entry.turn.turnId),
              write: async (id, params) => {
                const outcome = await writer.execute(id, params, context.abortSignal);
                if (outcome.isError) throw new Error('原卡写入没有完成');
              },
              bind: delivery => binder.execute(`${api.taskId}:text`, { deliveries: [delivery] }, context.abortSignal,
                { reportProgress: progress => api.details({ beeftvProgress: progress }, context) }),
            });
          }
        }
        if (entry.superAgent && tool.label === 'canvas.timeline.deliver' && !result.isError) {
          const receipt = JSON.parse(content[0].text).result;
          if (receipt.status === 'delivered' && receipt.canvasId === entry.canvasId) {
            const rendered = finalRenderReceipt(renderTeam, receipt, entry.turn.turnId);
            if (rendered) await update(entry, doc => {
              if (doc.active?.turnId !== entry.turn.turnId) throw fail('turn_not_open');
              doc.active.goalTeam = { ...(doc.active.goalTeam || renderTeam), finalRender: rendered };
            });
          }
        }
        entry.generation.toolCalledSinceYield = true;
        if ((!tool.readOnly || entry.turn.revisionAfter !== revisionBeforeTool) && typeof readCanvas === 'function') {
          await refreshStudioDigest(entry, entry.turn.turnId, { selectedNodeIds: entry.input?.selectedNodeIds || [], computeDiff: false, signal: context.abortSignal });
        }
        // Official Durable ends only when every call in this response requests
        // termination. Mixed/failed rounds keep their normal model continuation.
        // 提方案失败时它自己不请求结束，整轮仍按官方规则继续，所以同批计划更新请求结束是安全的。
        const proposed = tool.label === 'canvas.generation.propose' && result.isError !== true && entry.turn.proposals.length > proposalCount;
        const scriptProposed = tool.label === 'skill.script.run' && result.isError !== true &&
          (entry.turn.scriptProposals || []).filter((item) => item?.status === 'pending').length > pendingScriptProposalCount;
        const planWithProposal = tool.label === 'plan.update' && result.isError !== true && (await state(entry))?.roundProposes === true;
        return { ...result, output: content, ...(proposed || scriptProposed || planWithProposal || textDelivered ? { control: { ...result.control, terminate: true } } : {}) };
      } finally { await persistEffects(entry); }
    },
  }));
  let selectedHostTools = tools;
  entry.pluginExtensions = [];
  entry.pluginTools = [];
  entry.goalConfiguration = (scope = entry.input?.goalNodeScope) => {
    const textOnly = isTextGoalNode(scope);
    const textTools = ['canvas_get', 'canvas_node_update', GOAL_TEAM_TOOL, GOAL_DELIVERY_TOOL];
    const allowedTools = [...selectedHostTools.filter(tool => {
      if (textOnly && !textTools.includes(tool.name)) return false;
      if ([GOAL_DELIVERY_TOOL, GOAL_SCRIPT_SAVE_TOOL].includes(tool.name)) return entry.superAgent && entry.generation.permissionMode !== 'read-only';
      return ![GOAL_TEAM_TOOL, GOAL_MEDIA_TOOL].includes(tool.name) || entry.superAgent;
    }), ...(textOnly ? [] : entry.pluginTools)];
    entry.toolNames = allowedTools.map(tool => tool.name);
    const instructions = textOnly ? TEXT_HANDOFF_COORDINATOR_PROMPT
      : entry.superAgent ? `${GOAL_COORDINATOR_PROMPT}\n\n${SYSTEM_PROMPT}` : SYSTEM_PROMPT;
    return { tools: allowedTools, instructions };
  };

  function wrapPluginExtensionForEntry(rawExtension) {
    if (!rawExtension || typeof rawExtension !== 'object') return null;
    if (!Array.isArray(rawExtension.tools) || rawExtension.tools.length === 0) {
      return rawExtension;
    }
    const wrappedTools = rawExtension.tools.map((pluginTool) => defineTool({
      ...pluginTool,
      name: pluginTool.name,
      description: pluginTool.description || pluginTool.name,
      parameters: pluginTool.parameters || { type: 'object', properties: {} },
      replay: durableToolReplay(pluginTool),
      executionMode: pluginTool.executionMode || 'sequential',
      execute: async (args, api, context) => {
        if (entry.generation.aborted) throw fail('aborted');
        if (entry.generation.pendingInputError) throw fail(entry.generation.pendingInputError.reason);
        if (entry.generation.pendingInput?.state === 'pending') throw fail('supplement_preparation_pending');
        if (entry.turn?.turnId) await authorization(entry, entry.turn.turnId);
        const started = Date.now();
        // Plugin tools reach business operations only through this nested call,
        // so the turn's permission mode is enforced here, once, for every plugin.
        const wrappedApi = {
          ...api,
          executeTool: async (toolName, toolParams, callContext = context, options = {}) => {
            const currentMode = entry.permissionMode || entry.generation?.permissionMode || 'canvas';
            if (currentMode === 'read-only' && !entry.readOnlyToolNames?.has(toolName)) {
              const err = new Error(`scope_denied: 本轮助手只能读取（禁止调用 ${toolName}）`);
              err.reason = 'scope_denied';
              throw err;
            }
            return api.executeTool(toolName, toolParams, callContext, options);
          },
        };
        try {
          const rawResult = await runWithBudget(entry, () => pluginTool.execute(args, wrappedApi, context));
          entry.generation.toolCalledSinceYield = true;
          const output = rawResult?.output ?? rawResult?.content ?? [];
          const isError = rawResult?.isError === true;
          entry.log.push({
            toolCallId: String(api?.callId || api?.taskId || '') || null,
            tool: pluginTool.name,
            label: pluginTool.label || pluginTool.name,
            args: args || {},
            isError,
            ms: Date.now() - started,
          });
          return { ...rawResult, output };
        } catch (error) {
          entry.log.push({
            toolCallId: String(api?.callId || api?.taskId || '') || null,
            tool: pluginTool.name,
            label: pluginTool.label || pluginTool.name,
            args: args || {},
            isError: true,
            error: error.message,
            ms: Date.now() - started,
          });
          throw error;
        } finally {
          await persistEffects(entry);
        }
      },
    }));
    return defineExtension({
      ...rawExtension,
      tools: wrappedTools,
    });
  }

  function applyPluginExtensionsToRegistry(rawExtensions) {
    const nextWrapped = (Array.isArray(rawExtensions) ? rawExtensions : [])
      .map((ext) => wrapPluginExtensionForEntry(ext))
      .filter(Boolean);
    for (const prev of entry.pluginExtensions) {
      if (!nextWrapped.some((next) => next.name === prev.name)) {
        registry.uninstall(prev);
      }
    }
    for (const ext of nextWrapped) {
      registry.install(ext);
    }
    entry.pluginExtensions = nextWrapped;
    entry.pluginTools = nextWrapped.flatMap((ext) => ext.tools || []);
    entry.goalConfiguration();
  }

  const operationExtension = defineExtension({
    name: 'beeftv.operations.v1',
    tools,
    hooks: [hook(GenerationTask, {
      afterResponse: async (message, ...rest) => {
        normalizeModelTransportError(message, ...rest);
        // 本次响应是否带提方案调用：同批的 plan_update 也要请求结束本轮，否则官方 Durable 因为
        // 「不是所有调用都请求结束」而多发一轮只为总结的请求。写进 Durable 文档而不是内存，
        // 重启后从工具阶段接着跑时（不会再触发本钩子）仍然生效；每次响应都会重新写。
        const proposes = Array.isArray(message?.content)
          && message.content.some((part) => part?.type === 'toolCall' && (part.name === 'canvas_generation_propose' || part.name === 'skill_script_run'));
        if (((await state(entry))?.roundProposes === true) !== proposes) await update(entry, (doc) => { doc.roundProposes = proposes; });
      },
      beforeRequest: async (request, _runtime, context) => {
        for (;;) {
          if (entry.generation.pendingInputError) throw fail(entry.generation.pendingInputError.reason);
          if (entry.generation.pendingInput?.state === 'pending') await entry.generation.pendingInput.promise;
          if (entry.generation.aborted) throw fail('aborted');
          await authorization(entry, entry.turn.turnId);
          let studioDiff = '';
          if (typeof readCanvas === 'function') {
            studioDiff = await refreshStudioDigest(entry, entry.turn.turnId, { selectedNodeIds: entry.input?.selectedNodeIds || [], computeDiff: true, signal: context.abortSignal });
          }
          if (entry.generation.aborted) throw fail('aborted');
          const nativeDoc = await state(entry);
          const active = nativeDoc.active;
          entry.nativeHistory = await officialNativeHistory(entry, nativeDoc, CTX);
          if (entry.budget) { entry.budget.nativeHistory = entry.nativeHistory; entry.budget.sessionId = entry.sessionId; }
          if (entry.generation.pendingInput?.state === 'pending') continue;
          if (entry.generation.pendingInputError) throw fail(entry.generation.pendingInputError.reason);
          // Only a new decision with current evidence can release a conflict
          // fence. Tool reads and unrelated successful writes cannot release it.
          if (entry.turn.studioReadAvailable === true) entry.turn.canvasContextChanged = false;
          // A recovered generation may already have checkpointed its prepared
          // request before steering was queued. Overlay only missing durable user
          // inputs through the official request hook; the queue still owns their
          // transcript placement. This prevents replaying a stale prepared intent.
          let baseMessages = request.messages;
          // 新会话的条目从固定渠道亲和性之后开始，签名与 cache_control 可以原样复用；
          // 升级前未固定的旧条目签名来自随机上游节点，继续重发会触发 Invalid signature。
          const affinityMinEntryId = typeof nativeDoc?.affinityMinEntryId === 'number' ? nativeDoc.affinityMinEntryId : Infinity;
          if (affinityMinEntryId > 1) {
            const contextView = await _runtime.context(_runtime.conversationId, context);
            const unpinnedAssistants = new Set();
            const unpinnedSignatures = new Set();
            for (let index = 0; index < contextView.entries.length; index += 1) {
              const item = contextView.entries[index];
              if (item.id >= affinityMinEntryId) continue;
              for (const msg of contextView.contributions?.[index] || item.model || []) {
                if (msg?.role !== 'assistant') continue;
                unpinnedAssistants.add(msg);
                for (const block of msg.content || []) {
                  if (block?.type === 'thinking' && typeof block.thinkingSignature === 'string' && block.thinkingSignature) {
                    unpinnedSignatures.add(block.thinkingSignature);
                  }
                }
              }
            }
            if (entry.budget) entry.budget.unpinnedSignatures = unpinnedSignatures;
            baseMessages = downgradeUnpinnedAssistantMessages(baseMessages, unpinnedAssistants);
          } else if (entry.budget) {
            entry.budget.unpinnedSignatures = undefined;
          }
          for (const input of active?.supplementContents || []) {
            if (!JSON.stringify(baseMessages).includes(supplementMarker(input.requestId))) {
              baseMessages = [...baseMessages, { role: 'user', content: supplementContent(input.requestId, input.content), timestamp: Date.now() }];
            }
          }
          let restoredSkillsText = '';
          if (skills) {
            const agent = await _runtime.agent(context);
            const ref = agent.model;
            const model = ref ? _runtime.models.getModel(ref.provider, ref.modelId) : undefined;
            try {
              const projection = await resolveActiveSkills(entry, context.abortSignal);
              const missing = missingSkillResources(baseMessages, projection.resources, model?.contextWindow);
              if (missing.length > 0) {
                restoredSkillsText = restoredSkillMessage(missing).content[0].text;
              }
            } catch (error) {
              entry.generation.skillContextFailure = {
                reason: error?.reason || 'skill_context_unavailable',
                message: error?.message || '技能状态不可用',
              };
              await persistEffects(entry).catch(() => {});
              throw error;
            }
          }
          const studioDigest =
            typeof readCanvas === 'function'
              ? [nativeDoc.studioDigestText, studioDiff].filter(Boolean).join('\n')
              : '';
          let messages = withCurrentStudio(baseMessages, studioDigest, {
            includeStudio: typeof readCanvas === 'function',
            planText: renderPlanSection(nativeDoc?.plan) || '',
            restoredSkillsText,
          });
          const scope = active?.goalNodeScope;
          if (isTextGoalNode(scope)) {
            messages = messages.map((message, index) => message.role !== 'system' ? message : {
              ...message,
              ...(index === 0 ? { sections: { ...message.sections, instructions: TEXT_HANDOFF_COORDINATOR_PROMPT } } : {}),
              ...(message.toolsAdded ? { toolsAdded: message.toolsAdded.map(tool => tool.name === GOAL_TEAM_TOOL
                ? scopedTextTeamTool(tool, scope.kind) : tool) } : {}),
            });
          }
          entry.generation.modelEpoch = active?.intentEpoch || 0;
          await persistEffects(entry);
          if (entry.generation.pendingInput?.state === 'pending') continue;
          if ((active?.intentEpoch || 0) !== entry.generation.intentEpoch) continue;
          if (entry.generation.pendingInputError) throw fail(entry.generation.pendingInputError.reason);
          // Identify generation requests without treating the SDK's separate
          // compaction summarizer request as a user-generation prompt.
          entry.generation.preparedRequests ||= new Set();
          const signature = requestSignature(messages);
          entry.generation.preparedRequests.add(signature);
          if (messages !== request.messages) return { messages };
          return;
        }
      },
      onYield: async answer => {
        if (entry.generation.aborted || entry.generation.pendingInput?.state === 'pending' || entry.generation.pendingInputError) return;
        const doc = await state(entry);
        if (doc?.active?.stopped) return;
        const active = doc?.active;
        const pending = pendingCanvasDeliveries(active);
        const batches = active?.goalDispatches?.length || 0;
        const team = active?.goalTeam;
        const pendingMedia = pendingGoalProposalHandoff(active, entry.turn.proposals);
        const handoff = pendingMedia.length ? JSON.stringify(pendingMedia) : '';
        if (!pending.length && handoff && entry.generation.goalProposalReminder !== handoff) {
          entry.generation.goalProposalReminder = handoff;
          const boards = active.goalProposalHandoff.storyboardNodeIds || [];
          const existing = !team && boards.length ? `先派工独立复检已有分镜 ${boards.join('、')}，通过后用 goal_delivery_bind 绑定原节点。` : '';
          return { continue: `待补的媒体生成单：${handoff}。${existing}直接调用 goal_team_run 继续原目标。已声明媒体任务时用 {} 继续，否则为这些节点派工，填写 media、分镜依赖和用户要求的 acceptance.media。拿到专员真实提案回执后再回复。` };
        }
        if (active?.agentMode === 'super' && team?.awaitingStoryboard?.some(id => !pendingStoryboardBindings(team, id).length) &&
            entry.generation.goalStoryboardResumeBatch !== batches) {
          entry.generation.goalStoryboardResumeBatch = batches;
          return { continue: '已验收的分镜已有画布绑定。直接调用 goal_team_run({}) 继续原媒体任务，复用原任务 ID，无需重新派工。' };
        }
        if (!pending.length && (awaitsStandaloneApproval(entry.turn) || entry.turn.proposals?.length)) return;
        if (isTextGoalNode(active?.goalNodeScope) && !batches && !entry.turn.updatedNodeIds?.length &&
            !entry.generation.textConfirmationReconsidered && retryTextConfirmation(answer)) {
          entry.generation.textConfirmationReconsidered = true;
          return { continue: `重新检查当前用户要求，跳过多余的确认。${textClarificationRule}用户已要求独立审稿且可开工时，现在调用 goal_team_run。` };
        }
        if (isTextGoalNode(active?.goalNodeScope) && team?.status === 'completed' && !pending.length &&
            team.tasks.some(task => task.deliveryRef?.nodeId === active.goalNodeScope.nodeId)) return;
        if (active?.agentMode === 'super') {
          if (batches > (active.goalReviewRound || 0)) {
            await update(entry, draft => { draft.active.goalReviewRound = batches; });
            if (active.goalRevision?.editedNode && active.goalTeam?.tasks.some(task => task.manualDraftNeedsReview)) {
              return { continue: '手工稿尚未验收。向用户说明质检意见或失败原因，等待用户保存下一稿。' };
            }
            if (isTextGoalNode(active.goalNodeScope) && textReviewPaused(team)) {
              return { continue: '原稿补审后仍有必验项未核实，交付暂缓。只简短告知这一结果，无须重写、再派工或更改原卡。' };
            }
            const reminder = pending.length ? `以下已验收稿待落地：${pending.map(task => task.id).join('、')}。首次保存 1 至 8 镜分镜用 goal_delivery_save_script，其余先保存节点再用 goal_delivery_bind。` : '';
            return { continue: '逐项复核用户最初的交付要求及修改意见、当前版本的独立审核结果和实际画布回执。有遗漏时继续补派，需返工时调用 goal_team_run 的 reviseTaskIds。有阻塞时指出具体原因。' + reminder };
          }
          if (pending.length && batches > (active.goalDeliveryRecoveryRound || 0)) {
            await update(entry, draft => { draft.active.goalDeliveryRecoveryRound = batches; });
            const drafts = pending.map(({ id, deliveryKind, version }) => `${id} (${deliveryKind}, ${version})`).join('、');
            return { continue: `画布尚未绑定这些已验收稿（任务 ID、节点类型、稿次）：${drafts}。首次保存 1 至 8 镜分镜用 goal_delivery_save_script（taskId 和 revision）；已有节点或其他交付用对应画布工具保存原稿，再用真实 nodeId 调用 goal_delivery_bind。直接发出工具调用。` };
          }
        }
        if ((doc?.active?.supplementIds?.length || 0) > 0) return;
        if (!entry.superAgent && !entry.generation.unboundReminderSent && entry.turn.createdNodeIds?.length > 0 && typeof readCanvas === 'function') {
          const canvas = await readCanvas(entry, undefined, entry.turn.turnId).catch(() => null);
          const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : [];
          const connections = Array.isArray(canvas?.connections) ? canvas.connections : [];
          const byId = new Map(nodes.map((n) => [n.id, n]));
          const scriptNodes = nodes.filter((n) => n.type === 'script' && (n.metadata?.storyboard?.rows?.length || 0) > 0);
          if (scriptNodes.length > 0) {
            const boundIds = new Set();
            for (const s of scriptNodes) {
              for (const r of s.metadata?.storyboard?.rows || []) {
                if (r.imageNodeId) boundIds.add(r.imageNodeId);
                if (r.videoNodeId) boundIds.add(r.videoNodeId);
              }
            }
            const createdSet = new Set(entry.turn.createdNodeIds);
            const unboundMedia = nodes.filter(
              (n) => createdSet.has(n.id) && (n.type === 'image' || n.type === 'video') && !boundIds.has(n.id),
            );
            const createdImages = nodes.filter((n) => createdSet.has(n.id) && n.type === 'image');
            const unlinkedVideos = createdImages.length > 0
              ? nodes.filter(
                  (n) =>
                    createdSet.has(n.id) &&
                    n.type === 'video' &&
                    !connections.some((e) => e.toNodeId === n.id && byId.get(e.fromNodeId)?.type === 'image'),
                )
              : [];
            if (unboundMedia.length > 0 || unlinkedVideos.length > 0) {
              entry.generation.unboundReminderSent = true;
              const hints = [];
              if (unboundMedia.length > 0) {
                const list = unboundMedia.map((n) => `${n.id}「${n.title || n.type}」`).join('、');
                hints.push(`本轮新建的媒体节点（${list}）尚未通过 canvas_script_row_update 的 imageNodeId/videoNodeId 写回对应分镜行`);
              }
              if (unlinkedVideos.length > 0) {
                const vList = unlinkedVideos.map((n) => `${n.id}「${n.title || n.type}」`).join('、');
                hints.push(`本轮新建的视频节点（${vList}）尚未通过 canvas_edge_create 连接对应的首帧图节点`);
              }
              return {
                continue: `[制作现场检查] ${hints.join('；')}（当前画布 expectedRevision=${canvas.revision}）。请先补齐上述绑定/连线后再回复用户。`,
              };
            }
          }
        }
        if (!entry.generation.planTouchedInTurn || !entry.generation.toolCalledSinceYield) return;
        const prompt = planContinuation(doc?.plan, {
          continuations: entry.generation.planContinuations || 0,
          maxContinuations: maxPlanContinuations,
        });
        if (!prompt) return;
        entry.generation.planContinuations = (entry.generation.planContinuations || 0) + 1;
        entry.generation.toolCalledSinceYield = false;
        return { continue: prompt };
      },
    })],
  });

  registry.install(operationExtension);
  entry.configurePermission = async (mode) => {
    entry.generation.permissionMode = mode;
    const projected = [...buildTools(canvasId, entry.log, entry.generation, entry.turn, sessionId), ...hostTools()];
    const byName = new Map(projected.map((t) => [t.name, t]));
    selectedHostTools = tools.filter((t) => byName.has(t.name)).map((t) => ({ ...t, parameters: byName.get(t.name).parameters }));
    registry.install(defineExtension({ ...operationExtension, tools: selectedHostTools }));
    if (entry.root) {
      await entry.root.configure(entry.goalConfiguration(), CTX);
    }
  };
  entry.reloadPluginExtensions = async (newExtensions) => {
    if (entry.busy) {
      entry.pendingPluginExtensions = Array.isArray(newExtensions) ? [...newExtensions] : [];
      return;
    }
    entry.pendingPluginExtensions = null;
    applyPluginExtensionsToRegistry(newExtensions);
    if (entry.root) {
      await entry.root.configure(entry.goalConfiguration(), CTX);
    }
  };

  if (skills) {
    registry.install(defineExtension({
      name: 'beeftv.skills.v1',
      sections: [
        createSkillCatalogSection({ readCatalog: (signal) => skills.readCatalog(entry, signal, entry.turn.turnId), cache: entry.skillCatalog }),
      ],
    }));
  }
  applyPluginExtensionsToRegistry(await extensions(entry));

  // 渠道缓存亲和性：把 Durable 会话 ID 作为上游缓存路由键。
  // Anthropic 走 metadata.user_id；OpenAI 兼容网关走 prompt_cache_key（仅在模型 compat 开启时）。
  if (models && typeof models.getProviders === 'function') {
    const bound = createModels();
    for (const provider of models.getProviders()) {
      const wrap = (fn) => (model, context, options) => {
        const callerOnPayload = options?.onPayload;
        const nextOptions = {
          ...options,
          sessionId: entry.sessionId,
          ...(model?.api === 'anthropic-messages' ? { metadata: { ...options?.metadata, user_id: entry.sessionId } } : {}),
          onPayload: async (payload, currentModel) => {
            let next = callerOnPayload ? (await callerOnPayload(payload, currentModel)) ?? payload : payload;
            if (
              (currentModel || model)?.api === 'openai-completions' &&
              (currentModel || model)?.compat?.promptCacheKeyMode === 'enabled' &&
              options?.cacheRetention !== 'none' &&
              next &&
              typeof next === 'object' &&
              !next.prompt_cache_key
            ) {
              next = { ...next, prompt_cache_key: entry.sessionId };
            }
            return next;
          },
        };
        return fn.call(provider, model, context, nextOptions);
      };
      bound.setProvider({ ...provider, stream: wrap(provider.stream), streamSimple: wrap(provider.streamSimple) });
    }
    models = bound;
  }
  if (skills) {
    models = guardSkillModelRequests(models, async (model, request, signal) => {
      await authorization(entry, entry.turn.turnId);
      const projection = await resolveActiveSkills(entry, signal);
      if (entry.generation.preparedRequests?.has(requestSignature(request.messages))) {
        if (missingSkillResources(request.messages, projection.resources, model?.contextWindow).length > 0) {
          throw fail('skill_context_changed');
        }
      }
    }, async (error) => {
      entry.generation.skillContextFailure = { reason: error?.reason || 'skill_context_unavailable', message: error?.message || '技能状态不可用' };
      await persistEffects(entry).catch(() => {});
    });
  }

  return { tools: entry.goalConfiguration().tools, models };
}
