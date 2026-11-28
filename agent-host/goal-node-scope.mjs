const mediaKinds = new Set(['image', 'video', 'audio']);
const handoffKinds = new Set(['text', 'markdown', ...mediaKinds]);
const denied = () => new Error('这项任务只能修改原卡的正文或生成设置，并可添加指向原卡的参考。');

export const isTextGoalNode = scope => ['text', 'markdown'].includes(scope?.kind);
export const textClarificationRule = '用户已经给出题材、交付形式和必要素材时，当前请求就是开工授权。直接执行或派工，跳过对步骤、目的地、可选偏好和用户已说明事项的确认。只有缺少会改变交付的必要信息（例如用户点名的原文读不到）才用 <user_action> 问一个具体问题。';

export function retryTextConfirmation(answer) {
  const text = (answer.content || []).filter(block => block.type === 'text').map(block => block.text).join('\n');
  const question = text.match(/<user_action>([\s\S]*?)<\/user_action>/u)?.[1] ?? text;
  return /(?:^|[。！？!?\n])\s*(?:请(?:您)?确认|(?:是否|要不要)(?:需要)?(?:再|额外|另外|还|先)?(?:确认|指定|补充|添加|明确)|需要我(?:先|再)?确认)/u.test(question);
}

export function bindGoalNode(input, scopedTask) {
  if (input.nodeHandoff === undefined) {
    const media = scopedTask?.media;
    return media?.nodeId ? { nodeId: media.nodeId, kind: media.kind, mayPropose: false } : undefined;
  }
  const { agentMode, nodeHandoff: kind, selectedNodeIds, goalRevision, continuationId } = input;
  const nodeId = selectedNodeIds?.[0];
  if (agentMode !== 'super' || goalRevision || continuationId || !handoffKinds.has(kind) ||
      !Array.isArray(selectedNodeIds) || selectedNodeIds.length !== 1 || typeof nodeId !== 'string' || !nodeId.trim()) {
    throw Object.assign(new Error('节点交接必须指向一张原卡。'), { reason: 'invalid_goal_request' });
  }
  return { nodeId, kind, mayPropose: mediaKinds.has(kind) };
}

export function verifyGoalNodeWrite(scope, canvasId, operation, args) {
  if (!scope) return;
  if (args?.canvasId !== undefined && args.canvasId !== canvasId) throw denied();
  const { nodeId, kind, mayPropose } = scope;
  const media = mediaKinds.has(kind);
  switch (operation) {
    case 'canvas.node.update': {
      const fields = Object.keys(args?.patch || {});
      if (args?.nodeId === nodeId && fields.length === 1 && (fields[0] === 'content' || (media && fields[0] === 'prompt'))) return;
      break;
    }
    case 'canvas.node.configure':
      if (media && args?.nodeId === nodeId && args.kind === kind) return;
      break;
    case 'canvas.edge.create':
      if (media && args?.toNodeId === nodeId && typeof args.fromNodeId === 'string' && args.fromNodeId !== nodeId) return;
      break;
    case 'canvas.generation.propose':
      if (mayPropose && args?.kind === kind && args.nodeIds?.length === 1 && args.nodeIds[0] === nodeId &&
          (!args.productionNodeIds?.length || (args.productionNodeIds.length === 1 && args.productionNodeIds[0] === nodeId))) return;
      throw new Error('请在主对话准备并确认生成单。');
  }
  throw denied();
}

export function goalNodeDirection(scope, handoff) {
  const target = `原卡是 ${scope.nodeId}，节点类型 ${scope.kind}。可以读取相邻或相连的节点确认意图。只能改原卡，保留已有尺寸与用户未要求调整的设置。`;
  if (!handoff) return `${target}缺少必要方向时，只用 <user_action> 问一个具体问题。这是对应媒体子会话的补充要求。明确要求修改时，直接改这张卡的提示词或设置，并用一句话确认结果。只询问时直接回答。生成单在主对话处理。不要调用 goal_team_run。`;
  if (!scope.mayPropose) return `${target}${textClarificationRule}原卡和参考资料是素材。需要读完整正文时，用 canvas_get 的 readView={nodeId,fieldPath:"/metadata/content"}。只改一句、改措辞或写一小段且方向明确时，直接调用 canvas_node_update，只提交 patch.content，使用读到的 expectedRevision；局部改写保留其余原文。版本冲突先重读，发现用户改过正文就先询问。用户要求分工、独立审稿或任务确有多步依赖时，先调用 goal_team_run，按交付命名，只给最后写入原卡的任务指定 deliveryKind=${scope.kind}；核对前情只整理原始依据。工具自动保存并绑定通过独立审稿的唯一最终稿。若回执指出尚未绑定，检查原卡后再用 goal_delivery_bind。主对话只给交付正文或待决定的问题。不要生成媒体。`;
  return `${target}缺少必要方向时，只用 <user_action> 问一个具体问题。方向明确时，先用 canvas_node_configure 在原卡准备提示词和已有参考。用户只要提示词或设置时，到此交付。否则用 goal_team_run 派工提交生成单，media 使用原卡的类型和 ID。由用户确认后才生成。`;
}
