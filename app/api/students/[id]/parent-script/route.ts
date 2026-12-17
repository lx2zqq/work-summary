import { NextResponse } from "next/server";
import { getAiErrorMessage } from "@/lib/ai/deepseek";
import { AiError, isAbortError } from "@/lib/ai/errors";
import {
  extractStudentReviewExcerpts,
  generateParentScript,
  hasParentScriptMaterials,
} from "@/lib/ai/parent-script";
import {
  firstIssue,
  isValidUuid,
  jsonError,
  rateLimitExceeded,
  requireApiSession,
} from "@/lib/api-helpers";
import {
  getSettings,
  getStudentById,
  getStudentDetail,
} from "@/lib/db/queries";
import { isMemoryActiveUnexpired } from "@/lib/memory";
import { checkAiRateLimit } from "@/lib/rate-limit";
import { parentScriptInputSchema } from "@/lib/schema";

export const maxDuration = 60;

type RouteParams = {
  params: Promise<{ id: string }>;
};

export async function POST(request: Request, context: RouteParams) {
  const unauthorized = await requireApiSession();
  if (unauthorized) return unauthorized;

  const limit = checkAiRateLimit(request, "parentScript");
  if (!limit.allowed) return rateLimitExceeded(limit.retryAfter);

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return jsonError("学生 ID 不对", 400);
  }

  const body = await request.json().catch(() => null);
  const parsed = parentScriptInputSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(firstIssue(parsed.error), 400);
  }

  let loaded: {
    student: Awaited<ReturnType<typeof getStudentById>>;
    detail: Awaited<ReturnType<typeof getStudentDetail>>;
    settings: Awaited<ReturnType<typeof getSettings>>;
  };

  try {
    const [student, detail, settings] = await Promise.all([
      getStudentById(id),
      getStudentDetail(id),
      getSettings(),
    ]);
    loaded = { student, detail, settings };
  } catch (error) {
    console.error("[students:parent-script:db]", error);
    return jsonError("读取学生信息失败，请稍后重试", 500);
  }

  const { student, detail, settings } = loaded;

  if (!student || !detail) {
    return jsonError("没有找到这个学生", 404);
  }

  const now = Date.now();
  const memories = settings.enableMemory
    ? detail.memories
        .filter((memory) => isMemoryActiveUnexpired(memory, now))
        .map(({ category, content, importance }) => ({
          category,
          content,
          importance,
        }))
    : [];
  const reviewExcerpts = extractStudentReviewExcerpts(
    student.name,
    detail.reviews,
  );
  const extraNote = parsed.data.extraNote?.trim() ?? "";
  const previousScript = parsed.data.previousScript?.trim() || undefined;

  if (
    !hasParentScriptMaterials({
      memories,
      reviewExcerpts,
      extraNote,
    })
  ) {
    return jsonError("暂无近期记录，请先填一句补充要点", 400);
  }

  try {
    const result = await generateParentScript(
      {
        student: {
          name: student.name,
          grade: student.grade,
          subjects: student.subjects,
          status: student.status,
        },
        memories,
        reviewExcerpts,
        scenario: parsed.data.scenario,
        tone: parsed.data.tone,
        extraNote: extraNote || undefined,
        previousScript,
      },
      { signal: request.signal },
    );

    return NextResponse.json({ script: result.script });
  } catch (error) {
    if (isAbortError(error, request.signal)) {
      return jsonError("生成已取消", 499);
    }

    console.error("[students:parent-script]", error);

    if (error instanceof AiError) {
      return jsonError(getAiErrorMessage(error), 502);
    }

    return jsonError("生成失败，请稍后重试", 500);
  }
}
