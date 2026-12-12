import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WeeklyReportWorkspace } from "@/components/weekly-report-workspace";

function render(demoReviewDates: string[]): string {
  return renderToStaticMarkup(
    <WeeklyReportWorkspace
      mode="demo"
      today="2026-12-12"
      demoReviewDates={demoReviewDates}
    />,
  );
}

describe("WeeklyReportWorkspace 文案", () => {
  it("无内容时主按钮使用「生成周报」", () => {
    const html = render(["2026-12-07"]);

    expect(html).toContain("生成周报");
    expect(html).not.toContain("AI 生成周报");
  });

  it("没有日报时提示暂无法生成周报", () => {
    const html = render([]);

    expect(html).toContain("这一周还没有日报，暂无法生成周报。");
  });
});
