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

// 路由测试只关心保存/删除行为，鉴权统一放行
vi.mock("@/lib/api-helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-helpers")>();
  return {
    ...actual,
    requireApiSession: async () => null,
  };
});

import { POST as saveReviewRoute } from "@/app/api/reviews/route";
import * as queries from "@/lib/db/queries";
import { emptyDraft } from "@/lib/types";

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
  await db.delete(schema.reviews);
  await db.delete(schema.settings);
});

function postReview(body: unknown): Promise<Response> {
  return saveReviewRoute(
    new Request("http://localhost/api/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/reviews", () => {
  it("提交全空 rawInput、draft 和 conversation 时删除既有记录", async () => {
    await queries.saveReview({
      date: "2026-12-17",
      rawInput: "今天只记了几笔流水账",
      draft: emptyDraft(),
      finalText: "",
      style: "concise",
      conversation: [],
      round: 0,
    });

    const response = await postReview({
      date: "2026-12-17",
      rawInput: "   ",
      draft: emptyDraft(),
      conversation: [],
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      review: null,
      deleted: true,
    });
    await expect(queries.getReviewByDate("2026-12-17")).resolves.toBeNull();
  });

  it("仍有问答记录时不删除，正常保存", async () => {
    await queries.saveReview({
      date: "2026-12-17",
      rawInput: "今天只记了几笔流水账",
      draft: emptyDraft(),
      finalText: "",
      style: "concise",
      conversation: [],
      round: 0,
    });

    const response = await postReview({
      date: "2026-12-17",
      rawInput: "",
      draft: emptyDraft(),
      conversation: [
        {
          question: "今天有试听吗？",
          answer: "没有",
          target: "yeji",
        },
      ],
    });

    expect(response.status).toBe(200);
    const data = (await response.json()) as {
      review: { reviewDate: string } | null;
      deleted?: boolean;
    };
    expect(data.deleted).toBeUndefined();
    expect(data.review?.reviewDate).toBe("2026-12-17");
  });
});
