import { percentile } from "@/lib/analytics/stats";

export type EvalCaseStatus = "passed" | "failed" | "error";

export type EvalCaseMetricsInput = {
  id: string;
  tags: string[];
  status: EvalCaseStatus;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  toolCallNames: string[];
  toolRounds: number;
  degraded: boolean;
  /** 本用例是否要求查记忆（非 restyle 且流水账明确提及名单学生） */
  requiresMemoryLookup: boolean;
  /** 仅在 requiresMemoryLookup 为 true 且启用工具时记录是否实际调用 search_memories */
  memoryLookupCompliant: boolean | null;
};

export type EvalRunSummary = {
  total: number;
  passed: number;
  failed: number;
  errors: number;
  passRate: number;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  avgPromptTokens: number | null;
  avgCompletionTokens: number | null;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  avgToolCalls: number | null;
  /** 至少调用过 1 次工具的用例数 */
  toolCallCases: number;
  /** 全量用例工具调用覆盖率（至少调用 1 次工具的用例 / 全部用例） */
  toolCallRate: number;
  /** 提及学生且启用工具、需要查记忆的用例数 */
  memoryLookupRequiredCount: number;
  /** 需要查记忆的用例中实际调用 search_memories 的用例数 */
  memoryLookupCompliantCount: number;
  /** 提及学生用例的查记忆合规率；无适用用例时为 null */
  memoryLookupComplianceRate: number | null;
  degradedCount: number;
};

export type MultiRunSummary = {
  runCount: number;
  totalCasesPerRun: number;
  passRateMean: number;
  passRateMin: number;
  passRateMax: number;
  avgDurationMsMean: number | null;
  p95DurationMsMean: number | null;
  avgPromptTokensMean: number | null;
  avgCompletionTokensMean: number | null;
  totalPromptTokensPerRunMean: number;
  totalCompletionTokensPerRunMean: number;
  totalPromptTokensAllRuns: number;
  totalCompletionTokensAllRuns: number;
  avgToolCallsMean: number | null;
  toolCallRateMean: number;
  memoryLookupRequiredCount: number;
  memoryLookupComplianceRateMean: number | null;
  degradedTotal: number;
  degradedMean: number;
};

export type TagPassSummary = {
  tag: string;
  total: number;
  passed: number;
};

export type EvalJudgeScoreInput = {
  factuality: number;
  completeness: number;
  usability: number;
};

export type EvalJudgeResultInput = {
  judge?: EvalJudgeScoreInput;
  judgeError?: string;
};

export type MultiRunJudgeSummary = {
  scoredCount: number;
  errorCount: number;
  attemptedCount: number;
  factualityMean: number | null;
  completenessMean: number | null;
  usabilityMean: number | null;
};

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function definedNumbers(values: Array<number | null>): number[] {
  return values.filter((value): value is number => value !== null);
}

export function summarizeEvalRun(
  results: EvalCaseMetricsInput[],
): EvalRunSummary {
  const passed = results.filter((item) => item.status === "passed").length;
  const failed = results.filter((item) => item.status === "failed").length;
  const errors = results.filter((item) => item.status === "error").length;

  const durations = results.map((item) => item.durationMs);
  const positivePromptTokens = results
    .filter((item) => item.promptTokens > 0)
    .map((item) => item.promptTokens);
  const positiveCompletionTokens = results
    .filter((item) => item.completionTokens > 0)
    .map((item) => item.completionTokens);
  const totalPromptTokens = results.reduce(
    (sum, item) => sum + item.promptTokens,
    0,
  );
  const totalCompletionTokens = results.reduce(
    (sum, item) => sum + item.completionTokens,
    0,
  );

  const toolCallCases = results.filter(
    (item) => item.toolCallNames.length > 0,
  ).length;

  const memoryLookupCases = results.filter(
    (item) => item.requiresMemoryLookup && item.memoryLookupCompliant !== null,
  );
  const memoryLookupRequiredCount = memoryLookupCases.length;
  const memoryLookupCompliantCount = memoryLookupCases.filter(
    (item) => item.memoryLookupCompliant === true,
  ).length;

  return {
    total: results.length,
    passed,
    failed,
    errors,
    passRate: results.length === 0 ? 0 : passed / results.length,
    avgDurationMs: average(durations),
    p95DurationMs: percentile(durations, 0.95),
    avgPromptTokens: average(positivePromptTokens),
    avgCompletionTokens: average(positiveCompletionTokens),
    totalPromptTokens,
    totalCompletionTokens,
    avgToolCalls: average(results.map((item) => item.toolCallNames.length)),
    toolCallCases,
    toolCallRate: results.length === 0 ? 0 : toolCallCases / results.length,
    memoryLookupRequiredCount,
    memoryLookupCompliantCount,
    memoryLookupComplianceRate:
      memoryLookupRequiredCount === 0
        ? null
        : memoryLookupCompliantCount / memoryLookupRequiredCount,
    degradedCount: results.filter((item) => item.degraded).length,
  };
}

export function aggregateMultiRun(runs: EvalRunSummary[]): MultiRunSummary {
  if (runs.length === 0) {
    return {
      runCount: 0,
      totalCasesPerRun: 0,
      passRateMean: 0,
      passRateMin: 0,
      passRateMax: 0,
      avgDurationMsMean: null,
      p95DurationMsMean: null,
      avgPromptTokensMean: null,
      avgCompletionTokensMean: null,
      totalPromptTokensPerRunMean: 0,
      totalCompletionTokensPerRunMean: 0,
      totalPromptTokensAllRuns: 0,
      totalCompletionTokensAllRuns: 0,
      avgToolCallsMean: null,
      toolCallRateMean: 0,
      memoryLookupRequiredCount: 0,
      memoryLookupComplianceRateMean: null,
      degradedTotal: 0,
      degradedMean: 0,
    };
  }

  const passRates = runs.map((run) => run.passRate);
  const totalPromptTokensAllRuns = runs.reduce(
    (sum, run) => sum + run.totalPromptTokens,
    0,
  );
  const totalCompletionTokensAllRuns = runs.reduce(
    (sum, run) => sum + run.totalCompletionTokens,
    0,
  );
  const degradedTotal = runs.reduce((sum, run) => sum + run.degradedCount, 0);

  return {
    runCount: runs.length,
    totalCasesPerRun: runs[0].total,
    passRateMean: average(passRates) ?? 0,
    passRateMin: Math.min(...passRates),
    passRateMax: Math.max(...passRates),
    avgDurationMsMean: average(definedNumbers(runs.map((r) => r.avgDurationMs))),
    p95DurationMsMean: average(definedNumbers(runs.map((r) => r.p95DurationMs))),
    avgPromptTokensMean: average(
      definedNumbers(runs.map((r) => r.avgPromptTokens)),
    ),
    avgCompletionTokensMean: average(
      definedNumbers(runs.map((r) => r.avgCompletionTokens)),
    ),
    totalPromptTokensPerRunMean: totalPromptTokensAllRuns / runs.length,
    totalCompletionTokensPerRunMean:
      totalCompletionTokensAllRuns / runs.length,
    totalPromptTokensAllRuns,
    totalCompletionTokensAllRuns,
    avgToolCallsMean: average(definedNumbers(runs.map((r) => r.avgToolCalls))),
    toolCallRateMean: average(runs.map((r) => r.toolCallRate)) ?? 0,
    memoryLookupRequiredCount: runs[0].memoryLookupRequiredCount,
    memoryLookupComplianceRateMean: average(
      definedNumbers(runs.map((r) => r.memoryLookupComplianceRate)),
    ),
    degradedTotal,
    degradedMean: degradedTotal / runs.length,
  };
}

export function summarizeByTag(
  results: Array<{ tags: string[]; status: EvalCaseStatus }>,
): TagPassSummary[] {
  const tags = Array.from(new Set(results.flatMap((item) => item.tags))).sort();

  return tags.map((tag) => {
    const items = results.filter((item) => item.tags.includes(tag));
    return {
      tag,
      total: items.length,
      passed: items.filter((item) => item.status === "passed").length,
    };
  });
}

function fmtPct(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function fmtMs(value: number | null): string {
  return value === null ? "—" : `${Math.round(value)} ms`;
}

function fmtNum(value: number | null, digits = 0): string {
  return value === null ? "—" : value.toFixed(digits);
}

function fmtSigned(value: number, suffix: string, digits = 1): string {
  const rounded = value.toFixed(digits);
  return `${value >= 0 ? "+" : ""}${rounded}${suffix}`;
}

export function formatMultiRunMarkdown(summary: MultiRunSummary): string {
  const compliance =
    summary.memoryLookupComplianceRateMean === null
      ? "—"
      : `${fmtPct(summary.memoryLookupComplianceRateMean)}（每轮 ${summary.memoryLookupRequiredCount} 条适用）`;

  return [
    "| 指标 | 数值 |",
    "| --- | --- |",
    `| 运行轮数 / 每轮用例数 | ${summary.runCount} / ${summary.totalCasesPerRun} |`,
    `| 通过率均值（min–max） | ${fmtPct(summary.passRateMean)}（${fmtPct(summary.passRateMin)}–${fmtPct(summary.passRateMax)}） |`,
    `| 平均耗时均值 | ${fmtMs(summary.avgDurationMsMean)} |`,
    `| P95 耗时均值 | ${fmtMs(summary.p95DurationMsMean)} |`,
    `| 平均 prompt / completion tokens 均值 | ${fmtNum(summary.avgPromptTokensMean)} / ${fmtNum(summary.avgCompletionTokensMean)} |`,
    `| 单轮累计 prompt / completion tokens 均值 | ${Math.round(summary.totalPromptTokensPerRunMean)} / ${Math.round(summary.totalCompletionTokensPerRunMean)} |`,
    `| 全部轮次累计 prompt / completion tokens | ${summary.totalPromptTokensAllRuns} / ${summary.totalCompletionTokensAllRuns} |`,
    `| 平均工具调用次数 | ${fmtNum(summary.avgToolCallsMean, 2)} |`,
    `| 全量用例工具调用覆盖率 | ${fmtPct(summary.toolCallRateMean)} |`,
    `| 提及学生用例查记忆合规率 | ${compliance} |`,
    `| 降级次数（总计 / 轮均） | ${summary.degradedTotal} / ${summary.degradedMean.toFixed(2)} |`,
  ].join("\n");
}

export function formatAblationComparisonMarkdown(input: {
  auto: MultiRunSummary;
  off: MultiRunSummary;
}): string {
  const { auto, off } = input;
  const passDelta = (auto.passRateMean - off.passRateMean) * 100;
  const avgDurationDelta =
    auto.avgDurationMsMean !== null && off.avgDurationMsMean !== null
      ? fmtSigned(auto.avgDurationMsMean - off.avgDurationMsMean, " ms", 0)
      : "—";
  const p95DurationDelta =
    auto.p95DurationMsMean !== null && off.p95DurationMsMean !== null
      ? fmtSigned(auto.p95DurationMsMean - off.p95DurationMsMean, " ms", 0)
      : "—";
  const promptTokenDelta = fmtSigned(
    auto.totalPromptTokensAllRuns - off.totalPromptTokensAllRuns,
    "",
    0,
  );
  const completionTokenDelta = fmtSigned(
    auto.totalCompletionTokensAllRuns - off.totalCompletionTokensAllRuns,
    "",
    0,
  );
  const toolCallsDelta =
    auto.avgToolCallsMean !== null && off.avgToolCallsMean !== null
      ? fmtSigned(auto.avgToolCallsMean - off.avgToolCallsMean, "", 2)
      : "—";

  return [
    "| 指标 | `REVIEW_TOOLS_MODE=auto` | `REVIEW_TOOLS_MODE=off` | 差值（auto - off） |",
    "| --- | --- | --- | --- |",
    `| 通过率均值（min–max） | ${fmtPct(auto.passRateMean)}（${fmtPct(auto.passRateMin)}–${fmtPct(auto.passRateMax)}） | ${fmtPct(off.passRateMean)}（${fmtPct(off.passRateMin)}–${fmtPct(off.passRateMax)}） | ${fmtSigned(passDelta, " pp")} |`,
    `| 平均耗时 | ${fmtMs(auto.avgDurationMsMean)} | ${fmtMs(off.avgDurationMsMean)} | ${avgDurationDelta} |`,
    `| P95 耗时 | ${fmtMs(auto.p95DurationMsMean)} | ${fmtMs(off.p95DurationMsMean)} | ${p95DurationDelta} |`,
    `| 累计 prompt tokens（全部轮次） | ${auto.totalPromptTokensAllRuns} | ${off.totalPromptTokensAllRuns} | ${promptTokenDelta} |`,
    `| 累计 completion tokens（全部轮次） | ${auto.totalCompletionTokensAllRuns} | ${off.totalCompletionTokensAllRuns} | ${completionTokenDelta} |`,
    `| 平均工具调用次数 | ${fmtNum(auto.avgToolCallsMean, 2)} | ${fmtNum(off.avgToolCallsMean, 2)} | ${toolCallsDelta} |`,
    `| 全量用例工具调用覆盖率 | ${fmtPct(auto.toolCallRateMean)} | ${fmtPct(off.toolCallRateMean)} | ${fmtSigned((auto.toolCallRateMean - off.toolCallRateMean) * 100, " pp")} |`,
    `| 提及学生用例查记忆合规率 | ${auto.memoryLookupComplianceRateMean === null ? "—" : `${fmtPct(auto.memoryLookupComplianceRateMean)}（每轮 ${auto.memoryLookupRequiredCount} 条）`} | 不适用（预注入） | — |`,
    `| 降级次数（总计） | ${auto.degradedTotal} | ${off.degradedTotal} | ${fmtSigned(auto.degradedTotal - off.degradedTotal, "", 0)} |`,
  ].join("\n");
}

export function summarizeMultiRunJudge(
  runs: Array<{ results: EvalJudgeResultInput[] }>,
): MultiRunJudgeSummary {
  const items = runs.flatMap((run) => run.results);
  const scored = items.filter(
    (item): item is { judge: EvalJudgeScoreInput; judgeError?: string } =>
      item.judge !== undefined,
  );
  const errorCount = items.filter(
    (item) => item.judge === undefined && Boolean(item.judgeError),
  ).length;
  const scoredCount = scored.length;

  return {
    scoredCount,
    errorCount,
    attemptedCount: scoredCount + errorCount,
    factualityMean: average(scored.map((item) => item.judge.factuality)),
    completenessMean: average(scored.map((item) => item.judge.completeness)),
    usabilityMean: average(scored.map((item) => item.judge.usability)),
  };
}

function fmtJudgeScore(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(2)} / 2`;
}

function fmtJudgeDelta(a: number | null, b: number | null): string {
  if (a === null || b === null) return "—";
  const diff = a - b;
  const normalized = Math.abs(Number(diff.toFixed(2))) === 0 ? 0 : diff;
  return fmtSigned(normalized, "", 2);
}

export function formatAblationJudgeComparisonMarkdown(input: {
  auto: MultiRunJudgeSummary;
  off: MultiRunJudgeSummary;
}): string {
  const { auto, off } = input;

  return [
    "| 指标 | `REVIEW_TOOLS_MODE=auto` | `REVIEW_TOOLS_MODE=off` | 差值（auto - off） |",
    "| --- | --- | --- | --- |",
    `| 有效打分 / 错误条数 | ${auto.scoredCount} / ${auto.errorCount} | ${off.scoredCount} / ${off.errorCount} | — |`,
    `| 事实一致性（factuality） | ${fmtJudgeScore(auto.factualityMean)} | ${fmtJudgeScore(off.factualityMean)} | ${fmtJudgeDelta(auto.factualityMean, off.factualityMean)} |`,
    `| 完整性（completeness） | ${fmtJudgeScore(auto.completenessMean)} | ${fmtJudgeScore(off.completenessMean)} | ${fmtJudgeDelta(auto.completenessMean, off.completenessMean)} |`,
    `| 可发送性（usability） | ${fmtJudgeScore(auto.usabilityMean)} | ${fmtJudgeScore(off.usabilityMean)} | ${fmtJudgeDelta(auto.usabilityMean, off.usabilityMean)} |`,
  ].join("\n");
}
