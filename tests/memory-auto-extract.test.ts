import { describe, expect, it } from "vitest";
import {
  createMemoryExtractSignature,
  runAutoMemoryExtract,
  shouldKeepaliveMemoryExtract,
  shouldSaveBeforeMemoryExtract,
  shouldTriggerMemoryAutoExtract,
  type MemoryExtractState,
} from "@/lib/memory-auto-extract";

const CONTENT = "今天跟陈一鸣妈妈沟通了数学课。";
const SIGNATURE = createMemoryExtractSignature(CONTENT);

describe("createMemoryExtractSignature", () => {
  it("同一份正文生成相同签名", () => {
    expect(createMemoryExtractSignature(`  ${CONTENT}  `)).toBe(SIGNATURE);
  });

  it("正文修改后签名变化", () => {
    expect(
      createMemoryExtractSignature(`${CONTENT}下周继续跟进。`),
    ).not.toBe(SIGNATURE);
  });
});

describe("shouldTriggerMemoryAutoExtract", () => {
  const base = {
    enabled: true,
    extracting: false,
    signature: SIGNATURE,
    lastTriggeredSignature: null,
  };

  it("首次复制触发", () => {
    expect(shouldTriggerMemoryAutoExtract(base)).toBe(true);
  });

  it("相同正文再次复制不触发", () => {
    expect(
      shouldTriggerMemoryAutoExtract({
        ...base,
        lastTriggeredSignature: SIGNATURE,
      }),
    ).toBe(false);
  });

  it("内容变更后再次复制触发", () => {
    expect(
      shouldTriggerMemoryAutoExtract({
        ...base,
        signature: createMemoryExtractSignature(`${CONTENT}补充一句。`),
        lastTriggeredSignature: SIGNATURE,
      }),
    ).toBe(true);
  });

  it("记忆关闭或正在提取时不触发", () => {
    expect(
      shouldTriggerMemoryAutoExtract({ ...base, enabled: false }),
    ).toBe(false);
    expect(
      shouldTriggerMemoryAutoExtract({ ...base, extracting: true }),
    ).toBe(false);
  });
});

describe("shouldSaveBeforeMemoryExtract", () => {
  it("内容没改且已有保存记录时不重复保存", () => {
    expect(
      shouldSaveBeforeMemoryExtract({
        dirty: false,
        savedAt: "2026-12-08T06:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("内容有改动时先保存", () => {
    expect(
      shouldSaveBeforeMemoryExtract({
        dirty: true,
        savedAt: "2026-12-08T06:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("从未保存过时先保存", () => {
    expect(
      shouldSaveBeforeMemoryExtract({ dirty: false, savedAt: null }),
    ).toBe(true);
  });
});

describe("shouldKeepaliveMemoryExtract", () => {
  it("普通请求使用 keepalive", () => {
    expect(
      shouldKeepaliveMemoryExtract(
        JSON.stringify({ date: "2026-12-05", force: false }),
      ),
    ).toBe(true);
  });

  it("按 UTF-8 字节数判断，恰好 60KB 内仍可用", () => {
    expect(shouldKeepaliveMemoryExtract("中".repeat(20_480))).toBe(true);
    expect(shouldKeepaliveMemoryExtract("中".repeat(20_481))).toBe(false);
  });

  it("超过 60KB 回退普通 fetch", () => {
    expect(shouldKeepaliveMemoryExtract("a".repeat(61_441))).toBe(false);
  });
});

describe("runAutoMemoryExtract", () => {
  function state(): MemoryExtractState {
    return { lastTriggeredSignature: null };
  }

  it("成功后登记签名，相同内容不再重复触发", async () => {
    const current = state();

    await expect(
      runAutoMemoryExtract({
        signature: SIGNATURE,
        state: current,
        extract: async () => true,
      }),
    ).resolves.toBe(true);

    expect(current.lastTriggeredSignature).toBe(SIGNATURE);
    expect(
      shouldTriggerMemoryAutoExtract({
        enabled: true,
        extracting: false,
        signature: SIGNATURE,
        lastTriggeredSignature: current.lastTriggeredSignature,
      }),
    ).toBe(false);
  });

  it("提取失败时回滚签名，下次复制可以重试", async () => {
    const current = state();

    await expect(
      runAutoMemoryExtract({
        signature: SIGNATURE,
        state: current,
        extract: async () => false,
      }),
    ).resolves.toBe(false);

    expect(current.lastTriggeredSignature).toBeNull();
  });

  it("提取抛错不会把异常抛给复制流程", async () => {
    const current = state();

    await expect(
      runAutoMemoryExtract({
        signature: SIGNATURE,
        state: current,
        extract: async () => {
          throw new Error("AI unavailable");
        },
      }),
    ).resolves.toBe(false);

    expect(current.lastTriggeredSignature).toBeNull();
  });

  it("触发后立即登记签名，不等待提取完成", async () => {
    const current = state();
    let resolveExtract: (value: boolean) => void = () => {};
    const pending = runAutoMemoryExtract({
      signature: SIGNATURE,
      state: current,
      extract: () =>
        new Promise<boolean>((resolve) => {
          resolveExtract = resolve;
        }),
    });

    // 提取还没结束，复制流程已经可以继续
    expect(current.lastTriggeredSignature).toBe(SIGNATURE);

    resolveExtract(true);
    await expect(pending).resolves.toBe(true);
  });
});
