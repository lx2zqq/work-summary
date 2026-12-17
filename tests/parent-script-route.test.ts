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

// 路由测试只关心业务分支，鉴权统一放行
vi.mock("@/lib/api-helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-helpers")>();
  return {
    ...actual,
    requireApiSession: async () => null,
  };
});

vi.mock("@/lib/ai/parent-script", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/ai/parent-script")>();
  return {
    ...actual,
    generateParentScript: vi.fn(),
  };
});

import { POST } from "@/app/api/students/[id]/parent-script/route";
import { AiError } from "@/lib/ai/errors";
import { generateParentScript } from "@/lib/ai/parent-script";
import {
  archiveMemory,
  createMemory,
  createStudent,
  saveReview,
  updateSettings,
} from "@/lib/db/queries";
import { emptyDraft } from "@/lib/types";

let pglite: PGlite;
let db: PgliteDatabase<typeof schema>;
let ipCounter = 0;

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
  await db.delete(schema.memories);
  await db.delete(schema.students);
  await db.delete(schema.settings);
  vi.mocked(generateParentScript).mockReset();
  vi.mocked(generateParentScript).mockResolvedValue({
    script: "家长您好，孩子最近状态不错。",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function makeRequest(
  id: string,
  body: unknown,
  init: RequestInit = {},
): Request {
  ipCounter += 1;
  return new Request(
    `http://localhost/api/students/${id}/parent-script`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-real-ip": `10.9.0.${ipCounter}`,
      },
      body: JSON.stringify(body),
      ...init,
    },
  );
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

const MISSING_ID = "00000000-0000-4000-8000-000000000000";

async function createTargetStudent() {
  return createStudent({
    name: "林小满",
    grade: "高一",
    subjects: "数学",
    status: "在读",
    note: "家长私下提到家庭变故，请勿外传",
    renewalStatus: "有意向",
    renewalPlan: "计划寒假续费数学，切入点错题提升",
  });
}

describe("POST /api/students/[id]/parent-script", () => {
  it("学生 ID 不合法时返回 400", async () => {
    const response = await POST(
      makeRequest("not-a-uuid", { scenario: "feedback" }),
      params("not-a-uuid"),
    );

    expect(response.status).toBe(400);
    expect(generateParentScript).not.toHaveBeenCalled();
  });

  it("入参不合法时返回 400", async () => {
    const response = await POST(
      makeRequest(MISSING_ID, {
        scenario: "unknown",
        extraNote: "字".repeat(301),
      }),
      params(MISSING_ID),
    );

    expect(response.status).toBe(400);
    expect(generateParentScript).not.toHaveBeenCalled();
  });

  it("补充要点允许到 300 字", async () => {
    const student = await createTargetStudent();
    const note = "字".repeat(300);

    const response = await POST(
      makeRequest(student.id, { scenario: "feedback", extraNote: note }),
      params(student.id),
    );

    expect(response.status).toBe(200);
    const [input] = vi.mocked(generateParentScript).mock.calls[0];
    expect(input.extraNote).toBe(note);
  });

  it("学生不存在时返回 404", async () => {
    const response = await POST(
      makeRequest(MISSING_ID, { scenario: "feedback" }),
      params(MISSING_ID),
    );

    expect(response.status).toBe(404);
    const data = (await response.json()) as { error: string };
    expect(data.error).toContain("没有找到");
    expect(generateParentScript).not.toHaveBeenCalled();
  });

  it("没有记忆、相关复盘和补充要点时返回 400", async () => {
    const student = await createTargetStudent();
    await saveReview({
      date: "2026-12-10",
      rawInput: "测试",
      draft: emptyDraft(),
      finalText: "陈一鸣：完成作业，错题已讲解。",
      style: "concise",
      conversation: [],
      round: 0,
    });

    const response = await POST(
      makeRequest(student.id, { scenario: "feedback" }),
      params(student.id),
    );

    expect(response.status).toBe(400);
    const data = (await response.json()) as { error: string };
    expect(data.error).toBe("暂无近期记录，请先填一句补充要点");
    expect(generateParentScript).not.toHaveBeenCalled();
  });

  it("活跃但已过期的记忆不算可用素材", async () => {
    const student = await createTargetStudent();
    await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: student.name,
      category: "家长沟通",
      content: "已过期的记忆。",
      importance: 2,
      lifecycle: "ephemeral",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });

    const response = await POST(
      makeRequest(student.id, { scenario: "feedback" }),
      params(student.id),
    );

    expect(response.status).toBe(400);
    const data = (await response.json()) as { error: string };
    expect(data.error).toBe("暂无近期记录，请先填一句补充要点");
    expect(generateParentScript).not.toHaveBeenCalled();
  });

  it("只有补充要点也能生成，且默认语气为温和自然", async () => {
    const student = await createTargetStudent();

    const response = await POST(
      makeRequest(student.id, {
        scenario: "referral",
        extraNote: "  这周自习很认真  ",
      }),
      params(student.id),
    );

    expect(response.status).toBe(200);
    const data = (await response.json()) as { script: string };
    expect(data.script).toBe("家长您好，孩子最近状态不错。");

    expect(generateParentScript).toHaveBeenCalledTimes(1);
    const [input, options] = vi.mocked(generateParentScript).mock.calls[0];
    expect(input).toEqual({
      student: {
        name: "林小满",
        grade: "高一",
        subjects: "数学",
        status: "在读",
      },
      memories: [],
      reviewExcerpts: [],
      scenario: "referral",
      tone: "warm",
      extraNote: "这周自习很认真",
      previousScript: undefined,
    });
    expect(options?.signal).toBeInstanceOf(AbortSignal);
  });

  it("未手动传 extraNote 时续费计划不会自动进入生成输入", async () => {
    const student = await createTargetStudent();
    await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: student.name,
      category: "家长沟通",
      content: "妈妈偏好微信沟通。",
      importance: 2,
    });

    const response = await POST(
      makeRequest(student.id, { scenario: "renewal" }),
      params(student.id),
    );

    expect(response.status).toBe(200);
    const [input] = vi.mocked(generateParentScript).mock.calls[0];
    expect(input.extraNote).toBeUndefined();
    const serialized = JSON.stringify(input);
    expect(serialized).not.toContain("计划寒假续费数学");
    expect(serialized).not.toContain("家庭变故");
  });

  it("只传基础信息、活跃记忆和相关复盘片段，不泄露私有字段", async () => {
    const student = await createTargetStudent();

    const activeMemory = await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: student.name,
      category: "家长沟通",
      content: "妈妈偏好微信沟通，比较关注排课时间。",
      importance: 2,
    });
    const archivedMemory = await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: student.name,
      category: "其他",
      content: "已归档的记忆不应传给模型。",
      importance: 3,
    });
    await archiveMemory(archivedMemory.id);

    await saveReview({
      date: "2026-12-10",
      rawInput: "测试",
      draft: emptyDraft(),
      finalText: [
        "🍊【学情跟进】",
        "1️⃣林小满：完成数学作业，错题讲了两道。",
        "2️⃣陈一鸣：请假，改到周六补课。",
        "🍊【家校沟通】",
        "1️⃣林小满妈妈（微信）：同步作业安排。",
      ].join("\n"),
      style: "concise",
      conversation: [],
      round: 0,
    });

    const response = await POST(
      makeRequest(student.id, {
        scenario: "renewal",
        tone: "concise",
        extraNote: "  下个月课时快完了  ",
        previousScript: "  家长您好，上一版的话术。  ",
      }),
      params(student.id),
    );

    expect(response.status).toBe(200);

    const [input] = vi.mocked(generateParentScript).mock.calls[0];
    expect(input.student).toEqual({
      name: "林小满",
      grade: "高一",
      subjects: "数学",
      status: "在读",
    });
    expect(input.memories).toEqual([
      {
        category: activeMemory.category,
        content: activeMemory.content,
        importance: activeMemory.importance,
      },
    ]);
    expect(input.reviewExcerpts).toEqual([
      {
        reviewDate: "2026-12-10",
        text: "1️⃣林小满：完成数学作业，错题讲了两道。",
      },
      {
        reviewDate: "2026-12-10",
        text: "1️⃣林小满妈妈（微信）：同步作业安排。",
      },
    ]);
    expect(input.extraNote).toBe("下个月课时快完了");
    expect(input.previousScript).toBe("家长您好，上一版的话术。");

    const serialized = JSON.stringify(input);
    expect(serialized).not.toContain("家庭变故");
    expect(serialized).not.toContain("计划寒假续费数学");
    expect(serialized).not.toContain("已归档的记忆");
    expect(serialized).not.toContain("陈一鸣");
  });

  it("模型错误统一转换为安全中文文案", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const student = await createTargetStudent();
    await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: student.name,
      category: "家长沟通",
      content: "妈妈偏好微信沟通。",
      importance: 2,
    });

    vi.mocked(generateParentScript).mockRejectedValueOnce(
      new AiError("内部 SDK 细节不应返回", "request"),
    );

    const failed = await POST(
      makeRequest(student.id, { scenario: "feedback" }),
      params(student.id),
    );

    expect(failed.status).toBe(502);
    const failedData = (await failed.json()) as { error: string };
    expect(failedData.error).toBe("生成服务暂时出了点问题，请稍后重试");
    expect(failedData.error).not.toContain("内部 SDK 细节");

    vi.mocked(generateParentScript).mockRejectedValueOnce(
      new Error("socket hang up"),
    );

    const crashed = await POST(
      makeRequest(student.id, { scenario: "feedback" }),
      params(student.id),
    );

    expect(crashed.status).toBe(500);
    const crashedData = (await crashed.json()) as { error: string };
    expect(crashedData.error).toBe("生成失败，请稍后重试");
  });

  it("请求已中止时返回取消文案", async () => {
    const student = await createTargetStudent();
    await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: student.name,
      category: "家长沟通",
      content: "妈妈偏好微信沟通。",
      importance: 2,
    });

    const controller = new AbortController();
    controller.abort();
    vi.mocked(generateParentScript).mockRejectedValueOnce(new Error("aborted"));

    const response = await POST(
      makeRequest(
        student.id,
        { scenario: "feedback" },
        { signal: controller.signal },
      ),
      params(student.id),
    );

    expect(response.status).toBe(499);
    const data = (await response.json()) as { error: string };
    expect(data.error).toBe("生成已取消");
  });

  it("关闭长期记忆开关时不传记忆但保留复盘片段和基础信息，重新开启后恢复", async () => {
    const student = await createTargetStudent();
    await createMemory({
      scope: "student",
      studentId: student.id,
      studentName: student.name,
      category: "家长沟通",
      content: "长期记忆里的敏感沟通偏好。",
      importance: 2,
    });
    await saveReview({
      date: "2026-12-10",
      rawInput: "测试",
      draft: emptyDraft(),
      finalText: "1️⃣林小满：完成数学作业，错题已订正。",
      style: "concise",
      conversation: [],
      round: 0,
    });

    await updateSettings({ enableMemory: false });

    const offResponse = await POST(
      makeRequest(student.id, {
        scenario: "feedback",
        extraNote: "今天课堂很专注",
      }),
      params(student.id),
    );
    expect(offResponse.status).toBe(200);

    const [offInput] = vi.mocked(generateParentScript).mock.calls[0];
    expect(offInput.memories).toEqual([]);
    expect(offInput.reviewExcerpts).toHaveLength(1);
    expect(offInput.student.name).toBe("林小满");
    expect(offInput.extraNote).toBe("今天课堂很专注");
    expect(JSON.stringify(offInput)).not.toContain("长期记忆里的敏感沟通偏好");

    await updateSettings({ enableMemory: true });

    const onResponse = await POST(
      makeRequest(student.id, { scenario: "feedback" }),
      params(student.id),
    );
    expect(onResponse.status).toBe(200);
    const [onInput] = vi.mocked(generateParentScript).mock.calls[1];
    expect(onInput.memories).toHaveLength(1);
    expect(onInput.memories[0].content).toBe("长期记忆里的敏感沟通偏好。");
  });
});
