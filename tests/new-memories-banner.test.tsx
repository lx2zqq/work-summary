import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  NewMemoriesBanner,
  summarizeNewMemories,
} from "@/components/workspace/new-memories-banner";
import type { SavedMemorySummary } from "@/lib/types";

const MEMORIES: SavedMemorySummary[] = [
  {
    id: "memory-1",
    studentName: "陈一鸣",
    category: "家长沟通",
    content: "妈妈希望每周五微信同步作业情况。",
    importance: 2,
    action: "created",
  },
  {
    id: "memory-2",
    studentName: "李宏轩",
    category: "课时排课",
    content: "周六数学课调到周日上午。",
    importance: 1,
    action: "updated",
  },
];

describe("summarizeNewMemories", () => {
  it("分别统计新增和更新", () => {
    expect(summarizeNewMemories(MEMORIES)).toBe(
      "已新增 1 条、更新 1 条记忆",
    );
  });

  it("只有新增时使用新增文案", () => {
    expect(summarizeNewMemories([MEMORIES[0]])).toBe("已记住 1 条新记忆");
  });

  it("只有更新时使用更新文案", () => {
    expect(summarizeNewMemories([MEMORIES[1]])).toBe("已更新 1 条记忆");
  });
});

describe("NewMemoriesBanner", () => {
  it("常驻展示内容，并提供手动关闭按钮", () => {
    const html = renderToStaticMarkup(
      <NewMemoriesBanner memories={MEMORIES} onClose={() => {}} />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain("已新增 1 条、更新 1 条记忆");
    expect(html).toContain("妈妈希望每周五微信同步作业情况。");
    expect(html).toContain('aria-label="关闭"');
    expect(html).toContain("前往记忆库");
  });
});
