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
): void {
  const serialized = JSON.stringify(snapshot);

  useEffect(() => {
    setPageState(pageKey, JSON.parse(serialized) as T);
  }, [pageKey, serialized]);
}

type ScrollOptions = {
  /** 是否在挂载并渲染完成后恢复上次位置 */
  restore?: boolean;
  /** 异步数据未就绪时先不恢复，避免列表高度不足被截断 */
  ready?: boolean;
};

export function usePageScrollState(
  pageKey: string,
  { restore = true, ready = true }: ScrollOptions = {},
): void {
  // 用 layout effect 保证路由切换时先于 Next.js 的 scrollTo(0, 0) 移除监听
  useLayoutEffect(() => {
    let frame: number | null = null;

    const handleScroll = () => {
      if (frame !== null) return;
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

  const restoredRef = useRef(false);

  useEffect(() => {
    if (!restore || !ready || restoredRef.current) return;

    const savedY = getPageScrollY(pageKey);
    if (savedY <= 0) {
      restoredRef.current = true;
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      restoredRef.current = true;
      window.scrollTo(0, savedY);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [pageKey, ready, restore]);
}
