import { afterEach, describe, expect, it, vi } from "vitest";
import type OpenAI from "openai";

vi.mock("server-only", () => ({}));

import {
  buildParentScriptMessages,
  extractStudentReviewExcerpts,
  generateParentScript,
  hasParentScriptMaterials,
  parseParentScriptResponse,
  type ParentScriptPromptInput,
  type ParentScriptStudent,
} from "@/lib/ai/parent-script";
import type { ReviewSnippet } from "@/lib/types";

function completion(content: string) {
  return {
    choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 30 },
  };
}

function fakeClient(responses: Array<string | Error>) {
  const create = vi.fn();

  for (const response of responses) {
    if (response instanceof Error) {
      create.mockRejectedValueOnce(response);
    } else {
      create.mockResolvedValueOnce(completion(response));
    }
  }

  return {
    client: { chat: { completions: { create } } } as unknown as OpenAI,
    create,
  };
}

const REVIEWS: ReviewSnippet[] = [
  {
    id: "review-1",
    reviewDate: "2026-12-10",
    finalText: [
      "学管部工作复盘⬇️",
      "🍊【学情跟进】",
      "1️⃣林小满：完成校内数学作业，错题讲了两道。",
      "2️⃣陈一鸣：今天感冒请假，改到周六补课。",
      "🍊【家校沟通】",
      "1️⃣林小满妈妈（微信）：同步本周作业安排。",
    ].join("\n"),
  },
  {
    id: "review-2",
    reviewDate: "2026-12-08",
    finalText: "陈一鸣：数学错题已订正。\n林小满：自习专注度比上周好。",
  },
];

function baseInput(
  overrides: Partial<ParentScriptPromptInput> = {},
): ParentScriptPromptInput {
  return {
    student: {
      name: "林小满",
      grade: "高一",
      subjects: "数学",
      status: "在读",
    },
    memories: [
      {
        category: "家长沟通",
        content: "妈妈偏好微信沟通，关注排课时间。",
        importance: 2,
      },
    ],
    reviewExcerpts: extractStudentReviewExcerpts("林小满", REVIEWS),
    scenario: "feedback",
    tone: "warm",
    ...overrides,
  };
}

describe("extractStudentReviewExcerpts", () => {
  it("只保留包含目标学生的行，不串入同篇日报里其他学生", () => {
    const excerpts = extractStudentReviewExcerpts("林小满", REVIEWS);

    expect(excerpts).toEqual([
      {
        reviewDate: "2026-12-10",
        text: "1️⃣林小满：完成校内数学作业，错题讲了两道。",
      },
      {
        reviewDate: "2026-12-10",
        text: "1️⃣林小满妈妈（微信）：同步本周作业安排。",
      },
      {
        reviewDate: "2026-12-08",
        text: "林小满：自习专注度比上周好。",
      },
    ]);
    expect(excerpts.map((item) => item.text).join("\n")).not.toContain(
      "陈一鸣",
    );
  });

  it("同一行里多句话时按句子切分，只保留目标学生的句子", () => {
    const excerpts = extractStudentReviewExcerpts("林小满", [
      {
        id: "review-3",
        reviewDate: "2026-12-09",
        finalText: "林小满完成作业。陈一鸣请假了。林小满妈妈很满意。",
      },
    ]);

    expect(excerpts.map((item) => item.text)).toEqual([
      "林小满完成作业。",
      "林小满妈妈很满意。",
    ]);
  });

  it("限制条数和总字符数", () => {
    const many = extractStudentReviewExcerpts("林小满", REVIEWS, 2);
    expect(many).toHaveLength(2);

    const long = extractStudentReviewExcerpts("林小满", [
      {
        id: "review-long",
        reviewDate: "2026-12-11",
        finalText: `林小满：${"很长的记录".repeat(500)}`,
      },
    ]);

    expect(long).toHaveLength(1);
    expect(Array.from(long[0].text).length).toBeLessThanOrEqual(1800);
    expect(long[0].text.endsWith("…")).toBe(true);
  });

  it("空姓名、空复盘或非法条数返回空数组", () => {
    expect(extractStudentReviewExcerpts("", REVIEWS)).toEqual([]);
    expect(extractStudentReviewExcerpts("   ", REVIEWS)).toEqual([]);
    expect(extractStudentReviewExcerpts("林小满", [])).toEqual([]);
    expect(extractStudentReviewExcerpts("林小满", REVIEWS, 0)).toEqual([]);
  });
});

describe("buildParentScriptMessages", () => {
  it("Prompt 不包含学生的 note、renewalStatus、renewalPlan", () => {
    const studentWithPrivate = {
      name: "林小满",
      grade: "高一",
      subjects: "数学",
      status: "在读",
      note: "家长私下提到家庭变故，请勿外传",
      renewalStatus: "观望",
      renewalPlan: "计划寒假续费数学，切入点放在错题提升",
    } as ParentScriptStudent;

    const messages = buildParentScriptMessages(
      baseInput({ student: studentWithPrivate }),
    );
    const prompt = messages.map((message) => message.content).join("\n");

    expect(prompt).not.toContain("家庭变故");
    expect(prompt).not.toContain("计划寒假续费数学");
    expect(prompt).not.toContain("观望");
    expect(prompt).toContain("姓名：林小满");
    expect(prompt).toContain("年级：高一");
    expect(prompt).toContain("科目：数学");
    expect(prompt).toContain("状态：在读");
  });

  it("包含记忆、相关复盘、补充要点和上一版话术，并带防幻觉约束", () => {
    const messages = buildParentScriptMessages(
      baseInput({
        scenario: "renewal",
        tone: "concise",
        extraNote: "下个月课时快完了",
        previousScript: "家长您好，上一版的话术。",
      }),
    );
    const prompt = messages.map((message) => message.content).join("\n");

    expect(prompt).toContain("妈妈偏好微信沟通");
    expect(prompt).toContain("完成校内数学作业");
    expect(prompt).not.toContain("陈一鸣");
    expect(prompt).toContain("下个月课时快完了");
    expect(prompt).toContain(
      "【学管本次主动补充的要点（学管自己的备忘/沟通意图，请自然转化为面向家长的得体表达，不要照抄内部口吻）】",
    );
    expect(prompt).toContain("上一版的话术");
    expect(prompt).toContain("续费切入");
    expect(prompt).toContain("简短直接");
    expect(prompt).toContain("严禁编造未出现的分数、考试名次");
    expect(prompt).toContain("不要出现“[家长姓氏]”");
    expect(prompt).toContain("换一个切入角度");
    expect(prompt).toContain("必须转译成面向家长的委婉、得体措辞");
    expect(prompt).toContain("用现有课时消耗");
  });

  it("补充要点允许到 300 字，超出部分按码点截断", () => {
    const exact = "字".repeat(300);
    const exactPrompt = buildParentScriptMessages(
      baseInput({ extraNote: exact }),
    )
      .map((message) => message.content)
      .join("\n");
    expect(exactPrompt).toContain(exact);

    const overflow = `${"字".repeat(300)}结尾`;
    const overflowPrompt = buildParentScriptMessages(
      baseInput({ extraNote: overflow }),
    )
      .map((message) => message.content)
      .join("\n");
    expect(overflowPrompt).toContain("字".repeat(300));
    expect(overflowPrompt).not.toContain("结尾");
  });

  it("没有补充要点和上一版时不输出对应区块", () => {
    const messages = buildParentScriptMessages(baseInput());
    const prompt = messages.map((message) => message.content).join("\n");

    expect(prompt).not.toContain("【学管本次主动补充的要点（");
    expect(prompt).not.toContain("【上一版话术");
    expect(prompt).toContain("学情反馈");
    expect(prompt).toContain("温和自然");
  });
});

describe("hasParentScriptMaterials", () => {
  it("有任一素材才返回 true", () => {
    expect(
      hasParentScriptMaterials({
        memories: [],
        reviewExcerpts: [],
        extraNote: "  ",
      }),
    ).toBe(false);

    expect(
      hasParentScriptMaterials({
        memories: [],
        reviewExcerpts: [],
        extraNote: "这周自习很认真",
      }),
    ).toBe(true);

    expect(
      hasParentScriptMaterials({
        memories: [{}],
        reviewExcerpts: [],
      }),
    ).toBe(true);

    expect(
      hasParentScriptMaterials({
        memories: [],
        reviewExcerpts: [{}],
      }),
    ).toBe(true);
  });
});

describe("parseParentScriptResponse", () => {
  it("解析标准 JSON", () => {
    expect(
      parseParentScriptResponse(
        JSON.stringify({ script: "家长您好，跟您反馈一下孩子的情况。" }),
      ),
    ).toEqual({ script: "家长您好，跟您反馈一下孩子的情况。", error: "" });
  });

  it("兼容 Markdown 围栏和前后解释文字", () => {
    const parsed = parseParentScriptResponse(
      '好的，以下是话术：\n```json\n{"script":"家长您好，最近状态不错。"}\n```',
    );

    expect(parsed.script).toBe("家长您好，最近状态不错。");
    expect(parsed.error).toBe("");
  });

  it("兼容 text / content 字段", () => {
    expect(parseParentScriptResponse(JSON.stringify({ text: "家长您好。" })))
      .toEqual({ script: "家长您好。", error: "" });
    expect(
      parseParentScriptResponse(JSON.stringify({ content: "家长您好。" })),
    ).toEqual({ script: "家长您好。", error: "" });
  });

  it("畸形 JSON 或缺少正文时返回错误", () => {
    const malformed = parseParentScriptResponse("不是 JSON");
    expect(malformed.script).toBeNull();
    expect(malformed.error).toContain("合法 JSON");

    const missing = parseParentScriptResponse(JSON.stringify({ foo: "bar" }));
    expect(missing.script).toBeNull();
    expect(missing.error).toContain("script");

    const empty = parseParentScriptResponse(JSON.stringify({ script: "  " }));
    expect(empty.script).toBeNull();
  });
});

describe("generateParentScript", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("使用低推理强度调用模型并返回 script", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { client, create } = fakeClient([
      JSON.stringify({ script: "家长您好，林小满最近状态不错。" }),
    ]);

    const result = await generateParentScript(baseInput(), { client });

    expect(result).toEqual({ script: "家长您好，林小满最近状态不错。" });
    expect(create).toHaveBeenCalledTimes(1);

    const [params, options] = create.mock.calls[0];
    expect(params.reasoning_effort).toBe("low");
    expect(options.timeout).toBeLessThanOrEqual(25_000);
    expect(options.timeout).toBeGreaterThan(0);
  });

  it("首次输出不是 JSON 时自动重试一次", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { client, create } = fakeClient([
      "不是 JSON",
      JSON.stringify({ script: "家长您好，这是重试后的话术。" }),
    ]);

    let retried = false;
    const result = await generateParentScript(baseInput(), {
      client,
      onUsage: (usage) => {
        retried = usage.retried;
      },
    });

    expect(result.script).toBe("家长您好，这是重试后的话术。");
    expect(create).toHaveBeenCalledTimes(2);
    expect(retried).toBe(true);
    expect(
      JSON.stringify(create.mock.calls[1][0].messages),
    ).toContain("输出不能使用");
  });

  it("两次都无法解析时抛 output 类型 AiError", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { client, create } = fakeClient(["不是 JSON", "仍然不是 JSON"]);

    await expect(
      generateParentScript(baseInput(), { client }),
    ).rejects.toMatchObject({
      name: "AiError",
      kind: "output",
      message: "话术生成结果格式不对，请稍后再试",
    });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("没有任何素材时不请求模型", async () => {
    const { client, create } = fakeClient([]);

    await expect(
      generateParentScript(
        baseInput({
          memories: [],
          reviewExcerpts: [],
          extraNote: " ",
        }),
        { client },
      ),
    ).rejects.toMatchObject({
      name: "AiError",
      kind: "output",
      message: "暂无近期记录，请先填一句补充要点",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("超时和请求失败都转换为安全中文 AiError", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const timeoutError = new Error("Request timed out.");
    timeoutError.name = "APIConnectionTimeoutError";
    const timeout = fakeClient([timeoutError]);

    await expect(
      generateParentScript(baseInput(), { client: timeout.client }),
    ).rejects.toMatchObject({
      name: "AiError",
      kind: "timeout",
      message: "话术生成超时，请稍后重试",
    });

    const failure = fakeClient([new Error("socket hang up")]);

    await expect(
      generateParentScript(baseInput(), { client: failure.client }),
    ).rejects.toMatchObject({
      name: "AiError",
      kind: "request",
      message: "话术生成服务暂时不可用，请稍后重试",
    });
  });

  it("已中止的信号不发起请求", async () => {
    const controller = new AbortController();
    controller.abort();
    const { client, create } = fakeClient([]);

    await expect(
      generateParentScript(baseInput(), {
        client,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(create).not.toHaveBeenCalled();
  });
});
