import { describe, expect, it } from "vitest";
import {
  DAILY_PHRASES,
  TARGET_PHRASE_MAX_LENGTH,
  TARGET_PHRASE_MIN_LENGTH,
  detectPhraseTheme,
  detectThemeFromText,
  pickDailyPhrase,
  pickDailyPhrases,
} from "@/lib/daily-phrase";
import {
  emptyDraft,
  type CustomPhrase,
  type ReviewDraft,
} from "@/lib/types";

function draftWith(text: string): ReviewDraft {
  return {
    ...emptyDraft(),
    sections: { ...emptyDraft().sections, xueqing: [text] },
  };
}

describe("pickDailyPhrases", () => {
  it("同一天抽取结果固定", () => {
    expect(pickDailyPhrases("2026-11-13")).toEqual(
      pickDailyPhrases("2026-11-13"),
    );
  });

  it("每天返回 3 条，且当天不重复", () => {
    const phrases = pickDailyPhrases("2026-11-13");

    expect(phrases).toHaveLength(3);
    expect(new Set(phrases).size).toBe(3);
  });

  it("连续 7 天组合不同", () => {
    const dates = [
      "2026-11-10",
      "2026-11-11",
      "2026-11-12",
      "2026-11-13",
      "2026-11-14",
      "2026-11-15",
      "2026-11-16",
    ];
    const combos = dates.map((date) =>
      pickDailyPhrases(date).join("|"),
    );

    expect(new Set(combos).size).toBe(dates.length);
  });

  it("命中主题时第一条来自主题池", () => {
    const phrases = pickDailyPhrases(
      "2026-11-13",
      draftWith("今天期中复习"),
    );

    expect(DAILY_PHRASES.exam).toContain(phrases[0]);
    expect(phrases).toHaveLength(3);
  });

  it("没有主题时全部来自通用池", () => {
    const phrases = pickDailyPhrases(
      "2026-11-13",
      draftWith("整理了资料"),
    );

    for (const phrase of phrases) {
      expect(DAILY_PHRASES.general).toContain(phrase);
    }
  });

  it("兼容旧调用只取 1 条", () => {
    expect(pickDailyPhrase("2026-11-13")).toBe(
      pickDailyPhrases("2026-11-13")[0],
    );
  });

  it("识别考试、会议、错题主题", () => {
    expect(detectPhraseTheme(draftWith("今天复习了期中考试内容"))).toBe(
      "exam",
    );
    expect(detectPhraseTheme(draftWith("今天参加部门会议"))).toBe(
      "meeting",
    );
    expect(detectPhraseTheme(draftWith("检查错题订正"))).toBe("mistake");
    expect(detectPhraseTheme(draftWith("整理了资料"))).toBe("general");
  });

  it("口语化的会议说法也能识别", () => {
    for (const text of [
      "开完会把下周的排课捋了一遍",
      "今天开了个会",
      "参加例会",
    ]) {
      expect(detectThemeFromText(text)).toBe("meeting");
    }
  });

  it("话术库每条落在 45~60 字的目标区间", () => {
    const phrases = Object.values(DAILY_PHRASES).flat();

    expect(phrases.length).toBeGreaterThanOrEqual(40);
    for (const phrase of phrases) {
      expect(phrase.length).toBeGreaterThanOrEqual(
        TARGET_PHRASE_MIN_LENGTH,
      );
      expect(phrase.length).toBeLessThanOrEqual(
        TARGET_PHRASE_MAX_LENGTH,
      );
    }
  });

  it("话术不出现学生姓名、金额和未确认结果", () => {
    const phrases = Object.values(DAILY_PHRASES).flat();

    for (const phrase of phrases) {
      expect(phrase).not.toMatch(/林小满|陈一鸣|周子航/);
      expect(phrase).not.toMatch(/\d+(?:\.\d+)?\s*(?:元|万|块)/);
      expect(phrase).not.toMatch(/待确认|待补充|未提供/);
    }
  });

  it("话术不写死单次考试节点，全年通用", () => {
    const phrases = Object.values(DAILY_PHRASES).flat();

    for (const phrase of phrases) {
      expect(phrase).not.toMatch(/期中|期末|月考/);
    }
  });

  it("句式有变化，不是全部同一个开头", () => {
    const phrases = Object.values(DAILY_PHRASES).flat();
    const openers = new Set(phrases.map((phrase) => phrase.slice(0, 2)));

    // 49 条话术至少要有 12 种不同开头，避免整栏读起来像复制粘贴
    expect(openers.size).toBeGreaterThanOrEqual(12);
  });

  it("meeting 与 mistake 池保持时间中性，不断言未发生的当日参会或学习事实", () => {
    const unconfirmedFactPattern =
      /今天|通过.*(?:会议|教研).*了|会议结束后|会议后|教研讨论后|会议中提到|教研中梳理了/;

    for (const phrase of [...DAILY_PHRASES.meeting, ...DAILY_PHRASES.mistake]) {
      expect(phrase).not.toMatch(unconfirmedFactPattern);
    }

    for (const text of ["明天开教研会", "今天没开会", "会议取消"]) {
      const picks = pickDailyPhrases("2026-11-13", draftWith(text), 3);
      for (const phrase of picks) {
        expect(phrase).not.toMatch(unconfirmedFactPattern);
      }
    }
  });
});

describe("停用内置话术", () => {
  const dates = Array.from(
    { length: 30 },
    (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}`,
  );

  it("停用后不会再被抽到", () => {
    const disabled = [DAILY_PHRASES.general[0], DAILY_PHRASES.exam[0]];

    for (const date of dates) {
      for (const phrase of pickDailyPhrases(date, undefined, 3, [], disabled)) {
        expect(disabled).not.toContain(phrase);
      }

      for (const phrase of pickDailyPhrases(
        date,
        draftWith("今天期中复习"),
        3,
        [],
        disabled,
      )) {
        expect(disabled).not.toContain(phrase);
      }
    }
  });

  it("主题池全部停用时回退到其他主题的话术", () => {
    const disabled = [...DAILY_PHRASES.exam];

    for (const date of dates) {
      const phrases = pickDailyPhrases(
        date,
        draftWith("今天期中复习"),
        3,
        [],
        disabled,
      );

      expect(phrases).toHaveLength(3);
      expect(new Set(phrases).size).toBe(3);
      for (const phrase of phrases) {
        expect(disabled).not.toContain(phrase);
      }
    }
  });

  it("通用池全部停用时回退到其他主题的话术", () => {
    const disabled = [...DAILY_PHRASES.general];
    const fallback = [
      ...DAILY_PHRASES.exam,
      ...DAILY_PHRASES.meeting,
      ...DAILY_PHRASES.mistake,
    ];

    for (const date of dates) {
      const phrases = pickDailyPhrases(date, undefined, 3, [], disabled);

      expect(phrases).toHaveLength(3);
      expect(new Set(phrases).size).toBe(3);
      for (const phrase of phrases) {
        expect(fallback).toContain(phrase);
      }
    }
  });

  it("全部内置话术停用且没有自定义话术时安全返回空数组", () => {
    const disabled = Object.values(DAILY_PHRASES).flat();

    expect(() =>
      pickDailyPhrases("2026-11-13", draftWith("今天期中复习"), 3, [], disabled),
    ).not.toThrow();
    expect(
      pickDailyPhrases("2026-11-13", draftWith("今天期中复习"), 3, [], disabled),
    ).toEqual([]);
  });

  it("自定义话术不受内置停用影响", () => {
    const custom: CustomPhrase[] = [
      {
        id: "custom-keep",
        theme: "general",
        content: "这是自定义话术，即使内置库全部停用也应该继续参与轮换。",
        createdAt: "2026-11-18T00:00:00.000Z",
      },
    ];
    const disabled = Object.values(DAILY_PHRASES).flat();

    expect(
      pickDailyPhrases("2026-11-13", undefined, 3, custom, disabled),
    ).toEqual([custom[0].content]);
  });
});

describe("自定义话术", () => {
  function customPhrases(count: number): CustomPhrase[] {
    return Array.from({ length: count }, (_, index) => ({
      id: `custom-${index}`,
      theme: "general" as const,
      content: `这是第 ${index} 条自定义话术，用来验证池长变化后的轮换结果仍然不重复。`,
      createdAt: "2026-11-18T00:00:00.000Z",
    }));
  }

  it("池长变化后，当天三条仍然不重复", () => {
    for (let count = 0; count <= 20; count += 1) {
      const phrases = pickDailyPhrases(
        "2026-11-13",
        undefined,
        3,
        customPhrases(count),
      );

      expect(new Set(phrases).size).toBe(3);
    }
  });

  it("自定义话术会进入抽取池", () => {
    const custom = customPhrases(1);
    const seen = new Set<string>();

    for (let day = 1; day <= 30; day += 1) {
      const date = `2026-11-${String(day).padStart(2, "0")}`;
      for (const phrase of pickDailyPhrases(date, undefined, 3, custom)) {
        seen.add(phrase);
      }
    }

    expect(seen.has(custom[0].content)).toBe(true);
  });

  it("主题池的自定义话术只在命中主题时使用", () => {
    const custom: CustomPhrase[] = [
      {
        id: "exam-1",
        theme: "exam",
        content: "这是考试主题的自定义话术，只有命中考试主题时才会被抽到。",
        createdAt: "2026-11-18T00:00:00.000Z",
      },
    ];

    const exam = pickDailyPhrases(
      "2026-11-13",
      draftWith("今天期中复习"),
      3,
      custom,
    );
    const general = pickDailyPhrases(
      "2026-11-13",
      draftWith("整理了资料"),
      3,
      custom,
    );

    expect(exam.length).toBe(3);
    expect(general).not.toContain(custom[0].content);
  });
});
