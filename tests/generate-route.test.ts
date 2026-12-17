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

// 路由测试只关心生成和落库，鉴权统一放行
vi.mock("@/lib/api-helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-helpers")>();
  return {
    ...actual,
    requireApiSession: async () => null,
  };
});

// 避免测试真的调用 DeepSeek，只验证路由组装、草稿合并和落库
vi.mock("@/lib/ai/deepseek", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/deepseek")>();
  return {
    ...actual,
    generateDraftWithUsage: vi.fn(),
  };
});

import { generateDraftWithUsage } from "@/lib/ai/deepseek";
import { POST as generateRoute } from "@/app/api/generate/route";
import { getReviewByDate } from "@/lib/db/queries";
import { computeInputSignature } from "@/lib/draft";
import { emptyDraft, type ReviewDraft } from "@/lib/types";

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
  await db.delete(schema.usageEvents);
  await db.delete(schema.reviews);
  await db.delete(schema.memories);
  await db.delete(schema.students);

  vi.mocked(generateDraftWithUsage).mockReset();
  vi.stubEnv("REVIEW_DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("REVIEW_TOOLS_MODE", "off");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function jsonRequest(body: unknown, ip: string): Request {
  return new Request("http://localhost/api/generate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-real-ip": ip,
    },
    body: JSON.stringify(body),
  });
}

function draftWith(sectionText: string): ReviewDraft {
  return {
    ...emptyDraft(),
    sections: {
      ...emptyDraft().sections,
      xueqing: [sectionText],
    },
  };
}

function mockGeneratedDraft(draft: ReviewDraft): void {
  vi.mocked(generateDraftWithUsage).mockResolvedValue({
    draft,
    usage: {
      promptTokens: 10,
      completionTokens: 20,
      retried: false,
    },
    toolCallNames: [],
    toolRounds: 1,
    degraded: false,
    memories: [],
  });
}

describe("POST /api/generate", () => {
  it("生成成功后直接落库并返回 savedAt，且不透传 signal", async () => {
    mockGeneratedDraft(draftWith("完成家长沟通并记录反馈。"));

    const response = await generateRoute(
      jsonRequest(
        {
          date: "2026-11-15",
          rawInput: "今天完成了家长沟通，记录了反馈。",
          style: "concise",
          answers: [],
          mode: "final",
          round: 3,
        },
        "10.0.2.1",
      ),
    );

    expect(response.status).toBe(200);

    const data = (await response.json()) as {
      draft: ReviewDraft;
      savedAt: string | null;
    };
    const saved = await getReviewByDate("2026-11-15");

    expect(saved).not.toBeNull();
    expect(saved?.draft.sections.xueqing).toEqual([
      "完成家长沟通并记录反馈。",
    ]);
    expect(saved?.draft.sourceInputSignature).toBe(
      computeInputSignature("今天完成了家长沟通，记录了反馈。"),
    );
    expect(saved?.draft.isFallback).toBe(false);
    expect(data.draft.sourceInputSignature).toBe(
      saved?.draft.sourceInputSignature,
    );
    expect(data.draft.isFallback).toBe(false);
    expect(saved?.finalText).toContain("完成家长沟通并记录反馈。");
    expect(data.savedAt).toBe(saved?.updatedAt);

    const options = vi.mocked(generateDraftWithUsage).mock.calls[0][1];
    expect(options?.signal).toBeUndefined();
  });

  it("追问模式落库时保留当前正文", async () => {
    mockGeneratedDraft({
      ...emptyDraft(),
      questions: [
        {
          id: "q1",
          text: "今天和家长沟通了什么？",
          options: [],
          multiple: false,
          target: "xueqing",
        },
      ],
    });

    const response = await generateRoute(
      jsonRequest(
        {
          date: "2026-11-16",
          rawInput: "今天继续跟进家长反馈。",
          style: "concise",
          answers: [],
          mode: "questions",
          round: 0,
          currentDraft: draftWith("已有的学情正文。"),
        },
        "10.0.2.2",
      ),
    );

    expect(response.status).toBe(200);

    const saved = await getReviewByDate("2026-11-16");
    expect(saved?.draft.sections.xueqing).toEqual(["已有的学情正文。"]);
    expect(saved?.draft.questions).toHaveLength(1);
    expect(saved?.finalText).toBe("");
  });

  it("AI 未配置的兜底结果不写库", async () => {
    vi.stubEnv("REVIEW_DEEPSEEK_API_KEY", "");

    const response = await generateRoute(
      jsonRequest(
        {
          date: "2026-11-17",
          rawInput: "今天整理了资料。",
          style: "concise",
          answers: [],
          mode: "final",
          round: 3,
        },
        "10.0.2.3",
      ),
    );

    expect(response.status).toBe(200);
    const data = (await response.json()) as {
      draft: ReviewDraft;
      fallback: boolean;
      savedAt?: string | null;
    };
    expect(data.fallback).toBe(true);
    expect(data.draft.isFallback).toBe(true);
    expect(data.draft.sourceInputSignature).toBe(
      computeInputSignature("今天整理了资料。"),
    );
    expect(data.savedAt ?? null).toBeNull();
    expect(await getReviewByDate("2026-11-17")).toBeNull();
  });

  it("restyle 模式保留原有的 sourceInputSignature 与 isFallback", async () => {
    mockGeneratedDraft(draftWith("完成家长沟通并记录反馈（详细版）。"));
    const originSig = computeInputSignature("原始流水账");

    const response = await generateRoute(
      jsonRequest(
        {
          date: "2026-11-18",
          rawInput: "后来改过的流水账",
          style: "detailed",
          answers: [],
          mode: "restyle",
          round: 0,
          currentDraft: {
            ...draftWith("完成家长沟通。"),
            sourceInputSignature: originSig,
            isFallback: false,
          },
        },
        "10.0.2.4",
      ),
    );

    expect(response.status).toBe(200);
    const data = (await response.json()) as { draft: ReviewDraft };
    expect(data.draft.sourceInputSignature).toBe(originSig);
    expect(data.draft.isFallback).toBe(false);
  });
});
