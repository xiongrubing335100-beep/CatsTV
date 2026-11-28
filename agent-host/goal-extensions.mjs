import { awaitsStandaloneApproval } from './canvas-turn.mjs';
import { approvedGoalTask, createGoalDeliveryTool, createGoalScriptSaveTool, deliverScopedGoalText,
  goalTaskBindings, GOAL_DELIVERY_TOOL, GOAL_SCRIPT_SAVE_TOOL, guardScopedGoalTextWrite, pendingCanvasDeliveries, verifyDelivery } from './goal-delivery.mjs';
import { createGoalMediaTool, finalRenderReceipt, GOAL_MEDIA_TOOL, pendingGoalProposalHandoff, requireGoalRenderInputs } from './goal-media.mjs';
import { isTextGoalNode, retryTextConfirmation, textClarificationRule, verifyGoalNodeWrite } from './goal-node-scope.mjs';
import { pendingStoryboardBindings, requireBoundStoryboards, storyboardPrerequisites } from './goal-storyboard.mjs';
import { createGoalTeamTool, goalRevisionSource, GOAL_COORDINATOR_PROMPT, GOAL_TEAM_TOOL, scopedTextTeamTool } from './goal-team-tool.mjs';
import { textTaskReviewPaused } from './goal-text-review.mjs';
import { GOAL_WORKER_ROLES } from './goal-workers.mjs';
import { SYSTEM_PROMPT } from './system-prompt.mjs';

const TEXT_HANDOFF_COORDINATOR_PROMPT = `你是 BeefTV Super Agent，负责当前选中文字卡。遵循用户本轮要求和原卡范围。${textClarificationRule}用户要求派工、核对前情或独立审稿且已给足信息时，第一步调用 goal_team_run，即使交付只有一句。短文用一个写作任务，独立审稿由工具负责。明确要求查前情时才加前情任务并用 dependsOn 连接。简报保留用户给的事实和画面线索。acceptance.checks 要忠实表达用户本轮的约束，可以改述但不能改变含义。未指定的内容和规格不能变成验收条件。只有要写回原卡的稿件才设 deliveryKind。工具通过独立审稿后保存并绑定。无需协作的明确单句改写直接写回。主对话只给已保存的正文或确实需要用户回应的问题。`;

export function createGoalExtensions({ entry, state, update, canvasId, sessionId, buildTools, authorization,
  readCanvas, readGoalMedia, checkGoalRender, getModels, runWithBudget }) {
  async function beforeCanvasWrite(operation, args, signal, specialist) {
    const nodeScope = entry.input?.goalNodeScope;
    verifyGoalNodeWrite(nodeScope, canvasId, operation, args);
    if (isTextGoalNode(nodeScope) && operation === 'canvas.node.update') {
      const { active } = await state(entry);
      await guardScopedGoalTextWrite(active, nodeScope, args, () => readCanvas?.(entry, signal, entry.turn.turnId));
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

  function tools() {
    const items = [];
    items.push(createGoalTeamTool({ entry, getModels, state, update, authorization, readCanvas,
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
    return items;
  }

  async function beforeTool(tool, args) {
    const editedNodeId = entry.input?.goalRevision?.editedNode?.nodeId;
    const targetCanvasId = typeof args?.canvasId === 'string' ? args.canvasId.trim() : '';
    if (editedNodeId && !tool.readOnly && (!targetCanvasId || targetCanvasId === entry.canvasId) &&
      (args?.nodeId === editedNodeId || (tool.label === 'canvas.nodes.align' && args?.nodeIds?.includes(editedNodeId)) || tool.label === 'canvas.document.commit')) {
      throw new Error('当前回合只复检用户手工保存的节点，请保留该节点，反馈需要人工修改的内容。');
    }
    let renderTeam;
    if (entry.superAgent && tool.label === 'canvas.timeline.deliver') {
      const doc = await state(entry, { goalTurnId: entry.turn.turnId });
      const sourceId = doc.active?.goalSourceTurnId;
      renderTeam = doc.active?.goalTeam || (sourceId && goalRevisionSource(doc.turns, sourceId)?.goalTeam);
      requireGoalRenderInputs(renderTeam);
    }
    return renderTeam;
  }

  async function afterTool(tool, result, content, renderTeam, baseHostTools, api, context) {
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
          if (doc.active?.turnId !== entry.turn.turnId) throw Object.assign(new Error('turn_not_open'), { reason: 'turn_not_open' });
          doc.active.goalTeam = { ...(doc.active.goalTeam || renderTeam), finalRender: rendered };
        });
      }
    }
    return textDelivered;
  }

  function projectTextTools(messages, scope) {
    if (isTextGoalNode(scope)) {
      messages = messages.map((message, index) => message.role !== 'system' ? message : {
        ...message,
        ...(index === 0 ? { sections: { ...message.sections, instructions: TEXT_HANDOFF_COORDINATOR_PROMPT } } : {}),
        ...(message.toolsAdded ? { toolsAdded: message.toolsAdded.map(tool => tool.name === GOAL_TEAM_TOOL
          ? scopedTextTeamTool(tool, scope.kind) : tool) } : {}),
      });
    }
    return messages;
  }

  async function onYield(answer, active) {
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
    if (!pending.length && (awaitsStandaloneApproval(entry.turn) || entry.turn.proposals?.length)) return null;
    if (isTextGoalNode(active?.goalNodeScope) && !batches && !entry.turn.updatedNodeIds?.length &&
        !entry.generation.textConfirmationReconsidered && retryTextConfirmation(answer)) {
      entry.generation.textConfirmationReconsidered = true;
      return { continue: `重新检查当前用户要求，跳过多余的确认。${textClarificationRule}用户已要求独立审稿且可开工时，现在调用 goal_team_run。` };
    }
    if (isTextGoalNode(active?.goalNodeScope) && team?.status === 'completed' && !pending.length &&
        team.tasks.some(task => task.deliveryRef?.nodeId === active.goalNodeScope.nodeId)) return null;
    if (active?.agentMode === 'super') {
      if (batches > (active.goalReviewRound || 0)) {
        await update(entry, draft => { draft.active.goalReviewRound = batches; });
        if (active.goalRevision?.editedNode && active.goalTeam?.tasks.some(task => task.manualDraftNeedsReview)) {
          return { continue: '手工稿尚未验收。向用户说明质检意见或失败原因，等待用户保存下一稿。' };
        }
        const reminder = pending.length ? `以下已验收稿待落地：${pending.map(task => task.id).join('、')}。首次保存 1 至 8 镜分镜用 goal_delivery_save_script，其余先保存节点再用 goal_delivery_bind。` : '';
        if (team?.tasks.some(textTaskReviewPaused)) {
          return { continue: '有文字稿仍有必验项未核实。保留该稿，说明暂缓原因，无须重写或重新派这项任务。' + reminder };
        }
        return { continue: '逐项复核用户最初的交付要求及修改意见、当前版本的独立审核结果和实际画布回执。有遗漏时继续补派，需返工时调用 goal_team_run 的 reviseTaskIds。有阻塞时指出具体原因。' + reminder };
      }
      if (pending.length && batches > (active.goalDeliveryRecoveryRound || 0)) {
        await update(entry, draft => { draft.active.goalDeliveryRecoveryRound = batches; });
        const drafts = pending.map(({ id, deliveryKind, version }) => `${id} (${deliveryKind}, ${version})`).join('、');
        return { continue: `画布尚未绑定这些已验收稿（任务 ID、节点类型、稿次）：${drafts}。首次保存 1 至 8 镜分镜用 goal_delivery_save_script（taskId 和 revision）；已有节点或其他交付用对应画布工具保存原稿，再用真实 nodeId 调用 goal_delivery_bind。直接发出工具调用。` };
      }
    }
  }

  function configuration(scope, selectedHostTools) {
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
  }

  return { configuration, beforeCanvasWrite, tools, beforeTool, afterTool, projectTextTools, onYield };
}
