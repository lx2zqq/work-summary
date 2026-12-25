import { generateDraftWithUsage } from "@/lib/ai/deepseek";
import {
  buildEvalContext,
  buildEvalToolDeps,
  type EvalCase,
} from "@/eval/cases";
import {
  getMentionedStudents,
  runChecks,
  type CheckResult,
} from "@/lib/eval/checks";
import { judgeDraft, type JudgeScore } from "@/lib/eval/judge";
import {
  aggregateMultiRun,
  summarizeByTag,
  summarizeEvalRun,
  type EvalCaseStatus,
  type EvalRunSummary,
  type MultiRunSummary,
  type TagPassSummary,
} from "@/lib/eval/metrics";

export type EvalToolsMode = "auto" | "off";

export type EvalCaseResult = {
  id: string;
  tags: string[];
  status: EvalCaseStatus;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  toolCallNames: string[];
  toolRounds: number;
  degraded: boolean;
  requiresMemoryLookup: boolean;
  memoryLookupCompliant: boolean | null;
  checks: CheckResult[];
  judge?: JudgeScore;
  judgeError?: string;
  error?: string;
};

export type EvalPassOutput = {
  runIndex: number;
  summary: EvalRunSummary;
  byTag: TagPassSummary[];
  results: EvalCaseResult[];
};

export type MultiRunEvalOutput = {
  toolsMode: EvalToolsMode;
  summary: MultiRunSummary;
  runs: EvalPassOutput[];
};

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;

        if (index >= items.length) return;
        results[index] = await fn(items[index]);
      }
    },
  );

  await Promise.all(workers);
  return results;
}

export async function executeEvalPass(input: {
  runIndex: number;
  cases: EvalCase[];
  toolsMode: EvalToolsMode;
  useJudge?: boolean;
  judgeLimit?: number;
  concurrency?: number;
}): Promise<EvalPassOutput> {
  const useJudge = input.useJudge ?? false;
  const judgeLimit = input.judgeLimit ?? 10;
  const concurrency = input.concurrency ?? 2;
  const judgeIds = new Set(
    input.cases
      .filter((item) => item.mode !== "questions")
      .slice(0, judgeLimit)
      .map((item) => item.id),
  );

  const results = await mapWithConcurrency<EvalCase, EvalCaseResult>(
    input.cases,
    concurrency,
    async (item) => {
      const startedAt = Date.now();
      const toolsEnabled =
        input.toolsMode === "auto" && item.mode !== "restyle";
      const mentionedStudents = getMentionedStudents({
        mode: item.mode,
        rawInput: item.rawInput,
        studentNames: item.studentNames,
      });
      const requiresMemoryLookup =
        toolsEnabled && mentionedStudents.length > 0;

      try {
        const context = buildEvalContext(item, {
          toolsMode: input.toolsMode,
        });
        const { draft, usage, toolCallNames, toolRounds, degraded } =
          await generateDraftWithUsage(context, {
            toolDeps: toolsEnabled ? buildEvalToolDeps(item) : undefined,
            loadFallbackContext: toolsEnabled
              ? async () => {
                  const fallback = buildEvalContext(item, {
                    toolsMode: "off",
                  });
                  return {
                    students: fallback.students,
                    memories: fallback.memories,
                    recentReviews: fallback.recentReviews,
                  };
                }
              : undefined,
          });

        const checks = runChecks({
          mode: item.mode,
          style: item.style,
          draft,
          expect: item.expect,
          rawInput: item.rawInput,
          answers: item.answers ?? [],
          beforeDraft: item.currentDraft,
          // 仅工具启用模式校验工具调用，预注入模式跳过避免误杀
          toolCallNames: toolsEnabled ? toolCallNames : undefined,
          studentNames: item.studentNames,
        });

        let judge: JudgeScore | undefined;
        let judgeError: string | undefined;

        if (useJudge && judgeIds.has(item.id)) {
          try {
            judge = await judgeDraft({
              rawInput: item.rawInput,
              draft,
            });
          } catch (error) {
            judgeError =
              error instanceof Error ? error.message : "judge 失败";
          }
        }

        const memoryLookupCompliant = requiresMemoryLookup
          ? toolCallNames.includes("search_memories")
          : null;

        return {
          id: item.id,
          tags: item.tags,
          status: checks.every((check) => check.passed)
            ? "passed"
            : "failed",
          durationMs: Date.now() - startedAt,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          toolCallNames,
          toolRounds,
          degraded,
          requiresMemoryLookup,
          memoryLookupCompliant,
          checks,
          judge,
          judgeError,
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "未知错误";

        // 空输入时模型返回空正文，被 finalizeDraft 拦下。
        // 这是保护逻辑，不是评测失败，按通过处理并记录一条检查项。
        if (
          item.expect.allowEmpty &&
          message.includes("没有生成有效正文")
        ) {
          return {
            id: item.id,
            tags: item.tags,
            status: "passed",
            durationMs: Date.now() - startedAt,
            promptTokens: 0,
            completionTokens: 0,
            toolCallNames: [],
            toolRounds: 1,
            degraded: false,
            requiresMemoryLookup,
            memoryLookupCompliant: requiresMemoryLookup ? false : null,
            checks: [
              {
                name: "空输入保护",
                passed: true,
                detail: "模型没有编造正文",
              },
            ],
          };
        }

        return {
          id: item.id,
          tags: item.tags,
          status: "error",
          durationMs: Date.now() - startedAt,
          promptTokens: 0,
          completionTokens: 0,
          toolCallNames: [],
          toolRounds: 0,
          degraded: false,
          requiresMemoryLookup,
          memoryLookupCompliant: requiresMemoryLookup ? false : null,
          checks: [],
          error: message,
        };
      }
    },
  );

  return {
    runIndex: input.runIndex,
    summary: summarizeEvalRun(results),
    byTag: summarizeByTag(results),
    results,
  };
}

export async function executeMultiRunEval(input: {
  cases: EvalCase[];
  toolsMode: EvalToolsMode;
  runs: number;
  useJudge?: boolean;
  judgeLimit?: number;
  concurrency?: number;
  onRunStart?: (runIndex: number, totalRuns: number) => void;
}): Promise<MultiRunEvalOutput> {
  const totalRuns = Math.max(1, Math.trunc(input.runs));
  const runs: EvalPassOutput[] = [];

  for (let index = 0; index < totalRuns; index += 1) {
    input.onRunStart?.(index + 1, totalRuns);
    const output = await executeEvalPass({
      runIndex: index + 1,
      cases: input.cases,
      toolsMode: input.toolsMode,
      useJudge: input.useJudge,
      judgeLimit: input.judgeLimit,
      concurrency: input.concurrency,
    });
    runs.push(output);
  }

  return {
    toolsMode: input.toolsMode,
    summary: aggregateMultiRun(runs.map((run) => run.summary)),
    runs,
  };
}
