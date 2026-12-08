import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginMemoryExtraction,
  finishMemoryExtraction,
  getMemoryExtractionServerSnapshot,
  isMemoryExtracting,
  resetMemoryExtractionStore,
  subscribeMemoryExtraction,
} from "@/lib/memory-extract-store";

const DATE = "2026-12-08";
const OTHER_DATE = "2026-12-07";

beforeEach(() => {
  resetMemoryExtractionStore();
});

describe("memory-extract-store", () => {
  it("占用与释放按日期通知订阅者", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMemoryExtraction(listener);

    expect(isMemoryExtracting(DATE)).toBe(false);
    expect(beginMemoryExtraction(DATE)).toBe(true);
    expect(isMemoryExtracting(DATE)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // 同一日期重复占用失败，不能再发一次模型请求
    expect(beginMemoryExtraction(DATE)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    finishMemoryExtraction(DATE);
    expect(isMemoryExtracting(DATE)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    // 重复释放不再触发通知
    finishMemoryExtraction(DATE);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    beginMemoryExtraction(DATE);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("不同日期的提取锁互不影响", () => {
    expect(beginMemoryExtraction(DATE)).toBe(true);
    expect(isMemoryExtracting(DATE)).toBe(true);

    expect(beginMemoryExtraction(OTHER_DATE)).toBe(true);
    expect(isMemoryExtracting(OTHER_DATE)).toBe(true);

    finishMemoryExtraction(DATE);
    expect(isMemoryExtracting(DATE)).toBe(false);
    expect(isMemoryExtracting(OTHER_DATE)).toBe(true);
  });

  it("服务端快照始终为未提取", () => {
    expect(getMemoryExtractionServerSnapshot()).toBe(false);
  });
});
