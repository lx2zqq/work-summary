import { EMPTY_ANSWER, type QuestionAnswer } from "./answers";
import type { FollowUpQuestion } from "./types";

export type FollowUpDraftMode = "live" | "demo";

type StoredFollowUpDraft = {
  mode: FollowUpDraftMode;
  reviewDate: string;
  questionsKey: string;
  answers: Record<string, QuestionAnswer>;
  updatedAt: number;
};

const STORAGE_PREFIX = "work-summary:followup-draft-v1:";
/** 未命中或签名不一致时返回同一个空对象，保证 useSyncExternalStore 快照稳定 */
const EMPTY_ANSWERS: Record<string, QuestionAnswer> = {};

const drafts = new Map<string, StoredFollowUpDraft>();
const hydratedKeys = new Set<string>();
const listeners = new Set<() => void>();

function draftKey(mode: FollowUpDraftMode, reviewDate: string): string {
  return `${mode}:${reviewDate}`;
}

function storageKey(mode: FollowUpDraftMode, reviewDate: string): string {
  return `${STORAGE_PREFIX}${draftKey(mode, reviewDate)}`;
}

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function emit(): void {
  for (const listener of listeners) listener();
}

function normalizeAnswers(
  input: unknown,
): Record<string, QuestionAnswer> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }

  const result: Record<string, QuestionAnswer> = {};

  for (const [id, value] of Object.entries(
    input as Record<string, unknown>,
  )) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }

    const record = value as Record<string, unknown>;
    const selected = Array.isArray(record.selected)
      ? record.selected.filter(
          (item): item is string => typeof item === "string",
        )
      : [];
    const custom = typeof record.custom === "string" ? record.custom : "";
    const answer: QuestionAnswer = { selected, custom };

    if (record.aiSkip === true) answer.aiSkip = true;

    result[id] = answer;
  }

  return result;
}

/** 只在第一次读取时解析 sessionStorage，后续都走内存 */
function ensureHydrated(mode: FollowUpDraftMode, reviewDate: string): void {
  const key = draftKey(mode, reviewDate);
  if (hydratedKeys.has(key)) return;

  hydratedKeys.add(key);
  if (!isBrowser()) return;

  try {
    const raw = window.sessionStorage.getItem(
      storageKey(mode, reviewDate),
    );
    if (!raw) return;

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const answers = normalizeAnswers(parsed.answers);
    const questionsKey =
      typeof parsed.questionsKey === "string" ? parsed.questionsKey : "";

    if (!answers || !questionsKey) return;

    drafts.set(key, {
      mode,
      reviewDate,
      questionsKey,
      answers,
      updatedAt:
        typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    });
  } catch {
    // 存储损坏时按没有草稿处理，不打断追问
  }
}

function persist(
  mode: FollowUpDraftMode,
  reviewDate: string,
  draft: StoredFollowUpDraft | null,
): void {
  if (!isBrowser()) return;

  try {
    if (!draft) {
      window.sessionStorage.removeItem(storageKey(mode, reviewDate));
      return;
    }

    window.sessionStorage.setItem(
      storageKey(mode, reviewDate),
      JSON.stringify(draft),
    );
  } catch {
    // 浏览器禁用存储时只保留内存状态
  }
}

/** 按追问文本生成稳定签名；顺序变化不影响判断 */
export function buildQuestionsKey(
  questions: Array<Pick<FollowUpQuestion, "text">>,
): string {
  return questions
    .map((question) => question.text.trim())
    .filter(Boolean)
    .sort()
    .join("\u0000");
}

export function hasFollowUpAnswers(
  answers: Record<string, QuestionAnswer>,
): boolean {
  return Object.values(answers).some(
    (answer) =>
      answer.selected.length > 0 ||
      answer.custom.trim().length > 0 ||
      answer.aiSkip === true,
  );
}

export function subscribeFollowUpDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getFollowUpServerSnapshot(): Record<
  string,
  QuestionAnswer
> {
  return EMPTY_ANSWERS;
}

export function getFollowUpAnswers(
  mode: FollowUpDraftMode,
  reviewDate: string,
  questionsKey: string,
): Record<string, QuestionAnswer> {
  ensureHydrated(mode, reviewDate);

  const entry = drafts.get(draftKey(mode, reviewDate));

  if (!entry || entry.questionsKey !== questionsKey) {
    return EMPTY_ANSWERS;
  }

  return entry.answers;
}

/** 读不到或签名不一致时返回 null，便于区分“没有草稿”和“空答案” */
export function readFollowUpAnswers(
  mode: FollowUpDraftMode,
  reviewDate: string,
  questionsKey: string,
): Record<string, QuestionAnswer> | null {
  const answers = getFollowUpAnswers(mode, reviewDate, questionsKey);
  return answers === EMPTY_ANSWERS ? null : answers;
}

/** 新返回一轮问题后，旧签名草稿立即失效 */
export function syncFollowUpDraftKey(
  mode: FollowUpDraftMode,
  reviewDate: string,
  questionsKey: string,
): void {
  ensureHydrated(mode, reviewDate);

  const key = draftKey(mode, reviewDate);
  const entry = drafts.get(key);
  if (!entry || entry.questionsKey === questionsKey) return;

  drafts.delete(key);
  persist(mode, reviewDate, null);
  emit();
}

export function updateFollowUpAnswer(
  mode: FollowUpDraftMode,
  reviewDate: string,
  questionsKey: string,
  questionId: string,
  updater: (current: QuestionAnswer) => QuestionAnswer,
): void {
  ensureHydrated(mode, reviewDate);

  const key = draftKey(mode, reviewDate);
  const entry = drafts.get(key);
  const base =
    entry && entry.questionsKey === questionsKey
      ? entry.answers
      : EMPTY_ANSWERS;

  const nextAnswers: Record<string, QuestionAnswer> = {
    ...base,
    [questionId]: updater(base[questionId] ?? EMPTY_ANSWER),
  };

  // 全部清空时不留空草稿，避免下次误判为“已填写”
  if (!hasFollowUpAnswers(nextAnswers)) {
    clearFollowUpDraft(mode, reviewDate);
    return;
  }

  const next: StoredFollowUpDraft = {
    mode,
    reviewDate,
    questionsKey,
    answers: nextAnswers,
    updatedAt: Date.now(),
  };

  drafts.set(key, next);
  persist(mode, reviewDate, next);
  emit();
}

/**
 * 生成失败重试时，把已提交的答案补进草稿。
 * 只补缺失的题目，不覆盖用户之后的手动修改。
 */
export function seedFollowUpAnswers(
  mode: FollowUpDraftMode,
  reviewDate: string,
  questionsKey: string,
  seed: Record<string, QuestionAnswer>,
): void {
  ensureHydrated(mode, reviewDate);

  const key = draftKey(mode, reviewDate);
  const entry = drafts.get(key);
  const base =
    entry && entry.questionsKey === questionsKey
      ? entry.answers
      : EMPTY_ANSWERS;

  const nextAnswers: Record<string, QuestionAnswer> = { ...base };
  let changed = false;

  for (const [id, answer] of Object.entries(seed)) {
    if (nextAnswers[id]) continue;
    if (!hasFollowUpAnswers({ [id]: answer })) continue;

    nextAnswers[id] = answer;
    changed = true;
  }

  if (!changed) return;

  const next: StoredFollowUpDraft = {
    mode,
    reviewDate,
    questionsKey,
    answers: nextAnswers,
    updatedAt: Date.now(),
  };

  drafts.set(key, next);
  persist(mode, reviewDate, next);
  emit();
}

export function clearFollowUpDraft(
  mode: FollowUpDraftMode,
  reviewDate: string,
): void {
  ensureHydrated(mode, reviewDate);

  const key = draftKey(mode, reviewDate);
  const existed = drafts.delete(key);
  persist(mode, reviewDate, null);

  if (existed) emit();
}

/** 退出登录或测试时使用 */
export function resetFollowUpDraftStore(): void {
  if (isBrowser()) {
    for (const key of drafts.keys()) {
      try {
        window.sessionStorage.removeItem(`${STORAGE_PREFIX}${key}`);
      } catch {
        // 忽略存储异常
      }
    }
  }

  drafts.clear();
  hydratedKeys.clear();
  emit();
}
