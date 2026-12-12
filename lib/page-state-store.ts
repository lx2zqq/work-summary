/**
 * 页面 UI 状态缓存。
 * 只存在内存里，用来在路由切换后恢复筛选条件和滚动位置；
 * live 与 demo 使用不同 key，退出登录时统一清空。
 */
type PageStateEntry = {
  uiState: unknown;
  scrollY: number;
};

const pageStates = new Map<string, PageStateEntry>();

function ensureEntry(pageKey: string): PageStateEntry {
  let entry = pageStates.get(pageKey);
  if (!entry) {
    entry = { uiState: null, scrollY: 0 };
    pageStates.set(pageKey, entry);
  }
  return entry;
}

export function getPageState<T = Record<string, unknown>>(
  pageKey: string,
): T | null {
  const state = pageStates.get(pageKey)?.uiState;
  return state === undefined || state === null ? null : (state as T);
}

export function setPageState<T>(pageKey: string, uiState: T): void {
  ensureEntry(pageKey).uiState = uiState;
}

export function getPageScrollY(pageKey: string): number {
  return pageStates.get(pageKey)?.scrollY ?? 0;
}

export function setPageScrollY(pageKey: string, scrollY: number): void {
  if (!Number.isFinite(scrollY) || scrollY < 0) return;
  ensureEntry(pageKey).scrollY = scrollY;
}

/** 退出登录或测试时清空所有页面缓存 */
export function resetPageStateStore(): void {
  pageStates.clear();
}
