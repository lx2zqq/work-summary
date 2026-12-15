import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FollowUpRemindersCard } from "@/components/workspace/followup-reminders-card";
import { MemoryArchiveBanner } from "@/components/workspace/memory-archive-banner";
import type { Memory } from "@/lib/types";

const TIMESTAMP = "2026-12-01T00:00:00.000Z";

function createMemory(index: number): Memory {
  return {
    id: `memory-${index}`,
    scope: "student",
    studentId: `student-${index}`,
    studentName: `学生${index}`,
    category: "家长沟通",
    content: `记忆内容 ${index}`,
    importance: 2,
    status: "active",
    lifecycle: "ephemeral",
    expiresAt: "2026-12-20T00:00:00.000Z",
    archiveAfter: "2026-12-20T00:00:00.000Z",
    archiveReason: "阶段性记忆已过期",
    sourceDate: "2026-12-01",
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  };
}

describe("MemoryArchiveBanner 受控展开", () => {
  const memories = [createMemory(1)];

  const baseProps = {
    memories,
    busyId: null,
    onKeep: () => {},
    onArchive: () => {},
  };

  it("默认收起，受控 expanded 为 true 时展示条目", () => {
    const collapsed = renderToStaticMarkup(
      <MemoryArchiveBanner {...baseProps} />,
    );

    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).toContain("查看");
    expect(collapsed).not.toContain(memories[0].content);

    const expanded = renderToStaticMarkup(
      <MemoryArchiveBanner {...baseProps} expanded />,
    );

    expect(expanded).toContain('aria-expanded="true"');
    expect(expanded).toContain("收起");
    expect(expanded).toContain(memories[0].content);
  });

  it("受控 expanded 为 false 时保持收起，不被内部默认值影响", () => {
    const html = renderToStaticMarkup(
      <MemoryArchiveBanner {...baseProps} expanded={false} />,
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain(memories[0].content);
  });
});

describe("FollowUpRemindersCard 受控收起与展开", () => {
  const memories = Array.from({ length: 6 }, (_, index) =>
    createMemory(index + 1),
  );

  const baseProps = {
    memories,
    onAddToToday: () => {},
    archiveMemory: async () => undefined,
  };

  it("受控 collapsed 决定栏目内容是否渲染", () => {
    const collapsed = renderToStaticMarkup(
      <FollowUpRemindersCard {...baseProps} collapsed />,
    );

    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).toContain("展开");
    expect(collapsed).not.toContain(memories[0].content);

    const open = renderToStaticMarkup(
      <FollowUpRemindersCard {...baseProps} collapsed={false} />,
    );

    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain("收起");
    expect(open).toContain(memories[0].content);
  });

  it("受控 expanded 决定展示全部还是默认条数", () => {
    const limited = renderToStaticMarkup(
      <FollowUpRemindersCard
        {...baseProps}
        collapsed={false}
        expanded={false}
      />,
    );

    expect(limited).toContain("展开其余 2 条");
    expect(limited).toContain(memories[3].content);
    expect(limited).not.toContain(memories[5].content);

    const expanded = renderToStaticMarkup(
      <FollowUpRemindersCard {...baseProps} collapsed={false} expanded />,
    );

    expect(expanded).toContain("收起列表");
    expect(expanded).toContain(memories[5].content);
  });

  it("已记入的提醒显示为已记入并禁用按钮", () => {
    const html = renderToStaticMarkup(
      <FollowUpRemindersCard
        {...baseProps}
        collapsed={false}
        addedIds={new Set([memories[0].id])}
      />,
    );

    expect(html).toMatch(/<button[^>]*disabled[^>]*>已记入<\/button>/);
    expect(html).toContain("记入今天");
  });
});
