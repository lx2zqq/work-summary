import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ParentScriptPanel } from "@/components/students/parent-script-panel";
import type {
  ParentScriptCacheEntry,
  ParentScriptCacheRef,
} from "@/lib/parent-script-cache";
import type { Memory, Student } from "@/lib/types";

const STUDENT: Student = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "林小满",
  grade: "高一",
  subjects: "数学",
  status: "在读",
  note: "家长私下提到家庭变故",
  renewalStatus: "有意向",
  renewalPlan: "打算续费数学",
};

function createCacheEntry(
  overrides: Partial<ParentScriptCacheEntry> = {},
): ParentScriptCacheEntry {
  return {
    open: true,
    scenario: "feedback",
    tone: "warm",
    extraNote: "",
    scripts: {},
    ...overrides,
  };
}

function makeMemory(overrides: Partial<Memory> = {}): Memory {
  return {
    id: "memory-1",
    scope: "student",
    studentId: STUDENT.id,
    studentName: STUDENT.name,
    category: "学习习惯",
    content: "这周上课很认真。",
    importance: 2,
    status: "active",
    lifecycle: "ephemeral",
    expiresAt: "2099-01-01T00:00:00.000Z",
    archiveAfter: null,
    archiveReason: null,
    sourceDate: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("ParentScriptPanel", () => {
  it("重新打开时回显缓存里当前组合的话术", () => {
    const cache: ParentScriptCacheRef = {
      current: new Map([
        [
          STUDENT.id,
          createCacheEntry({
            scenario: "renewal",
            tone: "concise",
            extraNote: "下个月课时快完了",
            scripts: {
              "renewal:concise": { script: "缓存里的续费话术", demoVariant: 1 },
              "feedback:warm": { script: "另一组合的话术", demoVariant: 0 },
            },
          }),
        ],
      ]),
    };

    const html = renderToStaticMarkup(
      <ParentScriptPanel
        student={STUDENT}
        memories={[makeMemory()]}
        reviews={[]}
        cache={cache}
      />,
    );

    expect(html).toContain("缓存里的续费话术");
    expect(html).not.toContain("另一组合的话术");
    expect(html).toContain("下个月课时快完了");
    expect(html).not.toContain("家庭变故");
  });

  it("已过期记忆不算可用素材，生成按钮禁用", () => {
    const cache: ParentScriptCacheRef = {
      current: new Map([[STUDENT.id, createCacheEntry()]]),
    };

    const html = renderToStaticMarkup(
      <ParentScriptPanel
        student={STUDENT}
        memories={[
          makeMemory({
            expiresAt: "2020-01-01T00:00:00.000Z",
          }),
        ]}
        reviews={[]}
        cache={cache}
      />,
    );

    expect(html).toContain("暂无近期记录，填一句补充要点即可生成");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>生成话术<\/button>/);
  });
});
