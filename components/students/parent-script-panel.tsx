"use client";

import { ChevronDown, ChevronUp, MessageCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { copyText } from "@/lib/clipboard";
import { buildDemoParentScript } from "@/lib/demo-parent-script";
import { isMemoryActiveUnexpired } from "@/lib/memory";
import {
  changeParentScriptScenario,
  changeParentScriptTone,
  fillParentScriptExtraNoteFromRenewalPlan,
  getParentScriptCache,
  getParentScriptCacheEntry,
  getParentScriptKey,
  MAX_PARENT_SCRIPT_EXTRA_NOTE_CHARS,
  resolveNextDemoVariant,
  saveGeneratedParentScript,
  setParentScriptOpen,
  updateParentScriptExtraNote,
  updateParentScriptText,
  type ParentScriptCache,
  type ParentScriptCacheEntry,
  type ParentScriptCacheRef,
} from "@/lib/parent-script-cache";
import type {
  Memory,
  ParentScriptScenario,
  ParentScriptTone,
  ReviewSnippet,
  Student,
} from "@/lib/types";

const SCENARIO_OPTIONS: Array<{
  value: ParentScriptScenario;
  label: string;
}> = [
  { value: "feedback", label: "学情反馈" },
  { value: "renewal", label: "续费切入" },
  { value: "referral", label: "转介绍" },
];

const TONE_OPTIONS: Array<{ value: ParentScriptTone; label: string }> = [
  { value: "warm", label: "温和自然" },
  { value: "concise", label: "简短直接" },
];

type Props = {
  student: Student;
  memories: Memory[];
  reviews: ReviewSnippet[];
  demoMode?: boolean;
  /** 可选注入缓存 ref，方便单测隔离；默认读写模块级缓存 */
  cache?: ParentScriptCacheRef;
};

export function ParentScriptPanel({
  student,
  memories,
  reviews,
  demoMode = false,
  cache,
}: Props) {
  const cacheMap: ParentScriptCache = cache
    ? cache.current
    : getParentScriptCache(demoMode);
  const studentId = student.id;

  const [entry, setEntryState] = useState<ParentScriptCacheEntry>(() =>
    getParentScriptCacheEntry(cacheMap, studentId),
  );
  const [loading, setLoading] = useState<"new" | "regenerate" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  function updateEntry(
    updater: (current: ParentScriptCacheEntry) => ParentScriptCacheEntry,
  ) {
    setEntryState((current) => {
      const next = updater(current);
      cacheMap.set(studentId, next);
      return next;
    });
  }

  const open = entry.open ?? false;
  const currentKey = getParentScriptKey(entry.scenario, entry.tone);
  const currentScript = entry.scripts[currentKey];
  const script = currentScript?.script ?? "";
  const hasGeneratedScript = currentScript !== undefined;
  const hasScriptMaterials =
    memories.some((memory) => isMemoryActiveUnexpired(memory)) ||
    reviews.length > 0 ||
    Boolean(entry.extraNote.trim());

  function handleToggleOpen() {
    updateEntry((current) => setParentScriptOpen(current, !(current.open ?? false)));
  }

  function handleScenarioChange(scenario: ParentScriptScenario) {
    if (loading !== null) return;
    setError(null);
    updateEntry((current) => changeParentScriptScenario(current, scenario));
  }

  function handleToneChange(tone: ParentScriptTone) {
    if (loading !== null) return;
    setError(null);
    updateEntry((current) => changeParentScriptTone(current, tone));
  }

  function handleFillRenewalPlan() {
    if (loading !== null) return;
    updateEntry((current) =>
      fillParentScriptExtraNoteFromRenewalPlan(current, student.renewalPlan),
    );
  }

  async function handleGenerate(regenerate: boolean) {
    if (loading !== null) return;

    const scenario = entry.scenario;
    const tone = entry.tone;
    const extraNote = entry.extraNote.trim();
    const hasMaterials =
      memories.some((memory) => isMemoryActiveUnexpired(memory)) ||
      reviews.length > 0 ||
      Boolean(extraNote);

    if (!hasMaterials) return;

    const key = getParentScriptKey(scenario, tone);
    const cached = entry.scripts[key];
    const mode = regenerate ? "regenerate" : "new";
    const previousScript = regenerate
      ? Array.from((cached?.script ?? "").trim()).slice(0, 600).join("")
      : "";
    const nextVariant = resolveNextDemoVariant(cached, regenerate);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(mode);
    setError(null);

    try {
      let nextScript: string;

      if (demoMode) {
        nextScript = buildDemoParentScript(
          {
            studentName: student.name,
            grade: student.grade,
            subjects: student.subjects,
            scenario,
            tone,
            extraNote,
          },
          nextVariant,
        );
      } else {
        const response = await fetch(
          `/api/students/${student.id}/parent-script`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              scenario,
              tone,
              extraNote: extraNote || undefined,
              previousScript: previousScript || undefined,
            }),
            signal: controller.signal,
          },
        );
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          script?: string;
        };

        if (
          !response.ok ||
          typeof data.script !== "string" ||
          !data.script.trim()
        ) {
          throw new Error(data.error || "生成失败，请稍后重试");
        }

        nextScript = data.script;
      }

      if (
        controller.signal.aborted ||
        abortRef.current !== controller
      ) {
        return;
      }

      updateEntry((current) =>
        saveGeneratedParentScript(
          current,
          scenario,
          tone,
          nextScript,
          nextVariant,
        ),
      );
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        return;
      }
      if (abortRef.current !== controller) return;

      if (mountedRef.current) {
        setError(
          error instanceof Error ? error.message : "生成失败，请稍后重试",
        );
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        if (mountedRef.current) setLoading(null);
      }
    }
  }

  async function handleCopyScript() {
    if (!script.trim()) return;

    const copied = await copyText(script);
    if (copied) {
      toast.success("已复制");
    } else {
      toast.error("复制失败，请手动复制");
    }
  }

  return (
    <section className="mt-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-ink-soft">
          <MessageCircle className="h-3.5 w-3.5" />
          家长沟通话术
        </h3>
        <button
          type="button"
          onClick={handleToggleOpen}
          aria-expanded={open}
          className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-brand-deep hover:underline"
        >
          {open ? "收起" : "展开"}
          {open ? (
            <ChevronUp className="h-3 w-3" />
          ) : (
            <ChevronDown className="h-3 w-3" />
          )}
        </button>
      </div>

      {open ? (
        <div className="mt-2 space-y-2.5 rounded-xl border border-line/60 bg-cream/40 p-3">
          <Segmented<ParentScriptScenario>
            options={SCENARIO_OPTIONS}
            value={entry.scenario}
            onChange={handleScenarioChange}
            ariaLabel="话术场景"
            disabled={loading !== null}
            className="w-full [&>button]:flex-1 [&>button]:px-2.5 [&>button]:py-1 [&>button]:text-xs"
          />

          <Segmented<ParentScriptTone>
            options={TONE_OPTIONS}
            value={entry.tone}
            onChange={handleToneChange}
            ariaLabel="话术语气"
            disabled={loading !== null}
            className="[&>button]:px-2.5 [&>button]:py-1 [&>button]:text-xs"
          />

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`parent-script-note-${student.id}`}
                className="block text-[11px] text-ink-soft"
              >
                补充要点（选填）
              </label>
              {student.renewalPlan?.trim() ? (
                <button
                  type="button"
                  onClick={handleFillRenewalPlan}
                  disabled={loading !== null}
                  className="shrink-0 text-[11px] text-brand-deep hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline"
                >
                  填入续费计划
                </button>
              ) : null}
            </div>
            <Textarea
              id={`parent-script-note-${student.id}`}
              value={entry.extraNote}
              onChange={(event) => {
                const value = event.target.value;
                updateEntry((current) =>
                  updateParentScriptExtraNote(current, value),
                );
              }}
              placeholder="如：下个月课时快完了、这周自习很认真"
              rows={2}
              maxLength={MAX_PARENT_SCRIPT_EXTRA_NOTE_CHARS}
              className="bg-paper text-xs"
              disabled={loading !== null}
            />
          </div>

          {!hasScriptMaterials ? (
            <p className="text-[11px] text-ink-soft">
              暂无近期记录，填一句补充要点即可生成
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button
              size="sm"
              loading={loading === "new"}
              disabled={!hasScriptMaterials || loading !== null}
              onClick={() => void handleGenerate(false)}
            >
              生成话术
            </Button>
          </div>

          {error ? (
            <p className="text-[11px] text-danger">{error}</p>
          ) : null}

          {hasGeneratedScript ? (
            <div className="space-y-2">
              <Textarea
                value={script}
                onChange={(event) => {
                  const value = event.target.value;
                  updateEntry((current) =>
                    updateParentScriptText(current, value),
                  );
                }}
                rows={5}
                maxLength={600}
                className="bg-paper text-[13px]"
                aria-label="家长沟通话术"
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!script.trim()}
                  onClick={() => void handleCopyScript()}
                >
                  复制
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  loading={loading === "regenerate"}
                  disabled={loading !== null}
                  onClick={() => void handleGenerate(true)}
                >
                  换一版
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
