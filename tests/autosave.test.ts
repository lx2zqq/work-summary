import { describe, expect, it } from "vitest";
import { shouldSkipEmptyReviewSave } from "@/components/workspace/use-workspace-autosave";
import { emptyDraft } from "@/lib/types";

describe("shouldSkipEmptyReviewSave", () => {
  it("从未保存过且内容全空时跳过保存", () => {
    expect(
      shouldSkipEmptyReviewSave({
        rawInput: "   ",
        draft: emptyDraft(),
        savedAt: null,
      }),
    ).toBe(true);
  });

  it("数据库已有保存记录时，清空纯流水账仍允许落库防止旧内容复活", () => {
    expect(
      shouldSkipEmptyReviewSave({
        rawInput: "",
        draft: emptyDraft(),
        savedAt: "2026-11-15T10:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("有流水账或有正文时不跳过保存", () => {
    expect(
      shouldSkipEmptyReviewSave({
        rawInput: "今天林小满交作业",
        draft: emptyDraft(),
        savedAt: null,
      }),
    ).toBe(false);

    const draft = emptyDraft();
    draft.sections.xueqing = ["林小满：完成作业。"];
    expect(
      shouldSkipEmptyReviewSave({
        rawInput: "",
        draft,
        savedAt: null,
      }),
    ).toBe(false);
  });
});
