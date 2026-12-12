import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  invalidateRouterCache,
  resetRouterCacheForTest,
  subscribeRouterCacheInvalidation,
} from "@/lib/router-cache";

describe("router cache invalidation bus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetRouterCacheForTest();
  });

  afterEach(() => {
    resetRouterCacheForTest();
    vi.useRealTimers();
  });

  it("300ms 内的连续写入合并为一次通知", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeRouterCacheInvalidation(listener);

    invalidateRouterCache();
    vi.advanceTimersByTime(200);
    invalidateRouterCache();
    vi.advanceTimersByTime(299);

    expect(listener).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it("多个订阅者都会收到通知，退订后不再触发", () => {
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = subscribeRouterCacheInvalidation(first);
    subscribeRouterCacheInvalidation(second);

    invalidateRouterCache();
    vi.advanceTimersByTime(300);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubscribeFirst();
    invalidateRouterCache();
    vi.advanceTimersByTime(300);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("重置会清掉未触发的定时器与全部订阅", () => {
    const listener = vi.fn();
    subscribeRouterCacheInvalidation(listener);

    invalidateRouterCache();
    resetRouterCacheForTest();
    vi.advanceTimersByTime(300);

    expect(listener).not.toHaveBeenCalled();

    const next = vi.fn();
    subscribeRouterCacheInvalidation(next);
    invalidateRouterCache();
    vi.advanceTimersByTime(300);

    expect(next).toHaveBeenCalledTimes(1);
  });
});
