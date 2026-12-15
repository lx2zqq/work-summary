import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { ParentScriptPanel } from "@/components/students/parent-script-panel";
import {
  buildRenewalPlanExtraNote,
  clearParentScriptCache,
  fillParentScriptExtraNoteFromRenewalPlan,
  getParentScriptCache,
  getParentScriptCacheEntry,
  saveGeneratedParentScript,
  setParentScriptOpen,
  updateParentScriptExtraNote,
  type ParentScriptCacheEntry,
  type ParentScriptCacheRef,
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
  afterEach(() => {
    clearParentScriptCache();
  });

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

  it("把生成的话术删空后，编辑框和换一版仍保留，复制按钮禁用", () => {
    const cache: ParentScriptCacheRef = {
      current: new Map([
        [
          STUDENT.id,
          createCacheEntry({
            scripts: { "feedback:warm": { script: "", demoVariant: 0 } },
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

    expect(html).toContain('aria-label="家长沟通话术"');
    expect(html).toContain("换一版");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>复制<\/button>/);
  });

  it("点击填入续费计划才会把续费计划写进补充要点", () => {
    const initial = createCacheEntry();
    const before = renderToStaticMarkup(
      <ParentScriptPanel
        student={STUDENT}
        memories={[makeMemory()]}
        reviews={[]}
        cache={{ current: new Map([[STUDENT.id, initial]]) }}
      />,
    );

    expect(before).toContain("填入续费计划");
    expect(before).not.toContain("打算续费数学");

    const filled = fillParentScriptExtraNoteFromRenewalPlan(
      initial,
      STUDENT.renewalPlan,
    );
    expect(filled.extraNote).toBe("打算续费数学");

    const after = renderToStaticMarkup(
      <ParentScriptPanel
        student={STUDENT}
        memories={[makeMemory()]}
        reviews={[]}
        cache={{ current: new Map([[STUDENT.id, filled]]) }}
      />,
    );
    expect(after).toContain("打算续费数学");

    const longPlan = "字".repeat(350);
    expect(
      fillParentScriptExtraNoteFromRenewalPlan(initial, longPlan).extraNote,
    ).toBe("字".repeat(300));
    expect(buildRenewalPlanExtraNote(STUDENT.renewalPlan)).toBe("打算续费数学");

    const withoutPlan = renderToStaticMarkup(
      <ParentScriptPanel
        student={{ ...STUDENT, renewalPlan: null }}
        memories={[makeMemory()]}
        reviews={[]}
        cache={{ current: new Map([[STUDENT.id, initial]]) }}
      />,
    );
    expect(withoutPlan).not.toContain("填入续费计划");
  });

  it("卸载后重新挂载仍从模块级缓存恢复话术与补充要点，清空缓存后消失", () => {
    let entry = getParentScriptCacheEntry(
      getParentScriptCache(false),
      STUDENT.id,
    );
    entry = setParentScriptOpen(entry, true);
    entry = updateParentScriptExtraNote(entry, "缓存里的补充要点");
    entry = saveGeneratedParentScript(
      entry,
      "feedback",
      "warm",
      "模块缓存里的话术",
      0,
    );
    getParentScriptCache(false).set(STUDENT.id, entry);

    const firstMount = renderToStaticMarkup(
      <ParentScriptPanel
        student={STUDENT}
        memories={[makeMemory()]}
        reviews={[]}
      />,
    );
    expect(firstMount).toContain("模块缓存里的话术");
    expect(firstMount).toContain("缓存里的补充要点");

    // 模拟切路由再回来：全新组件实例重新读取模块级缓存
    const remounted = renderToStaticMarkup(
      <ParentScriptPanel
        student={STUDENT}
        memories={[makeMemory()]}
        reviews={[]}
      />,
    );
    expect(remounted).toContain("模块缓存里的话术");
    expect(remounted).toContain("缓存里的补充要点");

    clearParentScriptCache();
    const cleared = renderToStaticMarkup(
      <ParentScriptPanel
        student={STUDENT}
        memories={[makeMemory()]}
        reviews={[]}
      />,
    );
    expect(cleared).not.toContain("模块缓存里的话术");
    expect(cleared).not.toContain("缓存里的补充要点");
  });
});
