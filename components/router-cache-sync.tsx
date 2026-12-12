"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { subscribeRouterCacheInvalidation } from "@/lib/router-cache";

/**
 * 挂在 AppShell 上，真实写操作完成后刷新当前路由。
 * 组件不随页面切换卸载，后台任务完成时也能触发刷新。
 */
export function RouterCacheSync() {
  const router = useRouter();

  useEffect(
    () =>
      subscribeRouterCacheInvalidation(() => {
        router.refresh();
      }),
    [router],
  );

  return null;
}
