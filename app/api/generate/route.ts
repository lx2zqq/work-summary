import { NextResponse } from "next/server";
import {
  AiError,
  generateDraftWithUsage,
  getAiErrorMessage,
  isAiConfigured,
  resolveToolsMode,
} from "@/lib/ai/deepseek";
import { trackEvent } from "@/lib/analytics/events";
import type { PromptContext } from "@/lib/ai/prompt";
import type { ToolDeps } from "@/lib/ai/tools";
import {
  firstIssue,
  rateLimitExceeded,
  requireApiSession,
} from "@/lib/api-helpers";
import { checkAiRateLimit } from "@/lib/rate-limit";
import {
  findMemories,
  findReviews,
  findStudents,
  getRecentReviews,
  getSettings,
  listActiveMemories,
  listStudents,
  saveReview,
} from "@/lib/db/queries";
import {
  computeInputSignature,
  countDraftChars,
  countDraftItems,
  fallbackDraft,
  mergeFollowUpDraft,
  normalizeDraft,
} from "@/lib/draft";
import { selectMemoriesForPrompt } from "@/lib/memory";
import {
  generateRequestSchema,
  type GenerateRequest,
} from "@/lib/schema";
import { renderReview } from "@/lib/template";
import { emptyDraft, hasDraftContent } from "@/lib/types";

export const maxDuration = 60;

type PreInjectedContext = Pick<
  PromptContext,
  "students" | "memories" | "recentReviews"
>;

type ContextBundle = {
  context: PromptContext;
  /** 仅工具懒加载模式返回：模型不支持工具时再补查一次 */
  loadFallbackContext?: () => Promise<PreInjectedContext>;
};

async function loadPreInjectedContext(
  input: GenerateRequest,
  settings: PromptContext["settings"],
): Promise<PreInjectedContext> {
  const withMemories = settings.enableMemory && input.mode !== "restyle";
  const [students, activeMemories, recentReviews] = await Promise.all([
    listStudents(),
    withMemories ? listActiveMemories() : Promise.resolve([]),
    input.mode === "final"
      ? getRecentReviews(input.date, 2)
      : Promise.resolve([]),
  ]);

  const memories = withMemories
    ? selectMemoriesForPrompt(activeMemories, {
        corpus: [
          input.rawInput,
          ...input.answers.map(
            (pair) => `${pair.question} ${pair.answer}`,
          ),
        ].join("\n"),
        students,
        limit: 40,
      })
    : [];

  return { students, memories, recentReviews };
}

async function buildContext(
  input: GenerateRequest,
  toolsEnabled: boolean,
): Promise<ContextBundle> {
  const settings = await getSettings();

  const context: PromptContext = {
    mode: input.mode,
    reviewDate: input.date,
    style: input.style,
    settings,
    students: [],
    recentReviews: [],
    memories: [],
    rawInput: input.rawInput,
    answers: input.answers,
    // 上一轮的追问只是 UI 状态，不进入模型上下文，避免模型重复或误判
    currentDraft: input.currentDraft
      ? { ...normalizeDraft(input.currentDraft), questions: [] }
      : undefined,
    round: input.round,
    toolsEnabled,
  };

  // 工具模式下这些数据不再进 prompt：只在模型不支持工具时补查，省掉生成前的预查库
  if (toolsEnabled && input.mode !== "restyle" && isAiConfigured()) {
    return {
      context,
      loadFallbackContext: () => loadPreInjectedContext(input, settings),
    };
  }

  return {
    context: {
      ...context,
      ...(await loadPreInjectedContext(input, settings)),
    },
  };
}

/** 工具执行依赖：全部只读，且都受设置开关控制 */
function buildToolDeps(settings: PromptContext["settings"]): ToolDeps {
  return {
    searchStudents: (input) =>
      findStudents({
        query: input.query,
        status: input.status,
        grade: input.grade,
        limit: 20,
      }),
    searchMemories: (input) =>
      settings.enableMemory
        ? findMemories({
            studentName: input.studentName,
            keyword: input.keyword,
            scope: input.scope,
            limit: input.limit ?? 8,
          })
        : Promise.resolve([]),
    searchReviews: (input) =>
      findReviews({
        keyword: input.keyword,
        beforeDate: input.beforeDate,
        afterDate: input.afterDate,
        limit: input.limit ?? 2,
      }),
  };
}

export async function POST(request: Request) {
  const unauthorized = await requireApiSession();
  if (unauthorized) return unauthorized;

  const limit = checkAiRateLimit(request, "generate");
  if (!limit.allowed) return rateLimitExceeded(limit.retryAfter);

  const body = await request.json().catch(() => null);
  const parsed = generateRequestSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: firstIssue(parsed.error) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const toolsMode = resolveToolsMode();
  let bundle: ContextBundle;

  try {
    bundle = await buildContext(input, toolsMode === "auto");
  } catch (error) {
    console.error("[generate:db]", error);
    return NextResponse.json(
      { error: "服务暂时不可用，请稍后重试" },
      { status: 500 },
    );
  }

  const { context, loadFallbackContext } = bundle;

  const startedAt = Date.now();
  const baseProperties = {
    mode: input.mode,
    style: input.style,
    round: input.round,
  };

  await trackEvent({
    event: "generate_started",
    reviewDate: input.date,
    properties: {
      ...baseProperties,
      inputCharCount: input.rawInput.length,
      answerCount: input.answers.length,
      memoryCount: context.memories.length,
    },
  });

  if (!isAiConfigured()) {
    const draft = fallbackDraft(input.rawInput);
    await trackEvent({
      event: "generate_finished",
      reviewDate: input.date,
      properties: {
        ...baseProperties,
        durationMs: Date.now() - startedAt,
        retried: false,
        fallback: true,
        questionCount: draft.questions.length,
        itemCount: countDraftItems(draft),
        charCount: countDraftChars(draft),
      },
    });

    return NextResponse.json({
      draft,
      fallback: true,
      warning: "AI 服务暂时不可用，已按原文生成草稿，请手动调整。",
      memories: context.memories,
    });
  }

  try {
    // 不透传 request.signal：浏览器最小化、手机切后台或锁屏断连时，
    // 服务端仍应把生成和入库跑完，前端回到前台后再拉取结果。
    const { draft, usage, toolCallNames, toolRounds, degraded, memories } =
      await generateDraftWithUsage(context, {
        toolDeps: buildToolDeps(context.settings),
        loadFallbackContext,
      });

    const currentNormalized = input.currentDraft
      ? normalizeDraft(input.currentDraft)
      : undefined;

    const enrichedDraft =
      input.mode === "final"
        ? {
            ...draft,
            sourceInputSignature: computeInputSignature(input.rawInput),
            isFallback: false,
          }
        : input.mode === "restyle"
          ? {
              ...draft,
              ...(currentNormalized?.sourceInputSignature
                ? { sourceInputSignature: currentNormalized.sourceInputSignature }
                : {}),
              ...(typeof currentNormalized?.isFallback === "boolean"
                ? { isFallback: currentNormalized.isFallback }
                : {}),
            }
          : draft;

    // 追问轮次只产出问题，落库时要保留前端已有的正文；
    // 其余模式直接使用模型生成的完整草稿。
    const savedDraft =
      input.mode === "questions"
        ? mergeFollowUpDraft(
            currentNormalized ?? emptyDraft(),
            enrichedDraft,
          )
        : enrichedDraft;
    const finalText =
      savedDraft.questions.length === 0 && hasDraftContent(savedDraft)
        ? renderReview(savedDraft, input.date, context.settings)
        : "";

    let savedAt: string | null = null;

    try {
      const review = await saveReview({
        date: input.date,
        rawInput: input.rawInput,
        draft: savedDraft,
        finalText,
        style: input.style,
        conversation: input.answers,
        round: input.round,
      });
      savedAt = review.updatedAt;
    } catch (error) {
      // 模型已经生成成功，落库失败不能丢结果：仍把草稿返回前端，由前端补存
      console.error("[generate:save]", error);
    }

    await trackEvent({
      event: "generate_finished",
      reviewDate: input.date,
      properties: {
        ...baseProperties,
        durationMs: Date.now() - startedAt,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        retried: usage.retried,
        fallback: false,
        questionCount: draft.questions.length,
        itemCount: countDraftItems(draft),
        charCount: countDraftChars(draft),
        toolCallCount: toolCallNames.length,
        toolRounds,
        degraded,
        usedMemoryCount: memories.length,
      },
    });

    return NextResponse.json({
      draft: enrichedDraft,
      memories,
      savedAt,
    });
  } catch (error) {
    console.error("[generate:ai]", error);

    await trackEvent({
      event: "generate_failed",
      reviewDate: input.date,
      properties: {
        ...baseProperties,
        durationMs: Date.now() - startedAt,
        errorKind: error instanceof AiError ? error.kind : "request",
      },
    });

    return NextResponse.json({
      draft: fallbackDraft(input.rawInput),
      fallback: true,
      warning: `${getAiErrorMessage(error)}。已按原文生成草稿，请手动调整。`,
      memories: [],
    });
  }
}
