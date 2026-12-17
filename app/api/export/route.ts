import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/api-helpers";
import { todayISO } from "@/lib/date";
import {
  MAX_EXPORT_MEMORIES,
  MAX_EXPORT_REVIEWS,
  countMemories,
  countWeeklyReports,
  getReviewStats,
  getSettings,
  listMemories,
  listReviewsForExport,
  listStudents,
  listWeeklyReportsForExport,
} from "@/lib/db/queries";
import { buildBackupMarkdown } from "@/lib/export";

export const maxDuration = 60;

export async function GET(request: Request) {
  const unauthorized = await requireApiSession();
  if (unauthorized) return unauthorized;

  const rawFormat = new URL(request.url).searchParams.get("format");

  if (rawFormat !== null && rawFormat !== "json" && rawFormat !== "md") {
    return NextResponse.json({ error: "format 参数不对" }, { status: 400 });
  }

  const format = rawFormat === "md" ? "md" : "json";

  try {
    // 先取 settings 再并发其余查询，避免 listReviewsForExport 内部再查一次 settings
    const settings = await getSettings();
    const [
      students,
      memories,
      totalMemories,
      stats,
      reviews,
      weeklyReports,
      totalWeeklyReports,
    ] = await Promise.all([
      listStudents(),
      listMemories(MAX_EXPORT_MEMORIES),
      countMemories(),
      getReviewStats(),
      listReviewsForExport(MAX_EXPORT_REVIEWS, settings),
      listWeeklyReportsForExport(),
      countWeeklyReports(),
    ]);

    const counts = {
      students: { total: students.length, exported: students.length },
      memories: { total: totalMemories, exported: memories.length },
      reviews: { total: stats.total, exported: reviews.length },
      weeklyReports: {
        total: totalWeeklyReports,
        exported: weeklyReports.length,
      },
    };

    // 任一数据集超过单次导出上限时，明确告知调用方数据被截断
    const truncated =
      counts.memories.total > counts.memories.exported ||
      counts.reviews.total > counts.reviews.exported ||
      counts.weeklyReports.total > counts.weeklyReports.exported;
    const truncationHeaders: Record<string, string> = truncated
      ? { "X-Export-Truncated": "true" }
      : {};

    const exportedAt = new Date().toISOString();
    const filename = `work-summary-${todayISO()}.${format === "md" ? "md" : "json"}`;

    if (format === "md") {
      const body = buildBackupMarkdown({
        exportedAt,
        students,
        memories,
        reviews,
        weeklyReports,
        counts,
        truncated,
      });

      return new Response(body, {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
          ...truncationHeaders,
        },
      });
    }

    const body = JSON.stringify(
      {
        version: 1,
        exportedAt,
        truncated,
        counts,
        settings,
        students,
        memories,
        reviews,
        weeklyReports,
      },
      null,
      2,
    );

    return new Response(body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        ...truncationHeaders,
      },
    });
  } catch (error) {
    console.error("[export:GET]", error);
    return NextResponse.json(
      { error: "导出失败，请稍后重试" },
      { status: 500 },
    );
  }
}
