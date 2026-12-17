"use client";

import {
  Brain,
  CalendarRange,
  ClipboardList,
  History,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { todayISO } from "@/lib/date";
import {
  getSelectedDate,
  getSelectedDateServerSnapshot,
  subscribeSelectedDate,
} from "@/lib/selected-date";
import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

const NAV: NavItem[] = [
  { href: "/", label: "今日复盘", icon: ClipboardList },
  { href: "/history", label: "历史", icon: History },
  { href: "/weekly", label: "周报", icon: CalendarRange },
  { href: "/memories", label: "记忆", icon: Brain },
  { href: "/students", label: "学生", icon: Users },
  { href: "/settings", label: "设置", icon: Settings },
];

/**
 * 统一计算导航高亮和链接地址。
 * 演示路由（/demo/*）去掉前缀后按同一套规则匹配，保证游客也能看到选中态。
 */
function useNavState(basePath: string) {
  const pathname = usePathname() ?? "/";
  const selectedDate = useSyncExternalStore(
    subscribeSelectedDate,
    getSelectedDate,
    getSelectedDateServerSnapshot,
  );

  const relative =
    basePath && pathname.startsWith(basePath)
      ? pathname.slice(basePath.length) || "/"
      : pathname;

  const isActive = (href: string) => {
    const matches = (base: string) =>
      relative === base || relative.startsWith(`${base}/`);

    if (href === "/") return relative === "/";

    // 话术库是设置的子页面，进入后仍保持「设置」高亮
    return matches(href) || (href === "/settings" && matches("/phrases"));
  };

  const hrefFor = (href: string) => {
    if (href !== "/") return `${basePath}${href}`;
    if (basePath) return basePath;

    const date =
      selectedDate && selectedDate !== todayISO() ? selectedDate : null;

    return date ? `/?date=${date}` : "/";
  };

  return { isActive, hrefFor };
}

export function BrandHomeLink({
  basePath = "",
  className,
  children,
}: {
  basePath?: string;
  className?: string;
  children: ReactNode;
}) {
  const { hrefFor } = useNavState(basePath);

  return (
    <Link href={hrefFor("/")} className={className}>
      {children}
    </Link>
  );
}

export function DesktopNav({ basePath = "" }: { basePath?: string }) {
  const { isActive, hrefFor } = useNavState(basePath);

  return (
    <nav className="hidden items-center gap-0.5 md:flex">
      {NAV.map((item) => {
        const Icon = item.icon;
        const active = isActive(item.href);

        return (
          <Link
            key={item.href}
            href={hrefFor(item.href)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
              active
                ? "bg-brand-soft text-brand-deep"
                : "text-ink-soft hover:bg-cream-deep/60 hover:text-ink",
            )}
          >
            <Icon className="h-4 w-4" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "file",
  "range",
  "color",
  "hidden",
  "image",
]);

/** 判断聚焦目标是否为会唤起软键盘的文本输入控件 */
function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLTextAreaElement) {
    if (target.readOnly || target.disabled) return false;
    return true;
  }
  if (target instanceof HTMLInputElement) {
    if (target.readOnly || target.disabled) return false;
    const type = (target.getAttribute("type") ?? "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return Boolean(target.closest('[contenteditable="true"]'));
}

const FOCUS_RESTORE_DELAY = 100;
const POINTER_RECHECK_DELAY = 100;
const KEYBOARD_OPEN_DELTA = 120;
const KEYBOARD_CLOSE_DELTA = 80;

function getViewportSize() {
  return {
    width: window.visualViewport?.width ?? window.innerWidth,
    height: window.visualViewport?.height ?? window.innerHeight,
  };
}

export function MobileNav({ basePath = "" }: { basePath?: string }) {
  const { isActive, hrefFor } = useNavState(basePath);
  const pathname = usePathname();
  const [inputFocused, setInputFocused] = useState(false);
  const [prevPathname, setPrevPathname] = useState(pathname);

  // 路由切换时立即重置底栏状态；对应 effect 会随之清理定时器和键盘标记
  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    setInputFocused(false);
  }

  // 微信内置浏览器和部分安卓 WebView 不遵守 interactive-widget，输入时主动收起底栏兜底
  useEffect(() => {
    let focusOutTimer: number | null = null;
    let pointerTimer: number | null = null;
    let keyboardOpen = false;
    let { width: lastWidth, height: baselineHeight } = getViewportSize();

    const clearFocusOutTimer = () => {
      if (focusOutTimer !== null) {
        window.clearTimeout(focusOutTimer);
        focusOutTimer = null;
      }
    };

    const clearPointerTimer = () => {
      if (pointerTimer !== null) {
        window.clearTimeout(pointerTimer);
        pointerTimer = null;
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (!isTextInputTarget(event.target)) return;
      clearFocusOutTimer();
      setInputFocused(true);
    };

    const handleFocusOut = () => {
      clearFocusOutTimer();
      // 延迟恢复，避免从一个输入框直接切到另一个时底栏闪烁
      focusOutTimer = window.setTimeout(() => {
        focusOutTimer = null;
        if (isTextInputTarget(document.activeElement)) return;
        keyboardOpen = false;
        setInputFocused(false);
      }, FOCUS_RESTORE_DELAY);
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (isTextInputTarget(event.target)) return;
      clearPointerTimer();
      // 点击非输入区域后重新校验，兜底模态框关闭或输入框被卸载未触发 focusout
      pointerTimer = window.setTimeout(() => {
        pointerTimer = null;
        if (isTextInputTarget(document.activeElement)) return;
        keyboardOpen = false;
        setInputFocused(false);
      }, POINTER_RECHECK_DELAY);
    };

    const handleViewportChange = () => {
      const { width, height } = getViewportSize();

      // 宽度变化（含横竖屏切换）时重置基线
      if (width !== lastWidth) {
        lastWidth = width;
        baselineHeight = height;
        keyboardOpen = false;
        return;
      }

      if (keyboardOpen) {
        // 视口回升至基线 80px 以内，视为用户手动收起键盘（不强制 blur）
        if (baselineHeight - height <= KEYBOARD_CLOSE_DELTA) {
          keyboardOpen = false;
          setInputFocused(false);
        }
        return;
      }

      if (!isTextInputTarget(document.activeElement)) {
        // 非输入态记录较大高度，抵消地址栏伸缩 50-60px 的波动
        baselineHeight = Math.max(baselineHeight, height);
        return;
      }

      if (baselineHeight - height > KEYBOARD_OPEN_DELTA) {
        keyboardOpen = true;
        setInputFocused(true);
      }
    };

    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleFocusOut);
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("orientationchange", handleViewportChange);
    window.visualViewport?.addEventListener("resize", handleViewportChange);

    return () => {
      clearFocusOutTimer();
      clearPointerTimer();
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("orientationchange", handleViewportChange);
      window.visualViewport?.removeEventListener("resize", handleViewportChange);
    };
  }, [pathname]);

  return (
    <nav
      aria-hidden={inputFocused || undefined}
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 border-t border-line/70 bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md transition-[transform,opacity] duration-200 ease-out md:hidden",
        inputFocused && "pointer-events-none translate-y-full opacity-0",
      )}
    >
      <div className="grid grid-cols-6">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);

          return (
            <Link
              key={item.href}
              href={hrefFor(item.href)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex flex-col items-center gap-1 py-2 text-[11px] font-medium transition-colors",
                active ? "text-brand-deep" : "text-ink-soft",
              )}
            >
              <span
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-md transition-colors",
                  active ? "bg-brand-soft" : "bg-transparent",
                )}
              >
                <Icon className="h-[18px] w-[18px]" />
              </span>
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
