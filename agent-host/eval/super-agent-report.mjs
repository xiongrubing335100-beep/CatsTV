import { superAgentScenarios } from './super-agent-scenarios.mjs';

const scenarioIds = new Set(superAgentScenarios.map(({ id }) => id));
const statuses = { pass: '通过', fail: '失败', unchecked: '待复核', blocked: '受阻' };
const stopReasons = {
  aborted_budget: '累计费用达到预算上限',
  budget_usage_unknown: '计费所需的用量缺失',
  aborted_request_limit: '模型请求达到上限',
  provider_failed: '模型服务请求失败',
  model_unconfigured: '评测模型未配置',
  eval_route_failed: '隔离工作区接口未完成',
  eval_host_unavailable: '本地助手宿主未就绪',
  budget_unconfigured: '人民币评测预算未配置',
  price_unconfigured: '模型计量单价未配置',
  eval_turn_incomplete: '未取得本轮官方结束回执',
  eval_turn_timeout: '等待本轮结束超时',
  eval_run_failed: '评测运行中断',
};
export const publicSuperAgentStop = value => hasLabel(stopReasons, value) ? value : 'eval_run_failed';

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isCost = (value) => Number.isFinite(value) && value >= 0;
const isVerdict = (value) => value === 'pass' || value === 'fail';
const hasLabel = (labels, value) => typeof value === 'string' && Object.hasOwn(labels, value);
const sum = (values) => values.reduce((total, value) => total + value, 0);

function rate(count, denominator) {
  return { count, denominator, rate: denominator > 0 ? count / denominator : null };
}

function summarizeCounts(values) {
  const known = values.filter(isCount);
  const total = known.length > 0 ? sum(known) : null;
  return { known: known.length, total, mean: total === null ? null : total / known.length };
}

function usageOf(run) {
  const usage = run.usage;
  if (!usage || usage.missing === true || !isCount(usage.promptTokens) || !isCount(usage.completionTokens)) {
    return null;
  }
  return { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens };
}

function meterCoverage(runs, requestField, readValue) {
  const measured = [];
  const requestCounts = [];
  let complete = runs.length > 0;
  for (const run of runs) {
    const requestTotal = isCount(run.requestCount) ? run.requestCount : null;
    const reportedCount = run[requestField];
    const requestCount = isCount(reportedCount) && (requestTotal === null || reportedCount <= requestTotal)
      ? reportedCount : null;
    const value = readValue(run);
    const hasSubtotal = value !== null && (requestCount !== 0 || requestTotal === 0);
    requestCounts.push(hasSubtotal || requestCount === 0 ? requestCount : null);
    if (hasSubtotal) measured.push(value);
    if (value === null || (requestTotal !== null && requestCount !== requestTotal)) complete = false;
  }
  const { known, total } = summarizeCounts(requestCounts);
  return {
    measured,
    complete: complete && measured.length === runs.length,
    knownRequests: known === runs.length ? total : null,
  };
}

/**
 * A run records observed decisions and transport-metered token/cost subtotals.
 * Null or omitted values mean unknown. Request counts qualify whether a subtotal is complete.
 */
export function summarizeSuperAgentRuns(runs) {
  const firstPass = runs.map((run) => run.firstPass).filter((value) => typeof value === 'boolean');
  const prechecks = runs.flatMap((run) => run.prechecks ?? [])
    .filter(({ eligible }) => eligible === true || eligible === undefined);
  const observedPrechecks = prechecks.filter(({ intercepted }) => typeof intercepted === 'boolean');
  const labels = runs.flatMap((run) => run.qa ?? []).filter(({ humanVerdict }) => isVerdict(humanVerdict));
  const comparisons = labels.filter(({ qaVerdict }) => isVerdict(qaVerdict));
  const humanPassed = comparisons.filter(({ humanVerdict }) => humanVerdict === 'pass');
  const humanFailed = comparisons.filter(({ humanVerdict }) => humanVerdict === 'fail');

  const tokenMeter = meterCoverage(runs, 'usageRequestCount', usageOf);
  const costMeter = meterCoverage(runs, 'costedRequestCount', (run) => isCost(run.costCny) ? run.costCny : null);
  const knownPromptTokens = tokenMeter.measured.length > 0 ? sum(tokenMeter.measured.map((usage) => usage.promptTokens)) : null;
  const knownCompletionTokens = tokenMeter.measured.length > 0 ? sum(tokenMeter.measured.map((usage) => usage.completionTokens)) : null;
  const knownCny = costMeter.measured.length > 0 ? sum(costMeter.measured) : null;
  const requestCounts = summarizeCounts(runs.map((run) => run.requestCount));

  return {
    runCount: runs.length,
    cases: runs.map(({ id, status, reasonCode, checks, creativeReview }) => ({
      id: scenarioIds.has(id) ? id : null,
      status: hasLabel(statuses, status) ? status : 'unchecked',
      reasonCode: hasLabel(stopReasons, reasonCode) ? reasonCode : null,
      ...(checks ? { checks: Object.fromEntries(['pass', 'fail', 'unavailable'].filter(key => isCount(checks[key])).map(key => [key, checks[key]])) } : {}),
      ...(creativeReview === 'unchecked' ? { creativeReview } : {}),
    })),
    requestCount: requestCounts.known === runs.length ? requestCounts.total : null,
    oneShotPass: rate(firstPass.filter(Boolean).length, firstPass.length),
    draftAttempts: summarizeCounts(runs.map((run) => run.draftAttempts)),
    rework: summarizeCounts(runs.map((run) => run.reworkCount)),
    rulePrecheck: {
      eligible: prechecks.length,
      ...rate(observedPrechecks.filter(({ intercepted }) => intercepted).length, observedPrechecks.length),
    },
    qa: {
      labeled: labels.length,
      compared: comparisons.length,
      falsePositive: rate(humanPassed.filter(({ qaVerdict }) => qaVerdict === 'fail').length, humanPassed.length),
      falseNegative: rate(humanFailed.filter(({ qaVerdict }) => qaVerdict === 'pass').length, humanFailed.length),
    },
    usage: {
      promptTokens: tokenMeter.complete ? knownPromptTokens : null,
      completionTokens: tokenMeter.complete ? knownCompletionTokens : null,
      knownPromptTokens,
      knownCompletionTokens,
      knownRuns: tokenMeter.measured.length,
      knownRequests: tokenMeter.knownRequests,
    },
    cost: {
      totalCny: costMeter.complete ? knownCny : null,
      knownCny,
      knownRuns: costMeter.measured.length,
      knownRequests: costMeter.knownRequests,
    },
  };
}

function formatRate({ count, denominator, rate: value }) {
  const formatted = value === null ? '样本不足' : `${(value * 100).toFixed(1)}%`;
  return `${formatted}（${count}/${denominator}）`;
}

function formatObserved(total, known, unit, format = String) {
  if (total !== null) return `${format(total)} ${unit}`;
  if (known !== null) return `总量未知，已测小计 ${format(known)} ${unit}`;
  return '未知';
}

function formatCoverage(meter, summary) {
  if (meter.knownRequests !== null && summary.requestCount !== null) {
    return `${meter.knownRequests}/${summary.requestCount} 个请求有计量数据`;
  }
  return `请求覆盖未知，${meter.knownRuns}/${summary.runCount} 轮有计量数据`;
}

export function renderSuperAgentMarkdown(summary, { mode, stopReason, freeLocal } = {}) {
  const { runCount, cases, oneShotPass, draftAttempts, rework, rulePrecheck, qa, usage, cost } = summary;
  const modeLabel = mode === 'real' ? '真实模型评测' : mode === 'fixture' ? 'fixture（离线验证）' : '未知';
  const stopLabel = hasLabel(stopReasons, stopReason) ? stopReasons[stopReason] : null;
  const formatMoney = (amount) => Number(amount.toFixed(8)) || amount;
  const reworkCount = formatObserved(rework.known === runCount ? rework.total : null, rework.total, '次');
  const costMethod = freeLocal === true && mode === 'real'
    ? '本次使用声明为免费的本地模型。'
    : '模型费用按已计量请求的 Token 和配置单价估算。';

  const lines = [
    '# 超级智能体评测',
    '',
    `运行模式为 ${modeLabel}。共记录 ${runCount} 轮。`,
    ...(stopLabel ? [`运行已停止，原因是${stopLabel}。`] : []),
    '',
    '| 指标 | 结果 | 统计样本 |',
    '| --- | --- | --- |',
    `| 一次通过率 | ${formatRate(oneShotPass)} | ${oneShotPass.denominator}/${runCount} 轮有一次通过判定 |`,
    `| 平均每个场景草稿尝试次数 | ${draftAttempts.mean?.toFixed(2) ?? '未知'} | ${draftAttempts.known}/${runCount} 个场景有尝试次数 |`,
    `| 返工次数 | ${reworkCount}（平均 ${rework.mean?.toFixed(2) ?? '未知'}） | ${rework.known}/${runCount} 轮有返工次数 |`,
    `| 规则预检拦截率 | ${formatRate(rulePrecheck)} | ${rulePrecheck.denominator}/${rulePrecheck.eligible} 次适用预检有结果 |`,
    `| QA 误报率 | ${formatRate(qa.falsePositive)} | 人工判为通过且 QA 有结论 |`,
    `| QA 漏报率 | ${formatRate(qa.falseNegative)} | 人工判为失败且 QA 有结论 |`,
    `| 输入 Token | ${formatObserved(usage.promptTokens, usage.knownPromptTokens, 'token')} | ${formatCoverage(usage, summary)} |`,
    `| 输出 Token | ${formatObserved(usage.completionTokens, usage.knownCompletionTokens, 'token')} | ${formatCoverage(usage, summary)} |`,
    `| 模型费用估算 | ${formatObserved(cost.totalCny, cost.knownCny, '元', formatMoney)} | ${formatCoverage(cost, summary)} |`,
    '',
    `在 ${qa.labeled} 次人工标注中，有 ${qa.compared} 次取得了可比对的 QA 结论。${costMethod}`,
  ];

  if (cases.length > 0) {
    lines.push('', '| 场景 | 自动检查结论 | 通过 / 失败 / 缺证据 | 创作质量 |', '| --- | --- | --- | --- |');
    for (const { id, status, reasonCode, checks, creativeReview } of cases) {
      const scenario = scenarioIds.has(id) ? id : '未识别场景';
      const statusLabel = hasLabel(statuses, status) ? statuses[status] : statuses.unchecked;
      const reason = hasLabel(stopReasons, reasonCode) ? `（${stopReasons[reasonCode]}）` : '';
      const evidence = checks ? `${checks.pass || 0} / ${checks.fail || 0} / ${checks.unavailable || 0}` : '未运行';
      lines.push(`| ${scenario} | ${statusLabel}${reason} | ${evidence} | ${creativeReview === 'unchecked' ? '待人工评阅' : '—'} |`);
    }
  }
  return lines.join('\n');
}
