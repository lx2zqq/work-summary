// 记忆提取按日期保留在模块级 store，路由切换后仍能锁住同一篇复盘并带回结果

import type { SavedMemorySummary } from "./types";

type Listener = () => void;

export type MemoryExtractionResult = {
  extractedAt: string | null;
  savedMemories: SavedMemorySummary[];
  count: number;
  skipped: boolean;
  quiet: boolean;
  silentSuccess: boolean;
};

const locks = new Map<string, string>();
const pendingResults = new Map<string, MemoryExtractionResult>();
const listeners = new Set<Listener>();
let tokenSequence = 0;

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeMemoryExtraction(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isMemoryExtracting(date: string): boolean {
  return locks.has(date);
}

/** 服务端没有进行中的提取，快照固定为 false */
export function getMemoryExtractionServerSnapshot(): boolean {
  return false;
}

/**
 * 原子占用某一天的提取锁，返回本次任务 token。
 * 已有提取在跑时返回 null，避免复制后切页再回来重复调模型。
 */
export function beginMemoryExtraction(date: string): string | null {
  if (locks.has(date)) return null;

  tokenSequence += 1;
  const token = `${date}:${tokenSequence}`;
  locks.set(date, token);
  emit();
  return token;
}

/**
 * 只释放当前 token 对应的锁。
 * A→B→A 快速切日时，旧请求的 finally 不会误释放新任务的锁。
 */
export function finishMemoryExtraction(
  date: string,
  token: string,
): boolean {
  if (locks.get(date) !== token) return false;

  locks.delete(date);
  emit();
  return true;
}

/**
 * 成功完成后释放当前锁并写入待消费结果。
 * 已有更新的任务持有锁时忽略旧结果；切日后锁已释放时仍保留结果，
 * 方便用户回到该日期时立刻恢复状态。
 */
export function completeMemoryExtraction(
  date: string,
  token: string,
  result: MemoryExtractionResult,
): boolean {
  const current = locks.get(date);

  if (current !== undefined && current !== token) return false;
  if (current === token) locks.delete(date);

  pendingResults.set(date, result);
  emit();
  return true;
}

export function getMemoryExtractionResult(
  date: string,
): MemoryExtractionResult | null {
  return pendingResults.get(date) ?? null;
}

export function clearMemoryExtractionResult(date: string): void {
  if (!pendingResults.delete(date)) return;

  emit();
}

/** 测试用：清空所有日期锁与待消费结果 */
export function resetMemoryExtractionStore(): void {
  const changed = locks.size > 0 || pendingResults.size > 0;

  locks.clear();
  pendingResults.clear();
  tokenSequence = 0;

  if (changed) emit();
}
