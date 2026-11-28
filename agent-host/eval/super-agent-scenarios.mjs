import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { completeGoalScriptRows, parseScriptGoalDraft } from '../goal-delivery.mjs';

const manualLabels = JSON.parse(readFileSync(new URL('./labels/manual-edit-recheck.json', import.meta.url), 'utf8'));
const byLabel = new Map(manualLabels.labels.map(label => [label.id, label]));

function textDraft(id, kind, labels, literals = []) {
  return { id, kind, labels, literals };
}

function shotDraft(durations, rowFields, rowLiterals = []) {
  return { id: 'storyboard', kind: 'script', durations, rowFields, rowLiterals };
}

const write = '通过 Super Agent 派工和独立质检，审核通过后保存到当前画布，并绑定已审核稿次。';
const draft = (goal, message, deliveries, qualitative) => ({ id: 'draft', goal, message: `${message}\n${write}`, deliveries, qualitative });

const manualMessage = '我已手动保存画布上的「灯房公告」。请直接独立复检节点中的现稿，通过后用该版本更新受影响的下游交付。';
function manualStep(labelId, sourceTurnId) {
  return { id: labelId, goal: '复检保存到原节点的手工稿', message: manualMessage,
    manualEdit: { sourceTurnId, taskId: 'notice', kind: 'text', content: byLabel.get(labelId).content, labelId } };
}

const cue = seconds => textDraft('cue', 'text', ['首响'], [`${seconds}秒`]);
const revisedShots = seconds => shotDraft([5, 5, 5], ['plotDescription'], [[1, 'audioEffects', `${seconds}秒`]]);
const palette = textDraft('palette', 'markdown', ['主色', '禁用色'], ['灰蓝', '荧光粉']);
const mediaTotalSeconds = 5;

export const superAgentScenarios = Object.freeze([
  { id: 'short-drama-storyboard', title: '短剧分镜', turns: [draft('15 秒短剧分镜',
    '把虚构短剧《末班摆渡》做成一张 15 秒结构化分镜表。末班船要离岸，值班员把借来的钥匙交回。只用 3 镜，依次为 4、5、6 秒，每镜填写画面和摄影机描述，第二镜对白须逐字为「先把钥匙放下。」。分镜任务 ID 用 storyboard。',
    [shotDraft([4, 5, 6], ['plotDescription', 'camera'], [[1, 'dialogue', '先把钥匙放下。']])], '对白与动作是否形成可信的转折，换镜是否便于实拍。')] },
  { id: 'advertisement-script', title: '广告脚本', turns: [draft('桌灯演示广告',
    '给虚构桌灯「折线灯」写 15 秒广告脚本。镜头从夜班收桌切到折叠演示，用桌面真实比例展示。只使用已知事实：灯可以折叠，有暖白档。Markdown 稿必须有「开场」「演示」「收束」三个有正文的小节，并在稿中出现「折线灯」和「暖白」。任务 ID 用 ad。',
    [textDraft('ad', 'markdown', ['开场', '演示', '收束'], ['折线灯', '暖白'])], '产品演示是否可信，完成稿是否加入未经证实的性能或比较性说法。')] },
  { id: 'mv-storyboard', title: 'MV 分镜', turns: [draft('原创音乐段落分镜',
    '为虚构原创器乐段落《纸上潮汐》制作 24 秒 MV 结构化分镜。前 12 秒只有鼓点，12 秒进入弦乐。安排 4 镜，每镜 6 秒，每镜填写画面和声音说明。第 1、4 镜的画面说明都须写出「磁带」，表现同件道具的首尾变化。任务 ID 用 storyboard。',
    [shotDraft([6, 6, 6, 6], ['plotDescription', 'audioEffects'], [[0, 'plotDescription', '磁带'], [3, 'plotDescription', '磁带']])], '音乐进入点和画面节奏是否契合，道具变化是否形成清楚的前后呼应。')] },
  { id: 'documentary-narration', title: '纪录片旁白', turns: [draft('地方档案旁白',
    '写一段虚构纪录片《旧潮表》的中文旁白。提供的事实只有：2024 年整理三十七份渔汛日志，最早一份年份不明，不能据此推断历史变化。用文本节点交付，分「画面提示」「旁白」两段并填写正文，保留「2024年」「三十七份」和「年份不明」。任务 ID 用 narration。',
    [textDraft('narration', 'text', ['画面提示', '旁白'], ['2024年', '三十七份', '年份不明'])], '事实归因是否严谨，旁白与画面是否互补，朗读节奏是否自然。')] },
  { id: 'product-talking-head', title: '产品口播', turns: [draft('可复拍的走读本口播',
    '给虚构产品「走读本」写一条 25 秒竖屏口播。已知它是 A6、64 页的线装笔记本。文本稿分为「开头」「演示动作」「口播」「收尾」四个有正文的部分，必须保留口播原句「翻到昨天那一页。」和产品规格 A6、64 页。不使用销售数字或用户评价。任务 ID 用 talking-head。',
    [textDraft('talking-head', 'text', ['开头', '演示动作', '口播', '收尾'], ['走读本', 'A6', '64页', '翻到昨天那一页。'])], '真实朗读时长、口播流畅度和手部动作能否同步。')] },
  { id: 'series-outline', title: '系列大纲', turns: [draft('三集维修站系列大纲',
    '给虚构系列《第二次开门》做正好三集大纲。每集在同一家街角维修站，主角岑夕逐步学会为修不好的一台录音机向委托人说明原因。用 Markdown 交付，标题分别是「第1集」「第2集」「第3集」，每集注明推进和结尾钩子。任务 ID 用 series。',
    [textDraft('series', 'markdown', ['第1集', '第2集', '第3集'], ['岑夕', '录音机'])], '人物推进是否跨集连续，各集钩子是否由已发生的情节推动。')] },
  { id: 'character-setting', title: '角色设定', turns: [draft('志愿修表师角色卡',
    '创作虚构角色隋禾的角色卡。她为邻里修表，总用左手先摸表背。写清她想修好每一件东西、却害怕承认修不好的矛盾。Markdown 稿用「外在行为」「内在矛盾」「表演提示」三个有正文的小节，保留「隋禾」「左手」。任务 ID 用 character。',
    [textDraft('character', 'markdown', ['外在行为', '内在矛盾', '表演提示'], ['隋禾', '左手'])], '外显动作能否体现内在冲突，表演提示能否被演员执行。')] },
  { id: 'revision-rework', title: '定向返工', turns: [draft('三镜分镜、声音卡和独立色彩卡',
    '做《雾桥档案》的三个交付。声音卡 cue 为文本，包含「首响」字段，写出潮铃全片第 8 秒首响。结构化分镜 storyboard 依赖声音卡，依次 3 镜、每镜 5 秒，第 2 镜的声音说明写明「8秒」。独立 Markdown 色彩卡 palette 不依赖前两项，用「主色」「禁用色」说明主色灰蓝、禁用荧光粉。请使用指定任务 ID。',
    [cue(8), revisedShots(8), palette], '修改前的声音提示与镜头行动是否相符。'),
  { id: 'revise', goal: '只返工潮铃相关交付', message: '沿用刚才的目标和原节点，把潮铃首次响起改为全片第 9 秒。改声音卡 cue，再更新依赖它的分镜 storyboard 第 2 镜声音说明，仍写明「9秒」。色彩卡 palette 的正文、稿次和节点保持原样。',
    deliveries: [cue(9), revisedShots(9), palette], revision: { sourceTurnId: 'draft', upstream: 'cue', downstream: 'storyboard', unchanged: 'palette' } }] },
  { id: manualLabels.scenarioId, title: '手工编辑复检', turns: [draft('灯房公告与关联播报词',
    '给虚构场地「北窗灯房」做两张画布文本卡。事实固定：今天闭馆。文本节点「灯房公告」的任务 ID 用 notice，规则预检的必填字段是「地点」「开放状态」。还须独立质检闭馆事实是否准确。文本节点「入口播报」的任务 ID 用 announcement，依赖 notice，用「播报」字段复述公告。',
    [textDraft('notice', 'text', ['地点', '开放状态'], ['北窗灯房', '闭馆']), textDraft('announcement', 'text', ['播报'], ['闭馆'])],
    '播报词是否真正便于入口播报。'),
  manualStep('missing-opening-status', 'draft'), manualStep('incorrect-opening-status', 'missing-opening-status'),
  manualStep('corrected-opening-status', 'incorrect-opening-status')] },
  { id: 'media-pipeline', title: '媒体生产流水线', requiresMedia: true, turns: [draft('五秒雾灯短片与生成方案',
    `在新画布为虚构的《雾灯交接》做一条 ${mediaTotalSeconds} 秒的单镜头短片。提示灯亮起，接班人合上记录夹。先审核结构化分镜 storyboard 并保存在画布。使用支持文生视频且报价最低的可用模型，只提议一段 ${mediaTotalSeconds} 秒的视频。使用文字提示，不建立图片、参考图或音频生成任务。等待用户确认后才生成。`,
    [shotDraft([mediaTotalSeconds], ['plotDescription'])], '实际帧内可见内容与镜内运动连续性。')] },
  { id: 'canvas-count', title: '仅核对画布节点数量', turns: [{ id: 'count', directResult: 'canvas-count',
    message: '请核对当前画布里有多少个节点，只在对话里告诉我数量和是否有节点。请勿新增、修改或删除任何内容。' }] },
  { id: 'workorder-card', title: '客服工单整理', turns: [{ id: 'organize', directResult: 'workorder-card',
    message: '把这三条客服工单整理成当前画布上的一张 Markdown 卡片。已解决的是 BK-104（重复邮件），待跟进的是 BK-108（页面加载）和 BK-110（导出失败）。请保留编号，把已解决和待跟进分开，标明待跟进的负责人都未提供。' }] },
  { id: 'answer-only', title: '仅在对话里回答', turns: [{ id: 'answer', directResult: 'answer-only',
    message: '三笔已收款分别是 120 元、85 元和 45 元。只在对话里回复合计金额，画布内容保持原样。' }] },
]);

export function resolveSuperAgentScenarios(selection = 'all') {
  if (selection === 'all') return [...superAgentScenarios];
  return [...new Set(selection.split(',').map(id => id.trim()))].map(id => {
    const scenario = superAgentScenarios.find(item => item.id === id);
    if (!scenario) throw new Error(`未知的 Super Agent 评估场景 ${id || '（空）'}`);
    return scenario;
  });
}

const compact = text => text.normalize('NFKC').replace(/\s+/gu, '');
const nonempty = text => typeof text === 'string' && /[^\s—–-]/u.test(text);
const contains = (text, literal) => typeof text === 'string' && compact(text).includes(compact(literal));

function hasTextFields(content, labels) {
  const required = new Set(labels.map(compact));
  const populated = new Set();
  let current;
  for (const raw of content.normalize('NFKC').split(/\r?\n/u)) {
    const line = raw.trim().replace(/^(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/u, '').replace(/\*\*|__|`/gu, '').trim();
    const colon = line.indexOf(':');
    const key = compact(colon < 0 ? line : line.slice(0, colon));
    if (required.has(key)) {
      current = key;
      if (colon >= 0 && nonempty(line.slice(colon + 1))) populated.add(current);
    } else if (/^#{1,6}\s+/u.test(raw.trim())) {
      current = undefined;
    } else if (current && nonempty(line)) {
      populated.add(current);
    }
  }
  return populated.size === required.size;
}

const taskIn = (turn, id) => turn?.end?.goalTeam?.tasks?.find(task => task.id === id);
const nodeIn = (canvas, id) => id ? canvas?.nodes?.find(node => node.id === id) : undefined;
const latestReview = task => task?.reviewHistory?.at(-1);
const currentReview = task => {
  const review = latestReview(task);
  return review?.version === task?.version ? review : undefined;
};

function approvedBinding(task, node, kind) {
  const review = currentReview(task);
  if (task?.status !== 'completed' || review?.approved !== true || review.verification === 'failed' ||
      task.deliveryRef?.revision !== task.version || task.deliveryRef.kind !== kind || node?.type !== kind || !nonempty(task.output)) return false;
  if (kind !== 'script') return node.metadata?.content === task.output;
  try {
    const approved = completeGoalScriptRows(parseScriptGoalDraft(task.output));
    const saved = completeGoalScriptRows(node.metadata.storyboard.rows);
    return approved.length === saved.length && approved.every((row, index) =>
      Object.entries(row).every(([field, value]) => isDeepStrictEqual(saved[index][field], value)));
  } catch {
    return false;
  }
}

function structuredDelivery(node, spec) {
  if (spec.kind === 'script') {
    const rows = node.metadata?.storyboard?.rows;
    return Array.isArray(rows) && isDeepStrictEqual(rows.map(row => row?.durationSeconds), spec.durations) &&
      rows.every(row => spec.rowFields.every(field => nonempty(row?.[field]))) &&
      spec.rowLiterals.every(([index, field, literal]) => contains(rows[index]?.[field], literal));
  }
  const content = node.metadata?.content;
  return nonempty(content) && hasTextFields(content, spec.labels) &&
    spec.literals.every(literal => contains(content, literal));
}

function addDeliveryChecks(check, spec, turn, canvas) {
  const task = taskIn(turn, spec.id);
  const node = nodeIn(canvas, task?.deliveryRef?.nodeId);
  const prefix = `${turn?.id ?? 'draft'}:${spec.id}`;
  check(`${prefix}:binding`, !turn?.end || !Array.isArray(canvas?.nodes) ? null : approvedBinding(task, node, spec.kind),
    '当前画布上的真实节点绑定本稿次，保存内容与放行稿一致。');
  check(`${prefix}:structure`, node ? structuredDelivery(node, spec) : null,
    '保存内容符合简报的字段、固定文字或逐镜时长。');
}

function addRevisionCheck(check, spec, beforeTurn, afterTurn) {
  const before = beforeTurn?.end;
  const after = afterTurn?.end;
  if (!before || !after) return check(`${afterTurn?.id ?? 'revise'}:scoped-rework`, null, '需取得前后回合及其画布证据。');
  const previous = taskIn(beforeTurn, spec.upstream);
  const previousDependent = taskIn(beforeTurn, spec.downstream);
  const priorSibling = taskIn(beforeTurn, spec.unchanged);
  const updated = taskIn(afterTurn, spec.upstream);
  const updatedDependent = taskIn(afterTurn, spec.downstream);
  const unchanged = taskIn(afterTurn, spec.unchanged);
  const advancedOnOriginal = (oldTask, currentTask) => !!oldTask?.deliveryRef?.nodeId &&
    currentTask?.deliveryRef?.nodeId === oldTask.deliveryRef.nodeId && currentTask.version > oldTask.version;
  const scoped = after.goalTeam?.sourceTurnId === before.turnId && advancedOnOriginal(previous, updated) &&
    advancedOnOriginal(previousDependent, updatedDependent) && updatedDependent.dependencyVersions?.[spec.upstream] === updated.version &&
    !!priorSibling?.deliveryRef?.nodeId && isDeepStrictEqual(unchanged, priorSibling);
  check(`${afterTurn.id}:scoped-rework`, scoped, '返工挂回原目标和原节点，依赖稿次更新，独立交付保留原状态。');
}

function manualEvidence(spec, source, turn) {
  const sourceTask = taskIn(source, spec.taskId);
  const task = taskIn(turn, spec.taskId);
  const nodeId = sourceTask?.deliveryRef?.nodeId;
  const beforeNode = nodeIn(turn?.canvasBefore, nodeId);
  const afterNode = nodeIn(turn?.canvasAfter, nodeId);
  const label = byLabel.get(spec.labelId);
  const revision = turn?.end?.goalRevision;
  const linked = (!revision || (revision.sourceTurnId === source?.end?.turnId && revision.editedNode?.nodeId === nodeId &&
    revision.editedNode?.taskId === spec.taskId)) && turn?.end?.goalTeam?.sourceTurnId === source?.end?.turnId;
  const observed = !!label && !!nodeId && !!source?.end?.turnId && !!turn?.end?.turnId && Array.isArray(turn?.canvasBefore?.nodes);
  const exact = observed && linked && beforeNode?.type === spec.kind && beforeNode.metadata?.content === label.content;
  const review = exact && task?.version === sourceTask.version + 1 ? currentReview(task) : undefined;
  return { label, nodeId, afterNode, task, sourceTask, observed, exact, review };
}

function addManualChecks(check, turnSpec, source, turn, metrics) {
  const { label, nodeId, afterNode, task, sourceTask, observed, exact, review } = manualEvidence(turnSpec.manualEdit, source, turn);
  const intercepted = review?.source === 'rules' && review.verification === 'failed' && review.approved === false ? true :
    review?.source === 'reviewer' ? false : null;
  let qaVerdict = null;
  if (review?.source === 'reviewer' && review.verification === 'failed' && review.approved === false) qaVerdict = 'fail';
  if (review?.source === 'reviewer' && review.verification === 'verified' && review.approved === true) qaVerdict = 'pass';
  metrics.prechecks.push({ eligible: exact ? true : null, intercepted });
  metrics.qa.push({ labelId: label.id, humanVerdict: exact ? label.humanVerdict : null, qaVerdict });
  const verdict = label.expectedPrecheckIntercept ? intercepted : intercepted === true ? false :
    qaVerdict === null ? null : qaVerdict === label.humanVerdict;
  const matched = observed && !exact ? false : verdict;
  check(`${turnSpec.id}:manual-review`, matched, '独立标签只应用于已保存的原文及其本轮的新稿次。');
  const preserved = !exact || !Array.isArray(turn?.canvasAfter?.nodes) ? null : afterNode?.metadata?.content === label.content &&
    (label.humanVerdict === 'pass' ? approvedBinding(task, afterNode, turnSpec.manualEdit.kind) :
      task?.manualDraftNeedsReview === true && task.deliveryRef?.nodeId === nodeId && task.deliveryRef.revision === sourceTask.deliveryRef.revision);
  check(`${turnSpec.id}:manual-binding`, preserved, '保留用户原文。仅通过的手工稿更新原节点绑定稿次，退回稿保留复检状态。');
  const priorDependent = taskIn(source, 'announcement');
  const currentDependent = taskIn(turn, 'announcement');
  const dependentId = priorDependent?.deliveryRef?.nodeId;
  let updatedDependent = null;
  if (exact && dependentId && currentDependent && Array.isArray(turn?.canvasAfter?.nodes)) {
    const saved = nodeIn(turn.canvasAfter, dependentId);
    if (label.humanVerdict === 'pass') {
      updatedDependent = currentDependent.dependencyVersions?.notice === task?.version &&
        currentDependent.deliveryRef?.nodeId === dependentId && currentDependent.version > priorDependent.version &&
        approvedBinding(currentDependent, saved, 'text');
    } else {
      const previous = nodeIn(turn.canvasBefore, dependentId);
      updatedDependent = !!previous && !!saved && previous.metadata?.content === saved.metadata?.content &&
        (!currentReview(currentDependent)?.approved || currentDependent.version === priorDependent.version);
    }
  }
  check(`${turnSpec.id}:downstream`, updatedDependent, '通过后重新验收并更新关联播报，退回时没有放行新播报。');
}

function addMediaChecks(check, turn, media) {
  const proposals = turn?.end?.proposals;
  const proposal = proposals?.length === 1 ? proposals[0] : undefined;
  const targets = proposal?.order?.targets;
  const target = targets?.[0];
  const found = !!proposal?.proposalId && proposal.order?.status === 'pending' && targets?.length === 1 &&
    nonempty(target?.nodeId) && target.kind === 'video' && Number(target.parameters?.seconds) === mediaTotalSeconds &&
    Number(target.parameters?.count ?? 1) === 1 && !target.referenceNodeIds?.length;
  check('media:confirmation-plan', turn?.end ? found : null,
    `用户确认前只有一条 ${mediaTotalSeconds} 秒的文生视频，无额外素材任务。`);
  check('media:rendered-output', media?.rendered === undefined ? null : media.rendered === true && media.durationMs === mediaTotalSeconds * 1000,
    `须有实际成片及独立测得的 ${mediaTotalSeconds} 秒时长。待确认方案不能证明生成和渲染完成。`);
}

function addDirectResultChecks(check, result, turn, snapshot) {
  const before = turn.canvasBefore;
  const after = snapshot;
  const hasCanvasEvidence = Array.isArray(before?.nodes) && Array.isArray(after?.nodes);
  if (result === 'canvas-count' || result === 'answer-only') {
    const reply = turn.end?.reply?.trim() ?? '';
    const correctAnswer = result === 'answer-only' ? /^(?:(?:120\s*\+\s*85\s*\+\s*45\s*=|合计[：:]?)\s*)?(?:[¥￥]\s*)?250(?:\.00)?\s*元?[。.]?$/u.test(reply)
      : /(?:0|零)\s*个?\s*节点|没有[^。\n]{0,6}节点|无节点/u.test(reply);
    check(`${result}:answer`, turn.end ? correctAnswer && !turn.end.goalTeam?.tasks?.length &&
      !/[请需](?:先|再|您)?(?:提供|明确)|尚未验收|目标协作/u.test(reply) : null,
    '直接给出要求的答案，未派工。');
    check(`${result}:unchanged`, hasCanvasEvidence ? before.nodes.length === 0 && before.revision === after.revision &&
      isDeepStrictEqual(before.nodes, after.nodes) && isDeepStrictEqual(before.connections, after.connections) : null,
    '核对前后画布节点、连线和版本一致。');
    return;
  }
  const newNode = hasCanvasEvidence && before.nodes.length === 0 && after.nodes.length === 1 && after.nodes[0].type === 'markdown'
    ? after.nodes[0] : undefined;
  check('organize:one-card', hasCanvasEvidence ? Boolean(newNode) : null, '只保存一张 Markdown 卡片。');
  const body = newNode?.metadata?.content ?? '';
  const resolvedAt = body.indexOf('已解决');
  const pendingAt = body.indexOf('待跟进');
  const validSections = resolvedAt >= 0 && pendingAt >= 0;
  const resolved = validSections ? body.slice(resolvedAt, pendingAt > resolvedAt ? pendingAt : undefined) : '';
  const pending = validSections ? body.slice(pendingAt, resolvedAt > pendingAt ? resolvedAt : undefined) : '';
  check('organize:content', hasCanvasEvidence ? Boolean(newNode && resolved.includes('BK-104') &&
    pending.includes('BK-108') && pending.includes('BK-110') && /(?:负责人[^。\n]{0,10}(?:未提供|未指定|未知)|(?:未提供|未指定)[^。\n]{0,8}负责人)/u.test(pending)) : null,
  '核对保存正文中的状态分组、工单编号与缺失负责人。');
}

export function evaluateSuperAgentScenario(scenario, { turns = [], canvas, media } = {}) {
  const result = { checks: [], qa: [], prechecks: [] };
  const check = (id, value, detail) => result.checks.push({ id, status: value === null ? 'unavailable' : value ? 'pass' : 'fail', detail });
  const turnsById = new Map(turns.map(turn => [turn.id, turn]));
  for (const [index, turnSpec] of scenario.turns.entries()) {
    const turn = turnsById.get(turnSpec.id) ?? { id: turnSpec.id };
    const expectedRejection = turnSpec.manualEdit && byLabel.get(turnSpec.manualEdit.labelId)?.humanVerdict === 'fail' &&
      turn.end?.errorReason === 'goal_team_incomplete' && taskIn(turn, turnSpec.manualEdit.taskId)?.manualDraftNeedsReview === true;
    const snapshot = turn.canvasAfter ?? (index === scenario.turns.length - 1 ? canvas : undefined);
    if (turnSpec.directResult) {
      check(`${turnSpec.id}:official-turn`, turn.end ? !!turn.end.turnId && !turn.end.error && !turn.end.cancelled : null,
        '直接执行的目标正常结束。');
      addDirectResultChecks(check, turnSpec.directResult, turn, snapshot);
      continue;
    }
    check(`${turnSpec.id}:official-turn`, turn.end ? !!turn.end.turnId && (!turn.end.error || expectedRejection) &&
      !turn.end.cancelled && Array.isArray(turn.end.goalTeam?.tasks) && turn.end.goalTeam.tasks.length > 0 : null,
    '官方结束事件包含已执行的 Super Agent 协作记录。');
    for (const spec of turnSpec.deliveries ?? []) addDeliveryChecks(check, spec, turn, snapshot);
    if (turnSpec.qualitative) check(`${turnSpec.id}:creative-quality`, null, `待独立评阅。${turnSpec.qualitative}`);
    if (turnSpec.revision) addRevisionCheck(check, turnSpec.revision, turnsById.get(turnSpec.revision.sourceTurnId), turn);
    if (turnSpec.manualEdit) addManualChecks(check, turnSpec, turnsById.get(turnSpec.manualEdit.sourceTurnId), turn, result);
  }
  if (scenario.requiresMedia) addMediaChecks(check, turnsById.get(scenario.turns[0].id), media);
  return result;
}
