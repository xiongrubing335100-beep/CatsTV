const requiredText = maxLength => ({ type: 'string', minLength: 1, maxLength, pattern: '\\S' });
const checkId = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$', not: { const: 'requirements' } };
const charCount = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const dialogueText = requiredText(1200);

export const GOAL_ACCEPTANCE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    media: MEDIA_ACCEPTANCE_SCHEMA,
    timecodes: {
      type: 'object', additionalProperties: false, description: '声明要验证的分镜时间码和可选总时长。',
      properties: {
        totalSeconds: { type: 'number', exclusiveMinimum: 0 },
        toleranceSeconds: { type: 'number', minimum: 0, default: 0 },
      },
    },
    requiredFields: {
      type: 'array', maxItems: 24, items: requiredText(80),
      description: '只列用户明确要求每条都有的字段。分镜画面写 plotDescription，摄影机写 camera；未要求的字段省略。',
    },
    storyboard: {
      type: 'object', additionalProperties: false, description: '结构化分镜的硬性逐镜要求。只填写用户明确指定的内容。',
      properties: {
        shotDurations: { type: 'array', minItems: 1, maxItems: 24, items: { type: 'number', minimum: 1, maximum: 60 },
          description: '逐镜时长（秒），数组长度也是镜头数。' },
        exactDialogue: { type: 'array', maxItems: 24, items: { type: 'object', additionalProperties: false,
          required: ['shot', 'text'], properties: { shot: { type: 'integer', minimum: 1, maximum: 24 }, text: dialogueText } },
          description: '仅放用户明确指定逐字保留的对白。按指定镜号复制原句，省略没有固定对白的镜头。' },
      },
    },
    minChars: { ...charCount, description: '仅用户明确指定最少字数时填写，未指定时省略。' },
    maxChars: { ...charCount, description: '仅用户明确指定正数的字数上限时填写。0 表示不限制。' },
    checks: {
      type: 'array', maxItems: 12, description: '交给独立质检的定性检查，ID 必须唯一。',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'instruction'],
        properties: { id: checkId, instruction: requiredText(1200), required: { type: 'boolean', default: true } },
      },
    },
  },
};

function invalid(path, message) {
  throw new Error(`${path} ${message}`);
}

const isObject = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

function acceptObject(value, schema, path) {
  if (!isObject(value)) invalid(path, '须为对象');
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (!Object.hasOwn(schema.properties, key)) invalid(`${path}.${key.slice(0, 64)}`, '不是支持的验收字段');
    result[key] = acceptValue(item, schema.properties[key], `${path}.${key}`);
  }
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(result, key)) invalid(`${path}.${key}`, '须填写');
  }
  return result;
}

function acceptValue(value, schema, path) {
  switch (schema.type) {
    case 'object': return acceptObject(value, schema, path);
    case 'array': {
      if (!Array.isArray(value) || value.length > schema.maxItems) invalid(path, `须为最多 ${schema.maxItems} 项的列表`);
      if (value.length < schema.minItems) invalid(path, `须至少有 ${schema.minItems} 项`);
      return Array.from(value, (item, index) => acceptValue(item, schema.items, `${path}[${index + 1}]`));
    }
    case 'string': {
      if (typeof value !== 'string' || !new RegExp(schema.pattern).test(value) ||
          (schema.maxLength !== undefined && [...value].length > schema.maxLength)) {
        invalid(path, schema === checkId ? '须以字母或数字开头，最多 64 位，只可含字母、数字、短横线和下划线' : `须为 1 至 ${schema.maxLength} 个字符的非空文字`);
      }
      if (value === schema.not?.const) invalid(path, `${value} 是保留的检查 ID`);
      return schema === dialogueText ? value : value.trim();
    }
    case 'number':
    case 'integer': {
      if (!Number.isFinite(value) || value < schema.minimum || value > schema.maximum || value <= schema.exclusiveMinimum ||
          (schema.type === 'integer' && !Number.isSafeInteger(value))) {
        const expected = schema.type === 'integer' ? '非负整数' : schema.exclusiveMinimum === 0 ? '有限正数' : '有限非负数';
        invalid(path, `须为${expected}`);
      }
      return value === 0 ? 0 : value;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') invalid(path, '须为 true 或 false');
      return value;
    }
  }
}

export function normalizeGoalAcceptance(value) {
  if (value === undefined) return undefined;
  const acceptance = acceptObject(value, GOAL_ACCEPTANCE_SCHEMA, 'acceptance');
  if (acceptance.maxChars === 0) delete acceptance.maxChars;
  if (acceptance.minChars > acceptance.maxChars) invalid('acceptance.minChars', '不得大于 maxChars');
  if (acceptance.requiredFields) acceptance.requiredFields = [...new Set(acceptance.requiredFields)];
  const ids = new Set();
  for (const check of acceptance.checks ?? []) {
    if (ids.has(check.id)) invalid('acceptance.checks', `检查 ID ${check.id} 重复`);
    ids.add(check.id);
    check.required ??= true;
  }
  return acceptance;
}

const LABEL = /^([^:]+):\s*(.*)$/u;
const SHOT_NUMBER = '[\\d零〇一二两三四五六七八九十百]+';
const SHOT = new RegExp(String.raw`^(?:第\s*${SHOT_NUMBER}\s*镜(?:头)?|分?镜(?:头)?\s*${SHOT_NUMBER}|shot\s*#?\s*\d+)(?=$|[\s:([【–—-])`, 'iu');
const TIME_LABEL = /^(?:(?:镜头)?时间(?:码|段|区间|范围)?|起止时间|时段|time(?:\s*(?:codes?|range))?|timestamp)(?:\s*\((?:s|sec|seconds|秒|(?:hh:)?mm:ss)\))?$/iu;
const TIME_POINT = String.raw`(-?\d+(?::\d+){0,2}(?:\.\d+)?)`;
const SECONDS = String.raw`(?:\s*(?:seconds?|secs?|s|秒))?`;
const RANGE_HEAD = String.raw`^[([【]?\s*${TIME_POINT}${SECONDS}\s*[-–—]\s*`;
const RANGE = new RegExp(String.raw`${RANGE_HEAD}${TIME_POINT}${SECONDS}(?=$|[\s)\]】,、;]|:(?!\d))`, 'iu');
const RANGE_START = new RegExp(RANGE_HEAD, 'iu');
const CALENDAR_DATE = /^\d{4}[-–—]\d{1,2}[-–—]\d{1,2}(?!\d)/u;
const DIVIDER = /^:?-{3,}:?$/u;
const labelKey = label => label.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

function draftLines(text) {
  const lines = text.split(/\r?\n/u).map((raw, index) => {
    const line = raw.normalize('NFKC').trim().replace(/^#{1,6}\s+/u, '')
      .replace(/^(?:[-+*]|\d+[.)])\s+|^[\d一二三四五六七八九十]+、\s*/u, '')
      .replace(/\*{1,3}|`{1,3}|__/gu, '').trim();
    const cells = line.includes('|') ? line.replace(/^\||(?<!\\)\|$/gu, '').split(/(?<!\\)\|/u).map(cell => cell.trim()) : [];
    return { line, cells, number: index + 1 };
  });
  const content = [];
  let headers;
  for (let index = 0; index < lines.length; index++) {
    const entry = lines[index];
    const next = lines[index + 1];
    if (entry.cells.length && next?.cells.length === entry.cells.length && next.cells.every(cell => DIVIDER.test(cell))) {
      headers = entry.cells;
      index++;
      continue;
    }
    if (!entry.cells.length) headers = undefined;
    content.push({ ...entry, headers });
  }
  return content;
}

function parseSeconds(value) {
  const parts = value.split(':');
  if (value.startsWith('-') || parts.slice(1).some(part => !/^\d{2}(?:\.\d+)?$/u.test(part) || Number(part) >= 60)) return NaN;
  return parts.reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

function shotRange({ line, cells, headers }) {
  const first = cells[0] ?? line;
  const name = first.match(SHOT)?.[0];
  const timeColumn = headers?.findIndex(label => TIME_LABEL.test(label));
  if (timeColumn >= 0) return { value: cells[timeColumn] ?? '', name, required: true };
  const source = name ? first.slice(name.length).trim().replace(/^(?::|[-–—]\s)\s*/u, '') || cells[1] || '' : first;
  const label = source.match(LABEL);
  if (label && TIME_LABEL.test(label[1].trim())) return { value: label[2], name, required: true };
  return { value: source, name, required: !!name || (!CALENDAR_DATE.test(source) && RANGE_START.test(source)) };
}

const exceeds = (difference, limit, magnitude) => difference > limit + Number.EPSILON * Math.max(1, magnitude) * 4;
const printable = seconds => Number(seconds.toPrecision(12));

function compareTotal(total, { totalSeconds, toleranceSeconds = 0 }, failures) {
  if (totalSeconds === undefined || failures.length) return;
  if (!Number.isFinite(total) || exceeds(Math.abs(total - totalSeconds), toleranceSeconds, Math.max(total, totalSeconds))) {
    const tolerance = toleranceSeconds ? `（允许误差 ${toleranceSeconds} 秒）` : '';
    failures.push(`分镜累计时长 ${printable(total)} 秒，要求 ${totalSeconds} 秒${tolerance}`);
  }
}

function checkRanges(lines, rule) {
  const failures = [];
  let previous, total = 0;
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index];
    let { value, name, required } = shotRange(line);
    if (name && !value && lines[index + 1]) {
      const next = shotRange(lines[index + 1]);
      if (next.required && !next.name) {
        line = lines[++index];
        value = next.value;
      }
    }
    const match = value.match(RANGE);
    if (!match && !required) continue;
    const location = `第 ${line.number} 行${name ? `（${name}）` : ''}`;
    const start = match ? parseSeconds(match[1]) : NaN;
    const end = match ? parseSeconds(match[2]) : NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      failures.push(`${location}的时间码无效，须填写起点小于终点的有效范围`);
      continue;
    }
    if (previous && exceeds(previous.end - start, 0, previous.end)) failures.push(`${location}的时间码与${previous.location}重叠或顺序错误`);
    if (!previous || end > previous.end) previous = { end, location };
    total += end - start;
  }
  if (!previous && !failures.length) failures.push('缺少分镜时间码范围');
  compareTotal(total, rule, failures);
  return failures;
}

const hasFieldText = value => typeof value === 'string' && /[^\s—–-]/u.test(value);
const hasFieldValue = value => Array.isArray(value) ? value.length > 0 && value.every(hasFieldText) :
  hasFieldText(value) || Number.isFinite(value) || typeof value === 'boolean';

function textFields(lines) {
  const labels = new Set();
  for (const entry of lines) {
    for (const [index, header] of (entry.headers ?? []).entries()) {
      if (hasFieldValue(entry.cells[index])) labels.add(labelKey(header));
    }
    const cells = entry.cells.length ? entry.cells : [entry.line];
    const { value } = shotRange(entry);
    const match = value.match(RANGE);
    const afterRange = match ? value.slice(match[0].length).replace(/^[\s)\]】:\-–—]+/u, '') : '';
    for (const part of [...cells, afterRange].flatMap(cell => cell.split(';'))) {
      const field = part.trim().match(LABEL);
      if (field && hasFieldValue(field[2])) labels.add(labelKey(field[1]));
    }
  }
  return labels;
}

function checkRows(rows, { timecodes, requiredFields, storyboard }) {
  if (!rows.length) return ['缺少结构化分镜行'];
  const durationFailures = [];
  const fieldFailures = [];
  const durations = storyboard?.shotDurations;
  if (durations && durations.length !== rows.length) durationFailures.push(`须交付 ${durations.length} 镜，当前为 ${rows.length} 镜`);
  for (const { shot, text } of storyboard?.exactDialogue || []) {
    if (rows[shot - 1]?.dialogue !== text) fieldFailures.push(`第 ${shot} 镜对白须逐字为「${text}」`);
  }
  let total = 0;
  for (const [index, row] of rows.entries()) {
    const location = `第 ${index + 1} 镜`;
    if (durations?.[index] !== undefined && row?.durationSeconds !== durations[index]) {
      durationFailures.push(`${location}时长须为 ${durations[index]} 秒`);
    }
    if (timecodes) {
      const duration = row?.durationSeconds;
      if (!Number.isFinite(duration) || duration <= 0) durationFailures.push(`${location}的时长须为正数`);
      else total += duration;
    }
    for (const field of requiredFields ?? []) {
      if (!row || !Object.hasOwn(row, field) || !hasFieldValue(row[field])) fieldFailures.push(`${location}缺少「${field}」的有效值`);
    }
  }
  if (timecodes) compareTotal(total, timecodes, durationFailures);
  return [...durationFailures, ...fieldFailures];
}

export function checkGoalDraft(output, acceptance, { rows } = {}) {
  if (!acceptance) return [];
  const { timecodes, requiredFields, minChars, maxChars } = acceptance;
  const text = typeof output === 'string' ? output : '';
  const failures = [];
  if (minChars !== undefined || maxChars !== undefined) {
    const content = Array.isArray(rows) ? rows.flatMap(row => Object.values(row ?? {})).flat()
      .filter(value => typeof value === 'string').map(value => value.trim()).join('') : text.trim();
    const length = [...content].length;
    if (length < minChars) failures.push(`文字稿有 ${length} 个字符，至少需要 ${minChars} 个`);
    if (length > maxChars) failures.push(`文字稿有 ${length} 个字符，最多允许 ${maxChars} 个`);
  }
  if (rows !== undefined) return [...failures, ...(Array.isArray(rows) ? checkRows(rows, acceptance) : ['缺少结构化分镜行'])];
  if (acceptance.storyboard) failures.push('逐镜验收规则需要结构化分镜交付');
  if (!timecodes && !requiredFields?.length) return failures;
  const lines = draftLines(text);
  if (timecodes) failures.push(...checkRanges(lines, timecodes));
  if (requiredFields?.length) {
    const fields = textFields(lines);
    for (const field of requiredFields) {
      if (!fields.has(labelKey(field))) failures.push(`缺少「${field}」的标签和值`);
    }
  }
  return failures;
}
import { MEDIA_ACCEPTANCE_SCHEMA } from './goal-media.mjs';
