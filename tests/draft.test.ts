import { describe, expect, it } from "vitest";
import {
  computeInputSignature,
  fallbackDraft,
  isDraftInputStale,
  mergeFollowUpDraft,
  normalizeDraft,
} from "@/lib/draft";

describe("normalizeDraft", () => {
  it("补齐所有栏目并去重", () => {
    const draft = normalizeDraft({
      sections: {
        xueqing: ["1️⃣ 林小满：完成作业。", "林小满：完成作业。"],
      },
      questions: [],
      notes: [],
    });

    expect(draft.sections.xueqing).toEqual(["林小满：完成作业。"]);
    expect(draft.sections.jiaoxiao).toEqual([]);
    expect(draft.sections.kunnan).toEqual([]);
    expect(draft.sections.jiaoyan).toEqual([]);
  });

  it("追问最多 3 条，并保证 id 唯一", () => {
    const draft = normalizeDraft({
      questions: [
        { id: "q1", text: "问题1", options: ["没有"] },
        { id: "q1", text: "问题2", options: ["微信"] },
        { text: "问题3" },
        { text: "问题4" },
      ],
    });

    expect(draft.questions).toHaveLength(3);
    expect(new Set(draft.questions.map((item) => item.id)).size).toBe(3);
  });

  it("允许按轮次限制追问数量", () => {
    const draft = normalizeDraft(
      {
        questions: [
          { text: "问题1" },
          { text: "问题2" },
        ],
      },
      { maxQuestions: 0 },
    );

    expect(draft.questions).toEqual([]);
  });

  it("保留并清理 AI 生成的话术", () => {
    const draft = normalizeDraft({
      dailyPhrase:
        "1️⃣ 临近期中，今天重点跟进了复习和错题订正情况。后续继续做好学情跟踪，及时同步家长。",
    });

    expect(draft.dailyPhrase).toBe(
      "临近期中，今天重点跟进了复习和错题订正情况。后续继续做好学情跟踪，及时同步家长。",
    );
  });

  it("过短的话术视为无效，交给固定库兜底", () => {
    const draft = normalizeDraft({ dailyPhrase: "服务更细致。" });

    expect(draft.dailyPhrase).toBeUndefined();
  });

  it("保留追问的多选标记，缺省按单选处理", () => {
    const draft = normalizeDraft({
      questions: [
        {
          text: "今天跟哪些家长沟通了？",
          options: ["林小满妈妈", "其他家长"],
          multiple: true,
        },
        {
          text: "今天有试听吗？",
          options: ["有", "没有"],
        },
      ],
    });

    expect(draft.questions[0].multiple).toBe(true);
    expect(draft.questions[1].multiple).toBe(false);
  });

  it("保留日常复盘追问的 section 标识，旧数据缺省为 undefined", () => {
    const draft = normalizeDraft({
      questions: [
        {
          text: "今天这些事推进下来，有没有哪个环节下次可以处理得更顺一点？",
          section: " richang ",
        },
        {
          text: "今天有试听吗？",
          options: ["有", "没有"],
        },
      ],
    });

    expect(draft.questions[0].section).toBe("richang");
    expect(draft.questions[1].section).toBeUndefined();
  });

  it("保留 sourceInputSignature 与 isFallback，缺省时不污染旧结构", () => {
    const withMeta = normalizeDraft({
      sourceInputSignature: "  abc-123  ",
      isFallback: true,
    });
    expect(withMeta.sourceInputSignature).toBe("abc-123");
    expect(withMeta.isFallback).toBe(true);

    const legacy = normalizeDraft({});
    expect("sourceInputSignature" in legacy).toBe(false);
    expect("isFallback" in legacy).toBe(false);
  });
});

describe("mergeFollowUpDraft", () => {
  it("追问只替换问题，不清空已有正文", () => {
    const current = normalizeDraft({
      sections: {
        xueqing: ["林小满：完成作业，错题已讲解。"],
      },
      questions: [],
      notes: [],
    });
    const incoming = normalizeDraft({
      sections: {},
      questions: [{ text: "今天有试听吗？", options: ["没有", "有"] }],
      notes: ["想确认试听情况"],
    });

    const merged = mergeFollowUpDraft(current, incoming);

    expect(merged.sections.xueqing).toEqual([
      "林小满：完成作业，错题已讲解。",
    ]);
    expect(merged.questions).toHaveLength(1);
    expect(merged.notes).toEqual(["想确认试听情况"]);
  });

  it("追问时保留已有固定话术", () => {
    const current = normalizeDraft({
      dailyPhrase:
        "临近期中，今天重点跟进了复习和错题订正情况。后续继续做好学情跟踪，及时同步家长。",
    });
    const incoming = normalizeDraft({
      questions: [{ text: "今天有试听吗？", options: ["没有", "有"] }],
    });

    const merged = mergeFollowUpDraft(current, incoming);

    expect(merged.dailyPhrase).toBe(current.dailyPhrase);
  });
});

describe("fallbackDraft", () => {
  it("把原文拆成学情跟进条目，并给出提示", () => {
    const draft = fallbackDraft("林小满作业完成。错题讲了两道；家长已沟通");

    expect(draft.sections.xueqing).toEqual([
      "林小满作业完成",
      "错题讲了两道",
      "家长已沟通",
    ]);
    expect(draft.notes.length).toBe(1);
  });

  it("超长兜底条目会截到服务端允许的 600 字以内", () => {
    const draft = fallbackDraft("长".repeat(900));

    expect(draft.sections.xueqing[0]).toHaveLength(600);
  });

  it("传入 12 条记录不被截断为 8 条，且上限为 30 条并标记兜底", () => {
    const lines12 = Array.from({ length: 12 }, (_, i) => `第${i + 1}条记录`);
    const draft12 = fallbackDraft(lines12.join("\n"));

    expect(draft12.sections.xueqing).toHaveLength(12);
    expect(draft12.sections.xueqing[11]).toBe("第12条记录");
    expect(draft12.isFallback).toBe(true);
    expect(draft12.sourceInputSignature).toBe(
      computeInputSignature(lines12.join("\n")),
    );

    const lines35 = Array.from({ length: 35 }, (_, i) => `第${i + 1}条记录`);
    const draft35 = fallbackDraft(lines35.join("\n"));
    expect(draft35.sections.xueqing).toHaveLength(30);
  });
});

describe("computeInputSignature & isDraftInputStale", () => {
  it("签名对首尾空白不敏感且对内容变化敏感", () => {
    expect(computeInputSignature("今天林小满交作业")).toBe(
      computeInputSignature("  今天林小满交作业 \n"),
    );
    expect(computeInputSignature("今天林小满交作业")).not.toBe(
      computeInputSignature("今天林小满交作业，还讲了错题"),
    );
  });

  it("历史草稿无签名或无正文时不误报过期，有签名且流水账变化时判为过期", () => {
    const historical = normalizeDraft({
      sections: { xueqing: ["林小满：交作业。"] },
    });
    expect(isDraftInputStale(historical, "任意新流水账")).toBe(false);

    const empty = normalizeDraft({
      sourceInputSignature: computeInputSignature("旧内容"),
    });
    expect(isDraftInputStale(empty, "新内容")).toBe(false);

    const fresh = normalizeDraft({
      sections: { xueqing: ["林小满：交作业。"] },
      sourceInputSignature: computeInputSignature("今天林小满交作业"),
    });
    expect(isDraftInputStale(fresh, "  今天林小满交作业 ")).toBe(false);
    expect(isDraftInputStale(fresh, "今天林小满交作业，没有续费")).toBe(true);
  });
});
