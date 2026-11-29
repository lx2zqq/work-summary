import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuestionAnswer } from "@/lib/answers";
import {
  buildQuestionsKey,
  clearFollowUpDraft,
  getFollowUpAnswers,
  readFollowUpAnswers,
  resetFollowUpDraftStore,
  seedFollowUpAnswers,
  subscribeFollowUpDrafts,
  syncFollowUpDraftKey,
  updateFollowUpAnswer,
} from "@/lib/followup-draft-store";

const DATE = "2026-11-29";
const KEY_A = buildQuestionsKey([{ text: "今天和谁沟通了？" }]);
const KEY_B = buildQuestionsKey([{ text: "还有别的进展吗？" }]);

function storageKey(mode: "live" | "demo"): string {
  return `work-summary:followup-draft-v1:${mode}:${DATE}`;
}

function createStorage(): Storage {
  const data = new Map<string, string>();

  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  } as Storage;
}

let storage: Storage;

beforeEach(() => {
  storage = createStorage();
  vi.stubGlobal("window", { sessionStorage: storage });
  resetFollowUpDraftStore();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function answer(selected: string[], custom = ""): QuestionAnswer {
  return { selected, custom };
}

describe("followup-draft-store", () => {
  it("写入后按日期和签名读回，并同步 sessionStorage", () => {
    updateFollowUpAnswer("live", DATE, KEY_A, "q1", () =>
      answer(["家长很满意"]),
    );

    expect(getFollowUpAnswers("live", DATE, KEY_A).q1).toEqual(
      answer(["家长很满意"]),
    );
    expect(storage.getItem(storageKey("live"))).toContain(KEY_A);
  });

  it("签名只由追问文本决定，顺序变化不会失效", () => {
    expect(
      buildQuestionsKey([{ text: "问题一" }, { text: "问题二" }]),
    ).toBe(buildQuestionsKey([{ text: "问题二" }, { text: "问题一" }]));
  });

  it("签名不匹配时不返回旧答案，并清除旧草稿", () => {
    updateFollowUpAnswer("live", DATE, KEY_A, "q1", () =>
      answer(["旧答案"]),
    );

    expect(readFollowUpAnswers("live", DATE, KEY_B)).toBeNull();

    syncFollowUpDraftKey("live", DATE, KEY_B);

    expect(readFollowUpAnswers("live", DATE, KEY_B)).toBeNull();
    expect(storage.getItem(storageKey("live"))).toBeNull();
  });

  it("live 与 demo 的草稿互相隔离", () => {
    updateFollowUpAnswer("live", DATE, KEY_A, "q1", () =>
      answer(["正式"]),
    );
    updateFollowUpAnswer("demo", DATE, KEY_A, "q1", () =>
      answer(["演示"]),
    );

    expect(getFollowUpAnswers("live", DATE, KEY_A).q1.selected).toEqual([
      "正式",
    ]);
    expect(getFollowUpAnswers("demo", DATE, KEY_A).q1.selected).toEqual([
      "演示",
    ]);
  });

  it("种子答案只补缺失题目，不覆盖手动修改", () => {
    seedFollowUpAnswers("live", DATE, KEY_A, {
      q1: answer(["初始"]),
      q2: answer([], "手写补充"),
    });

    updateFollowUpAnswer("live", DATE, KEY_A, "q1", () =>
      answer(["修改后"]),
    );

    seedFollowUpAnswers("live", DATE, KEY_A, {
      q1: answer(["初始"]),
      q2: answer([], "手写补充"),
    });

    const answers = getFollowUpAnswers("live", DATE, KEY_A);
    expect(answers.q1.selected).toEqual(["修改后"]);
    expect(answers.q2.custom).toBe("手写补充");
  });

  it("清空草稿后回到空状态并通知订阅者", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFollowUpDrafts(listener);

    updateFollowUpAnswer("live", DATE, KEY_A, "q1", () =>
      answer(["答案"]),
    );
    expect(listener).toHaveBeenCalled();

    clearFollowUpDraft("live", DATE);

    expect(getFollowUpAnswers("live", DATE, KEY_A)).toEqual({});
    expect(storage.getItem(storageKey("live"))).toBeNull();

    unsubscribe();
  });

  it("所有回答都清空时自动删除草稿", () => {
    updateFollowUpAnswer("live", DATE, KEY_A, "q1", () =>
      answer(["答案"]),
    );
    updateFollowUpAnswer("live", DATE, KEY_A, "q1", () => answer([]));

    expect(readFollowUpAnswers("live", DATE, KEY_A)).toBeNull();
    expect(storage.getItem(storageKey("live"))).toBeNull();
  });

  it("内存为空时从 sessionStorage 恢复", () => {
    storage.setItem(
      storageKey("live"),
      JSON.stringify({
        mode: "live",
        reviewDate: DATE,
        questionsKey: KEY_A,
        answers: { q1: answer(["已填"]) },
        updatedAt: 1,
      }),
    );

    expect(readFollowUpAnswers("live", DATE, KEY_A)?.q1.selected).toEqual([
      "已填",
    ]);
  });
});
