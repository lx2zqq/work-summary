import { NextResponse } from "next/server";
import {
  AiError,
  getAiErrorMessage,
  isAiConfigured,
} from "@/lib/ai/deepseek";
import { generateWeeklyReport } from "@/lib/ai/weekly";
import {
  firstIssue,
  jsonError,
  rateLimitExceeded,
  requireApiSession,
} from "@/lib/api-helpers";
import { getWeekRange } from "@/lib/date";
import {
  getSettings,
  listActiveMemories,
  listActiveStudents,
  listWeeklySourceReviews,
  saveWeeklyReport,
} from "@/lib/db/queries";
import { checkAiRateLimit } from "@/lib/rate-limit";
import { weeklyReportGenerateRequestSchema } from "@/lib/schema";
import { summarizeActiveStudentsByGrade } from "@/lib/weekly-report";

export const maxDuration = 120;

export async function POST(request: Request) {
  const unauthorized = await requireApiSession();
  if (unauthorized) return unauthorized;

  const limit = checkAiRateLimit(request, "weeklyGenerate");
  if (!limit.allowed) return rateLimitExceeded(limit.retryAfter);

  const body = await request.json().catch(() => null);
  const parsed = weeklyReportGenerateRequestSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(firstIssue(parsed.error), 400);
  }

  if (!isAiConfigured()) {
    return jsonError(
      "服务端还没有配置 REVIEW_DEEPSEEK_API_KEY，暂时无法生成周报，请手动填写。",
      503,
    );
  }

  const week = getWeekRange(parsed.data.weekStart);
  const sourceStartDate = parsed.data.sourceStartDate ?? week.weekStart;
  const sourceEndDate = parsed.data.sourceEndDate ?? week.weekEnd;

  try {
    const [reviews, settings] = await Promise.all([
      listWeeklySourceReviews(sourceStartDate, sourceEndDate),
      getSettings(),
    ]);

    if (reviews.length === 0) {
      return jsonError(
        "该日期范围内暂无日报，可调整汇总日期或手动填写周报",
        400,
      );
    }

    const [memories, students] = await Promise.all([
      settings.enableMemory ? listActiveMemories() : Promise.resolve([]),
      listActiveStudents(),
    ]);
    const computedActiveStudentsByGrade =
      summarizeActiveStudentsByGrade(students);

    // 不透传 request.signal：浏览器最小化、手机切后台或锁屏断连时，
    // 服务端仍应把生成和入库跑完，前端回到前台后再静默拉取结果。
    const content = await generateWeeklyReport({
      weekStart: week.weekStart,
      weekEnd: week.weekEnd,
      sourceStartDate,
      sourceEndDate,
      reviews,
      memories,
      activeStudentsByGrade: computedActiveStudentsByGrade,
      settings,
    });

    const report = await saveWeeklyReport({
      weekStart: week.weekStart,
      weekEnd: week.weekEnd,
      content,
      status: "draft",
      sourceReviewCount: reviews.length,
      generatedAt: new Date(),
    });

    return NextResponse.json({ report });
  } catch (error) {
    if (error instanceof AiError) {
      console.error("[weekly-reports:generate:ai]", error);
      return jsonError(getAiErrorMessage(error), 502);
    }

    console.error("[weekly-reports:generate]", error);
    return jsonError("生成周报失败，请稍后重试", 500);
  }
}
