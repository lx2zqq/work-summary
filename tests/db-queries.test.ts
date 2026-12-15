import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";
import {
  archiveMemory,
  createMemory,
  createStudent,
  findMemories,
  findStudents,
  getStudentCardStats,
  getStudentDetail,
  keepMemory,
  listMemories,
  listPendingArchiveMemories,
  listReviews,
  listStudents,
  listUpcomingFollowUpMemories,
  mutateCustomPhrases,
  resetMemoryLifecycleThrottle,
  restoreMemory,
  saveExtractedMemories,
  saveReview,
  syncMemoryLifecycle,
  syncMemoryLifecycleIfStale,
  updateMemory,
  updateStudent,
} from "@/lib/db/queries";
import { emptyDraft } from "@/lib/types";

// queries.ts 依赖 server-only 标记包，测试环境用空模块替代
vi.mock("server-only", () => ({}));

let pglite: PGlite;
let db: PgliteDatabase<typeof schema>;

beforeAll(async () => {
  pglite = new PGlite();
  db = drizzle(pglite, { schema });
  await migrate(db, {
    migrationsFolder: path.join(process.cwd(), "drizzle"),
  });

  // 复用 getDb 的全局缓存，让 queries.ts 直接使用内存库
  (globalThis as unknown as { __reviewDb?: typeof db }).__reviewDb = db;
});

afterAll(async () => {
  delete (globalThis as unknown as { __reviewDb?: typeof db }).__reviewDb;
  await pglite.close();
});

beforeEach(async () => {
  await db.delete(schema.memories);
  await db.delete(schema.students);
  await db.delete(schema.reviews);
});

describe("学生续费计划", () => {
  it("创建时写入续费意向和计划，列表与工具查询都能读到", async () => {
    const created = await createStudent({
      name: "林小满",
      grade: "高一",
      subjects: "数学",
      status: "在读",
      note: "家长私下提到关注排课",
      renewalStatus: "有意向",
      renewalPlan: "寒假继续数学，本周确认周四晚时段后谈续费。",
    });

    expect(created.renewalStatus).toBe("有意向");
    expect(created.renewalPlan).toBe(
      "寒假继续数学，本周确认周四晚时段后谈续费。",
    );

    const [listed] = await listStudents();
    expect(listed).toMatchObject({
      id: created.id,
      renewalStatus: "有意向",
      renewalPlan: "寒假继续数学，本周确认周四晚时段后谈续费。",
      note: "家长私下提到关注排课",
    });

    const [found] = await findStudents({ query: "林小满" });
    expect(found).toMatchObject({
      id: created.id,
      renewalStatus: "有意向",
      renewalPlan: "寒假继续数学，本周确认周四晚时段后谈续费。",
    });
  });

  it("更新时修改续费计划，显式传 null 可以清空", async () => {
    const created = await createStudent({
      name: "陈一鸣",
      grade: "初三",
      subjects: "数学",
      status: "在读",
      note: null,
      renewalStatus: "观望",
      renewalPlan: "月底再和家长沟通是否续报物理。",
    });

    const updated = await updateStudent(created.id, {
      name: created.name,
      grade: created.grade,
      subjects: created.subjects,
      status: created.status,
      note: created.note,
      renewalStatus: "已续费",
      renewalPlan: "已续数学寒假班，物理继续观望。",
    });

    expect(updated?.renewalStatus).toBe("已续费");
    expect(updated?.renewalPlan).toBe("已续数学寒假班，物理继续观望。");

    const cleared = await updateStudent(created.id, {
      name: created.name,
      grade: created.grade,
      subjects: created.subjects,
      status: created.status,
      note: created.note,
      renewalStatus: null,
      renewalPlan: null,
    });

    expect(cleared?.renewalStatus).toBeNull();
    expect(cleared?.renewalPlan).toBeNull();

    const [listed] = await listStudents();
    expect(listed.renewalStatus).toBeNull();
    expect(listed.renewalPlan).toBeNull();
  });
});

describe("updateStudent", () => {
  it("学生改名后同步关联记忆的 studentName", async () => {
    const target = await createStudent({
      name: "林小满",
      grade: "高一",
      subjects: "数学",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });
    const other = await createStudent({
      name: "陈一鸣",
      grade: "高二",
      subjects: "英语",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });

    const linked = await createMemory({
      scope: "student",
      studentId: target.id,
      studentName: "林小满",
      category: "家长沟通",
      content: "林小满妈妈偏好微信沟通。",
      importance: 2,
    });
    const otherLinked = await createMemory({
      scope: "student",
      studentId: other.id,
      studentName: "陈一鸣",
      category: "学习习惯",
      content: "陈一鸣需要每周检查一次错题。",
      importance: 2,
    });
    const general = await createMemory({
      scope: "general",
      studentId: null,
      studentName: null,
      category: "工作流程",
      content: "每周五汇总本周课时。",
      importance: 1,
    });

    const updated = await updateStudent(target.id, {
      name: "林小满（小满）",
      grade: "高一",
      subjects: "数学",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });

    expect(updated?.name).toBe("林小满（小满）");

    const memories = await listMemories(20);
    const byId = new Map(memories.map((memory) => [memory.id, memory]));

    expect(byId.get(linked.id)?.studentName).toBe("林小满（小满）");
    expect(byId.get(otherLinked.id)?.studentName).toBe("陈一鸣");
    expect(byId.get(general.id)?.studentName).toBeNull();
  });
});

describe("listReviews", () => {
  it("按 beforeDate 游标向前翻页", async () => {
    const dates = [
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ];

    for (const date of dates) {
      await saveReview({
        date,
        rawInput: "测试",
        draft: emptyDraft(),
        finalText: "",
        style: "concise",
        conversation: [],
        round: 0,
      });
    }

    const first = await listReviews(2);
    expect(first.map((item) => item.reviewDate)).toEqual([
      "2026-11-04",
      "2026-11-03",
    ]);

    const next = await listReviews(2, first[1]?.reviewDate);
    expect(next.map((item) => item.reviewDate)).toEqual([
      "2026-11-02",
      "2026-11-01",
    ]);

    expect(await listReviews(2, "2026-11-01")).toEqual([]);
  });
});

describe("getStudentCardStats", () => {
  it("按 studentId 和姓名兜底统计 active 记忆，并取最新复盘日期", async () => {
    const student = await createStudent({
      name: "林小满",
      grade: "初一",
      subjects: "数学",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });
    const other = await createStudent({
      name: "陈一鸣",
      grade: "初二",
      subjects: "英语",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });

    await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: "林小满",
      category: "学习习惯",
      content: "按 studentId 命中。",
      importance: 2,
    });
    await createMemory({
      scope: "student",
      studentId: null,
      studentName: "林小满",
      category: "家长沟通",
      content: "旧数据没有 studentId，按姓名命中。",
      importance: 2,
    });
    await createMemory({
      scope: "student",
      studentId: other.id,
      studentName: "陈一鸣",
      category: "学习习惯",
      content: "属于陈一鸣。",
      importance: 2,
    });
    const archived = await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: "林小满",
      category: "其他",
      content: "已归档，不计入。",
      importance: 2,
    });
    await archiveMemory(archived.id);

    // 故意乱序写入，验证按 reviewDate 倒序取最新
    for (const [date, finalText] of [
      ["2026-11-01", "林小满的作业完成了。"],
      ["2026-11-03", "和林小满妈妈沟通了续费。"],
      ["2026-11-02", "陈一鸣今天请假。"],
    ] as const) {
      await saveReview({
        date,
        rawInput: "测试",
        draft: emptyDraft(),
        finalText,
        style: "concise",
        conversation: [],
        round: 0,
      });
    }

    const stats = await getStudentCardStats([student, other]);

    expect(stats[student.id]).toEqual({
      memoryCount: 2,
      lastReviewDate: "2026-11-03",
    });
    expect(stats[other.id]).toEqual({
      memoryCount: 1,
      lastReviewDate: "2026-11-02",
    });
  });

  it("空名单直接返回空对象", async () => {
    expect(await getStudentCardStats([])).toEqual({});
  });
});

describe("getStudentDetail", () => {
  it("返回该学生的 active 记忆和相关复盘", async () => {
    const student = await createStudent({
      name: "林小满",
      grade: "初一",
      subjects: "数学",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });
    const other = await createStudent({
      name: "陈一鸣",
      grade: "初二",
      subjects: "英语",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });

    const low = await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: "林小满",
      category: "学习习惯",
      content: "重要度较低。",
      importance: 1,
    });
    const high = await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: "林小满",
      category: "家长沟通",
      content: "重要度最高。",
      importance: 3,
    });
    const fallback = await createMemory({
      scope: "student",
      studentId: null,
      studentName: "林小满",
      category: "其他",
      content: "没有 studentId，按姓名兜底。",
      importance: 2,
    });
    await createMemory({
      scope: "student",
      studentId: other.id,
      studentName: "陈一鸣",
      category: "学习习惯",
      content: "属于陈一鸣。",
      importance: 3,
    });
    const archived = await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: "林小满",
      category: "其他",
      content: "已归档，不返回。",
      importance: 3,
    });
    await archiveMemory(archived.id);

    await saveReview({
      date: "2026-11-01",
      rawInput: "测试",
      draft: emptyDraft(),
      finalText: "林小满今天的作业完成得不错。",
      style: "concise",
      conversation: [],
      round: 0,
    });
    await saveReview({
      date: "2026-11-02",
      rawInput: "测试",
      draft: emptyDraft(),
      finalText: "今天没有提到学生。",
      style: "concise",
      conversation: [],
      round: 0,
    });

    const detail = await getStudentDetail(student.id);

    expect(detail?.memories.map((memory) => memory.id)).toEqual([
      high.id,
      fallback.id,
      low.id,
    ]);
    expect(detail?.reviews.map((review) => review.reviewDate)).toEqual([
      "2026-11-01",
    ]);
    expect(detail?.reviewCount).toBe(1);
  });

  it("学生不存在时返回 null", async () => {
    expect(
      await getStudentDetail("00000000-0000-4000-8000-000000000000"),
    ).toBeNull();
  });

  it("相关复盘最多返回最近 10 篇", async () => {
    const student = await createStudent({
      name: "林小满",
      grade: "初一",
      subjects: "数学",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });

    for (let day = 1; day <= 12; day += 1) {
      await saveReview({
        date: `2026-11-${String(day).padStart(2, "0")}`,
        rawInput: "测试",
        draft: emptyDraft(),
        finalText: `林小满第 ${day} 天的复盘。`,
        style: "concise",
        conversation: [],
        round: 0,
      });
    }
    // 空正文即使命中姓名也不应占掉 LIMIT 名额或计入总数
    await saveReview({
      date: "2026-11-13",
      rawInput: "测试",
      draft: emptyDraft(),
      finalText: "   ",
      style: "concise",
      conversation: [],
      round: 0,
    });

    const detail = await getStudentDetail(student.id);

    expect(detail?.reviews).toHaveLength(10);
    expect(detail?.reviews[0]?.reviewDate).toBe("2026-11-12");
    expect(detail?.reviews[9]?.reviewDate).toBe("2026-11-03");
    expect(detail?.reviewCount).toBe(12);
  });
});

describe("updateMemory", () => {
  it("不传 status 时保留原有状态", async () => {
    const memory = await createMemory({
      scope: "general",
      studentId: null,
      studentName: null,
      category: "工作流程",
      content: "每周五汇总本周课时。",
      importance: 2,
    });

    await db
      .update(schema.memories)
      .set({ status: "archived" })
      .where(eq(schema.memories.id, memory.id));

    const updated = await updateMemory(memory.id, {
      scope: "general",
      studentId: null,
      studentName: null,
      category: "工作流程",
      content: "每周五汇总本周课时和作业。",
      importance: 2,
    });

    expect(updated?.status).toBe("archived");
    expect(updated?.content).toBe("每周五汇总本周课时和作业。");
  });
});

describe("saveExtractedMemories", () => {
  it("事务内写入记忆并跳过重复项", async () => {
    const result = await saveExtractedMemories({
      date: "2026-11-26",
      students: [],
      items: [
        {
          scope: "general",
          studentName: null,
          category: "工作流程",
          content: "每周五汇总本周课时。",
          importance: 2,
        },
        {
          scope: "general",
          studentName: null,
          category: "工作流程",
          content: "每周五汇总本周课时。",
          importance: 2,
        },
      ],
    });

    expect(result.created).toBe(1);
    expect(result.updated).toBe(0);
    expect(result.savedMemories).toHaveLength(1);
    expect(result.savedMemories[0]).toMatchObject({
      studentName: null,
      category: "工作流程",
      content: "每周五汇总本周课时。",
      importance: 2,
      action: "created",
    });
    expect(await listMemories(20)).toHaveLength(1);
  });

  it("跨分类高相似度时合并更新，不拆成两条", async () => {
    const student = await createStudent({
      name: "陈一鸣",
      grade: "初二",
      subjects: "数学",
      status: "在读",
      note: null,
      renewalStatus: null,
      renewalPlan: null,
    });
    const existing = await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: student.name,
      category: "课时排课",
      content: "陈一鸣的数学试听课安排在周六上午。",
      importance: 2,
    });

    const result = await saveExtractedMemories({
      date: "2026-11-28",
      students: [student],
      items: [
        {
          scope: "student",
          studentName: "陈一鸣",
          category: "报名续费",
          content: "陈一鸣的数学试听课安排在周六上午，家长还在考虑报名。",
          importance: 3,
        },
      ],
    });

    expect(result.created).toBe(0);
    expect(result.updated).toBe(1);
    expect(result.savedMemories).toEqual([
      {
        id: existing.id,
        studentName: "陈一鸣",
        category: "报名续费",
        content: "陈一鸣的数学试听课安排在周六上午，家长还在考虑报名。",
        importance: 3,
        action: "updated",
      },
    ]);

    const memories = await listMemories(20);
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({
      id: existing.id,
      category: "报名续费",
      lifecycle: "permanent",
    });
  });

  it("更新已有记忆时返回 updated 明细", async () => {
    const memory = await createMemory({
      scope: "general",
      studentId: null,
      studentName: null,
      category: "工作流程",
      content: "每周五汇总本周课时。",
      importance: 2,
    });

    const result = await saveExtractedMemories({
      date: "2026-11-27",
      students: [],
      items: [
        {
          id: memory.id,
          scope: "general",
          studentName: null,
          category: "工作流程",
          content: "每周五汇总本周课时和作业。",
          importance: 3,
        },
      ],
    });

    expect(result.created).toBe(0);
    expect(result.updated).toBe(1);
    expect(result.savedMemories).toEqual([
      {
        id: memory.id,
        studentName: null,
        category: "工作流程",
        content: "每周五汇总本周课时和作业。",
        importance: 3,
        action: "updated",
      },
    ]);
  });
});

describe("mutateCustomPhrases", () => {
  it("在事务内读取并写回自定义话术", async () => {
    await db.delete(schema.settings);

    const result = await mutateCustomPhrases((current) => ({
      next: [
        ...current,
        {
          id: "phrase-test",
          theme: "general",
          content: "每天下班前把作业情况发到家长群。",
          createdAt: new Date().toISOString(),
        },
      ],
    }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.phrases.map((item) => item.id)).toEqual(["phrase-test"]);
    }
  });
});

describe("记忆生命周期", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const baseInput = {
    scope: "general" as const,
    studentId: null,
    studentName: null,
    category: "工作流程" as const,
    content: "本周五前提交续费名单。",
    importance: 2,
  };

  it("阶段性记忆过期后进入待归档，宽限期结束自动归档", async () => {
    const now = new Date("2026-11-27T10:00:00.000Z");
    const expired = await createMemory({
      ...baseInput,
      lifecycle: "ephemeral",
      expiresAt: new Date("2026-11-27T09:00:00.000Z").toISOString(),
    });
    const fresh = await createMemory({
      ...baseInput,
      content: "下周一开始新的排课周期。",
      lifecycle: "ephemeral",
      expiresAt: new Date("2026-11-30T09:00:00.000Z").toISOString(),
    });

    const first = await syncMemoryLifecycle(now);
    expect(first.pending).toBe(1);
    expect(first.archived).toBe(0);

    let listed = await listMemories(20);
    const pending = listed.find((item) => item.id === expired.id);
    const stillActive = listed.find((item) => item.id === fresh.id);

    expect(pending?.status).toBe("pending_archive");
    expect(pending?.archiveReason).toBe("已过建议时效");
    expect(pending?.archiveAfter).toBe(
      new Date(now.getTime() + 5 * DAY_MS).toISOString(),
    );
    expect(stillActive?.status).toBe("active");

    const later = new Date(now.getTime() + 6 * DAY_MS);
    const second = await syncMemoryLifecycle(later);
    expect(second.archived).toBe(1);

    listed = await listMemories(20);
    expect(listed.find((item) => item.id === expired.id)?.status).toBe(
      "archived",
    );
    expect(listed.find((item) => item.id === fresh.id)?.status).toBe(
      "pending_archive",
    );
  });

  it("keepMemory 支持转为长期或顺延 7 天", async () => {
    const now = new Date("2026-11-27T10:00:00.000Z");
    const first = await createMemory({
      ...baseInput,
      lifecycle: "ephemeral",
      expiresAt: new Date("2026-11-27T09:00:00.000Z").toISOString(),
    });
    const second = await createMemory({
      ...baseInput,
      content: "下周补课安排。",
      lifecycle: "ephemeral",
      expiresAt: new Date("2026-11-27T09:00:00.000Z").toISOString(),
    });

    await syncMemoryLifecycle(now);

    const kept = await keepMemory(first.id, "permanent");
    expect(kept?.status).toBe("active");
    expect(kept?.lifecycle).toBe("permanent");
    expect(kept?.expiresAt).toBeNull();
    expect(kept?.archiveAfter).toBeNull();
    expect(kept?.archiveReason).toBeNull();

    const extended = await keepMemory(second.id, "extend_7d");
    expect(extended?.status).toBe("active");
    expect(extended?.lifecycle).toBe("ephemeral");
    expect(extended?.expiresAt).not.toBeNull();
    expect(new Date(extended?.expiresAt ?? 0).getTime()).toBeGreaterThan(
      Date.now() + 6 * DAY_MS,
    );
  });

  it("archiveMemory 立即归档，restoreMemory 恢复为长期", async () => {
    const memory = await createMemory(baseInput);

    const archived = await archiveMemory(memory.id);
    expect(archived?.status).toBe("archived");
    expect(archived?.archiveReason).toBe("手动归档");

    const restored = await restoreMemory(memory.id);
    expect(restored?.status).toBe("active");
    expect(restored?.lifecycle).toBe("permanent");
    expect(restored?.expiresAt).toBeNull();
    expect(restored?.archiveReason).toBeNull();
  });

  it("findMemories 过滤已归档和已过期记忆", async () => {
    const active = await createMemory(baseInput);
    const archived = await createMemory({
      ...baseInput,
      content: "已归档记忆。",
    });
    const expired = await createMemory({
      ...baseInput,
      content: "已过期记忆。",
      lifecycle: "ephemeral",
      expiresAt: new Date(Date.now() - DAY_MS).toISOString(),
    });

    await archiveMemory(archived.id);

    const ids = (await findMemories({ limit: 20 })).map((item) => item.id);
    expect(ids).toContain(active.id);
    expect(ids).not.toContain(archived.id);
    expect(ids).not.toContain(expired.id);
  });

  it("提取阶段性记忆时写入过期时间", async () => {
    const before = Date.now();
    const result = await saveExtractedMemories({
      date: "2026-11-27",
      students: [],
      items: [
        {
          scope: "general",
          studentName: null,
          category: "工作流程",
          content: "本周五前提交续费名单。",
          importance: 2,
          lifecycle: "ephemeral",
          ttlDays: 3,
        },
      ],
    });

    expect(result.created).toBe(1);

    const [memory] = await listMemories(20);
    expect(memory.lifecycle).toBe("ephemeral");
    expect(memory.expiresAt).not.toBeNull();

    const expiresAt = new Date(memory.expiresAt ?? 0).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 3 * DAY_MS - 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 3 * DAY_MS + 1000);
  });

  it("提取更新为长期时清空过期时间与归档字段", async () => {
    const memory = await createMemory({
      ...baseInput,
      lifecycle: "ephemeral",
      expiresAt: new Date(Date.now() + 3 * DAY_MS).toISOString(),
    });

    await db
      .update(schema.memories)
      .set({
        archiveAfter: new Date(Date.now() + DAY_MS),
        archiveReason: "旧原因",
      })
      .where(eq(schema.memories.id, memory.id));

    await saveExtractedMemories({
      date: "2026-11-27",
      students: [],
      items: [
        {
          id: memory.id,
          scope: "general",
          studentName: null,
          category: "工作流程",
          content: "改成长期规范。",
          importance: 3,
          lifecycle: "permanent",
        },
      ],
    });

    const [updated] = await listMemories(20);
    expect(updated.lifecycle).toBe("permanent");
    expect(updated.expiresAt).toBeNull();
    expect(updated.archiveAfter).toBeNull();
    expect(updated.archiveReason).toBeNull();
  });

  it("listPendingArchiveMemories 只返回待归档记忆", async () => {
    const now = new Date("2026-11-27T10:00:00.000Z");
    const expired = await createMemory({
      ...baseInput,
      lifecycle: "ephemeral",
      expiresAt: new Date("2026-11-27T09:00:00.000Z").toISOString(),
    });
    await createMemory({
      ...baseInput,
      content: "长期记忆。",
    });

    await syncMemoryLifecycle(now);

    const pending = await listPendingArchiveMemories(20);
    expect(pending.map((item) => item.id)).toEqual([expired.id]);
  });
});

describe("syncMemoryLifecycleIfStale", () => {
  const now = new Date("2026-11-27T10:00:00.000Z");
  const baseInput = {
    scope: "general" as const,
    studentId: null,
    studentName: null,
    category: "工作流程" as const,
    content: "本周五前提交续费名单。",
    importance: 2,
  };

  beforeEach(() => {
    resetMemoryLifecycleThrottle();
  });

  it("TTL 内跳过查库，reset 后重新执行", async () => {
    const expired = await createMemory({
      ...baseInput,
      lifecycle: "ephemeral",
      expiresAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    });

    expect(await syncMemoryLifecycleIfStale(now)).toEqual({
      pending: 1,
      archived: 0,
    });

    const another = await createMemory({
      ...baseInput,
      content: "另一条到期记忆。",
      lifecycle: "ephemeral",
      expiresAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    });

    // TTL 内直接返回空结果，新过期记忆仍是 active
    expect(await syncMemoryLifecycleIfStale(now)).toEqual({
      pending: 0,
      archived: 0,
    });

    let listed = await listMemories(20);
    let byId = new Map(listed.map((memory) => [memory.id, memory]));
    expect(byId.get(expired.id)?.status).toBe("pending_archive");
    expect(byId.get(another.id)?.status).toBe("active");

    resetMemoryLifecycleThrottle();

    expect(await syncMemoryLifecycleIfStale(now)).toEqual({
      pending: 1,
      archived: 0,
    });

    listed = await listMemories(20);
    byId = new Map(listed.map((memory) => [memory.id, memory]));
    expect(byId.get(another.id)?.status).toBe("pending_archive");
  });

  it("并发调用复用同一个 in-flight Promise", async () => {
    await createMemory({
      ...baseInput,
      lifecycle: "ephemeral",
      expiresAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    });

    const [first, second] = await Promise.all([
      syncMemoryLifecycleIfStale(now),
      syncMemoryLifecycleIfStale(now),
    ]);

    // 共用一个 Promise，解析结果是同一个对象
    expect(first).toBe(second);
    expect(first).toEqual({ pending: 1, archived: 0 });
  });
});

describe("listUpcomingFollowUpMemories", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const baseInput = {
    scope: "general" as const,
    studentId: null,
    studentName: null,
    category: "工作流程" as const,
    content: "跟进阶段性事项。",
    importance: 2,
  };

  it("只返回活跃、未过期的阶段性记忆，按到期时间和重要度排序", async () => {
    const now = Date.now();
    const soon = new Date(now + DAY_MS).toISOString();
    const later = new Date(now + 3 * DAY_MS).toISOString();

    const laterImportant = await createMemory({
      ...baseInput,
      content: "三天后到期，很重要。",
      importance: 3,
      lifecycle: "ephemeral",
      expiresAt: later,
    });
    const soonLow = await createMemory({
      ...baseInput,
      content: "明天到期，重要度一般。",
      importance: 1,
      lifecycle: "ephemeral",
      expiresAt: soon,
    });
    const soonHigh = await createMemory({
      ...baseInput,
      content: "明天到期，很重要。",
      importance: 3,
      lifecycle: "ephemeral",
      expiresAt: soon,
    });

    await createMemory({
      ...baseInput,
      content: "长期记忆不参与。",
    });
    await createMemory({
      ...baseInput,
      content: "已过期的阶段性记忆不参与。",
      lifecycle: "ephemeral",
      expiresAt: new Date(now - DAY_MS).toISOString(),
    });
    const archived = await createMemory({
      ...baseInput,
      content: "已归档的阶段性记忆不参与。",
      lifecycle: "ephemeral",
      expiresAt: later,
    });
    await archiveMemory(archived.id);
    const pending = await createMemory({
      ...baseInput,
      content: "待归档的阶段性记忆不参与。",
      lifecycle: "ephemeral",
      expiresAt: later,
    });
    await db
      .update(schema.memories)
      .set({ status: "pending_archive" })
      .where(eq(schema.memories.id, pending.id));

    const result = await listUpcomingFollowUpMemories(10);
    expect(result.map((item) => item.id)).toEqual([
      soonHigh.id,
      soonLow.id,
      laterImportant.id,
    ]);

    const limited = await listUpcomingFollowUpMemories(2);
    expect(limited.map((item) => item.id)).toEqual([
      soonHigh.id,
      soonLow.id,
    ]);
  });

  it("续费类提醒和紧急提醒都不特殊置顶，统一按到期时间升序、重要度降序", async () => {
    const now = Date.now();
    const normal = await createMemory({
      ...baseInput,
      content: "五天后到期的普通提醒。",
      lifecycle: "ephemeral",
      expiresAt: new Date(now + 5 * DAY_MS).toISOString(),
    });
    const manualRenewal = await createMemory({
      ...baseInput,
      scope: "student",
      studentId: null,
      studentName: "林小满",
      category: "报名续费",
      content: "手动添加的续费提醒。",
      lifecycle: "ephemeral",
      expiresAt: new Date(now + 14 * DAY_MS).toISOString(),
    });
    const urgent = await createMemory({
      ...baseInput,
      content: "明天到期的紧急提醒。",
      lifecycle: "ephemeral",
      expiresAt: new Date(now + DAY_MS).toISOString(),
    });

    const result = await listUpcomingFollowUpMemories(20);
    expect(result.map((item) => item.id)).toEqual([
      urgent.id,
      normal.id,
      manualRenewal.id,
    ]);
  });
});
