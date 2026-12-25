import { describe, expect, it } from "vitest";
import {
  aggregateMultiRun,
  formatAblationComparisonMarkdown,
  formatMultiRunMarkdown,
  summarizeEvalRun,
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
