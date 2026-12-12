"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import {
  getPageScrollY,
  setPageScrollY,
  setPageState,
} from "@/lib/page-state-store";

/**
 * 把页面 UI 状态同步到模块缓存。
 * snapshot 必须是可 JSON 序列化的普通对象（Set 先转数组），
 * 序列化结果同时作为变更指纹，避免每次渲染都写缓存。
 */
export function usePersistedPageState<T extends object>(
  pageKey: string,
  snapshot: T,
  { enabled = true }: { enabled?: boolean } = {},
): void {
  const serialized = JSON.stringify(snapshot);

  useEffect(() => {
    // 一次性查看态（例如学生深链）不覆盖列表页的常规缓存
    if (!enabled) return;
    setPageState(pageKey, JSON.parse(serialized) as T);
  }, [enabled, pageKey, serialized]);
}

type ScrollOptions = {
  /** 是否在挂载并渲染完成后恢复上次位置 */
  restore?: boolean;
  /** 异步数据未就绪时先不恢复，避免列表高度不足被截断 */
  ready?: boolean;
};

export type ScrollRecordingGate = {
  isOpen: () => boolean;
  lock: () => void;
  unlock: () => void;
};

/**
 * 滚动记录闸门。
 * 恢复滚动前浏览器可能因页面高度变化触发裁切滚动，
 * 这些事件不能写回缓存，否则会把别的页面位置记串。
 */
export function createScrollRecordingGate(): ScrollRecordingGate {
  let open = false;

  return {
    isOpen: () => open,
    lock: () => {
      open = false;
    },
    unlock: () => {
      open = true;
    },
  };
}

/**
 * 计算挂载时的滚动恢复目标；null 表示继续等待。
 * 目标值为 0 也必须显式滚动，否则切页后可能继承上一页的底部位置。
 */
export function resolveScrollRestore(input: {
  restore: boolean;
  ready: boolean;
  restored: boolean;
  savedY: number;
}): { y: number } | null {
  if (input.restored) return null;
  // 一次性查看（如学生深链）显式回顶，不恢复列表页的滚动位置
  if (!input.restore) return { y: 0 };
  if (!input.ready) return null;

  return { y: input.savedY };
}

export function usePageScrollState(
  pageKey: string,
  { restore = true, ready = true }: ScrollOptions = {},
): void {
  const recordingGateRef = useRef(createScrollRecordingGate());
  const restoredPageKeyRef = useRef<string | null>(null);

  // 用 layout effect 保证路由切换时先于 Next.js 的 scrollTo(0, 0) 移除监听
  useLayoutEffect(() => {
    const gate = recordingGateRef.current;
    gate.lock();

    let frame: number | null = null;

    const handleScroll = () => {
      // 恢复完成前忽略滚动，避免浏览器裁切产生的高度变化把错误位置写回缓存
      if (!gate.isOpen() || frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        setPageScrollY(pageKey, window.scrollY);
      });
    };

    window.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      window.removeEventListener("scroll", handleScroll);

      // 卸载前还有未落盘的位移时补存一次；
      // StrictMode 首次清理时没有待处理帧，不会误写 0 覆盖旧位置
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        setPageScrollY(pageKey, window.scrollY);
      }
    };
  }, [pageKey]);

  useEffect(() => {
    const alreadyRestored = restoredPageKeyRef.current === pageKey;
    const target = resolveScrollRestore({
      restore,
      ready,
      restored: alreadyRestored,
      savedY: getPageScrollY(pageKey),
    });

    if (!target) {
      // effect 重跑时恢复早已完成，确保闸门处于打开状态
      if (alreadyRestored) recordingGateRef.current.unlock();
      return;
    }

    const gate = recordingGateRef.current;
    gate.lock();

    let secondFrame: number | null = null;
    let finished = false;

    const firstFrame = window.requestAnimationFrame(() => {
      window.scrollTo(0, target.y);
      // scrollTo 触发的 scroll 事件会在下一帧前派发，等双 rAF 完成后再放开记录
      secondFrame = window.requestAnimationFrame(() => {
        finished = true;
        restoredPageKeyRef.current = pageKey;
        gate.unlock();
      });
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
      // 恢复没走完就被清理：保持锁定，别把中间态写回缓存
      if (!finished) gate.lock();
    };
  }, [pageKey, ready, restore]);
}
