import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginMemoryExtraction,
  clearMemoryExtractionResult,
  completeMemoryExtraction,
  finishMemoryExtraction,
  getMemoryExtractionResult,
  getMemoryExtractionServerSnapshot,
  isMemoryExtracting,
  resetMemoryExtractionStore,
  subscribeMemoryExtraction,
  type MemoryExtractionResult,
} from "@/lib/memory-extract-store";

const DATE = "2026-12-08";
const OTHER_DATE = "2026-12-07";

function buildResult(
  overrides: Partial<MemoryExtractionResult> = {},
): MemoryExtractionResult {
  return {
    extractedAt: "2026-12-08T07:00:00.000Z",
    savedMemories: [
      {
        id: "memory-1",
        studentName: "陈一鸣",
        category: "家长沟通",
        content: "妈妈希望每周五微信同步作业情况。",
        importance: 2,
        action: "created",
      },
    ],
    count: 1,
    skipped: false,
    quiet: false,
    silentSuccess: false,
    ...overrides,
  };
}

beforeEach(() => {
  resetMemoryExtractionStore();
});

describe("memory-extract-store", () => {
  it("占用返回 token，只有当前 token 能释放锁", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMemoryExtraction(listener);

    const token = beginMemoryExtraction(DATE);
    expect(token).toEqual(expect.any(String));
    expect(isMemoryExtracting(DATE)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // 同一日期重复占用失败，不能再发一次模型请求
    expect(beginMemoryExtraction(DATE)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    // 旧 token 不能误释放当前锁
    expect(finishMemoryExtraction(DATE, "stale-token")).toBe(false);
    expect(isMemoryExtracting(DATE)).toBe(true);

    expect(finishMemoryExtraction(DATE, token as string)).toBe(true);
    expect(isMemoryExtracting(DATE)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    // 重复释放不再触发通知
    expect(finishMemoryExtraction(DATE, token as string)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
  });

  it("快速切日 A→B→A 时旧请求不会释放新锁", () => {
    const first = beginMemoryExtraction(DATE);
    expect(first).toEqual(expect.any(String));

    // 切走时释放旧任务
    expect(finishMemoryExtraction(DATE, first as string)).toBe(true);
    expect(isMemoryExtracting(DATE)).toBe(false);

    // 回到 A 后启动新任务
    const second = beginMemoryExtraction(DATE);
    expect(second).toEqual(expect.any(String));

    // 旧请求 finally 晚到，不能释放新锁
    expect(finishMemoryExtraction(DATE, first as string)).toBe(false);
    expect(isMemoryExtracting(DATE)).toBe(true);

    expect(finishMemoryExtraction(DATE, second as string)).toBe(true);
    expect(isMemoryExtracting(DATE)).toBe(false);
  });

  it("完成时写入结果并释放当前 token", () => {
    const token = beginMemoryExtraction(DATE);
    const result = buildResult();

    expect(
      completeMemoryExtraction(DATE, token as string, result),
    ).toBe(true);
    expect(isMemoryExtracting(DATE)).toBe(false);
    expect(getMemoryExtractionResult(DATE)).toEqual(result);

    clearMemoryExtractionResult(DATE);
    expect(getMemoryExtractionResult(DATE)).toBeNull();
  });

  it("旧 token 完成不会覆盖新任务或写入旧结果", () => {
    const first = beginMemoryExtraction(DATE);
    finishMemoryExtraction(DATE, first as string);

    const second = beginMemoryExtraction(DATE);
    const result = buildResult();

    expect(
      completeMemoryExtraction(DATE, first as string, result),
    ).toBe(false);
    expect(isMemoryExtracting(DATE)).toBe(true);
    expect(getMemoryExtractionResult(DATE)).toBeNull();

    expect(
      completeMemoryExtraction(DATE, second as string, result),
    ).toBe(true);
    expect(getMemoryExtractionResult(DATE)).toEqual(result);
  });

  it("切日后旧任务完成仍保留结果，供返回该日期时消费", () => {
    const token = beginMemoryExtraction(DATE);
    finishMemoryExtraction(DATE, token as string);

    const result = buildResult();
    expect(
      completeMemoryExtraction(DATE, token as string, result),
    ).toBe(true);

    expect(getMemoryExtractionResult(DATE)).toEqual(result);
  });

  it("结果跨组件保留，新订阅者可直接消费", () => {
    const oldListener = vi.fn();
    const unsubscribeOld = subscribeMemoryExtraction(oldListener);

    const token = beginMemoryExtraction(DATE);
    completeMemoryExtraction(DATE, token as string, buildResult());

    // 旧 Workspace 卸载
    unsubscribeOld();

    const newListener = vi.fn();
    const unsubscribeNew = subscribeMemoryExtraction(newListener);

    expect(getMemoryExtractionResult(DATE)).toEqual(buildResult());
    clearMemoryExtractionResult(DATE);
    expect(getMemoryExtractionResult(DATE)).toBeNull();
    expect(newListener).toHaveBeenCalled();

    unsubscribeNew();
  });

  it("不同日期互不影响", () => {
    expect(beginMemoryExtraction(DATE)).toEqual(expect.any(String));
    expect(beginMemoryExtraction(OTHER_DATE)).toEqual(expect.any(String));

    finishMemoryExtraction(DATE, "not-a-token");
    expect(isMemoryExtracting(DATE)).toBe(true);
    expect(isMemoryExtracting(OTHER_DATE)).toBe(true);
  });

  it("服务端快照始终为未提取", () => {
    expect(getMemoryExtractionServerSnapshot()).toBe(false);
  });
});
