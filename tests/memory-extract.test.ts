import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import path from "node:path";
import type OpenAI from "openai";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";

const aiMock = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("server-only", () => ({}));

// 路由测试只关心业务分支，鉴权统一放行；其余响应工具保持真实实现
vi.mock("@/lib/api-helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-helpers")>();
  return {
    ...actual,
    requireApiSession: async () => null,
  };
});

// 路由内部自建 client，这里用假 client 截获实际发送给模型的正文
vi.mock("@/lib/ai/deepseek", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/deepseek")>();
  return {
    ...actual,
    createClient: () =>
      ({
        chat: { completions: { create: aiMock.create } },
      }) as unknown as OpenAI,
  };
});

import { POST as extractRoute } from "@/app/api/memories/extract/route";
import { extractMemories } from "@/lib/ai/memory";
import { renderReview } from "@/lib/template";
import { DEFAULT_SETTINGS, emptyDraft } from "@/lib/types";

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
      category: "校区规则",
      content: "每周五汇总课时。",
      importance: 2,
    },
  ],
});

let pglite: PGlite;
let db: PgliteDatabase<typeof schema>;

beforeAll(async () => {
  pglite = new PGlite();
  db = drizzle(pglite, { schema });
  await migrate(db, {
    migrationsFolder: path.join(process.cwd(), "drizzle"),
  });

  // 复用 getDb 的全局缓存，让路由直接使用内存库
  (globalThis as unknown as { __reviewDb?: typeof db }).__reviewDb = db;
});

afterAll(async () => {
  delete (globalThis as unknown as { __reviewDb?: typeof db }).__reviewDb;
  await pglite.close();
});

beforeEach(async () => {
  await db.delete(schema.usageEvents);
  await db.delete(schema.reviews);
  await db.delete(schema.memories);
  await db.delete(schema.students);
  await db.delete(schema.settings);

  aiMock.create.mockReset();
  aiMock.create.mockResolvedValue(
    completion(JSON.stringify({ memories: [] })),
  );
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

describe("extractMemories 分类归一化", () => {
  it("通用记忆按关键词归到对应分类", async () => {
    const response = JSON.stringify({
      memories: [
        {
          scope: "general",
          category: "排课规范",
          content: "排课以校区台账为准。",
          importance: 2,
        },
        {
          scope: "general",
          category: "带班模板",
          content: "新生班使用统一模板。",
          importance: 2,
        },
        {
          scope: "general",
          category: "寒假安排",
          content: "寒假班 1 月中旬开课。",
          importance: 2,
        },
      ],
    });
    const { client } = fakeClient([response]);

    const result = await extractMemories(INPUT, { client });

    expect(result.map((item) => item.category)).toEqual([
      "校区规则",
      "带班方法",
      "阶段安排",
    ]);
  });

  it("历史分类值在提取时归一到当前分类", async () => {
    const response = JSON.stringify({
      memories: [
        {
          scope: "general",
          category: "工作流程",
          content: "每天下班前发复盘。",
          importance: 1,
        },
        {
          scope: "student",
          studentName: "陈一鸣",
          category: "工作流程",
          content: "陈一鸣的跟进按校区流程走。",
          importance: 2,
        },
      ],
    });
    const { client } = fakeClient([response]);

    const result = await extractMemories(INPUT, { client });

    expect(result.map((item) => item.category)).toEqual([
      "校区规则",
      "其他",
    ]);
  });

  it("prompt 按 scope 分别列出允许的分类", async () => {
    const { client, create } = fakeClient([VALID_RESPONSE]);

    await extractMemories(INPUT, { client });

    const messages = create.mock.calls[0][0].messages as Array<{
      role: string;
      content: string;
    }>;
    const system = messages[0]?.content ?? "";

    expect(system).toContain("student 只能是 学习习惯");
    expect(system).toContain("general 只能是 校区规则");
  });
});

describe("POST /api/memories/extract", () => {
  const DATE = "2026-12-12";

  function request(ip: string) {
    return new Request("http://localhost/api/memories/extract", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-real-ip": ip,
      },
      body: JSON.stringify({ date: DATE }),
    });
  }

  function sentUserMessage(): string {
    const payload = aiMock.create.mock.calls[0]?.[0] as
      | { messages: Array<{ role: string; content: string }> }
      | undefined;
    return (
      payload?.messages.find((message) => message.role === "user")?.content ??
      ""
    );
  }

  it("有草稿时去掉每日固定话术再送进模型", async () => {
    const draft = emptyDraft();
    draft.sections.xueqing = ["陈一鸣数学错题已讲解两道。"];
    draft.sections.richang = [
      "今天服务还可以再细一点，明天提前把资料准备好。",
    ];

    await db.insert(schema.reviews).values({
      reviewDate: DATE,
      rawInput: "原始记录",
      draft,
      finalText: "",
    });

    const response = await extractRoute(request("10.1.0.1"));

    expect(response.status).toBe(200);

    const expected = renderReview(draft, DATE, {
      ...DEFAULT_SETTINGS,
      showFixedPhrase: false,
    });
    const withPhrases = renderReview(draft, DATE, DEFAULT_SETTINGS);

    expect(withPhrases).not.toBe(expected);

    const userMessage = sentUserMessage();
    expect(userMessage).toContain(expected);
    expect(userMessage).not.toContain(withPhrases);
  });

  it("旧数据没有草稿内容时回退到已保存的 finalText", async () => {
    await db.insert(schema.reviews).values({
      reviewDate: DATE,
      rawInput: "旧版记录",
      draft: emptyDraft(),
      finalText: "旧版正文：陈一鸣数学课已调整到周日上午。",
    });

    const response = await extractRoute(request("10.1.0.2"));

    expect(response.status).toBe(200);
    expect(sentUserMessage()).toContain(
      "旧版正文：陈一鸣数学课已调整到周日上午。",
    );
  });
});
