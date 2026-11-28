import assert from 'node:assert/strict';
import test from 'node:test';
import { GOAL_ACCEPTANCE_SCHEMA, checkGoalDraft, normalizeGoalAcceptance } from './goal-rule-checks.mjs';

test('normalizes declared acceptance and defaults qualitative checks to required', () => {
  assert.equal(normalizeGoalAcceptance(undefined), undefined);
  assert.deepEqual(normalizeGoalAcceptance({}), {});
  const input = {
    timecodes: { totalSeconds: 15.5, toleranceSeconds: 0.25 },
    requiredFields: [' 画面 ', 'Camera'], minChars: 0, maxChars: 100,
    checks: [{ id: 'continuity', instruction: ' 核对人物动作连续性 ' }, { id: 'style', instruction: '核对风格', required: false }],
  };
  assert.deepEqual(normalizeGoalAcceptance(input), {
    ...input, requiredFields: ['画面', 'Camera'],
    checks: [{ id: 'continuity', instruction: '核对人物动作连续性', required: true }, input.checks[1]],
  });
  assert.deepEqual(checkGoalDraft('任意文字', { checks: input.checks }), []);
});

test('a model-emitted zero character limit leaves a nonempty draft uncapped', () => {
  const acceptance = normalizeGoalAcceptance({ minChars: 0, maxChars: 0 });
  assert.equal(acceptance.maxChars, undefined);
  assert.deepEqual(checkGoalDraft('已完成的正文', acceptance), []);
  assert.match(checkGoalDraft('已完成的正文', normalizeGoalAcceptance({ maxChars: 2 }))[0], /最多允许 2/);
});

test('rejects invalid declarations before accepting work', () => {
  const check = { id: 'continuity', instruction: '动作连续' };
  for (const [value, field] of [
    [null, 'acceptance'], [{ typo: true }, 'typo'], [{ timecodes: null }, 'timecodes'],
    [{ timecodes: { totalSeconds: 0 } }, 'totalSeconds'], [{ timecodes: { totalSeconds: Infinity } }, 'totalSeconds'],
    [{ timecodes: { toleranceSeconds: -1 } }, 'toleranceSeconds'], [{ minChars: 1.25 }, 'minChars'],
    [{ minChars: 6, maxChars: 5 }, 'minChars'], [{ requiredFields: [' '] }, 'requiredFields'],
    [{ requiredFields: ['字'.repeat(81)] }, 'requiredFields'], [{ checks: [check, check] }, 'continuity'],
    [{ checks: [{ ...check, id: 'requirements' }] }, 'requirements'],
    [{ checks: [{ ...check, id: 'x'.repeat(65) }] }, 'id'],
    [{ checks: [{ ...check, required: 'true' }] }, 'required'],
    [{ checks: [{ ...check, instruction: '  ' }] }, 'instruction'],
    [{ checks: [{ ...check, instruction: '字'.repeat(1201) }] }, 'instruction'],
    [{ checks: [{ ...check, typo: true }] }, 'typo'],
  ]) assert.throws(() => normalizeGoalAcceptance(value), new RegExp(field));
});

test('schema exposes only the supported deterministic and reviewer declarations', () => {
  assert.equal(GOAL_ACCEPTANCE_SCHEMA.type, 'object');
  assert.equal(GOAL_ACCEPTANCE_SCHEMA.additionalProperties, false);
  assert.deepEqual(Object.keys(GOAL_ACCEPTANCE_SCHEMA.properties).sort(), [
    'checks', 'maxChars', 'media', 'minChars', 'requiredFields', 'storyboard', 'timecodes',
  ]);
});

test('reads shot ranges in concise Chinese, Markdown lists and English clock notation', () => {
  const draft = [
    '全片 7.5 秒、镜内 2.5 秒。',
    '镜一 0–5 秒：港口起雾。',
    '- **第 2 镜** 5 秒 - 7.5 秒：潮铃首响。',
    '1. **Shot 3 (00:07.50–00:00:10):** The camera pans.',
    '全片 1–3 秒用于声音提示。',
  ].join('\n');
  assert.deepEqual(checkGoalDraft(draft, { timecodes: { totalSeconds: 10 } }), []);
});

test('reads Markdown shot table ranges and checks populated header fields', () => {
  const draft = [
    '| 镜头 | 画面 | Timecode | Camera |',
    '| :--- | --- | --- | ---: |',
    '| 一 | 渔火 | 00:00:00 – 00:00:05 | Static |',
    '| 二 | 雨幕 | 00:00:05 - 00:00:08 | Push in |',
  ].join('\n');
  assert.deepEqual(checkGoalDraft(draft, { timecodes: { totalSeconds: 8 }, requiredFields: ['画面', 'Camera'] }), []);
  const missing = draft.replace('00:00:05 - 00:00:08', '').replace('Static', '').replace('Push in', '');
  const failures = checkGoalDraft(missing, { timecodes: {}, requiredFields: ['Camera'] });
  assert.equal(failures.length, 2);
  assert(failures.some(message => /第 4 行.*时间码/.test(message)));
  assert(failures.some(message => /Camera/.test(message)));
});

test('reports overlap, out-of-order and malformed ranges on the relevant lines', () => {
  const draft = [
    '镜一 0–5 秒：开场。',
    '镜二 4–6 秒：切到走廊。',
    'Shot 3 2s–3s: Cut back.',
    '镜四 6–6 秒：停留。',
    '镜五 6–x 秒：运镜。',
    'Shot 6 00:67–01:09: Stop.',
    'Shot 7 -1–0s: Lead-in.',
    'Shot 8 00:00:06:04–00:00:07:04: Frames.',
  ].join('\n');
  const failures = checkGoalDraft(draft, { timecodes: {} });
  assert.equal(failures.length, 7);
  assert(failures.some(message => /第 2 行.*镜二.*重叠/.test(message)));
  assert(failures.some(message => /第 3 行.*Shot 3.*(?:重叠|顺序)/.test(message)));
  for (const line of [4, 5, 6, 7, 8]) assert(failures.some(message => message.includes(`第 ${line} 行`)));
});

test('distinguishes chapter and cue lines from shots and preserves original error line numbers', () => {
  const draft = [
    '',
    '第 2 章 海港',
    '2026-11-24：全片 7.5 秒、镜内 2.5 秒。',
    '镜一【0–5 秒】：开场。',
    '- Shot 2 - 5–8s: The fog clears.',
    '8–x 秒：收尾。',
  ].join('\n');
  const failures = checkGoalDraft(draft, { timecodes: {} });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /第 6 行.*时间码/);
});

test('reads a shot heading with its range on the following line', () => {
  const draft = '### 镜头一\n时间码：0–5 秒\n## 镜头二\n5–9 秒：灯塔。';
  assert.deepEqual(checkGoalDraft(draft, { timecodes: { totalSeconds: 9 } }), []);
  const invalid = draft.replace('5–9 秒', '5–x 秒');
  assert.match(checkGoalDraft(invalid, { timecodes: {} })[0], /第 4 行.*镜头二/);
});

test('requires shot ranges only when declared and compares the sum with tolerance', () => {
  const cues = '全片 7.5 秒、镜内 2.5 秒。';
  assert.deepEqual(checkGoalDraft(cues), []);
  assert.match(checkGoalDraft(cues, { timecodes: {} })[0], /时间码/);
  const spaced = '0s–1.1s：画面一。\n5s–6.2s：画面二。';
  assert.deepEqual(checkGoalDraft(spaced, { timecodes: { totalSeconds: 2.3 } }), []);
  assert.deepEqual(checkGoalDraft(spaced, { timecodes: { totalSeconds: 2.5, toleranceSeconds: 0.2 } }), []);
  assert.match(checkGoalDraft(spaced, { timecodes: { totalSeconds: 6.2 } })[0], /2\.3.*6\.2/);
});

test('requires labelled nonempty values and counts Unicode characters after trimming', () => {
  const fields = { requiredFields: ['场景', '画面', 'Camera', '声音'] };
  const draft = [
    '这篇文字提到了场景。',
    '- **场景：**',
    '- **画面**：雨夜',
    '**Camera:** Dolly in',
    '镜一 0–5 秒：开场｜声音：潮铃',
  ].join('\n');
  const failures = checkGoalDraft(draft, fields);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /场景/);
  assert.deepEqual(checkGoalDraft(' 雨𠮷夜 ', { minChars: 3, maxChars: 3 }), []);
  assert.match(checkGoalDraft('雨夜', { minChars: 3 })[0], /2.*3/);
  assert.match(checkGoalDraft('港口夜雨', { maxChars: 3 })[0], /4.*3/);
});

test('structured drafts check the exact row keys and the sum of their actual durations', () => {
  const acceptance = { requiredFields: ['plotDescription', 'dialogue'], timecodes: { totalSeconds: 7 } };
  const draft = 'Shot 1 0–7s: Fallback text.\nplotDescription: 港口\ndialogue: 台词';
  const rows = [
    { durationSeconds: 4, plotDescription: '港口', dialogue: '有人吗？' },
    { durationSeconds: 3, plotDescription: '雨', dialogue: '抬头。' },
  ];
  assert.deepEqual(checkGoalDraft(draft, acceptance, { rows }), []);
  const failures = checkGoalDraft(draft, acceptance, { rows: [rows[0], { ...rows[1], durationSeconds: 0, dialogue: ' ' }] });
  assert.equal(failures.length, 2);
  assert(failures.some(message => /第 2 镜.*dialogue/.test(message)));
  assert(failures.some(message => /第 2 镜.*时长/.test(message)));
  assert.match(checkGoalDraft(draft, acceptance, { rows: [rows[0], { ...rows[1], durationSeconds: 2 }] })[0], /6.*7/);
  assert.match(checkGoalDraft(draft, acceptance, { rows: [] })[0], /分镜行/);
});

test('required storyboard list fields need populated values', () => {
  const acceptance = { requiredFields: ['mustHave', 'optionalDetails'] };
  const filled = { mustHave: ['潮铃'], optionalDetails: ['薄雾', '港灯'] };
  assert.deepEqual(checkGoalDraft('', acceptance, { rows: [filled] }), []);
  const failures = checkGoalDraft('', acceptance, { rows: [filled, { mustHave: [], optionalDetails: [' '] }] });
  assert.equal(failures.length, 2);
  assert.ok(failures.every(reason => reason.includes('第 2 镜')));
});
