import type { ParentScriptScenario, ParentScriptTone } from "./types";

export type ParentScriptKey = `${ParentScriptScenario}:${ParentScriptTone}`;

export type CachedParentScript = {
  script: string;
  demoVariant: 0 | 1;
};

export type ParentScriptCacheEntry = {
  open?: boolean;
  scenario: ParentScriptScenario;
  tone: ParentScriptTone;
  extraNote: string;
  scripts: Partial<Record<ParentScriptKey, CachedParentScript>>;
};

/** 学生维度的话术内存缓存，模块级按正式/演示隔离，刷新页面或退出登录清空 */
export type ParentScriptCache = Map<string, ParentScriptCacheEntry>;
export type ParentScriptCacheRef = { current: ParentScriptCache };

const parentScriptCaches: Record<"app" | "demo", ParentScriptCache> = {
  app: new Map(),
  demo: new Map(),
};

/** 正式与演示各用一份缓存，避免切换模式时串数据 */
export function getParentScriptCache(demoMode = false): ParentScriptCache {
  return demoMode ? parentScriptCaches.demo : parentScriptCaches.app;
}

export function deleteStudentParentScriptCache(
  studentId: string,
  demoMode = false,
): void {
  getParentScriptCache(demoMode).delete(studentId);
}

/** 不传 demoMode 时清空正式与演示两个缓存 */
export function clearParentScriptCache(demoMode?: boolean): void {
  if (demoMode === undefined) {
    parentScriptCaches.app.clear();
    parentScriptCaches.demo.clear();
    return;
  }

  getParentScriptCache(demoMode).clear();
}

export const MAX_PARENT_SCRIPT_EXTRA_NOTE_CHARS = 300;

/** 把续费计划转成可编辑的补充要点，按码点截断避免超长 */
export function buildRenewalPlanExtraNote(
  renewalPlan: string | null | undefined,
): string {
  const plan = (renewalPlan ?? "").trim();
  return Array.from(plan).slice(0, MAX_PARENT_SCRIPT_EXTRA_NOTE_CHARS).join("");
}

export function createParentScriptEntry(): ParentScriptCacheEntry {
  return {
    open: false,
    scenario: "feedback",
    tone: "warm",
    extraNote: "",
    scripts: {},
  };
}

export function getParentScriptKey(
  scenario: ParentScriptScenario,
  tone: ParentScriptTone,
): ParentScriptKey {
  return `${scenario}:${tone}`;
}

export function getParentScriptCacheEntry(
  cache: ParentScriptCache,
  studentId: string,
): ParentScriptCacheEntry {
  const existing = cache.get(studentId);
  if (existing) return existing;

  const created = createParentScriptEntry();
  cache.set(studentId, created);
  return created;
}

export function changeParentScriptScenario(
  entry: ParentScriptCacheEntry,
  scenario: ParentScriptScenario,
): ParentScriptCacheEntry {
  if (entry.scenario === scenario) return entry;
  return { ...entry, scenario };
}

export function changeParentScriptTone(
  entry: ParentScriptCacheEntry,
  tone: ParentScriptTone,
): ParentScriptCacheEntry {
  if (entry.tone === tone) return entry;
  return { ...entry, tone };
}

export function updateParentScriptExtraNote(
  entry: ParentScriptCacheEntry,
  extraNote: string,
): ParentScriptCacheEntry {
  return { ...entry, extraNote };
}

export function fillParentScriptExtraNoteFromRenewalPlan(
  entry: ParentScriptCacheEntry,
  renewalPlan: string | null | undefined,
): ParentScriptCacheEntry {
  if (!renewalPlan?.trim()) return entry;
  return updateParentScriptExtraNote(
    entry,
    buildRenewalPlanExtraNote(renewalPlan),
  );
}

export function setParentScriptOpen(
  entry: ParentScriptCacheEntry,
  open: boolean,
): ParentScriptCacheEntry {
  return { ...entry, open };
}

export function updateParentScriptText(
  entry: ParentScriptCacheEntry,
  script: string,
): ParentScriptCacheEntry {
  const key = getParentScriptKey(entry.scenario, entry.tone);
  const existing = entry.scripts[key];

  return {
    ...entry,
    scripts: {
      ...entry.scripts,
      [key]: { script, demoVariant: existing?.demoVariant ?? 0 },
    },
  };
}

export function saveGeneratedParentScript(
  entry: ParentScriptCacheEntry,
  scenario: ParentScriptScenario,
  tone: ParentScriptTone,
  script: string,
  demoVariant: 0 | 1,
): ParentScriptCacheEntry {
  const key = getParentScriptKey(scenario, tone);

  return {
    ...entry,
    scripts: {
      ...entry.scripts,
      [key]: { script, demoVariant },
    },
  };
}

export function resolveNextDemoVariant(
  current: CachedParentScript | undefined,
  regenerate: boolean,
): 0 | 1 {
  if (!regenerate) return 0;
  return current?.demoVariant === 0 ? 1 : 0;
}
