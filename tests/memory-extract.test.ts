import { afterEach, describe, expect, it, vi } from "vitest";
import type OpenAI from "openai";
import { extractMemories } from "@/lib/ai/memory";

function completion(content: string, finishReason = "stop") {
  return {
    choices: [{ message: { content }, finish_reason: finishReason }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
}

function fakeClient(
  responses: Array<string | { content: string; finishReason?: string }>,
) {
  const create = vi.fn();

  for (const response of responses) {
    const item =
      typeof response === "string" ? { content: response } : response;
    create.mockResolvedValueOnce(
      completion(item.content, item.finishReason),
    );
  }

  return {
    client: { chat: { completions: { create } } } as unknown as OpenAI,
    create,
  };
}

const INPUT = {
  date: "2026-11-27",
  finalText: "今天汇总了本周课时。",
  students: [],
  existing: [],
};

const VALID_RESPONSE = JSON.stringify({
  memories: [
    {
      scope: "general",
      category: "工作流程",
      content: "每周五汇总课时。",
      importance: 2,
    },
  ],
});

describe("extractMemories 重试", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("首次格式错误时携带校验错误重试并返回结果", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, create } = fakeClient(["不是 JSON", VALID_RESPONSE]);

    let retried = false;
    const result = await extractMemories(INPUT, {
      client,
      onUsage: (usage) => {
        retried = usage.retried;
      },
    });

    expect(result).toHaveLength(1);
    expect(result[0].content).toBe("每周五汇总课时。");
    expect(create).toHaveBeenCalledTimes(2);
    expect(retried).toBe(true);

    const retryMessages = create.mock.calls[1][0].messages as Array<{
      role: string;
      content: string;
    }>;

    expect(retryMessages.at(-2)).toMatchObject({
      role: "assistant",
      content: "不是 JSON",
    });
    expect(retryMessages.at(-1)?.role).toBe("user");
    expect(retryMessages.at(-1)?.content).toContain("输出不是合法 JSON");
    expect(retryMessages.at(-1)?.content).toContain("修正后的完整 JSON");
  });

  it("截断 JSON 会记录 finish_reason 和原始输出前 500 字符", async () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});

    const truncated = `{"memories":[{"scope":"general","content":"${"长".repeat(600)}`;
    const { client } = fakeClient([
      { content: truncated, finishReason: "length" },
      VALID_RESPONSE,
    ]);

    await extractMemories(INPUT, { client });

    expect(errorSpy).toHaveBeenCalledWith(
      "[ai:memory] 记忆 JSON 解析失败",
      expect.objectContaining({
        attempt: 1,
        finishReason: "length",
        error: expect.stringContaining("JSON"),
        preview: expect.stringContaining('{"memories":[{"scope":"general"'),
      }),
    );

    const preview = errorSpy.mock.calls[0][1] as { preview: string };
    expect(Array.from(preview.preview)).toHaveLength(501);
  });

  it("调用参数固定为低温度、JSON 输出和充足 token", async () => {
    const { client, create } = fakeClient([VALID_RESPONSE]);

    await extractMemories(INPUT, { client });

    expect(create.mock.calls[0][0]).toMatchObject({
      temperature: 0.1,
      max_tokens: 3000,
      response_format: { type: "json_object" },
    });
  });

  it("两次都解析失败时抛 output 错误", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, create } = fakeClient(["不是 JSON", "仍然不是 JSON"]);

    await expect(extractMemories(INPUT, { client })).rejects.toMatchObject({
      name: "AiError",
      kind: "output",
    });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("客户端已中止时不发起重试", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { client, create } = fakeClient(["不是 JSON"]);
    const controller = new AbortController();
    controller.abort();

    await expect(
      extractMemories(INPUT, { client, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
