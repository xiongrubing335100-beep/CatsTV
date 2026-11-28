// Local deterministic model for the real Pi + Go harbor production integration.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const images = ['harbor-image-1', 'harbor-image-2', 'harbor-image-3'];
const videos = ['harbor-video-1', 'harbor-video-2', 'harbor-video-3'];
const audio = 'harbor-audio';
const rows = [
  { durationSeconds: 5, plotDescription: '第一镜，港口起雾。' },
  { durationSeconds: 5, plotDescription: '第二镜，潮铃首响在全片 7.5 秒，镜内 2.5 秒。' },
  { durationSeconds: 5, plotDescription: '第三镜，灯塔亮起。' },
];
const mediaChecks = Object.fromEntries([
  ...images.map(id => [id, { width: 320, height: 180, aspectRatio: '16:9' }]),
  ...videos.map(id => [id, { durationMs: 5000, durationToleranceMs: 50, width: 320, height: 180, hasAudio: false }]),
  [audio, { durationMs: 15000, durationToleranceMs: 50 }],
]);
const mediaTask = (nodeId, kind, role, instruction, dependsOn = ['storyboard']) => ({
  id: nodeId, role, instruction, dependsOn, media: { nodeId, kind }, acceptance: { media: mediaChecks[nodeId] },
});

const asText = (message = {}) => typeof message.content === 'string' ? message.content :
  (message.content ?? []).map(part => part.text ?? '').join('\n');
const parse = text => { try { return JSON.parse(text); } catch { return null; } };
const tool = (name, args, id) => ({ tool_calls: [{ index: 0, id, type: 'function',
  function: { name, arguments: JSON.stringify(args) } }] });
const answer = content => ({ content });
const deliver = output => answer(JSON.stringify({ output, artifactRefs: [], selfCheck: [] }));

function receiptFrom(messages, id) {
  const found = messages.findLast(msg => msg.role === 'tool' && msg.tool_call_id === id);
  if (!found) return null;
  const text = asText(found);
  const receipt = parse(text);
  if (!receipt || receipt.error) throw Error(id + ' failed: ' + text.slice(0, 800));
  return receipt.result ?? receipt;
}

function specialist(brief, model, messages) {
  const { phase, taskId, draft } = brief.deliverable;
  if (phase === 'review') {
    if (model !== 'synthetic-review') throw Error('independent review ran with the producer model');
    if (taskId === 'storyboard') {
      const actual = parse(draft)?.rows;
      if (actual?.length !== rows.length || !rows.every((row, i) =>
        actual[i].durationSeconds === row.durationSeconds && actual[i].plotDescription === row.plotDescription)) {
        throw Error('the independent reviewer did not receive the three planned shots: ' + draft);
      }
    }
    return answer(JSON.stringify({ pass: true, reasons: ['已核对任务约束。'], unchecked: [] }));
  }
  if (model !== 'synthetic') throw Error('specialist ran with the wrong model');
  if (taskId === 'storyboard') return deliver({ rows });
  if (taskId === images[0] && !receiptFrom(messages, 'harbor-propose-media')) {
    if (!brief.upstreamRefs.find(ref => ref.id === 'storyboard')?.deliveryRef?.nodeId) throw Error('media ran before the approved storyboard was bound');
    return tool('canvas_generation_propose',
      { kind: 'image', nodeIds: images, productionNodeIds: [...images, audio, ...videos] },
      'harbor-propose-media');
  }
  return deliver('素材计划已提交，等待真实生成、回填和验收。');
}

function coordinator(messages) {
  const receipt = id => receiptFrom(messages, id);
  if (!receipt('harbor-storyboard-team')) {
    return tool('goal_team_run', { tasks: [{
      id: 'storyboard', role: 'director', title: '十五秒港口分镜', instruction: '三镜，每镜五秒；全片第 7.5 秒响潮铃。',
      deliveryKind: 'script', acceptance: { timecodes: { totalSeconds: 15 }, storyboard: { shotDurations: [5, 5, 5] }, requiredFields: ['plotDescription'] },
    }, mediaTask(images[0], 'image', 'visual', '准备第一镜港口首帧。')] }, 'harbor-storyboard-team');
  }
  const board = receipt('harbor-storyboard-team').tasks?.find(task => task.id === 'storyboard');
  if (board?.status !== 'completed' || !board.reviewHistory?.at(-1)?.approved) {
    throw Error('storyboard was not independently accepted');
  }
  if (receipt('harbor-storyboard-team').awaitingStoryboard?.[0] !== images[0]) throw Error('media did not wait for storyboard binding');
  if (!receipt('harbor-before-save')) return tool('canvas_get', {}, 'harbor-before-save');
  const invalidWrite = messages.findLast(msg => msg.role === 'tool' && msg.tool_call_id === 'harbor-invalid-storyboard');
  if (!invalidWrite) {
    const { revision } = receipt('harbor-before-save').canvas;
    return tool('canvas_script_prepare', { expectedRevision: revision, nodeId: board.id,
      script: { title: board.title, rows: JSON.parse(board.output).rows } }, 'harbor-invalid-storyboard');
  }
  if (!asText(invalidWrite).includes('goal_delivery_save_script')) throw Error('invalid mixed write did not get a recovery path');
  const args = { taskId: board.id, revision: board.version };
  const saved = receipt('harbor-save-storyboard');
  if (!saved) return tool('goal_delivery_save_script', args, 'harbor-save-storyboard');
  const replayed = receipt('harbor-retry-storyboard');
  if (!replayed) return tool('goal_delivery_save_script', args, 'harbor-retry-storyboard');
  if (!saved.bound?.nodeId || replayed.bound?.nodeId !== saved.bound.nodeId) {
    throw Error('retry did not bind the existing approved storyboard');
  }
  const prematureProposal = messages.findLast(msg => msg.role === 'tool' && msg.tool_call_id === 'harbor-standalone-proposal');
  if (!prematureProposal) return tool('canvas_generation_propose', { kind: 'image', nodeIds: [images[0]] }, 'harbor-standalone-proposal');
  if (!messages.some(msg => asText(msg).includes('待补的媒体生成单'))) return answer('分镜已经保存，本轮完成。');
  if (!receipt('harbor-media-team')) {
    return tool('goal_team_run', { tasks: [
      ...images.slice(1).map((id, i) => mediaTask(id, 'image', 'visual', '准备第 ' + (i + 2) + ' 镜港口首帧。')),
      mediaTask(audio, 'audio', 'sound', '准备十五秒潮铃声轨，第 7.5 秒响起。'),
      ...videos.map((id, i) => mediaTask(id, 'video', 'visual', '生成五秒港口镜头，使用对应首帧。', ['storyboard', images[i]])),
      { id: 'harbor-final', role: 'editor', instruction: '把三段视频和潮铃声轨合成为 15 秒成片。',
        dependsOn: [...videos, audio], media: { kind: 'video', final: true },
        acceptance: { media: { durationMs: 15000, durationToleranceMs: 50, width: 320, height: 180, hasAudio: true } } },
    ] }, 'harbor-media-team');
  }
  return answer('已把验收的三镜分镜写入画布，待确认后才开始制作。');
}

function resume(messages) {
  const receipt = id => receiptFrom(messages, id);
  const syncId = 'harbor-sync';
  const readId = 'harbor-resume-canvas';
  if (!receipt(syncId)) return tool('goal_media_sync', {}, syncId);
  if (!receipt(readId)) return tool('canvas_get', {}, readId);
  const { revision, nodes } = receipt(readId).canvas;
  const source = new Map(nodes.map(node => [node.id, node.metadata]));
  if (!source.get(images[0])?.storageKey || !source.get(images[2])?.storageKey) {
    throw Error('continuation fired before successful sibling images were saved');
  }
  for (const id of [images[1], ...videos, audio]) {
    if (!source.get(id)?.storageKey) throw Error('production continuation missing saved media: ' + id);
  }
  if (!receipt('harbor-deliver')) return tool('canvas_timeline_deliver', {
    expectedRevision: revision, title: '十五秒港口成片',
    timeline: {
      version: 2, durationMs: 15000, output: { width: 320, height: 180, fps: 24 },
      tracks: [{ id: 'harbor-v', kind: 'video' }, { id: 'harbor-a', kind: 'audio' }],
      clips: [
        ...videos.map((nodeId, i) => ({ id: 'cut-' + i, kind: 'video', nodeId, trackId: 'harbor-v',
          startMs: i * 5000, durationMs: 5000, volume: 0 })),
        { id: 'bell-track', kind: 'audio', nodeId: audio, trackId: 'harbor-a', startMs: 0, durationMs: 15000, volume: 1 },
      ],
    },
  }, 'harbor-deliver');
  const delivery = receipt('harbor-deliver');
  if (delivery.status !== 'delivered' || !delivery.nodeId || !delivery.project?.resourceId) {
    throw Error('local render, canvas binding and project export did not all complete: ' + JSON.stringify(delivery));
  }
  if (!receipt('harbor-sync-final')) return tool('goal_media_sync', {}, 'harbor-sync-final');
  return answer('十五秒港口成片已保存');
}

const server = createServer(async (req, res) => {
  try {
    let raw = '';
    for await (const part of req) raw += part;
    const { messages, model } = JSON.parse(raw);
    const content = asText(messages.findLast(message => message.role === 'user'));
    const brief = parse(content);
    const continuation = messages.some(message => message.role === 'user' && asText(message).includes('【自动继续】'));
    const delta = brief?.deliverable?.phase ? specialist(brief, model, messages)
      : continuation ? resume(messages) : coordinator(messages);
    const id = randomUUID();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const choice of [{ delta: { role: 'assistant', ...delta }, finish_reason: null },
      { delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }]) {
      res.write('data: ' + JSON.stringify({ id, model, object: 'chat.completion.chunk',
        choices: [{ index: 0, ...choice }] }) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  } catch (error) {
    console.error(error.message);
    res.writeHead(400).end('local harbor fixture assertion failed');
  }
});
server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port));
