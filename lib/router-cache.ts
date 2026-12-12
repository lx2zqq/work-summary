type Listener = () => void;

const INVALIDATE_DEBOUNCE_MS = 300;

const listeners = new Set<Listener>();
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * 真实写操作成功后通知客户端刷新路由缓存。
 * 连续写入（例如自动保存后紧接生成）合并成一次刷新。
 * 模块不依赖 DOM，服务端误调用时只会排一个无人订阅的定时器。
 */
export function invalidateRouterCache(): void {
  if (timer) clearTimeout(timer);

  timer = setTimeout(() => {
    timer = null;
    for (const listener of [...listeners]) listener();
  }, INVALIDATE_DEBOUNCE_MS);
}

export function subscribeRouterCacheInvalidation(
  listener: Listener,
): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** 单测用：清掉未触发的定时器和全部订阅 */
export function resetRouterCacheForTest(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  listeners.clear();
}
