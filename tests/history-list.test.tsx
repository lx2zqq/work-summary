import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  HistoryList,
  isMonthCollapsed,
} from "@/components/history/history-list";
import type { ReviewListItem } from "@/lib/types";

const ITEMS: ReviewListItem[] = [
  {
    id: "review-1",
    reviewDate: "2026-12-11",
    style: "concise",
    finalText: "面谈：与家长沟通续费。",
    questions: 0,
    updatedAt: "2026-12-11T10:00:00.000Z",
  },
  {
    id: "review-2",
    reviewDate: "2026-12-03",
    style: "detailed",
    finalText: "微信：同步作业完成情况。",
    questions: 0,
    updatedAt: "2026-12-03T10:00:00.000Z",
  },
  {
    id: "review-3",
    reviewDate: "2026-11-20",
    style: "concise",
    finalText: "日常：整理下周回访名单。",
    questions: 0,
    updatedAt: "2026-11-20T10:00:00.000Z",
  },
];

describe("HistoryList 月份折叠", () => {
  it("月份标题是可展开按钮，带上篇数与折叠箭头", () => {
    const html = renderToStaticMarkup(
      <HistoryList
        items={ITEMS}
        students={[]}
        stats={{ total: ITEMS.length, monthDays: 3 }}
      />,
    );

    expect(html).toContain('aria-controls="history-month-2026-12"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("2 篇");
    expect(html).toContain("lucide-chevron-down");
  });

  it("筛选生效时临时展开已收起的月份", () => {
    const collapsed = new Set(["2026-12"]);

    expect(isMonthCollapsed("2026-12", collapsed, false)).toBe(true);
    expect(isMonthCollapsed("2026-12", collapsed, true)).toBe(false);
    expect(isMonthCollapsed("2026-11", collapsed, false)).toBe(false);
  });
});
