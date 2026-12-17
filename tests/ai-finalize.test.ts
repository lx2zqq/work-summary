import { describe, expect, it } from "vitest";
import { finalizeDraft } from "@/lib/ai/deepseek";
import type { PromptContext } from "@/lib/ai/prompt";
import { normalizeDraft } from "@/lib/draft";
import { DEFAULT_SETTINGS } from "@/lib/types";

function buildContext(
  overrides: Partial<PromptContext> = {},
): PromptContext {
  return {
    mode: "final",
    reviewDate: "2026-11-13",
    style: "concise",
    settings: DEFAULT_SETTINGS,
    students: [],
    recentReviews: [],
    memories: [],
    rawInput: "今天林小满作业完成了。",
    answers: [],
    round: 0,
    ...overrides,
  };
}

describe("finalizeDraft 安全检查", () => {
  it("追问模式保留当前正文，只替换问题", () => {
    const current = normalizeDraft({
      sections: { xueqing: ["林小满：完成作业。"] },
    });
    const incoming = normalizeDraft({
      sections: {},
      questions: [{ text: "今天有试听吗？", options: ["没有", "有"] }],
    });

    const result = finalizeDraft(
      incoming,
      buildContext({ mode: "questions", currentDraft: current }),
    );

    expect(result.sections.xueqing).toEqual(["林小满：完成作业。"]);
    expect(result.questions).toHaveLength(1);
  });

  it("追问模式保留已有固定话术", () => {
    const phrase =
      "临近期中，今天重点跟进了复习和错题订正情况。后续继续做好学情跟踪，及时同步家长。";
    const current = normalizeDraft({
      sections: { xueqing: ["林小满：完成作业。"] },
      dailyPhrase: phrase,
    });
    const incoming = normalizeDraft({
      sections: {},
      questions: [{ text: "今天有试听吗？", options: ["没有", "有"] }],
    });

    const result = finalizeDraft(
      incoming,
      buildContext({ mode: "questions", currentDraft: current }),
    );

    expect(result.dailyPhrase).toBe(phrase);
  });

  it("改详略时保留已有固定话术", () => {
    const phrase =
      "临近期中，今天重点跟进了复习和错题订正情况。后续继续做好学情跟踪，及时同步家长。";
    const current = normalizeDraft({
      sections: { xueqing: ["林小满：完成作业。"] },
      dailyPhrase: phrase,
    });
    const incoming = normalizeDraft({
      sections: { xueqing: ["林小满：完成今日作业。"] },
    });

    const result = finalizeDraft(
      incoming,
      buildContext({ mode: "restyle", currentDraft: current }),
    );

    expect(result.dailyPhrase).toBe(phrase);
  });

  it("最终稿为空时抛错，不覆盖已有正文", () => {
    expect(() =>
      finalizeDraft(normalizeDraft({}), buildContext()),
    ).toThrow("没有生成有效正文");
  });

  it("改详略条目数不一致时抛错", () => {
    const current = normalizeDraft({
      sections: { xueqing: ["林小满：完成作业。"] },
    });

    expect(() =>
      finalizeDraft(
        normalizeDraft({ sections: {} }),
        buildContext({
          mode: "restyle",
          currentDraft: current,
        }),
      ),
    ).toThrow("调整详略结果不完整");
  });

  it("旧稿有续费记录，用户改口无续费后不会回填旧稿", () => {
    const current = normalizeDraft({
      sections: {
        xueqing: ["林小满：完成作业。"],
        yeji: ["林小满：完成续费 1 单。"],
      },
    });
    const incoming = normalizeDraft({
      sections: {
        xueqing: ["林小满：完成今日作业。"],
        yeji: [],
      },
    });

    const result = finalizeDraft(
      incoming,
      buildContext({
        currentDraft: current,
        answers: [
          {
            question: "今天有试听或续费吗？",
            answer: "没有",
            target: "yeji",
          },
        ],
      }),
    );

    expect(result.sections.xueqing).toEqual(["林小满：完成今日作业。"]);
    expect(result.sections.yeji).toEqual([]);
    expect(result.notes).toEqual([]);
  });

  it("回答包含“无法确认补课时间”时不会被误判为否定该栏目", () => {
    const current = normalizeDraft({
      sections: {
        xueqing: ["林小满：完成作业。"],
        jiaoxiao: ["林小满妈妈（微信）：沟通作业。"],
      },
    });
    const incoming = normalizeDraft({
      sections: {
        jiaoxiao: ["林小满妈妈（微信）：沟通作业。"],
      },
    });

    const result = finalizeDraft(
      incoming,
      buildContext({
        currentDraft: current,
        answers: [
          {
            question: "今天学情方面还有补充吗？",
            answer: "无法确认补课时间，但请假属实",
            target: "xueqing",
          },
        ],
      }),
    );

    expect(result.sections.xueqing).toEqual([]);
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0]).toContain("学情跟进");
  });

  it("未在问答中否定的旧栏目被清空时，不回填正文，仅最多加 1 条提醒", () => {
    const current = normalizeDraft({
      sections: {
        xueqing: ["林小满：完成作业。"],
        jiaoxiao: ["林小满妈妈（微信）：沟通作业。"],
      },
    });
    const incoming = normalizeDraft({
      sections: { xueqing: ["林小满：完成今日作业。"] },
      notes: ["已有提示 1", "已有提示 2"],
    });

    const result = finalizeDraft(
      incoming,
      buildContext({ currentDraft: current }),
    );

    expect(result.sections.jiaoxiao).toEqual([]);
    expect(result.notes).toHaveLength(3);
    expect(result.notes[2]).toContain("家校沟通");

    const cappedIncoming = normalizeDraft({
      sections: { xueqing: ["林小满：完成今日作业。"] },
      notes: ["提示1", "提示2", "提示3"],
    });
    const capped = finalizeDraft(
      cappedIncoming,
      buildContext({ currentDraft: current }),
    );
    expect(capped.sections.jiaoxiao).toEqual([]);
    expect(capped.notes).toHaveLength(3);
  });

  it("两位学生撤销其中一位时，只保留剩余有效记录", () => {
    const current = normalizeDraft({
      sections: {
        yeji: ["林小满：完成续费。", "陈一鸣：预约周六试听。"],
      },
    });
    const incoming = normalizeDraft({
      sections: {
        yeji: ["林小满：完成续费。"],
      },
    });

    const result = finalizeDraft(
      incoming,
      buildContext({ currentDraft: current }),
    );

    expect(result.sections.yeji).toEqual(["林小满：完成续费。"]);
    expect(result.notes).toEqual([]);
  });
});
