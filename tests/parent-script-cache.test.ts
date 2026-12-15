import { afterEach, describe, expect, it } from "vitest";
import {
  buildRenewalPlanExtraNote,
  changeParentScriptScenario,
  changeParentScriptTone,
  clearParentScriptCache,
  deleteStudentParentScriptCache,
  fillParentScriptExtraNoteFromRenewalPlan,
  getParentScriptCache,
  getParentScriptCacheEntry,
  getParentScriptKey,
  resolveNextDemoVariant,
  saveGeneratedParentScript,
  setParentScriptOpen,
  updateParentScriptExtraNote,
  updateParentScriptText,
  type ParentScriptCacheEntry,
} from "@/lib/parent-script-cache";

function createEntry(): ParentScriptCacheEntry {
  return {
    open: false,
    scenario: "feedback",
    tone: "warm",
    extraNote: "",
    scripts: {},
  };
}

describe("parent script cache", () => {
  it("按学生分别取缓存，同一学生复用同一条", () => {
    const cache = new Map<string, ParentScriptCacheEntry>();

    const first = getParentScriptCacheEntry(cache, "student-1");
    const again = getParentScriptCacheEntry(cache, "student-1");
    const second = getParentScriptCacheEntry(cache, "student-2");

    expect(first).toBe(again);
    expect(second).not.toBe(first);
    expect(cache.size).toBe(2);
  });

  it("切换场景或语气不会清空其他组合的话术", () => {
    const key = getParentScriptKey("feedback", "warm");
    let entry = saveGeneratedParentScript(
      createEntry(),
      "feedback",
      "warm",
      "第一版话术",
      0,
    );

    entry = changeParentScriptScenario(entry, "renewal");
    entry = changeParentScriptTone(entry, "concise");
    expect(entry.scripts[key]).toEqual({
      script: "第一版话术",
      demoVariant: 0,
    });

    entry = saveGeneratedParentScript(
      entry,
      "renewal",
      "concise",
      "续费话术",
      0,
    );
    entry = changeParentScriptScenario(entry, "feedback");
    entry = changeParentScriptTone(entry, "warm");

    expect(entry.scripts[key]?.script).toBe("第一版话术");
    expect(
      entry.scripts[getParentScriptKey("renewal", "concise")]?.script,
    ).toBe("续费话术");
  });

  it("手动编辑只写回当前组合并保留演示变体", () => {
    let entry = saveGeneratedParentScript(
      createEntry(),
      "feedback",
      "warm",
      "原始话术",
      1,
    );

    entry = updateParentScriptText(entry, "手动修改后的话术");

    expect(
      entry.scripts[getParentScriptKey("feedback", "warm")],
    ).toEqual({ script: "手动修改后的话术", demoVariant: 1 });

    entry = changeParentScriptScenario(entry, "referral");
    entry = updateParentScriptText(entry, "转介绍话术");
    expect(
      entry.scripts[getParentScriptKey("feedback", "warm")]?.script,
    ).toBe("手动修改后的话术");
    expect(
      entry.scripts[getParentScriptKey("referral", "warm")],
    ).toEqual({ script: "转介绍话术", demoVariant: 0 });
  });

  it("换一版翻转演示变体，新生成归零", () => {
    expect(resolveNextDemoVariant(undefined, false)).toBe(0);
    expect(resolveNextDemoVariant(undefined, true)).toBe(0);
    expect(
      resolveNextDemoVariant({ script: "一版", demoVariant: 0 }, true),
    ).toBe(1);
    expect(
      resolveNextDemoVariant({ script: "二版", demoVariant: 1 }, true),
    ).toBe(0);
    expect(
      resolveNextDemoVariant({ script: "二版", demoVariant: 1 }, false),
    ).toBe(0);
  });

  it("展开状态与补充要点同步写回缓存条目", () => {
    let entry = setParentScriptOpen(createEntry(), true);
    entry = updateParentScriptExtraNote(entry, "这周自习很认真");

    expect(entry.open).toBe(true);
    expect(entry.extraNote).toBe("这周自习很认真");
  });
});

describe("模块级话术缓存", () => {
  afterEach(() => {
    clearParentScriptCache();
  });

  it("正式与演示使用互相隔离的缓存", () => {
    const appCache = getParentScriptCache();
    const demoCache = getParentScriptCache(true);

    expect(appCache).not.toBe(demoCache);

    deleteStudentParentScriptCache("student-1");
    appCache.set("student-1", createEntry());
    demoCache.set("student-2", createEntry());

    expect(appCache.has("student-1")).toBe(true);
    expect(demoCache.has("student-1")).toBe(false);
    expect(appCache.has("student-2")).toBe(false);
    expect(demoCache.has("student-2")).toBe(true);

    clearParentScriptCache(false);
    expect(appCache.size).toBe(0);
    expect(demoCache.size).toBe(1);

    clearParentScriptCache(true);
    expect(demoCache.size).toBe(0);
  });

  it("按模式删除学生缓存，不传参数时清空正式与演示两个缓存", () => {
    const appCache = getParentScriptCache();
    const demoCache = getParentScriptCache(true);
    appCache.set("student-1", createEntry());
    appCache.set("student-2", createEntry());
    demoCache.set("student-1", createEntry());

    deleteStudentParentScriptCache("student-1");
    expect(appCache.has("student-1")).toBe(false);
    expect(appCache.has("student-2")).toBe(true);
    expect(demoCache.has("student-1")).toBe(true);

    deleteStudentParentScriptCache("student-1", true);
    expect(demoCache.has("student-1")).toBe(false);

    clearParentScriptCache();
    expect(appCache.size).toBe(0);
    expect(demoCache.size).toBe(0);
  });

  it("续费计划转补充要点按 300 字截断", () => {
    expect(buildRenewalPlanExtraNote("  打算续费数学  ")).toBe("打算续费数学");
    expect(buildRenewalPlanExtraNote(null)).toBe("");
    expect(buildRenewalPlanExtraNote("😀".repeat(320))).toBe("😀".repeat(300));

    const filled = fillParentScriptExtraNoteFromRenewalPlan(
      createEntry(),
      "计划寒假续费数学",
    );
    expect(filled.extraNote).toBe("计划寒假续费数学");

    const empty = createEntry();
    expect(fillParentScriptExtraNoteFromRenewalPlan(empty, "   ")).toBe(empty);
  });
});
