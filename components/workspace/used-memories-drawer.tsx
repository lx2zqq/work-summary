"use client";

import { ArrowRight, Brain } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { formatMemoryImportance } from "@/lib/memory";
import type { MemoryPromptItem } from "@/lib/types";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  memories: MemoryPromptItem[];
  /** 追问态与成品态使用不同标题 */
  scene: "questions" | "draft";
  demoMode?: boolean;
};

export function UsedMemoriesDrawer({
  open,
  onOpenChange,
  memories,
  scene,
  demoMode = false,
}: Props) {
  const title =
    scene === "questions" ? "本轮追问用到的记忆" : "本次复盘用到的记忆";

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        leading={
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-paper text-brand-deep ring-1 ring-line/60">
            <Brain className="h-4 w-4" />
          </div>
        }
        title={`${title}（${memories.length} 条）`}
      >
        {memories.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line/70 bg-cream/40 px-4 py-10 text-center text-xs leading-relaxed text-ink-soft">
            本轮未调用到已有长期记忆
          </div>
        ) : (
          <div className="space-y-2">
            {memories.map((memory) => {
              const importance = formatMemoryImportance(memory.importance);

              return (
                <div
                  key={memory.id}
                  className="rounded-xl border border-line/60 bg-cream/40 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={memory.scope === "student" ? "blue" : "stone"}
                    >
                      {memory.studentName?.trim() || "通用"}
                    </Badge>
                    <Badge tone="stone">{memory.category}</Badge>
                    <span
                      className="flex items-center gap-1 text-[10px] text-ink-soft"
                      title={`重要度：${importance.label}`}
                      aria-label={`重要度：${importance.label}`}
                    >
                      <span className="tracking-[0.18em] text-brand-deep">
                        {importance.dots}
                      </span>
                      {importance.label}
                    </span>
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-ink">
                    {memory.content}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-5 border-t border-line/60 pt-3">
          <Link
            href={demoMode ? "/login" : "/memories"}
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-deep hover:underline"
          >
            前往全部记忆库管理
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
