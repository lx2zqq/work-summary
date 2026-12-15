"use client";

import { ChevronDown, ChevronRight, Clock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMemoryRemaining } from "@/lib/memory";
import { invalidateRouterCache } from "@/lib/router-cache";
import type { Memory } from "@/lib/types";
import { cn } from "@/lib/utils";

const DEFAULT_VISIBLE = 4;

type Props = {
  memories: Memory[];
  /** 把一条跟进句追加到左侧流水账 */
  onAddToToday: (memory: Memory) => void;
  /** 已记入今天流水账的提醒 ID，按钮显示为已记入并禁用 */
  addedIds?: Set<string>;
  /** 自定义判断某条提醒是否已记入，优先级高于 addedIds */
  isAdded?: (memory: Memory) => boolean;
  /** 归档成功后同步父组件的本地列表 */
  onArchived?: (id: string) => void;
  /** 演示模式用内存实现替代真实接口 */
  archiveMemory?: (id: string) => Promise<unknown>;
  /** 生成或切日期间禁用「记入今天」 */
  addDisabled?: boolean;
  /** 受控收起状态；不传时沿用组件内部状态 */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** 受控「展开其余」状态；不传时沿用组件内部状态 */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

/**
 * 首页左侧的「近期跟进」轻提醒。
 * 只展示仍有效、快到期的阶段性记忆；无数据时不占位。
 */
export function FollowUpRemindersCard({
  memories,
  onAddToToday,
  addedIds,
  isAdded,
  onArchived,
  archiveMemory,
  addDisabled = false,
  collapsed: controlledCollapsed,
  onCollapsedChange,
  expanded: controlledExpanded,
  onExpandedChange,
}: Props) {
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(false);
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(false);
  const collapsed = controlledCollapsed ?? uncontrolledCollapsed;
  const expanded = controlledExpanded ?? uncontrolledExpanded;
  const [archivedIds, setArchivedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const archiveLockRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  const visible = memories.filter((memory) => !archivedIds.has(memory.id));

  if (visible.length === 0) return null;

  const shown = expanded ? visible : visible.slice(0, DEFAULT_VISIBLE);
  const hiddenCount = visible.length - shown.length;
  const busy = busyId !== null;

  function handleToggleCollapsed() {
    const next = !collapsed;

    if (controlledCollapsed === undefined) {
      setUncontrolledCollapsed(next);
    }
    onCollapsedChange?.(next);
  }

  function handleToggleExpanded() {
    const next = !expanded;

    if (controlledExpanded === undefined) {
      setUncontrolledExpanded(next);
    }
    onExpandedChange?.(next);
  }

  async function handleArchive(memory: Memory) {
    if (archiveLockRef.current) return;

    archiveLockRef.current = true;
    setBusyId(memory.id);

    try {
      if (archiveMemory) {
        await archiveMemory(memory.id);
      } else {
        const response = await fetch(
          `/api/memories/${memory.id}/lifecycle`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "archive" }),
          },
        );
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
        };

        if (!response.ok) {
          throw new Error(data.error || "操作失败");
        }

        invalidateRouterCache();
      }

      if (!mountedRef.current) return;

      setArchivedIds((previous) => {
        const next = new Set(previous);
        next.add(memory.id);
        return next;
      });
      onArchived?.(memory.id);
      toast.success("已归档");
    } catch (error) {
      if (mountedRef.current) {
        toast.error(error instanceof Error ? error.message : "操作失败");
      }
    } finally {
      archiveLockRef.current = false;
      if (mountedRef.current) setBusyId(null);
    }
  }

  return (
    <section className="paper-card overflow-hidden" aria-label="近期跟进">
      <header className="flex items-center justify-between gap-2 border-b border-line/60 px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-butter-soft text-warning-deep">
            <Clock className="h-3.5 w-3.5" />
          </span>
          <h2 className="text-sm font-semibold text-ink">近期跟进</h2>
          <span className="text-[11px] text-ink-soft">
            {visible.length} 条
          </span>
        </div>

        <button
          type="button"
          onClick={handleToggleCollapsed}
          aria-expanded={!collapsed}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-ink-soft underline-offset-2 hover:underline"
        >
          {collapsed ? "展开" : "收起"}
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </header>

      {collapsed ? null : (
        <div className="px-3 py-2.5 sm:px-4">
          <ul className="space-y-2">
            {shown.map((memory) => {
              const remaining = formatMemoryRemaining(memory.expiresAt);
              const urgent = remaining === "今天到期";
              const added = isAdded
                ? isAdded(memory)
                : Boolean(addedIds?.has(memory.id));

              return (
                <li
                  key={memory.id}
                  className="rounded-xl border border-line/60 bg-cream/40 px-3 py-2.5"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-ink">
                          {memory.scope === "general"
                            ? "通用"
                            : memory.studentName?.trim() || "学生"}
                        </span>
                        <Badge tone="stone">{memory.category}</Badge>
                        {remaining ? (
                          <span
                            className={cn(
                              "text-[11px]",
                              urgent
                                ? "font-medium text-warning-deep"
                                : "text-ink-soft",
                            )}
                          >
                            {remaining}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-ink">
                        {memory.content}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onAddToToday(memory)}
                        disabled={addDisabled || added}
                      >
                        {added ? "已记入" : "记入今天"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          void handleArchive(memory);
                        }}
                        loading={busyId === memory.id}
                        disabled={busy}
                      >
                        已完成
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          {hiddenCount > 0 || (expanded && visible.length > DEFAULT_VISIBLE) ? (
            <button
              type="button"
              onClick={handleToggleExpanded}
              className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-ink-soft underline-offset-2 hover:underline"
            >
              {expanded ? "收起列表" : `展开其余 ${hiddenCount} 条`}
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 transition-transform",
                  expanded && "rotate-180",
                )}
              />
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
