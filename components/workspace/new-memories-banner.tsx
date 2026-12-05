"use client";

import { ArrowRight, Brain, X } from "lucide-react";
import Link from "next/link";
import { formatMemoryImportance } from "@/lib/memory";
import type { SavedMemorySummary } from "@/lib/types";
import { cn } from "@/lib/utils";

export function summarizeNewMemories(memories: SavedMemorySummary[]): string {
  const created = memories.filter(
    (memory) => memory.action === "created",
  ).length;
  const updated = memories.length - created;

  if (created > 0 && updated > 0) {
    return `已新增 ${created} 条、更新 ${updated} 条记忆`;
  }

  if (created > 0) {
    return `已记住 ${created} 条新记忆`;
  }

  return `已更新 ${updated} 条记忆`;
}

type Props = {
  memories: SavedMemorySummary[];
  onClose: () => void;
};

export function NewMemoriesBanner({ memories, onClose }: Props) {
  return (
    <section
      role="status"
      aria-live="polite"
      className="panel-swap rounded-2xl border border-line/70 bg-paper/95 p-4 shadow-sm ring-1 ring-brand/10"
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-deep">
            <Brain className="h-4 w-4" />
          </div>
          <h2 className="pt-1 text-sm font-semibold text-ink">
            {summarizeNewMemories(memories)}
          </h2>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href="/memories"
            className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium text-brand-deep transition-colors hover:bg-brand-soft"
          >
            前往记忆库
            <ArrowRight className="h-3 w-3" />
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-lg p-1.5 text-ink-soft transition-colors hover:bg-cream-deep hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      <div
        className={cn(
          "mt-3 space-y-2 pr-1",
          memories.length > 3 && "max-h-56 overflow-y-auto",
        )}
      >
        {memories.map((memory) => {
          const importance = formatMemoryImportance(memory.importance);

          return (
            <div
              key={`${memory.id}-${memory.action}`}
              className="rounded-xl border border-line/60 bg-cream/40 px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-ink-soft">
                <span className="rounded-full bg-paper px-2 py-0.5 font-medium text-ink ring-1 ring-line/60">
                  {memory.studentName?.trim() || "通用"}
                </span>
                <span className="rounded-full bg-paper px-2 py-0.5 font-medium text-ink-soft ring-1 ring-line/60">
                  {memory.category}
                </span>
                <span
                  className="flex items-center gap-1"
                  title={`重要度：${importance.label}`}
                  aria-label={`重要度：${importance.label}`}
                >
                  <span className="tracking-[0.18em] text-brand-deep">
                    {importance.dots}
                  </span>
                  {importance.label}
                </span>
                <span className="ml-auto rounded-full bg-brand-soft px-2 py-0.5 font-medium text-brand-deep">
                  {memory.action === "created" ? "新增" : "更新"}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-ink">
                {memory.content}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
