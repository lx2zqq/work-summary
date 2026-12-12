import { mergeFollowUpDraft, normalizeDraft } from "./draft";
import { invalidateRouterCache } from "./router-cache";
import {
  MAX_QUESTIONS_PER_ROUND,
  emptyDraft,
  hasDraftContent,
  type MemoryPromptItem,
  type QAPair,
  type ReviewDraft,
  type ReviewRecord,
  type ReviewStyle,
} from "./types";

export type GenerationMode = "questions" | "final" | "restyle";
export type GenerationStatus = "loading" | "saving" | "done" | "error";

export type GenerationResult = {
  draft: ReviewDraft;
  fallback: boolean;
  warning?: string;
  memories: MemoryPromptItem[];
  /** 没有实际覆盖正文时（例如兜底失败），只提示不应用 */
  ignored?: boolean;
};

export type GenerationJob = {
  id: string;
  date: string;
  mode: GenerationMode;
  status: GenerationStatus;
  startedAt: number;
  finishedAt?: number;
  rawInput: string;
  style: ReviewStyle;
  answers: QAPair[];
  round: number;
  conversationAfter: QAPair[];
  /** 发起生成前，这篇复盘最后一次保存的时间，用于刷新后判断是否已落库 */
  baselineSavedAt: string | null;
  result?: GenerationResult;
  /** 生成结果的指纹，用于刷新后和数据库里的复盘比对 */
  signature?: string;
  savedAt?: string | null;
  saveFailed?: boolean;
  error?: string;
};

type BeginInput = {
  date: string;
  mode: GenerationMode;
  rawInput: string;
  style: ReviewStyle;
  answers: QAPair[];
  round: number;
  conversationAfter: QAPair[];
  baselineSavedAt: string | null;
};

export type StartGenerationInput = BeginInput & {
  /** 追问模式只返回问题，需要和当前正文合并后再落库 */
  currentDraft?: ReviewDraft;
};

export type GenerationCallResult = GenerationResult & {
  jobId: string;
  /** 服务端已落库时的时间；为空表示需要前端补存 */
  savedAt: string | null;
};

type GenerateApiResponse = {
  error?: string;
  draft?: unknown;
  fallback?: boolean;
  warning?: string;
  memories?: unknown;
  savedAt?: unknown;
};

function readMemories(value: unknown): MemoryPromptItem[] {
  return Array.isArray(value) ? value.filter(isPromptMemory) : [];
}

const STORAGE_KEY = "work-summary:generation-job-v1";
const USED_MEMORIES_STORAGE_KEY = "work-summary:used-memories-v1";
/** 只缓存最近几个日期，避免 sessionStorage 无限增长 */
const MAX_CACHED_MEMORY_DATES = 12;
const EMPTY_MEMORIES: MemoryPromptItem[] = [];

type UsedMemoriesEntry = {
  items: MemoryPromptItem[];
  updatedAt: number;
};

let activeJob: GenerationJob | null = null;
const listeners = new Set<() => void>();
const usedMemoriesByDate = new Map<string, UsedMemoriesEntry>();
const usedMemoriesListeners = new Set<() => void>();
let usedMemoriesHydrated = false;

function emit() {
  for (const listener of listeners) listener();
}

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function persistJob(job: GenerationJob | null) {
  if (!isBrowser()) return;

  try {
    if (!job) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return;
    }

    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(job));
  } catch {
    // 浏览器禁用存储时只保留内存状态
  }
}

function setJob(
  next: GenerationJob | null,
  options: { persist?: boolean } = {},
) {
  activeJob = next;
  if (options.persist !== false) persistJob(next);
  emit();
}

function updateJob(
  id: string,
  patch: Partial<GenerationJob>,
  options: { persist?: boolean } = {},
): boolean {
  if (!activeJob || activeJob.id !== id) return false;
  setJob({ ...activeJob, ...patch }, options);
  return true;
}

export function subscribeGeneration(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getGenerationJob(): GenerationJob | null {
  return activeJob;
}

export function getGenerationServerSnapshot(): null {
  return null;
}

function emitUsedMemories() {
  for (const listener of usedMemoriesListeners) listener();
}

function isPromptMemory(value: unknown): value is MemoryPromptItem {
  if (!value || typeof value !== "object") return false;

  const record = value as Record<string, unknown>;
  return typeof record.id === "string" && typeof record.content === "string";
}

/** sessionStorage 只做兜底，格式异常时按没有缓存处理 */
function ensureUsedMemoriesHydrated() {
  if (usedMemoriesHydrated) return;
  usedMemoriesHydrated = true;
  if (!isBrowser()) return;

  try {
    const raw = window.sessionStorage.getItem(USED_MEMORIES_STORAGE_KEY);
    if (!raw) return;

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return;
    }

    for (const [date, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!value || typeof value !== "object") continue;

      const record = value as Record<string, unknown>;
      if (!Array.isArray(record.items)) continue;

      usedMemoriesByDate.set(date, {
        items: record.items.filter(isPromptMemory),
        updatedAt:
          typeof record.updatedAt === "number"
            ? record.updatedAt
            : Date.now(),
      });
    }
  } catch {
    // 存储损坏时忽略缓存
  }
}

function persistUsedMemories() {
  if (!isBrowser()) return;

  try {
    const entries = [...usedMemoriesByDate.entries()]
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MAX_CACHED_MEMORY_DATES);
    const payload: Record<string, UsedMemoriesEntry> = {};

    for (const [date, entry] of entries) payload[date] = entry;

    window.sessionStorage.setItem(
      USED_MEMORIES_STORAGE_KEY,
      JSON.stringify(payload),
    );
  } catch {
    // 浏览器禁用存储时只保留内存状态
  }
}

function sameMemories(a: MemoryPromptItem[], b: MemoryPromptItem[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.id === b[index].id &&
        item.content === b[index].content &&
        item.importance === b[index].importance &&
        item.category === b[index].category &&
        item.studentName === b[index].studentName &&
        item.lifecycle === b[index].lifecycle,
    )
  );
}

export function subscribeUsedMemories(listener: () => void): () => void {
  usedMemoriesListeners.add(listener);
  return () => {
    usedMemoriesListeners.delete(listener);
  };
}

export function getUsedMemoriesServerSnapshot(): MemoryPromptItem[] {
  return EMPTY_MEMORIES;
}

/** 按日期读取本轮实际用到的记忆；切页返回时直接复用 */
export function getUsedMemories(date: string): MemoryPromptItem[] {
  ensureUsedMemoriesHydrated();
  return usedMemoriesByDate.get(date)?.items ?? EMPTY_MEMORIES;
}

export function rememberUsedMemories(
  date: string,
  items: MemoryPromptItem[],
): void {
  ensureUsedMemoriesHydrated();

  const current = usedMemoriesByDate.get(date);
  if (current && sameMemories(current.items, items)) return;

  usedMemoriesByDate.set(date, {
    items: [...items],
    updatedAt: Date.now(),
  });
  persistUsedMemories();
  emitUsedMemories();
}

export function clearUsedMemories(date: string): void {
  ensureUsedMemoriesHydrated();
  if (!usedMemoriesByDate.delete(date)) return;

  persistUsedMemories();
  emitUsedMemories();
}

/** 退出登录或测试时使用 */
export function resetUsedMemoriesStore(): void {
  usedMemoriesByDate.clear();
  usedMemoriesHydrated = false;

  if (isBrowser()) {
    try {
      window.sessionStorage.removeItem(USED_MEMORIES_STORAGE_KEY);
    } catch {
      // 忽略存储异常
    }
  }

  emitUsedMemories();
}

export function beginGeneration(input: BeginInput): GenerationJob {
  const job: GenerationJob = {
    id: createJobId(),
    date: input.date,
    mode: input.mode,
    status: "loading",
    startedAt: Date.now(),
    rawInput: input.rawInput,
    style: input.style,
    answers: input.answers,
    round: input.round,
    conversationAfter: input.conversationAfter,
    baselineSavedAt: input.baselineSavedAt,
  };

  setJob(job);
  return job;
}

/**
 * 发起生成并把请求生命周期留在 store：
 * 不绑定 React 组件，也不传 AbortSignal，切页或关闭页面都不会中断请求。
 * 服务端落库成功时这里直接标记 done，前端只负责把结果同步进界面。
 */
export function startGeneration(input: StartGenerationInput): {
  job: GenerationJob;
  result: Promise<GenerationCallResult | null>;
} {
  const job = beginGeneration(input);
  const payload = {
    date: input.date,
    rawInput: input.rawInput,
    style: input.style,
    answers: input.answers,
    mode: input.mode,
    round: input.round,
    currentDraft: input.currentDraft,
  };

  const result = (async (): Promise<GenerationCallResult | null> => {
    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as
        GenerateApiResponse;

      if (!response.ok) {
        throw new Error(data.error || "生成失败");
      }

      const generated = normalizeDraft(
        data.draft as Parameters<typeof normalizeDraft>[0],
        {
          maxQuestions:
            input.mode === "questions" ? MAX_QUESTIONS_PER_ROUND : 0,
        },
      );
      const fallback = Boolean(data.fallback);
      // 兜底草稿不能覆盖用户已经编辑好的正文；
      // 即使组件已卸载，重新挂载时也要能恢复这份保留状态。
      const keptDraft =
        fallback && input.currentDraft && hasDraftContent(input.currentDraft)
          ? input.currentDraft
          : null;
      // 追问模式只替换问题，保留当前正文和用户手工编辑
      const draft =
        keptDraft ??
        (input.mode === "questions"
          ? mergeFollowUpDraft(
              input.currentDraft ?? emptyDraft(),
              generated,
            )
          : generated);
      const generationResult: GenerationResult = {
        draft,
        fallback,
        warning:
          typeof data.warning === "string" ? data.warning : undefined,
        memories: keptDraft ? [] : readMemories(data.memories),
        ignored: keptDraft ? true : undefined,
      };
      const savedAt =
        !fallback && typeof data.savedAt === "string"
          ? data.savedAt
          : null;

      // 服务端已把生成结果落库，历史等路由的客户端缓存需要失效；
      // 即使这个结果因任务过期被丢弃，落库本身也已经发生
      if (savedAt) invalidateRouterCache();

      // 旧任务晚到不能覆盖新任务；任务已被清掉时直接丢弃结果
      if (getGenerationJob()?.id !== job.id) return null;

      updateGenerationResult(job.id, generationResult);
      if (savedAt) markGenerationSaved(job.id, savedAt);

      return { jobId: job.id, ...generationResult, savedAt };
    } catch (error) {
      failGeneration(
        job.id,
        error instanceof Error ? error.message : "生成失败",
      );
      return null;
    }
  })();

  return { job, result };
}

/** 生成结果已拿到，正在保存；重新进入页面时仍显示等待状态 */
export function updateGenerationResult(
  id: string,
  result: GenerationResult,
): void {
  if (!activeJob || activeJob.id !== id) return;

  updateJob(id, {
    result,
    status: "saving",
    signature: generationSignature({
      draft: result.draft,
      style: activeJob.style,
      conversation: activeJob.conversationAfter,
      round: activeJob.round,
    }),
  });
}

export function markGenerationSaved(id: string, savedAt: string): void {
  const applied = updateJob(
    id,
    {
      status: "done",
      savedAt,
      saveFailed: false,
      finishedAt: Date.now(),
    },
    { persist: false },
  );

  // 只有当前任务保存成功才清掉持久化标记，避免误清新任务
  if (applied) clearPersistedGeneration();
}

/** 生成成功但保存失败，刷新后仍可恢复结果并重新保存 */
export function markGenerationSaveFailed(id: string): void {
  updateJob(id, {
    status: "done",
    savedAt: null,
    saveFailed: true,
    finishedAt: Date.now(),
  });
}

export function failGeneration(id: string, error: string): void {
  updateJob(id, {
    status: "error",
    error,
    finishedAt: Date.now(),
  });
}

/** 只清指定任务；不传 id 时强制清空 */
export function clearGeneration(id?: string): void {
  if (id && activeJob?.id !== id) return;
  setJob(null);
}

/** 退出登录或测试时彻底清空 */
export function resetGenerationStore(): void {
  setJob(null);
  resetUsedMemoriesStore();
}

export function readPersistedGeneration(): GenerationJob | null {
  if (!isBrowser()) return null;

  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as GenerationJob;
    if (!parsed || typeof parsed.id !== "string" || typeof parsed.date !== "string") {
      return null;
    }

    return {
      ...parsed,
      answers: Array.isArray(parsed.answers) ? parsed.answers : [],
      conversationAfter: Array.isArray(parsed.conversationAfter)
        ? parsed.conversationAfter
        : [],
      baselineSavedAt: parsed.baselineSavedAt ?? null,
    };
  } catch {
    return null;
  }
}

export function clearPersistedGeneration(): void {
  persistJob(null);
}

/**
 * 生成结果指纹。刷新后把数据库里的复盘按同样方式算一遍，
 * 就能判断那次生成到底有没有保存成功。
 */
export function generationSignature(input: {
  draft: ReviewDraft;
  style: ReviewStyle;
  conversation: QAPair[];
  round: number;
}): string {
  return JSON.stringify({
    sections: input.draft.sections,
    questions: input.draft.questions,
    dailyPhrase: input.draft.dailyPhrase ?? "",
    style: input.style,
    conversation: input.conversation,
    round: input.round,
  });
}

export function generationMatchesReview(
  job: GenerationJob,
  review: ReviewRecord,
): boolean {
  if (job.signature) {
    return (
      generationSignature({
        draft: review.draft,
        style: review.style,
        conversation: review.conversation,
        round: review.round,
      }) === job.signature
    );
  }

  // 刷新时结果还没拿到，没有指纹；用轮次和问答记录判断是否已保存
  return (
    review.round === job.round &&
    JSON.stringify(review.conversation) ===
      JSON.stringify(job.conversationAfter) &&
    review.updatedAt !== job.baselineSavedAt
  );
}

function createJobId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
