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
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/api-helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-helpers")>();
  return {
    ...actual,
    requireApiSession: async () => null,
  };
});

import { GET as exportRoute } from "@/app/api/export/route";
import * as queries from "@/lib/db/queries";
import { emptyDraft } from "@/lib/types";
import { createEmptyWeeklyReportContent } from "@/lib/weekly-report";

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
  await db.delete(schema.weeklyReports);
  await db.delete(schema.reviews);
  await db.delete(schema.memories);
  await db.delete(schema.students);
  await db.delete(schema.settings);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function seedAll() {
  const student = await queries.createStudent({
    name: "林小满",
    grade: "高一",
    subjects: "数学",
    status: "在读",
    note: null,
    renewalStatus: null,
    renewalPlan: null,
  });

  await queries.createMemory({
    scope: "student",
    studentId: student.id,
    studentName: student.name,
    category: "学习习惯",
    content: "错题需要及时复盘。",
    importance: 2,
  });

  await queries.saveReview({
    date: "2026-11-24",
    rawInput: "林小满完成作业",
    draft: emptyDraft(),
    finalText: "林小满：完成今日作业。",
    style: "concise",
    conversation: [],
    round: 0,
  });

  const weeklyContent = createEmptyWeeklyReportContent("高一：1人\n合计：1人");
  weeklyContent.summary.weixin = "林小满妈妈：沟通本周学习情况。";

  await queries.saveWeeklyReport({
    weekStart: "2026-11-23",
    weekEnd: "2026-11-29",
    content: weeklyContent,
    status: "finalized",
    sourceReviewCount: 1,
    generatedAt: new Date("2026-11-29T10:00:00.000Z"),
  });
}

describe("GET /api/export", () => {
  it("JSON 导出包含 version、counts、truncated 和 weeklyReports", async () => {
    await seedAll();

    const response = await exportRoute(
      new Request("http://localhost/api/export?format=json"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Export-Truncated")).toBeNull();

    const payload = (await response.json()) as {
      version: number;
      exportedAt: string;
      truncated: boolean;
      counts: {
        students: { total: number; exported: number };
        memories: { total: number; exported: number };
        reviews: { total: number; exported: number };
        weeklyReports: { total: number; exported: number };
      };
      settings: unknown;
      students: unknown[];
      memories: unknown[];
      reviews: unknown[];
      weeklyReports: Array<{ weekStart: string; status: string }>;
    };

    expect(payload.version).toBe(1);
    expect(payload.exportedAt).toBeTruthy();
    expect(payload.truncated).toBe(false);
    expect(payload.counts).toEqual({
      students: { total: 1, exported: 1 },
      memories: { total: 1, exported: 1 },
      reviews: { total: 1, exported: 1 },
      weeklyReports: { total: 1, exported: 1 },
    });
    expect(payload.students).toHaveLength(1);
    expect(payload.memories).toHaveLength(1);
    expect(payload.reviews).toHaveLength(1);
    expect(payload.weeklyReports).toHaveLength(1);
    expect(payload.weeklyReports[0].weekStart).toBe("2026-11-23");
    expect(payload.weeklyReports[0].status).toBe("finalized");
  });

  it("Markdown 导出包含周报和统计", async () => {
    await seedAll();

    const response = await exportRoute(
      new Request("http://localhost/api/export?format=md"),
    );

    expect(response.status).toBe(200);
    const markdown = await response.text();
    expect(markdown).toContain("## 工作周报");
    expect(markdown).toContain("2026年11月23日 至 2026年11月29日（已定稿）");
    expect(markdown).toContain("林小满妈妈：沟通本周学习情况。");
    expect(markdown).toContain(
      "导出统计：学生 1 位 · 记忆 1 条 · 复盘 1 篇 · 周报 1 份",
    );
  });

  it("memories 超过单次导出上限时设置 X-Export-Truncated 头与 truncated 标记", async () => {
    await seedAll();
    vi.spyOn(queries, "countMemories").mockResolvedValue(1500);

    const response = await exportRoute(
      new Request("http://localhost/api/export?format=json"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Export-Truncated")).toBe("true");

    const payload = (await response.json()) as {
      truncated: boolean;
      counts: {
        memories: { total: number; exported: number };
      };
    };
    expect(payload.truncated).toBe(true);
    expect(payload.counts.memories).toEqual({ total: 1500, exported: 1 });
  });
});
