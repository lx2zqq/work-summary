import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DraftCard } from "@/components/workspace/draft-card";
import type { ComponentProps } from "react";

type DraftCardProps = ComponentProps<typeof DraftCard>;

const BASE_PROPS: DraftCardProps = {
  finalText: "面谈：\n与家长沟通。\n\n微信：\n无",
  hasContent: true,
  loading: false,
  loadingMessage: "",
  notes: [],
  memories: [],
  memoryEnabled: true,
  memoryExtractedAt: "2026-12-08T06:30:00.000Z",
  memoryStale: false,
  extractingMemory: false,
  isToday: true,
  sampleText: "",
  onCopy: () => true,
  onEdit: () => {},
  onExtractMemory: () => {},
};

function render(overrides: Partial<DraftCardProps> = {}): string {
  return renderToStaticMarkup(<DraftCard {...BASE_PROPS} {...overrides} />);
}

describe("DraftCard 记忆提取状态", () => {
  it("今天的复盘显示今日记忆已提取，并保留上次提取时间", () => {
    const html = render();

    expect(html).toContain("今日记忆已提取");
    expect(html).not.toContain("该日记忆已提取");
    expect(html).toContain("上次提取：");
  });

  it("历史日期的复盘显示该日记忆已提取", () => {
    const html = render({ isToday: false });

    expect(html).toContain("该日记忆已提取");
    expect(html).not.toContain("今日记忆已提取");
  });

  it("正文更新后切换为暖色待重新提取提示", () => {
    const html = render({ memoryStale: true });

    expect(html).toContain("复盘已更新，待重新提取");
    expect(html).toContain("bg-butter-soft");
    expect(html).toContain("text-warning-deep");
    expect(html).not.toContain("今日记忆已提取");
  });

  it("提取中只保留加载图标和提取中文案", () => {
    const html = render({ extractingMemory: true });

    expect(html).toContain("提取中…");
    expect(html).toContain("animate-spin");
    // 头部没有记忆数量时，唯一的 Brain 图标应随提取隐藏
    expect(html).not.toContain("lucide-brain");
    expect(html).not.toContain("今日记忆已提取");
    expect(html).not.toContain("该日记忆已提取");
  });

  it("尚未提取时不显示状态标注", () => {
    const html = render({ memoryExtractedAt: null });

    expect(html).not.toContain("记忆已提取");
    expect(html).not.toContain("待重新提取");
  });
});

describe("DraftCard 预览状态徽章", () => {
  it("无正文时显示待生成", () => {
    const html = render({ hasContent: false });

    expect(html).toContain("待生成");
    expect(html).not.toContain("可发送");
  });

  it("兜底草稿优先显示临时草稿", () => {
    const html = render({ isFallback: true, inputStale: true });

    expect(html).toContain("临时草稿");
    expect(html).not.toContain("可发送");
    expect(html).not.toContain("流水账有更新");
  });

  it("流水账更新且非兜底时显示流水账有更新", () => {
    const html = render({ isFallback: false, inputStale: true });

    expect(html).toContain("流水账有更新");
    expect(html).not.toContain("可发送");
  });

  it("正常有正文且同步时显示可发送", () => {
    const html = render({ isFallback: false, inputStale: false });

    expect(html).toContain("可发送");
  });
});
