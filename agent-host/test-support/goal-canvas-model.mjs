// Local deterministic provider used to exercise real chat, storage, permissions and canvas writes.
// The first director draft has an invalid total duration, and the second has an incorrect in-shot cue.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const initialTasks = [
  { id: 'sound', role: 'sound', title: '声音卡', instruction: '首响在全片第 7.5 秒。', deliveryKind: 'text' },
  { id: 'look', role: 'visual', title: '色彩卡', instruction: '用一句话确定港口的配色。', deliveryKind: 'markdown',
    acceptance: { checks: [{ id: 'palette', instruction: '有参考图时对照配色', required: false }] } },
  { id: 'shots', role: 'director', title: '三镜分镜', instruction: '三个镜头各五秒，按声音卡标注全片和镜内时码。', dependsOn: ['sound'],
    deliveryKind: 'script', acceptance: { timecodes: { totalSeconds: 15 }, requiredFields: ['plotDescription'] } },
];
const asText = (message = {}) => typeof message.content === 'string' ? message.content :
  (message.content ?? []).map(part => part.text ?? '').join('\n');
const parse = text => { try { return JSON.parse(text); } catch { return null; } };
const answer = content => ({ content });
const tool = (name, args, id) => ({ tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const delivered = (output, artifactRefs = [], selfCheck = []) => answer(JSON.stringify({ output, artifactRefs, selfCheck }));
const specialistToolNames = {
  generalist: ['canvas_get'], writer: ['canvas_get'], director: ['canvas_get'], reviewer: ['canvas_get'],
  sound: ['canvas_get', 'canvas_generation_propose'], visual: ['canvas_get', 'canvas_generation_propose'],
  layout: ['canvas_get', 'canvas_node_move', 'canvas_nodes_align'],
};

function specialist(brief, model, messages, tools) {
  const { deliverable: task, upstreamRefs: dependencies } = brief;
  const { taskId: id, revision: version, draft: output, phase, role, instruction } = task;
  const textReview = phase === 'review' && !task.media && task.kind !== 'script';
  const names = tools?.map(tool => tool.function.name) || [];
  const allowed = specialistToolNames[phase === 'review' ? 'reviewer' : role]
    .filter(name => !textReview &&
      (name !== 'canvas_generation_propose' || Boolean(task.media?.nodeId)));
  if (JSON.stringify(Object.keys(brief).sort()) !== JSON.stringify(['acceptance', 'deliverable', 'goal', 'tools', 'upstreamRefs']) ||
      JSON.stringify(names) !== JSON.stringify(allowed) || JSON.stringify(brief.tools) !== JSON.stringify(allowed) ||
      messages.filter(message => message.role === 'user').length !== 1 || JSON.stringify(messages).includes('MAIN_HISTORY_ONLY_P2')) {
    throw Error('provider request contains material or tools outside the specialist brief');
  }
  if (tools?.some(tool => tool.function.parameters.properties?.canvasId)) throw Error('specialist tool can address another canvas');
  const sound = dependencies.find(item => item.id === 'sound')?.output || '';
  const cue = Number(sound.match(/全片\s*(\d+(?:\.\d+)?)/)?.[1] ?? 7.5);
  if (phase === 'review') {
    if (model !== 'synthetic-review') throw Error('request used the wrong reviewer model');
    if (id === 'shots' && version === 1) throw Error('a rule-rejected draft reached the model reviewer');
    if (role === 'layout' && task.artifactRefs?.length !== 1) throw Error('layout review did not receive its own write artifact');
    const pass = id !== 'shots' || output.includes('镜内 ' + (cue - 5) + ' 秒');
    if (textReview) return answer(JSON.stringify({ checks: brief.acceptance.filter(item => item.id).map(({ id }) => id === 'palette'
      ? { id, status: 'unchecked', evidence: '未提供参考图。' } : { id, status: 'pass', evidence: output }) }));
    return answer(JSON.stringify({ pass, reasons: [pass ? '原稿与当前约束、上游版本一致。' :
      '镜二从第 5 秒开始。全片首响减去镜头起点，修正镜内时码。'], unchecked: [] }));
  }
  if (model !== 'synthetic') throw Error('request used the wrong specialist model');
  if (id === 'handoff-copy') return delivered('雾灯亮着，等晚归的人。');
  if (id.startsWith('p2_')) return scopedWork(task, messages, dependencies);
  if (id === 'sound') return delivered('潮铃首次响起：全片 ' + (instruction.includes('8.5') ? 8.5 : 7.5) + ' 秒。');
  if (id === 'look') return delivered('雾蓝海面，琥珀色灯塔。');
  if (id !== 'shots' || !sound) throw Error('missing accepted upstream delivery');
  const offset = cue === 7.5 && version <= 2 ? 0.5 : cue - 5;
  return delivered(JSON.stringify({ rows: [
    { durationSeconds: 5, plotDescription: '港口起雾。' },
    { durationSeconds: 5, plotDescription: '潮铃首响，全片 ' + cue + ' 秒，镜内 ' + offset + ' 秒。' },
    { durationSeconds: version === 1 ? 6 : 5, plotDescription: '灯塔亮起。' },
  ] }));
}

const p2Tasks = [
  { id: 'p2_move', role: 'layout', instruction: '移动声音卡' },
  { id: 'p2_align', role: 'layout', instruction: '将分镜按色彩卡的坐标对齐' },
  { id: 'p2_writer', role: 'writer', instruction: '根据已完成的排版写交接语', dependsOn: ['p2_move', 'p2_align'] },
];
const startingRevisions = new Map();
let bothRead;
const readBarrier = new Promise(resolve => { bothRead = resolve; });

async function scopedWork(task, messages, dependencies) {
  const readReceipt = messages.find(item => item.role === 'tool' && item.tool_call_id === 'p2_shared_read');
  const writeReceipt = messages.find(item => item.role === 'tool' && item.tool_call_id === 'p2_shared_write');
  if (task.role === 'writer') {
    if (dependencies.length !== 2 || dependencies.some(dep => dep.revision !== 1 || dep.artifactRefs?.length !== 1)) {
      throw Error('writer did not receive the two accepted layout artifacts');
    }
    if (!writeReceipt) return tool('canvas_node_move', {}, 'p2_shared_write');
    if (!asText(writeReceipt).includes('not found')) throw Error('writer could call a layout mutation');
    return delivered('两张卡片的排版调整已交接。');
  }
  if (!readReceipt) return tool('canvas_get', {}, 'p2_shared_read');
  const canvas = parse(asText(readReceipt))?.result?.canvas;
  if (!canvas) throw Error('specialist could not read the current canvas');
  if (!writeReceipt) {
    startingRevisions.set(task.taskId, canvas.revision);
    if (startingRevisions.size === 2) bothRead();
    await readBarrier;
    if (new Set(startingRevisions.values()).size !== 1) throw Error('parallel layout specialists did not read the same canvas revision');
    const byTitle = new Map(canvas.nodes.map(node => [node.title, node]));
    const expectedRevision = canvas.revision;
    if (task.taskId === 'p2_move') return tool('canvas_node_move', { expectedRevision, nodeId: byTitle.get('声音卡').id,
      position: { x: 37, y: 59 } }, 'p2_shared_write');
    return tool('canvas_nodes_align', { expectedRevision, nodeIds: [byTitle.get('港口色彩').id, byTitle.get('三镜分镜').id], axis: 'x' }, 'p2_shared_write');
  }
  const result = parse(asText(writeReceipt))?.result;
  if (!result?.revision) throw Error(`scoped layout mutation failed for ${task.taskId}: ${asText(writeReceipt).slice(0, 300)}`);
  return delivered('排版已完成。', [{ kind: 'node', id: 'not-a-real-artifact' }], ['已核对操作回执。']);
}

function nodeHandoff(messages, request) {
  const bound = request.match(/原卡是 ([\w-]+)，节点类型 text/)?.[1];
  if (!bound) throw Error('the coordinator did not receive its original card');
  if (!request.includes('写一句给晚归旅客')) return answer('<user_action>这张卡想写给谁？</user_action>');
  if (!messages.some(message => message.role === 'user' && asText(message).startsWith('重新检查当前用户要求'))) {
    return answer('<user_action>请确认是否要写回原卡。</user_action>');
  }
  const receipt = id => messages.find(message => message.role === 'tool' && message.tool_call_id === id);
  if (!receipt('handoff_team')) return tool('goal_team_run', { tasks: [{ id: 'handoff-copy', title: '港口夜间迎客语',
    instruction: '为晚归旅客写一句提到雾灯的迎客语。', deliveryKind: 'text' }] }, 'handoff_team');
  const task = parse(asText(receipt('handoff_team')))?.tasks?.[0];
  if (task?.status !== 'completed') throw Error('text handoff did not finish independent review');
  if (!receipt('handoff_read')) return tool('canvas_get', {}, 'handoff_read');
  const canvas = parse(asText(receipt('handoff_read')))?.result?.canvas;
  if (!canvas?.nodes.some(node => node.id === bound)) throw Error('the original card is missing from the workspace');
  const sibling = canvas.nodes.find(node => node.title === '声音卡');
  if (!receipt('handoff_sibling')) return tool('canvas_node_update', { expectedRevision: canvas.revision,
    nodeId: sibling.id, patch: { content: '不应该写到另一张卡。' } }, 'handoff_sibling');
  if (!asText(receipt('handoff_sibling')).includes('只能修改原卡')) throw Error('a handoff reached a different card');
  if (!receipt('handoff_write')) return tool('canvas_node_update', { expectedRevision: canvas.revision,
    nodeId: bound, patch: { content: task.output } }, 'handoff_write');
  if (!receipt('handoff_bind')) return tool('goal_delivery_bind', { deliveries: [{ taskId: task.id, nodeId: bound,
    kind: 'text', revision: task.version }] }, 'handoff_bind');
  return answer(task.output);
}

function respond(messages, tools, model) {
  const lastUser = messages.findLast(message => message.role === 'user');
  const request = asText(lastUser);
  const brief = parse(request);
  if (brief?.deliverable?.phase) return specialist(brief, model, messages, tools);
  const handoff = messages.findLast(message => message.role === 'user' && asText(message).includes('原卡交接验收'));
  if (handoff) return nodeHandoff(messages, asText(handoff));
  if (messages.some(message => message.role === 'user' && asText(message).includes('P2 排版验收'))) {
    if (tools?.some(item => item.function?.name === 'canvas_nodes_align')) throw Error('specialist-only alignment reached the coordinator');
    const receipt = messages.find(item => item.role === 'tool' && item.tool_call_id === 'p2_team');
    if (!receipt) return tool('goal_team_run', { tasks: p2Tasks }, 'p2_team');
    return answer(parse(asText(receipt))?.status === 'completed' ? '排版与交接已验收。' : '排版协作未验收。');
  }
  if (messages.some(message => message.role === 'user' && asText(message).includes('【自动继续】'))) {
    const goalTool = tools?.some(item => item.function?.name === 'goal_team_run');
    if (!goalTool) return answer('续跑未继承目标协作。');
    const receipt = messages.find(item => item.role === 'tool' && item.tool_call_id === 'resume_goal');
    if (!receipt) return tool('goal_team_run', {}, 'resume_goal');
    const previous = parse(asText(receipt));
    return answer(previous?.tasks?.find(item => item.id === 'shots')?.output ?? '没有读到原目标的验收成果。');
  }
  const manualEdit = messages.some(m => m.role === 'user' && asText(m).includes('我已手动保存文本节点'));
  const userChanged = manualEdit || messages.some(m => m.role === 'user' && asText(m).includes('8.5'));
  const stage = manualEdit ? 'manual' : userChanged ? 'revised' : 'initial';
  const receipt = id => messages.find(m => m.role === 'tool' && m.tool_call_id === id);
  const teamId = 'team_' + stage, writeId = 'write_' + stage;
  if (!receipt(teamId)) {
    const args = userChanged ? { previousGoalTurnId: 'latest', reviseTaskIds: ['sound'],
      tasks: manualEdit ? [] : [{ ...initialTasks[0], instruction: '首响改为全片第 8.5 秒。' }] } : { tasks: initialTasks };
    return tool('goal_team_run', args, teamId);
  }
  const team = parse(asText(receipt(teamId)));
  if (team?.status !== 'completed') return answer('协作未验收，请检查协作卡。');
  const shots = team.tasks.find(t => t.id === 'shots');
  const sound = team.tasks.find(t => t.id === 'sound');
  const look = team.tasks.find(t => t.id === 'look');
  const readId = 'read_' + stage;
  if (!receipt(readId)) return tool('canvas_get', {}, readId);
  const canvasPayload = parse(asText(receipt(readId)));
  const canvas = (canvasPayload?.result ?? canvasPayload)?.canvas;
  if (!canvas) throw Error('local canvas read failed');
  const binding = (task, node) => ({ taskId: task.id, nodeId: node.id, revision: task.version, kind: node.type });
  const rows = JSON.parse(shots.output).rows;
  let deliveries;
  if (!userChanged) {
    const createId = 'create_deliveries';
    if (!receipt(createId)) return tool('canvas_nodes_create', { expectedRevision: canvas.revision, nodes: [
      { type: 'text', title: '声音卡', prompt: sound.output },
      { type: 'script', title: '三镜分镜' },
      { type: 'markdown', title: '港口色彩', prompt: look.output },
    ] }, createId);
    const { created: [soundNode, scriptNode, lookNode], revision } = parse(asText(receipt(createId))).result;
    const scriptRef = binding(shots, scriptNode);
    if (!receipt('premature_bind')) return tool('goal_delivery_bind', { deliveries: [scriptRef] }, 'premature_bind');
    if (!asText(receipt('premature_bind')).includes('不一致')) throw Error('a script was bound before the rows were saved');
    if (!receipt(writeId)) return tool('canvas_script_rows_append', { expectedRevision: revision, nodeId: scriptNode.id, rows }, writeId);
    deliveries = [binding(sound, soundNode), scriptRef, binding(look, lookNode)];
  } else {
    const node = canvas.nodes.find(n => n.id === shots.deliveryRef?.nodeId);
    const source = canvas.nodes.find(n => n.id === sound.deliveryRef?.nodeId);
    if (!node || !source) throw Error('original canvas nodes missing');
    if (manualEdit && !receipt('overwrite_manual_draft')) {
      return tool('canvas_node_update', { expectedRevision: canvas.revision, nodeId: source.id,
        patch: { content: '主 Agent 试图改写手工稿' } }, 'overwrite_manual_draft');
    }
    if (manualEdit && !receipt('replace_manual_canvas')) {
      return tool('canvas_document_commit', { expectedRevision: canvas.revision, canvasId: canvas.id,
        document: { ...canvas, nodes: canvas.nodes.filter(n => n.id !== source.id) } }, 'replace_manual_canvas');
    }
    if (manualEdit && !asText(receipt('replace_manual_canvas')).includes('只复检用户手工保存的节点')) {
      throw Error('manual draft protection did not reject the full document write');
    }
    const updateSourceId = 'write_sound_' + stage;
    let revision = canvas.revision;
    if (source.metadata?.content !== sound.output) {
      if (!receipt(updateSourceId)) return tool('canvas_node_update', { expectedRevision: revision,
        nodeId: source.id, patch: { content: sound.output } }, updateSourceId);
      const updated = parse(asText(receipt(updateSourceId)));
      revision = (updated?.result ?? updated)?.revision;
    }
    if (!receipt(writeId)) return tool('canvas_script_row_update', { expectedRevision: revision, nodeId: node.id,
      patches: rows.map((row, index) => ({ ...row, rowId: node.metadata.storyboard.rows[index].id })) }, writeId);
    deliveries = [binding(shots, node), ...(!manualEdit ? [binding(sound, source)] : [])];
  }
  if (!asText(receipt(writeId)).includes('revision')) return answer('画布写入没有成功。');
  const bindId = 'bind_' + stage;
  if (!receipt(bindId)) return tool('goal_delivery_bind', { deliveries }, bindId);
  const bound = parse(asText(receipt(bindId)))?.bound;
  if (bound?.length !== deliveries.length || deliveries.some((item, index) =>
    Object.entries(item).some(([key, value]) => bound[index]?.[key] !== value))) {
    throw Error(`goal binding not recorded: ${asText(receipt(bindId)).slice(0, 500)}`);
  }
  return answer(userChanged ? '分镜已按声音卡的最新时码复检并绑定。' : '分镜与色彩卡已验收并绑定到画布。 MAIN_HISTORY_ONLY_P2');
}

const server = createServer(async (req, res) => {
  try {
    let raw = '';
    for await (const part of req) raw += part;
    const { messages, tools, model } = JSON.parse(raw);
    const delta = await respond(messages, tools, model);
    const id = randomUUID();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const choice of [{ delta: { role: 'assistant', ...delta }, finish_reason: null },
      { delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }]) {
      res.write('data: ' + JSON.stringify({ id, model: 'local-verification', object: 'chat.completion.chunk',
        choices: [{ index: 0, ...choice }] }) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  } catch (error) {
    console.error(error.message);
    res.writeHead(400).end('invalid local verification request');
  }
});
server.listen(Number(process.argv[2] || 0), '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port));
