import { describe, expect, it } from "vitest";
import {
  createScrollRecordingGate,
  resolveScrollRestore,
} from "@/hooks/use-page-state";

describe("resolveScrollRestore", () => {
  it("savedY 为 0 时也显式回到顶部", () => {
    expect(
      resolveScrollRestore({
        restore: true,
        ready: true,
        restored: false,
        savedY: 0,
      }),
    ).toEqual({ y: 0 });
  });

  it("不恢复时显式回到顶部，避免继承上一页的底部位置", () => {
    expect(
      resolveScrollRestore({
        restore: false,
        ready: true,
        restored: false,
        savedY: 320,
      }),
    ).toEqual({ y: 0 });
  });

  it("数据未就绪或已经恢复过时继续等待", () => {
    expect(
      resolveScrollRestore({
        restore: true,
        ready: false,
        restored: false,
        savedY: 320,
      }),
    ).toBeNull();
    expect(
      resolveScrollRestore({
        restore: true,
        ready: true,
        restored: true,
        savedY: 320,
      }),
    ).toBeNull();
  });
});

describe("createScrollRecordingGate", () => {
  it("恢复完成前保持关闭，解锁后才允许写入", () => {
    const gate = createScrollRecordingGate();

    expect(gate.isOpen()).toBe(false);

    gate.unlock();
    expect(gate.isOpen()).toBe(true);

    gate.lock();
    expect(gate.isOpen()).toBe(false);
  });
});
