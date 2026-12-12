import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";

vi.mock("server-only", () => ({}));

// 路由测试只关心话术编辑，鉴权统一放行
vi.mock("@/lib/api-helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-helpers")>();
  return {
    ...actual,
    requireApiSession: async () => null,
  };
});

import { PATCH } from "@/app/api/phrases/[id]/route";
import { PATCH as patchSettings } from "@/app/api/settings/route";
import { DAILY_PHRASES } from "@/lib/daily-phrase";
import { getSettings, mutateCustomPhrases } from "@/lib/db/queries";
import type { CustomPhrase } from "@/lib/types";

const FIRST: CustomPhrase = {
  id: "phrase-first",
  theme: "general",
  content:
    "每天下班前把当天的排课和课时核对一遍，有调整的及时同步家长和任课老师，避免第二天上课前才发现信息对不上。",
  createdAt: "2026-11-18T00:00:00.000Z",
};

const SECOND: CustomPhrase = {
  id: "phrase-second",
  theme: "mistake",
  content:
    "错题收集后按知识点整理，重点关注反复出错的孩子，及时和任课老师沟通调整练习，让订正真正落到日常。",
  createdAt: "2026-11-18T00:00:00.000Z",
};

const UPDATED_CONTENT =
  "每周整理一次周报素材，把当周的重点跟进、数据变化和下周安排提前归档，周五生成周报时直接取用，避免临时翻记录。";

let pglite: PGlite;
let db: PgliteDatabase<typeof schema>;

beforeAll(async () => {
  pglite = new PGlite();
  db = drizzle(pglite, { schema });
  await migrate(db, {
    migrationsFolder: path.join(process.cwd(), "drizzle"),
  });

  (globalThis as unknown as { __reviewDb?: typeof db }).__reviewDb = db;
});

afterAll(async () => {
  delete (globalThis as unknown as { __reviewDb?: typeof db }).__reviewDb;
  await pglite.close();
});

beforeEach(async () => {
  await db.delete(schema.settings);
  await mutateCustomPhrases(() => ({ next: [FIRST, SECOND] }));
});

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/phrases/phrase-first", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function params(id = FIRST.id) {
  return { params: Promise.resolve({ id }) };
}

async function patch(body: unknown, id = FIRST.id) {
  return PATCH(jsonRequest(body), params(id));
}

describe("PATCH /api/phrases/[id]", () => {
  it("修改正文和主题后返回最新列表", async () => {
    const response = await patch({
      content: UPDATED_CONTENT,
      theme: "meeting",
    });

    expect(response.status).toBe(200);

    const data = (await response.json()) as { phrases: CustomPhrase[] };
    const updated = data.phrases.find((item) => item.id === FIRST.id);

    expect(updated?.content).toBe(UPDATED_CONTENT);
    expect(updated?.theme).toBe("meeting");
    expect(data.phrases).toHaveLength(2);
  });

  it("兼容 phrase 字段", async () => {
    const response = await patch({ phrase: UPDATED_CONTENT });

    expect(response.status).toBe(200);

    const data = (await response.json()) as { phrases: CustomPhrase[] };
    expect(
      data.phrases.find((item) => item.id === FIRST.id)?.content,
    ).toBe(UPDATED_CONTENT);
  });

  it("只改主题时不会和自己判重", async () => {
    const response = await patch({ theme: "exam" });

    expect(response.status).toBe(200);

    const data = (await response.json()) as { phrases: CustomPhrase[] };
    const updated = data.phrases.find((item) => item.id === FIRST.id);

    expect(updated?.content).toBe(FIRST.content);
    expect(updated?.theme).toBe("exam");
  });

  it("和其他自定义话术重复时拒绝", async () => {
    const response = await patch({ content: SECOND.content });

    expect(response.status).toBe(400);

    const data = (await response.json()) as { error: string };
    expect(data.error).toContain("太像");
  });

  it("内容过短时拒绝", async () => {
    const response = await patch({ content: "太短了" });

    expect(response.status).toBe(400);

    const data = (await response.json()) as { error: string };
    expect(data.error).toContain("至少需要");
  });

  it("话术不存在时返回 404", async () => {
    const response = await patch({ theme: "general" }, "missing-phrase");

    expect(response.status).toBe(404);
  });

  it("空请求返回 400", async () => {
    const response = await patch({});

    expect(response.status).toBe(400);

    const data = (await response.json()) as { error: string };
    expect(data.error).toContain("没有要更新");
  });
});

describe("PATCH /api/settings 停用内置话术", () => {
  it("保存停用列表并原样读回", async () => {
    const disabled = [
      DAILY_PHRASES.general[0],
      DAILY_PHRASES.exam[0],
      DAILY_PHRASES.general[0],
      "不存在的内置话术",
    ];
    const expected = [DAILY_PHRASES.general[0], DAILY_PHRASES.exam[0]];

    const response = await patchSettings(
      new Request("http://localhost/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disabledBuiltinPhrases: disabled }),
      }),
    );

    expect(response.status).toBe(200);

    const data = (await response.json()) as {
      settings: { disabledBuiltinPhrases: string[] };
    };
    expect(data.settings.disabledBuiltinPhrases).toEqual(expected);

    const stored = await getSettings();
    expect(stored.disabledBuiltinPhrases).toEqual(expected);
    // 更新停用列表不能影响自定义话术
    expect(stored.customPhrases.map((item) => item.id)).toEqual([
      FIRST.id,
      SECOND.id,
    ]);
  });
});
