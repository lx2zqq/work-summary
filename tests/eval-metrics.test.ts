import { describe, expect, it } from "vitest";
import {
  aggregateMultiRun,
  formatAblationComparisonMarkdown,
  formatAblationJudgeComparisonMarkdown,
  formatMultiRunMarkdown,
  summarizeEvalRun,
  summarizeMultiRunJudge,
  type EvalCaseMetricsInput,
} from "@/lib/eval/metrics";

function sample(
  overrides: Partial<EvalCaseMetricsInput>,
): EvalCaseMetricsInput {
  return {
    id: "case-1",
    tags: ["short"],
    status: "passed",
    durationMs: 1000,
    promptTokens: 2000,
    completionTokens: 300,
    toolCallNames: [],
    toolRounds: 1,
    degraded: false,
    requiresMemoryLookup: false,
    memoryLookupCompliant: null,
    ...overrides,
  };
}

describe("summarizeEvalRun", () => {
  it("区分全量工具覆盖率与提及学生查记忆合规率", () => {
    const summary = summarizeEvalRun([
      sample({
        id: "a",
        toolCallNames: ["search_memories", "search_students"],
        requiresMemoryLookup: true,
        memoryLookupCompliant: true,
        durationMs: 2000,
        promptTokens: 4000,
        completionTokens: 500,
      }),
      sample({
        id: "b",
        status: "failed",
        toolCallNames: ["search_students"],
        requiresMemoryLookup: true,
        memoryLookupCompliant: false,
        durationMs: 3000,
        promptTokens: 3000,
        completionTokens: 400,
        degraded: true,
      }),
      sample({
        id: "c",
        toolCallNames: [],
        requiresMemoryLookup: false,
        memoryLookupCompliant: null,
        durationMs: 1000,
        promptTokens: 2000,
        completionTokens: 200,
      }),
      sample({
        id: "d",
        toolCallNames: [],
        requiresMemoryLookup: false,
        memoryLookupCompliant: null,
        durationMs: 1500,
        promptTokens: 0,
        completionTokens: 0,
      }),
    ]);

    expect(summary.total).toBe(4);
    expect(summary.passed).toBe(3);
    expect(summary.failed).toBe(1);
    expect(summary.passRate).toBe(0.75);
    expect(summary.toolCallCases).toBe(2);
    expect(summary.toolCallRate).toBe(0.5);
    expect(summary.memoryLookupRequiredCount).toBe(2);
    expect(summary.memoryLookupCompliantCount).toBe(1);
    expect(summary.memoryLookupComplianceRate).toBe(0.5);
    expect(summary.totalPromptTokens).toBe(9000);
    expect(summary.totalCompletionTokens).toBe(1100);
    expect(summary.avgPromptTokens).toBe(3000);
    expect(summary.avgCompletionTokens).toBeCloseTo(1100 / 3);
    expect(summary.degradedCount).toBe(1);
  });

  it("空数组安全返回零值和 null", () => {
    const summary = summarizeEvalRun([]);
    expect(summary.total).toBe(0);
    expect(summary.passRate).toBe(0);
    expect(summary.avgDurationMs).toBeNull();
    expect(summary.memoryLookupComplianceRate).toBeNull();
  });
});

describe("aggregateMultiRun", () => {
  it("计算多轮均值与 min–max 波动区间", () => {
    const run1 = summarizeEvalRun([
      sample({
        id: "1",
        status: "passed",
        durationMs: 1000,
        promptTokens: 2000,
        completionTokens: 200,
        toolCallNames: ["search_memories"],
        requiresMemoryLookup: true,
        memoryLookupCompliant: true,
      }),
      sample({
        id: "2",
        status: "failed",
        durationMs: 2000,
        promptTokens: 1000,
        completionTokens: 100,
      }),
    ]);
    const run2 = summarizeEvalRun([
      sample({
        id: "1",
        status: "passed",
        durationMs: 1200,
        promptTokens: 2200,
        completionTokens: 220,
        toolCallNames: ["search_memories"],
        requiresMemoryLookup: true,
        memoryLookupCompliant: true,
      }),
      sample({
        id: "2",
        status: "passed",
        durationMs: 1800,
        promptTokens: 1200,
        completionTokens: 120,
        degraded: true,
      }),
    ]);

    const agg = aggregateMultiRun([run1, run2]);
    expect(agg.runCount).toBe(2);
    expect(agg.passRateMean).toBe(0.75);
    expect(agg.passRateMin).toBe(0.5);
    expect(agg.passRateMax).toBe(1);
    expect(agg.totalPromptTokensAllRuns).toBe(6400);
    expect(agg.totalCompletionTokensAllRuns).toBe(640);
    expect(agg.memoryLookupComplianceRateMean).toBe(1);
    expect(agg.degradedTotal).toBe(1);

    const multiMd = formatMultiRunMarkdown(agg);
    expect(multiMd).toContain("75.0%（50.0%–100.0%）");
    expect(multiMd).toContain("提及学生用例查记忆合规率");

    const ablationMd = formatAblationComparisonMarkdown({
      auto: agg,
      off: aggregateMultiRun([run1]),
    });
    expect(ablationMd).toContain("REVIEW_TOOLS_MODE=auto");
    expect(ablationMd).toContain("REVIEW_TOOLS_MODE=off");
    expect(ablationMd).toContain("不适用（预注入）");
    expect(ablationMd).toContain("+25.0 pp");
  });
});

describe("summarizeMultiRunJudge", () => {
  it("跨轮次汇总有效打分均值、错误数与未打分条数", () => {
    const summary = summarizeMultiRunJudge([
      {
        results: [
          {
            judge: { factuality: 2, completeness: 2, usability: 1 },
          },
          {
            judgeError: "judge 输出不是合法 JSON",
          },
          {},
        ],
      },
      {
        results: [
          {
            judge: { factuality: 1, completeness: 2, usability: 2 },
          },
          {
            judge: { factuality: 2, completeness: 1, usability: 2 },
          },
        ],
      },
    ]);

    expect(summary.scoredCount).toBe(3);
    expect(summary.errorCount).toBe(1);
    expect(summary.attemptedCount).toBe(4);
    expect(summary.factualityMean).toBeCloseTo(5 / 3);
    expect(summary.completenessMean).toBeCloseTo(5 / 3);
    expect(summary.usabilityMean).toBeCloseTo(5 / 3);
  });

  it("空轮次或全部错误时均值为 null 且错误计数准确", () => {
    const empty = summarizeMultiRunJudge([]);
    expect(empty.scoredCount).toBe(0);
    expect(empty.errorCount).toBe(0);
    expect(empty.attemptedCount).toBe(0);
    expect(empty.factualityMean).toBeNull();
    expect(empty.completenessMean).toBeNull();
    expect(empty.usabilityMean).toBeNull();

    const allFailed = summarizeMultiRunJudge([
      {
        results: [
          { judgeError: "timeout" },
          { judgeError: "invalid json" },
        ],
      },
    ]);
    expect(allFailed.scoredCount).toBe(0);
    expect(allFailed.errorCount).toBe(2);
    expect(allFailed.attemptedCount).toBe(2);
    expect(allFailed.factualityMean).toBeNull();
    expect(allFailed.completenessMean).toBeNull();
    expect(allFailed.usabilityMean).toBeNull();
  });

  it("formatAblationJudgeComparisonMarkdown 正确格式化对比表与缺失值", () => {
    const markdown = formatAblationJudgeComparisonMarkdown({
      auto: {
        scoredCount: 2,
        errorCount: 1,
        attemptedCount: 3,
        factualityMean: 2,
        completenessMean: 1.5,
        usabilityMean: 1.5,
      },
      off: {
        scoredCount: 3,
        errorCount: 0,
        attemptedCount: 3,
        factualityMean: 1.75,
        completenessMean: 1.5,
        usabilityMean: 2,
      },
    });

    expect(markdown).toContain("`REVIEW_TOOLS_MODE=auto`");
    expect(markdown).toContain("`REVIEW_TOOLS_MODE=off`");
    expect(markdown).toContain("| 有效打分 / 错误条数 | 2 / 1 | 3 / 0 | — |");
    expect(markdown).toContain("| 事实一致性（factuality） | 2.00 / 2 | 1.75 / 2 | +0.25 |");
    expect(markdown).toContain("| 完整性（completeness） | 1.50 / 2 | 1.50 / 2 | +0.00 |");
    expect(markdown).toContain("| 可发送性（usability） | 1.50 / 2 | 2.00 / 2 | -0.50 |");

    const withNull = formatAblationJudgeComparisonMarkdown({
      auto: summarizeMultiRunJudge([]),
      off: {
        scoredCount: 1,
        errorCount: 0,
        attemptedCount: 1,
        factualityMean: 2,
        completenessMean: 2,
        usabilityMean: 2,
      },
    });
    expect(withNull).toContain("| 事实一致性（factuality） | — | 2.00 / 2 | — |");
  });
});
