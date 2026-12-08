// 记忆提取按日期保留在模块级 store，路由切换后仍能锁住同一篇复盘的提取按钮

type Listener = () => void;

const extractingDates = new Set<string>();
const listeners = new Set<Listener>();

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
  return extractingDates.has(date);
}

/** 服务端没有进行中的提取，快照固定为 false */
export function getMemoryExtractionServerSnapshot(): boolean {
  return false;
}

/**
 * 原子占用某一天的提取锁。
 * 已有提取在跑时返回 false，避免复制后切页再回来重复调模型。
 */
export function beginMemoryExtraction(date: string): boolean {
  if (extractingDates.has(date)) return false;

  extractingDates.add(date);
  emit();
  return true;
}

export function finishMemoryExtraction(date: string): void {
  if (!extractingDates.delete(date)) return;

  emit();
}

/** 测试用：清空所有日期锁 */
export function resetMemoryExtractionStore(): void {
  if (extractingDates.size === 0) return;

  extractingDates.clear();
  emit();
}
