import assert from 'node:assert/strict';
import test from 'node:test';
import { GOAL_TEAM_LIMITS, goalWorkerError, runGoalTeam } from './goal-workers.mjs';

const accept = () => ({ approved: true, feedback: '符合交付要求' });
const run = args => runGoalTeam({ runReviewer: accept, ...args });
const goal = '创作一段海边重逢的短片';
const task = (id, role, dependsOn = []) => ({ id, role, title: id, instruction: '交付可用的创作稿', dependsOn });
const deferred = () => Promise.withResolvers();

test('independent specialists overlap; dependents receive exactly their upstream deliverables', async () => {
  const tasks = [task('review', 'reviewer', ['script', 'look']), task('script', 'writer'), task('look', 'visual'), task('score', 'sound')];
  const started = new Map(tasks.map(({ id }) => [id, deferred()]));
  const finished = new Map(tasks.map(({ id }) => [id, deferred()]));
  const snapshots = [];
  let running = 0;
  let peak = 0;
  const resultPromise = run({
    goal, tasks, onProgress: snapshot => snapshots.push(snapshot),
    async runWorker({ task, dependencies, signal, maxOutputTokens }) {
      assert.equal(signal.aborted, false);
      assert.equal(maxOutputTokens, GOAL_TEAM_LIMITS.maxOutputTokens);
      peak = Math.max(peak, ++running);
      started.get(task.id).resolve(dependencies);
      await finished.get(task.id).promise;
      running--;
      return task.id + ' 的交付物';
    },
  });
  await Promise.all([started.get('script').promise, started.get('look').promise]);
  assert.equal(running, 2);
  finished.get('script').resolve();
  assert.deepEqual(await started.get('score').promise, []);
  finished.get('look').resolve();
  assert.deepEqual(await started.get('review').promise, [
    { id: 'script', role: 'writer', output: 'script 的交付物' },
    { id: 'look', role: 'visual', output: 'look 的交付物' },
  ]);
  finished.get('review').resolve();
  finished.get('score').resolve();
  const result = await resultPromise;
  assert.equal(result.status, 'completed');
  assert.equal(peak, 2);
  assert.deepEqual(result.tasks.map(t => t.id), tasks.map(t => t.id));
  assert.ok(result.tasks.every(t => t.status === 'completed' && t.output === t.id + ' 的交付物'));
  assert.deepEqual(snapshots.at(-1), result);
  assert.equal(snapshots[0].tasks.find(t => t.id === 'review').status, 'pending');
});

test('invalid plans fail before dispatch, including a cycle disconnected from a valid task', async () => {
  let calls = 0;
  const invalid = [
    [],
    [task('one', 'writer'), task('one', 'visual')],
    [task('one', 'shell'), task('two', 'visual')],
    [task('one', 'writer', ['missing']), task('two', 'visual')],
    [task('one', 'writer', ['one']), task('two', 'visual')],
    [task('one', 'writer', ['two', 'two']), task('two', 'visual')],
    [task('one', 'writer'), task('two', 'visual', ['three']), task('three', 'director', ['two'])],
  ];
  for (const tasks of invalid) {
    await assert.rejects(run({ goal, tasks, runWorker() { calls++; } }), { reason: 'invalid_goal_team' });
  }
  assert.equal(calls, 0);
});

test('a single reviewer or revision writer can inherit earlier deliveries without re-running their authors', async () => {
  const first = await run({ goal, tasks: [task('script', 'writer')], runWorker: () => '初稿' });
  const review = await run({
    goal, previousTasks: first.tasks, tasks: [task('notes', 'reviewer', ['script'])],
    runWorker({ dependencies }) {
      assert.deepEqual(dependencies, [{ id: 'script', role: 'writer', output: '初稿' }]);
      return '请缩短第二幕';
    },
  });
  const calls = [];
  const revised = await run({
    goal, previousTasks: review.tasks, tasks: [task('rewrite', 'writer', ['script', 'notes'])],
    runWorker({ task, dependencies }) { calls.push(task.id); return dependencies.map(d => d.output).join('：'); },
  });
  assert.deepEqual(calls, ['rewrite']);
  assert.deepEqual(revised.tasks.map(t => t.round), [1, 2, 3]);
  assert.deepEqual(revised.tasks.map(t => t.output), ['初稿', '请缩短第二幕', '初稿：请缩短第二幕']);
  assert.deepEqual(review.tasks.slice(0, 1), first.tasks);
  assert.equal(revised.status, 'completed');
});

test('undelivered outputs cannot be inherited and the entire goal has a task limit', async () => {
  const first = await run({
    goal, tasks: [task('script', 'writer'), task('look', 'visual')],
    runWorker({ task }) { if (task.role === 'visual') throw Error(); return '初稿'; },
  });
  let calls = 0;
  const runWorker = () => { calls++; return '新稿'; };
  for (const next of [task('check', 'reviewer', ['look'])]) {
    await assert.rejects(run({ goal, previousTasks: first.tasks, tasks: [next], runWorker }), { reason: 'invalid_goal_team' });
  }
  const full = Array.from({ length: GOAL_TEAM_LIMITS.maxTotalTasks }, (_, index) => ({ ...first.tasks[0], id: `task${index}` }));
  await assert.rejects(run({ goal, previousTasks: full, tasks: [task('extra', 'writer')], runWorker }), { reason: 'invalid_goal_team' });
  assert.equal(calls, 0);
  const retry = await run({ goal, previousTasks: first.tasks, tasks: [task('new-look', 'visual', ['script'])], runWorker });
  assert.equal(calls, 1);
  assert.equal(retry.tasks[1].status, 'failed');
  assert.equal(retry.tasks[2].output, '新稿');
});

test('a deterministic failure returns its timestamp detail to the author without asking the independent reviewer', async () => {
  const reviewed = [];
  const result = await runGoalTeam({
    goal, tasks: [{ ...task('shots', 'director'), acceptance: { timecodes: { totalSeconds: 5 } } }, task('sound', 'sound', ['shots'])],
    runWorker({ task, revision, dependencies }) {
      if (task.id === 'sound') {
        assert.equal(dependencies[0].output, '镜一 0–5 秒，起雾。');
        return '同期声';
      }
      if (task.version === 1) return '镜一 0–6 秒，起雾。';
      assert.match(revision.feedback, /5/);
      assert.match(revision.feedback, /6/);
      return '镜一 0–5 秒，起雾。';
    },
    runReviewer({ task }) { reviewed.push(`${task.id}:${task.version}`); return accept(); },
  });
  assert.deepEqual(reviewed, ['shots:2', 'sound:1']);
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.tasks[0].reviewHistory.map(review => [review.version, review.approved, review.source]),
    [[1, false, 'rules'], [2, true, undefined]]);
});

test('script drafts use the rows and earlier acceptance rules still gate a targeted rewrite', async () => {
  const spec = { deliveryKind: 'script', acceptance: { timecodes: { totalSeconds: 5 }, requiredFields: ['dialogue'] } };
  const draft = (durationSeconds, dialogue) => JSON.stringify({ rows: [{ durationSeconds, plotDescription: '揭开窗帘', dialogue }] });
  const first = await run({ goal, tasks: [{ ...task('shots', 'director'), ...spec }], runWorker: () => draft(5, '快看') });
  const call = [];
  const next = await runGoalTeam({ goal, previousTasks: first.tasks, tasks: [task('shots', 'director')], limits: { maxAttempts: 1 },
    runWorker({ task }) { assert.deepEqual(task.acceptance, spec.acceptance); return draft(5, ''); },
    runReviewer() { call.push('review'); return accept(); },
  });
  assert.deepEqual(call, []);
  assert.equal(next.tasks[0].deliveryKind, 'script');
  assert.equal(next.tasks[0].status, 'failed');
  assert.match(next.tasks[0].reviewHistory.at(-1).feedback, /dialogue/);
});

test('unsatisfiable script field rules stop before dispatch, and can be corrected on a later turn', async () => {
  let calls = 0;
  const invalid = { ...task('shots', 'director'), deliveryKind: 'script', acceptance: { requiredFields: ['镜号', 'shotNumber'] } };
  await assert.rejects(run({ goal, tasks: [invalid], runWorker() { calls++; } }), /镜号.*shotNumber/);
  assert.equal(calls, 0);
  const old = { ...invalid, status: 'failed', version: 2, reviewHistory: [] };
  const corrected = await run({ goal, previousTasks: [old], tasks: [{ ...invalid, acceptance: { requiredFields: ['camera'] } }],
    runWorker: () => JSON.stringify({ rows: [{ durationSeconds: 5, plotDescription: '灯亮起', camera: '固定机位' }] }) });
  assert.equal(corrected.tasks[0].status, 'completed');
});

test('a failure blocks all descendants, leaves independent work intact and exposes only safe errors', async () => {
  const tasks = [task('end', 'reviewer', ['middle']), task('middle', 'director', ['draft']), task('draft', 'writer'), task('look', 'visual')];
  const calls = [];
  const result = await run({ goal, tasks, runWorker({ task }) {
    calls.push(task.id);
    if (task.id === 'draft') throw Error('raw provider failure with confidential payload');
    return '画面设定';
  } });
  assert.equal(result.status, 'failed');
  assert.deepEqual(calls.sort(), ['draft', 'look']);
  assert.deepEqual(result.tasks.map(t => t.status), ['blocked', 'blocked', 'failed', 'completed']);
  assert.equal(result.tasks[3].output, '画面设定');
  assert.doesNotMatch(result.tasks[2].error, /confidential/);
});

test('cancellation preserves delivered work and does not wait for an unresponsive worker', async () => {
  const controller = new AbortController();
  const started = deferred();
  let childSignal;
  const resultPromise = run({
    goal, tasks: [task('draft', 'writer'), task('look', 'visual', ['draft']), task('review', 'reviewer', ['look'])],
    signal: controller.signal, async runWorker({ task, signal }) {
      if (task.id === 'draft') return '成稿';
      assert.equal(task.id, 'look');
      childSignal = signal;
      started.resolve();
      return new Promise(() => {});
    },
  });
  await started.promise;
  controller.abort();
  const result = await resultPromise;
  assert.equal(childSignal.aborted, true);
  assert.equal(result.status, 'cancelled');
  assert.equal(result.tasks[0].output, '成稿');
  assert.deepEqual(result.tasks.map(t => t.status), ['completed', 'cancelled', 'cancelled']);
});

test('cancelling while the dispatch decision is being saved starts no workers', async () => {
  const controller = new AbortController();
  let calls = 0;
  const states = [];
  const result = await run({
    goal, tasks: [task('script', 'writer'), task('look', 'visual')], signal: controller.signal,
    async onProgress(snapshot) {
      states.push(snapshot.status);
      if (snapshot.status === 'running') controller.abort();
    },
    runWorker() { calls++; },
  });
  assert.equal(calls, 0);
  assert.deepEqual(states, ['running', 'cancelled']);
  assert.ok(result.tasks.every(t => t.status === 'cancelled'));
});

test('explicitly safe worker failures, empty and oversized deliveries do not count as completed work', async () => {
  const tasks = [task('draft', 'writer'), task('look', 'visual'), task('review', 'reviewer')];
  const result = await run({ goal, tasks, runWorker({ task }) {
    if (task.id === 'draft') throw goalWorkerError('本轮模型请求已到上限');
    if (task.id === 'look') return 'x'.repeat(GOAL_TEAM_LIMITS.outputChars + 1);
    return '   ';
  } });
  assert.deepEqual(result.tasks.map(t => t.status), ['failed', 'failed', 'failed']);
  assert.equal(result.tasks[0].error, '本轮模型请求已到上限');
  assert.ok(result.tasks.every(t => !t.output));
});

test('each draft is separately reviewed; only the approved version is visible and handed off', async () => {
  const snapshots = [], revisits = [], consumed = [];
  const tasks = [task('script', 'writer'), task('shots', 'director', ['script'])];
  const result = await runGoalTeam({
    goal, tasks, onProgress: s => snapshots.push(s),
    runWorker({ task, revision, dependencies }) {
      if (task.id === 'shots') { consumed.push(dependencies); return '分镜'; }
      revisits.push(revision);
      return task.version === 1 ? '初稿' : '加入动机的修订稿';
    },
    runReviewer({ task, output, signal }) {
      assert.equal(signal.aborted, false);
      return output === '初稿' ? { approved: false, feedback: '缺少人物动机' } : accept();
    },
  });
  const [script, shots] = result.tasks;
  assert.equal(result.status, 'completed');
  assert.deepEqual(revisits, [undefined, { output: '初稿', feedback: '缺少人物动机' }]);
  assert.deepEqual(consumed, [[{ id: 'script', role: 'writer', output: script.output }]]);
  assert.deepEqual(script.reviewHistory.map(({ version, approved }) => [version, approved]), [[1, false], [2, true]]);
  assert.equal(script.version, 2);
  assert.equal(shots.dependencyVersions.script, 2);
  assert.deepEqual(snapshots.map(s => s.tasks[0].status).slice(0, 5), ['running', 'reviewing', 'revising', 'reviewing', 'completed']);
  assert.ok(snapshots.every(s => !s.tasks[0].output || s.tasks[0].reviewHistory.at(-1)?.approved));
});

test('three rejected drafts block descendants; a malformed review also never releases the draft', async () => {
  const tasks = [task('script', 'writer'), task('shots', 'director', ['script']), task('sound', 'sound')];
  const result = await runGoalTeam({
    goal, tasks,
    runWorker({ task }) { assert.notEqual(task.id, 'shots'); return '待审稿'; },
    runReviewer({ task }) {
      return task.id === 'sound' ? { approved: 'true', feedback: '无效数据' } : { approved: false, feedback: '缺少结尾' };
    },
  });
  const [script, shots, sound] = result.tasks;
  assert.deepEqual([script.status, shots.status, sound.status], ['failed', 'blocked', 'failed']);
  assert.equal(script.version, 3);
  assert.deepEqual(script.reviewHistory.map(r => r.version), [1, 2, 3]);
  assert.equal(shots.version, 0);
  assert.deepEqual(sound.reviewHistory, []);
  assert.ok(result.tasks.every(t => !t.output));
});

test('a replacement under the original ID re-runs transitive consumers while preserving an independent branch', async () => {
  const tasks = [task('script', 'writer'), task('shots', 'director', ['script']), task('timing', 'editor', ['shots']), task('music', 'sound')];
  const write = ({ task }) => task.id + '-v' + task.version;
  const first = await run({ goal, tasks, runWorker: write });
  const calls = [];
  const edited = await run({ goal, tasks: [{ ...tasks[0], instruction: '把结局改为重逢' }],
    previousTasks: first.tasks, runWorker(args) { calls.push(args.task.id); return write(args); } });
  assert.equal(edited.status, 'completed');
  assert.deepEqual(calls, ['script', 'shots', 'timing']);
  assert.equal(edited.tasks[0].reworkReason, 'requested');
  assert.equal(edited.tasks[1].reworkReason, 'dependency_changed');
  assert.deepEqual(edited.tasks.map(t => t.version), [2, 2, 2, 1]);
  assert.deepEqual(edited.tasks[2].dependencyVersions, { shots: 2 });
  assert.deepEqual(edited.tasks[3], first.tasks[3]);
  assert.deepEqual(edited.tasks[0].reviewHistory.map(r => r.version), [1, 2]);
  assert.equal(first.tasks[0].output, 'script-v1');
  const retry = await run({ goal, previousTasks: edited.tasks, reviseTaskIds: ['shots'], runWorker: write });
  assert.deepEqual(retry.tasks.map(t => t.version), [2, 3, 3, 1]);
  assert.deepEqual(retry.tasks[2].dependencyVersions, { shots: 3 });
});

test('legacy deliveries must receive an actual independent review before a new handoff', async () => {
  const previousTasks = [{ ...task('legacy', 'writer'), status: 'completed', output: '旧版脚本' }];
  const steps = [];
  const result = await runGoalTeam({ goal, previousTasks, tasks: [task('shots', 'director', ['legacy'])],
    runWorker({ task }) { steps.push('work-' + task.id); return '分镜'; },
    runReviewer({ task, output }) { steps.push('check-' + task.id + '-' + output); return accept(); },
  });
  assert.deepEqual(steps, ['check-legacy-旧版脚本', 'work-shots', 'check-shots-分镜']);
  assert.equal(result.tasks[0].reviewHistory.length, 1);
  assert.equal(previousTasks[0].reviewHistory, undefined);
  assert.equal(result.tasks[1].dependencyVersions.legacy, 1);
});

test('stopping during an unresponsive independent review keeps the draft private and prevents handoff', async () => {
  const started = deferred(), controller = new AbortController();
  const seen = [];
  const promise = runGoalTeam({ goal, signal: controller.signal, tasks: [task('script', 'writer'), task('shots', 'director', ['script'])],
    runWorker({ task }) { seen.push(task.id); return '稿件'; },
    async runReviewer() { started.resolve(); return new Promise(() => {}); },
  });
  await started.promise;
  controller.abort();
  const result = await promise;
  assert.deepEqual(seen, ['script']);
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(result.tasks.map(t => t.status), ['cancelled', 'cancelled']);
  assert.ok(result.tasks.every(t => !t.output && t.reviewHistory.length === 0));
});

test('an unresolved independent failure prevents a later successful batch from completing the goal', async () => {
  const failed = await run({ goal, tasks: [task('draft', 'writer')], runWorker: () => { throw Error(); } });
  const partial = await run({ goal, previousTasks: failed.tasks, tasks: [task('sound', 'sound')], runWorker: () => '声音设计' });
  assert.equal(partial.status, 'failed');
  assert.deepEqual(partial.tasks.map(t => t.status), ['failed', 'completed']);
  const repaired = await run({ goal, previousTasks: partial.tasks, reviseTaskIds: ['draft'], runWorker: () => '已补齐脚本' });
  assert.equal(repaired.status, 'completed');
});

test('a manually edited source is reviewed verbatim before its consumers run on the new version', async () => {
  const first = await run({ goal, tasks: [task('draft', 'writer'), task('shots', 'director', ['draft'])], runWorker: ({ task }) => task.title });
  const edited = '用户保留的台词。\n第二行。';
  const calls = [];
  const next = await runGoalTeam({ goal, previousTasks: first.tasks, reviseTaskIds: ['draft'], suppliedDrafts: { draft: edited },
    runReviewer({ task, output }) { calls.push(['review', task.id, output]); return accept(); },
    runWorker({ task, dependencies }) { calls.push(['write', task.id, dependencies[0].output]); return '新分镜'; },
  });
  assert.deepEqual(calls, [['review', 'draft', edited], ['write', 'shots', edited], ['review', 'shots', '新分镜']]);
  assert.equal(next.tasks[0].output, edited);
  assert.deepEqual(next.tasks[1].dependencyVersions, { draft: 2 });
});

test('a rejected manual draft keeps the opinion and waits for the user without commissioning replacements', async () => {
  const first = await run({ goal, tasks: [task('draft', 'writer'), task('shots', 'director', ['draft'])], runWorker: () => '旧成果' });
  const edited = '用户在画布保存的稿件。';
  const feedback = '请补最后一句。';
  const calls = [];
  const result = await runGoalTeam({ goal, previousTasks: first.tasks, reviseTaskIds: ['draft'], suppliedDrafts: { draft: edited },
    runWorker({ task }) { calls.push(['work', task.id]); return '自动替换的稿件'; },
    runReviewer({ task, output }) { calls.push(['review', task.id, output]); return { approved: false, feedback }; },
  });
  const [draft, shots] = result.tasks;
  assert.deepEqual(calls, [['review', 'draft', edited]]);
  assert.deepEqual([draft.status, shots.status], ['failed', 'blocked']);
  assert.equal(draft.output, undefined);
  assert.deepEqual(draft.reviewHistory.at(-1), { version: 2, approved: false, feedback });
  assert.match(draft.error, /请补最后一句/);
});

test('session task limits constrain the batch and total goal', async () => {
  const tasks = [task('draft', 'writer'), task('shots', 'director')];
  const runWorker = () => '交付内容';
  await assert.rejects(run({ goal, tasks, limits: { maxTasks: 1 }, runWorker }), /每批最多指定 1 项/);
  const previous = await run({ goal, tasks: tasks.slice(0, 1), runWorker });
  await assert.rejects(run({ goal, tasks: tasks.slice(1), previousTasks: previous.tasks, limits: { maxTotalTasks: 1 }, runWorker }),
    /每个目标最多 1 项/);
});

test('session configuration limits concurrent calls, draft attempts and provider output', async () => {
  let inFlight = 0;
  let peak = 0;
  const drafts = [];
  const result = await runGoalTeam({ goal, tasks: [task('draft', 'writer'), task('shots', 'director')],
    limits: { maxConcurrency: 1, maxAttempts: 1, maxOutputTokens: 3000 },
    async runWorker({ task, maxOutputTokens }) {
      peak = Math.max(peak, ++inFlight);
      drafts.push([task.id, maxOutputTokens]);
      await Promise.resolve();
      inFlight--;
      return '稿'.repeat(6001);
    },
    runReviewer: ({ task }) => ({ approved: task.id === 'shots', feedback: '检查稿件' }),
  });
  assert.equal(peak, 1);
  assert.deepEqual(drafts, [['draft', 3000], ['shots', 3000]]);
  assert.deepEqual(result.tasks.map(task => [task.status, task.reviewHistory.length]), [['failed', 1], ['completed', 1]]);
});
