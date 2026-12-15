"use client";

import {
  ArrowUpRight,
  Brain,
  ChevronDown,
  ChevronUp,
  FileText,
  MessageCircle,
  Pencil,
  RefreshCw,
  StickyNote,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { Input, Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { avatarTone } from "@/lib/avatar-tone";
import { copyText } from "@/lib/clipboard";
import { formatDateCN } from "@/lib/date";
import { buildDemoParentScript } from "@/lib/demo-parent-script";
import { formatMemoryImportance } from "@/lib/memory";
import { reviewSummary } from "@/lib/review-text";
import { invalidateRouterCache } from "@/lib/router-cache";
import {
  RENEWAL_STATUSES,
  type Memory,
  type MemoryInput,
  type ParentScriptScenario,
  type ParentScriptTone,
  type RenewalStatus,
  type ReviewSnippet,
  type Student,
  type StudentDetailData,
  type StudentStatus,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<
  StudentStatus,
  "green" | "amber" | "blue" | "stone"
> = {
  在读: "green",
  停课: "amber",
  潜在: "blue",
  已结课: "stone",
};

const RENEWAL_TONE: Record<
  RenewalStatus,
  "orange" | "amber" | "stone" | "green"
> = {
  有意向: "orange",
  观望: "amber",
  暂不续费: "stone",
  已续费: "green",
};

/** 父组件持有的详情缓存，避免重复打开同一学生时重复请求 */
type DetailCache = { current: Map<string, StudentDetailData> };

type RenewalDraftState = {
  studentId: string | null;
  status: RenewalStatus | "";
  plan: string;
};

const EMPTY_RENEWAL_DRAFT: RenewalDraftState = {
  studentId: null,
  status: "",
  plan: "",
};

type ReminderTtl = "3" | "7" | "14";

const REMINDER_TTL_OPTIONS: Array<{ value: ReminderTtl; label: string }> = [
  { value: "3", label: "3 天" },
  { value: "7", label: "7 天" },
  { value: "14", label: "14 天" },
];

type ReminderFormState = {
  studentId: string | null;
  open: boolean;
  content: string;
  ttlDays: ReminderTtl;
};

const EMPTY_REMINDER_FORM: ReminderFormState = {
  studentId: null,
  open: false,
  content: "",
  ttlDays: "7",
};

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

type ParentScriptState = {
  studentId: string | null;
  scenario: ParentScriptScenario;
  tone: ParentScriptTone;
  extraNote: string;
  script: string;
  error: string | null;
  demoVariant: 0 | 1;
};

const EMPTY_PARENT_SCRIPT_STATE: ParentScriptState = {
  studentId: null,
  scenario: "feedback",
  tone: "warm",
  extraNote: "",
  script: "",
  error: null,
  demoVariant: 0,
};

function StatsSkeleton() {
  return (
    <div
      className="grid grid-cols-3 rounded-xl border border-line/60 bg-cream/50 px-3 py-3"
      aria-busy="true"
    >
      {[0, 1, 2].map((item) => (
        <div key={item} className="space-y-1.5 text-center">
          <Skeleton className="mx-auto h-5 w-8" />
          <Skeleton className="mx-auto h-3 w-12" />
        </div>
      ))}
    </div>
  );
}

function DetailListSkeleton() {
  return (
    <div className="mt-5 space-y-5" aria-busy="true">
      <div className="space-y-2">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-16 w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-lg" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-14 w-full rounded-lg" />
      </div>
    </div>
  );
}

export function StudentDetail({
  student,
  open,
  onOpenChange,
  onEdit,
  memories,
  reviews,
  demoMode = false,
  detailCache,
  onSaveRenewal,
  onCreateReminder,
}: {
  student: Student | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit?: (student: Student) => void;
  memories: Memory[];
  reviews: ReviewSnippet[];
  demoMode?: boolean;
  detailCache?: DetailCache;
  onSaveRenewal: (input: {
    renewalStatus: RenewalStatus | null;
    renewalPlan: string | null;
  }) => Promise<Student>;
  /** 演示模式：用内存实现创建提醒，正式模式走 /api/memories */
  onCreateReminder?: (input: MemoryInput) => Promise<Memory>;
}) {
  // 只记录异步请求结果；缓存命中时直接读父组件的 detailCache，不重复拉取
  const [result, setResult] = useState<{
    studentId: string;
    requestKey: number;
    data: StudentDetailData | null;
    error: string | null;
  } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [renewalDraft, setRenewalDraft] =
    useState<RenewalDraftState>(EMPTY_RENEWAL_DRAFT);
  const [renewalEditingFor, setRenewalEditingFor] = useState<string | null>(
    null,
  );
  const [savingRenewal, setSavingRenewal] = useState(false);
  const [reminderForm, setReminderForm] =
    useState<ReminderFormState>(EMPTY_REMINDER_FORM);
  const [savingReminder, setSavingReminder] = useState(false);
  const [scriptState, setScriptState] =
    useState<ParentScriptState>(EMPTY_PARENT_SCRIPT_STATE);
  const [scriptOpen, setScriptOpen] = useState(false);
  const [scriptLoading, setScriptLoading] = useState<
    "new" | "regenerate" | null
  >(null);
  const [, setDetailVersion] = useState(0);
  const scriptAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const studentId = student?.id ?? null;

  // 抽屉保持打开时切换学生，立即丢弃上一位学生的编辑态、草稿和生成状态
  const [lastStudentId, setLastStudentId] = useState(studentId);
  if (studentId !== lastStudentId) {
    setLastStudentId(studentId);
    setRenewalEditingFor(null);
    setRenewalDraft(EMPTY_RENEWAL_DRAFT);
    setReminderForm(EMPTY_REMINDER_FORM);
    setSavingReminder(false);
    setScriptState(EMPTY_PARENT_SCRIPT_STATE);
    setScriptOpen(false);
    setScriptLoading(null);
  }

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      scriptAbortRef.current?.abort();
    };
  }, []);

  // 切换学生或关闭抽屉时，取消还在进行的话术生成
  useEffect(() => {
    return () => {
      scriptAbortRef.current?.abort();
    };
  }, [studentId, open]);

  useEffect(() => {
    if (demoMode || !open || !studentId) return;
    if (detailCache?.current.has(studentId)) return;

    const controller = new AbortController();
    const requestKey = reloadKey;

    void (async () => {
      try {
        const response = await fetch(`/api/students/${studentId}`, {
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => null)) as
          | StudentDetailData
          | null;

        if (controller.signal.aborted) return;
        if (!response.ok || !data) throw new Error("加载失败");

        const nextReviews = Array.isArray(data.reviews) ? data.reviews : [];
        const next: StudentDetailData = {
          memories: Array.isArray(data.memories) ? data.memories : [],
          reviews: nextReviews,
          reviewCount:
            typeof data.reviewCount === "number"
              ? data.reviewCount
              : nextReviews.length,
        };

        detailCache?.current.set(studentId, next);
        setResult({ studentId, requestKey, data: next, error: null });
      } catch {
        if (controller.signal.aborted) return;
        setResult({
          studentId,
          requestKey,
          data: null,
          error: "加载失败，请重试",
        });
      }
    })();

    return () => controller.abort();
  }, [demoMode, open, studentId, reloadKey, detailCache]);

  function handleOpenChange(next: boolean) {
    // 关闭时清掉本次请求结果和未保存的草稿，下次打开重新读取
    if (!next) {
      scriptAbortRef.current?.abort();
      setResult(null);
      setRenewalEditingFor(null);
      setRenewalDraft(EMPTY_RENEWAL_DRAFT);
      setReminderForm(EMPTY_REMINDER_FORM);
      setSavingReminder(false);
      setScriptState(EMPTY_PARENT_SCRIPT_STATE);
      setScriptOpen(false);
      setScriptLoading(null);
    }
    onOpenChange(next);
  }

  if (!student) return null;

  // 固定非空引用，供事件处理函数捕获
  const activeStudent = student;

  // 切换学生或外部数据刷新时，用学生自身的值兜底，不额外写 effect
  const currentRenewalDraft: RenewalDraftState =
    renewalDraft.studentId === student.id
      ? renewalDraft
      : {
          studentId: student.id,
          status: student.renewalStatus ?? "",
          plan: student.renewalPlan ?? "",
        };
  const renewalDirty =
    currentRenewalDraft.status !== (student.renewalStatus ?? "") ||
    currentRenewalDraft.plan.trim() !== (student.renewalPlan ?? "");
  const editingRenewal = renewalEditingFor === student.id;

  function startEditingRenewal() {
    setRenewalDraft({
      studentId: activeStudent.id,
      status: activeStudent.renewalStatus ?? "",
      plan: activeStudent.renewalPlan ?? "",
    });
    setRenewalEditingFor(activeStudent.id);
  }

  function cancelEditingRenewal() {
    setRenewalEditingFor(null);
    setRenewalDraft(EMPTY_RENEWAL_DRAFT);
  }

  async function handleSaveRenewal() {
    if (savingRenewal) return;

    const plan = currentRenewalDraft.plan.trim();
    setSavingRenewal(true);

    try {
      const updated = await onSaveRenewal({
        renewalStatus: currentRenewalDraft.status || null,
        renewalPlan: plan || null,
      });

      setRenewalDraft({
        studentId: updated.id,
        status: updated.renewalStatus ?? "",
        plan: updated.renewalPlan ?? "",
      });
      setRenewalEditingFor(null);
      toast.success("续费计划已保存");
    } catch (error) {
      // 组件卸载或请求被取消时不提示错误
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSavingRenewal(false);
    }
  }

  const cached =
    !demoMode && studentId
      ? (detailCache?.current.get(studentId) ?? null)
      : null;
  const currentResult =
    result?.studentId === studentId && result.requestKey === reloadKey
      ? result
      : null;
  const detail = demoMode ? null : cached ?? currentResult?.data ?? null;
  const loadError = currentResult?.error ?? null;
  const loading = !demoMode && Boolean(studentId) && !detail && !loadError;

  const viewMemories = demoMode ? memories : (detail?.memories ?? []);
  const viewReviews = demoMode ? reviews : (detail?.reviews ?? []);
  const totalReviewCount = demoMode
    ? reviews.length
    : (detail?.reviewCount ?? viewReviews.length);
  const lastReview = viewReviews[0]?.reviewDate ?? null;
  const lastReviewShort = lastReview
    ? lastReview.slice(5).replace("-", "/")
    : null;

  const reminderOpen = reminderForm.studentId === student.id && reminderForm.open;
  const hasScriptMaterials =
    viewMemories.length > 0 ||
    viewReviews.length > 0 ||
    Boolean(scriptState.extraNote.trim());

  function startReminder() {
    const plan = (activeStudent.renewalPlan ?? "").trim();
    // 预填只截取前 60 字，避免把整段私人续费计划直接写进可共享的记忆
    const content = Array.from(plan).slice(0, 60).join("");
    setReminderForm({
      studentId: activeStudent.id,
      open: true,
      content,
      ttlDays: "7",
    });
  }

  function cancelReminder() {
    setReminderForm(EMPTY_REMINDER_FORM);
  }

  function mergeMemoryIntoDetail(memory: Memory, targetStudentId: string) {
    const cache = detailCache?.current;
    const cached = cache?.get(targetStudentId);

    if (cache && cached) {
      cache.set(targetStudentId, {
        ...cached,
        memories: [
          memory,
          ...cached.memories.filter((item) => item.id !== memory.id),
        ],
      });
    }

    setResult((current) => {
      if (
        !current ||
        current.studentId !== targetStudentId ||
        !current.data
      ) {
        return current;
      }

      return {
        ...current,
        data: {
          ...current.data,
          memories: [
            memory,
            ...current.data.memories.filter((item) => item.id !== memory.id),
          ],
        },
      };
    });
    setDetailVersion((value) => value + 1);
  }

  async function handleAddReminder() {
    if (savingReminder || reminderForm.studentId !== activeStudent.id) return;

    const content = reminderForm.content.trim();
    if (!content) return;

    const targetId = activeStudent.id;
    const input: MemoryInput = {
      scope: "student",
      studentId: targetId,
      studentName: activeStudent.name,
      category: "报名续费",
      content,
      importance: 2,
      lifecycle: "ephemeral",
      ttlDays: Number(reminderForm.ttlDays) as 3 | 7 | 14,
    };

    setSavingReminder(true);

    try {
      let memory: Memory;

      if (demoMode) {
        if (!onCreateReminder) throw new Error("暂不支持添加提醒");
        memory = await onCreateReminder(input);
      } else {
        const response = await fetch("/api/memories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          memory?: Memory;
        };

        if (!response.ok || !data.memory) {
          throw new Error(data.error || "添加提醒失败");
        }

        memory = data.memory;
        invalidateRouterCache();
      }

      if (!mountedRef.current) return;

      mergeMemoryIntoDetail(memory, targetId);
      setReminderForm(EMPTY_REMINDER_FORM);
      toast.success("已加入首页近期跟进");
    } catch (error) {
      if (mountedRef.current) {
        toast.error(error instanceof Error ? error.message : "添加提醒失败");
      }
    } finally {
      if (mountedRef.current) setSavingReminder(false);
    }
  }

  function updateScriptState(
    updater: (current: ParentScriptState) => ParentScriptState,
  ) {
    setScriptState((current) => {
      const base =
        current.studentId === activeStudent.id
          ? current
          : { ...EMPTY_PARENT_SCRIPT_STATE, studentId: activeStudent.id };
      return updater(base);
    });
  }

  function handleScenarioChange(scenario: ParentScriptScenario) {
    updateScriptState((current) => ({
      ...current,
      scenario,
      script: "",
      error: null,
      demoVariant: 0,
    }));
  }

  function handleToneChange(tone: ParentScriptTone) {
    updateScriptState((current) => ({
      ...current,
      tone,
      script: "",
      error: null,
      demoVariant: 0,
    }));
  }

  async function handleGenerateScript(regenerate: boolean) {
    if (scriptLoading !== null) return;

    const target = activeStudent;
    const baseState: ParentScriptState =
      scriptState.studentId === target.id
        ? scriptState
        : { ...EMPTY_PARENT_SCRIPT_STATE, studentId: target.id };
    const extraNote = baseState.extraNote.trim();

    if (
      viewMemories.length === 0 &&
      viewReviews.length === 0 &&
      !extraNote
    ) {
      return;
    }

    const mode = regenerate ? "regenerate" : "new";
    const previousScript = regenerate
      ? Array.from(baseState.script.trim()).slice(0, 600).join("")
      : "";
    const nextVariant: 0 | 1 = regenerate
      ? baseState.demoVariant === 0
        ? 1
        : 0
      : 0;

    scriptAbortRef.current?.abort();
    const controller = new AbortController();
    scriptAbortRef.current = controller;

    setScriptLoading(mode);
    setScriptState((current) => ({
      ...(current.studentId === target.id
        ? current
        : { ...EMPTY_PARENT_SCRIPT_STATE, studentId: target.id }),
      studentId: target.id,
      error: null,
    }));

    try {
      let nextScript: string;

      if (demoMode) {
        nextScript = buildDemoParentScript(
          {
            studentName: target.name,
            grade: target.grade,
            subjects: target.subjects,
            scenario: baseState.scenario,
            tone: baseState.tone,
            extraNote,
          },
          nextVariant,
        );
      } else {
        const response = await fetch(
          `/api/students/${target.id}/parent-script`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              scenario: baseState.scenario,
              tone: baseState.tone,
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
        scriptAbortRef.current !== controller
      ) {
        return;
      }

      setScriptState((current) =>
        current.studentId === target.id
          ? {
              ...current,
              script: nextScript,
              demoVariant: nextVariant,
              error: null,
            }
          : current,
      );
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        return;
      }
      if (scriptAbortRef.current !== controller) return;

      setScriptState((current) =>
        current.studentId === target.id
          ? {
              ...current,
              error:
                error instanceof Error
                  ? error.message
                  : "生成失败，请稍后重试",
            }
          : current,
      );
    } finally {
      if (scriptAbortRef.current === controller) {
        scriptAbortRef.current = null;
        setScriptLoading(null);
      }
    }
  }

  async function handleCopyScript() {
    const text = scriptState.script;
    if (!text.trim()) return;

    const copied = await copyText(text);
    if (copied) {
      toast.success("已复制");
    } else {
      toast.error("复制失败，请手动复制");
    }
  }

  return (
    <Drawer open={open} onOpenChange={handleOpenChange}>
      <DrawerContent
        actions={
          onEdit ? (
            <button
              type="button"
              aria-label="编辑学生"
              onClick={() => onEdit(student)}
              className="rounded-lg p-1.5 text-ink-soft transition-colors hover:bg-cream-deep hover:text-ink"
            >
              <Pencil className="h-4 w-4" />
            </button>
          ) : null
        }
        leading={
          <div
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded-xl text-sm font-medium",
              avatarTone(student.name),
            )}
          >
            {student.name.slice(0, 1)}
          </div>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {student.name}
            <Badge tone={STATUS_TONE[student.status] ?? "stone"}>
              {student.status}
            </Badge>
          </span>
        }
        description={[student.grade, student.subjects]
          .filter(Boolean)
          .join(" · ") || "还没有填写年级和科目"}
      >
        {loading ? (
          <StatsSkeleton />
        ) : loadError ? (
          <div className="rounded-xl border border-line/60 bg-cream/40 px-4 py-8 text-center">
            <p className="text-xs text-ink-soft">{loadError}</p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => setReloadKey((value) => value + 1)}
            >
              重试
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-3 divide-x divide-line/70 rounded-xl border border-line/60 bg-cream/50 py-3 text-center">
            <div>
              <p className="flex h-6 items-center justify-center font-serif text-xl leading-none text-ink tabular-nums">
                {viewMemories.length}
              </p>
              <p className="mt-1 text-[10px] text-ink-soft">长期记忆</p>
            </div>
            <div>
              <p className="flex h-6 items-center justify-center font-serif text-xl leading-none text-ink tabular-nums">
                {totalReviewCount}
              </p>
              <p className="mt-1 text-[10px] text-ink-soft">相关复盘</p>
            </div>
            <div>
              <p
                className="flex h-6 items-center justify-center font-serif text-xl leading-none text-ink tabular-nums"
                title={
                  lastReview ? formatDateCN(lastReview) : "还没有相关复盘"
                }
              >
                {lastReviewShort ?? (
                  <span className="font-sans text-sm text-ink-soft">暂无</span>
                )}
              </p>
              <p className="mt-1 text-[10px] text-ink-soft">最近跟进</p>
            </div>
          </div>
        )}

        {student.note ? (
          <section className="mt-5">
            <h3 className="flex items-center gap-1.5 text-xs font-medium text-ink-soft">
              <StickyNote className="h-3.5 w-3.5" />
              备注
            </h3>
            <p className="mt-2 whitespace-pre-wrap rounded-xl border border-line/60 bg-cream/40 p-3 text-xs leading-relaxed text-ink">
              {student.note}
            </p>
          </section>
        ) : null}

        <section className="mt-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink-soft">
              <RefreshCw className="h-3.5 w-3.5" />
              续费计划
              {student.renewalStatus ? (
                <Badge tone={RENEWAL_TONE[student.renewalStatus]}>
                  {student.renewalStatus}
                </Badge>
              ) : null}
            </h3>
            {editingRenewal ? null : (
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={startReminder}
                  className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-brand-deep hover:underline"
                >
                  设为提醒
                </button>
                <button
                  type="button"
                  onClick={startEditingRenewal}
                  className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-brand-deep hover:underline"
                >
                  {student.renewalStatus || student.renewalPlan
                    ? "编辑"
                    : "添加"}
                </button>
              </div>
            )}
          </div>

          {editingRenewal ? (
            <div className="mt-2 space-y-2 rounded-xl border border-line/60 bg-cream/40 p-3">
              <Select
                value={currentRenewalDraft.status}
                onChange={(event) =>
                  setRenewalDraft({
                    ...currentRenewalDraft,
                    status: event.target.value as RenewalStatus | "",
                  })
                }
                className="h-9 text-xs"
                aria-label="续费意向"
              >
                <option value="">未评估</option>
                {RENEWAL_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </Select>

              <Textarea
                value={currentRenewalDraft.plan}
                onChange={(event) =>
                  setRenewalDraft({
                    ...currentRenewalDraft,
                    plan: event.target.value,
                  })
                }
                placeholder="记录是否计划续费、打算续什么课、切入点等"
                rows={3}
                maxLength={1000}
                className="bg-paper"
                aria-label="续费计划"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-soft tabular-nums">
                  {currentRenewalDraft.plan.length > 0
                    ? `${currentRenewalDraft.plan.length}/1000`
                    : null}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={cancelEditingRenewal}
                  >
                    取消
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={savingRenewal}
                    disabled={!renewalDirty}
                    onClick={() => void handleSaveRenewal()}
                  >
                    保存
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {student.renewalPlan ? (
                <p className="mt-2 whitespace-pre-wrap rounded-xl border border-line/60 bg-cream/40 p-3 text-xs leading-relaxed text-ink">
                  {student.renewalPlan}
                </p>
              ) : (
                <p className="mt-2 rounded-lg bg-cream-deep/40 px-3 py-2 text-xs text-ink-soft">
                  暂未填写续费计划
                </p>
              )}

              {reminderOpen ? (
                <div className="mt-2 space-y-2 rounded-xl border border-line/60 bg-cream/40 p-3">
                  <Textarea
                    value={reminderForm.content}
                    onChange={(event) =>
                      setReminderForm((current) => ({
                        ...current,
                        studentId: student.id,
                        content: event.target.value,
                      }))
                    }
                    placeholder="提醒内容"
                    rows={2}
                    maxLength={60}
                    className="bg-paper text-xs"
                    aria-label="提醒内容"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Segmented<ReminderTtl>
                      options={REMINDER_TTL_OPTIONS}
                      value={reminderForm.ttlDays}
                      onChange={(ttlDays) =>
                        setReminderForm((current) => ({
                          ...current,
                          studentId: student.id,
                          ttlDays,
                        }))
                      }
                      ariaLabel="提醒有效期"
                      className="[&>button]:px-2.5 [&>button]:py-1 [&>button]:text-xs"
                    />

                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={cancelReminder}
                      >
                        取消
                      </Button>
                      <Button
                        size="sm"
                        loading={savingReminder}
                        disabled={!reminderForm.content.trim() || savingReminder}
                        onClick={() => void handleAddReminder()}
                      >
                        添加提醒
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </section>

        {loading ? (
          <DetailListSkeleton />
        ) : loadError ? null : (
          <>
            <section className="mt-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-medium text-ink-soft">
                  <MessageCircle className="h-3.5 w-3.5" />
                  家长沟通话术
                </h3>
                <button
                  type="button"
                  onClick={() => setScriptOpen((value) => !value)}
                  aria-expanded={scriptOpen}
                  className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-brand-deep hover:underline"
                >
                  {scriptOpen ? "收起" : "展开"}
                  {scriptOpen ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              </div>

              {scriptOpen ? (
                <div className="mt-2 space-y-2.5 rounded-xl border border-line/60 bg-cream/40 p-3">
                  <Segmented<ParentScriptScenario>
                    options={SCENARIO_OPTIONS}
                    value={scriptState.scenario}
                    onChange={handleScenarioChange}
                    ariaLabel="话术场景"
                    disabled={scriptLoading !== null}
                    className="w-full [&>button]:flex-1 [&>button]:px-2.5 [&>button]:py-1 [&>button]:text-xs"
                  />

                  <Segmented<ParentScriptTone>
                    options={TONE_OPTIONS}
                    value={scriptState.tone}
                    onChange={handleToneChange}
                    ariaLabel="话术语气"
                    disabled={scriptLoading !== null}
                    className="[&>button]:px-2.5 [&>button]:py-1 [&>button]:text-xs"
                  />

                  <div className="space-y-1">
                    <label
                      htmlFor={`parent-script-note-${student.id}`}
                      className="block text-[11px] text-ink-soft"
                    >
                      补充要点（选填）
                    </label>
                    <Input
                      id={`parent-script-note-${student.id}`}
                      value={scriptState.extraNote}
                      onChange={(event) =>
                        updateScriptState((current) => ({
                          ...current,
                          extraNote: event.target.value,
                        }))
                      }
                      placeholder="如：下个月课时快完了、这周自习很认真"
                      maxLength={100}
                      className="h-9 text-xs"
                      disabled={scriptLoading !== null}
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
                      loading={scriptLoading === "new"}
                      disabled={!hasScriptMaterials || scriptLoading !== null}
                      onClick={() => void handleGenerateScript(false)}
                    >
                      生成话术
                    </Button>
                  </div>

                  {scriptState.error ? (
                    <p className="text-[11px] text-danger">
                      {scriptState.error}
                    </p>
                  ) : null}

                  {scriptState.script ? (
                    <div className="space-y-2">
                      <Textarea
                        value={scriptState.script}
                        onChange={(event) =>
                          updateScriptState((current) => ({
                            ...current,
                            script: event.target.value,
                          }))
                        }
                        rows={5}
                        maxLength={600}
                        className="bg-paper text-[13px]"
                        aria-label="家长沟通话术"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={!scriptState.script.trim()}
                          onClick={() => void handleCopyScript()}
                        >
                          复制
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          loading={scriptLoading === "regenerate"}
                          disabled={scriptLoading !== null}
                          onClick={() => void handleGenerateScript(true)}
                        >
                          换一版
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>

            <section className="mt-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-medium text-ink-soft">
                  <Brain className="h-3.5 w-3.5" />
                  长期记忆
                </h3>
                {!demoMode && viewMemories.length > 0 ? (
                  <Link
                    href={`/memories?student=${student.id}`}
                    className="inline-flex items-center gap-0.5 text-[11px] text-brand-deep hover:underline"
                  >
                    管理 <span aria-hidden>→</span>
                  </Link>
                ) : null}
              </div>

              <div className="mt-2 space-y-2">
                {viewMemories.length === 0 ? (
                  <p className="rounded-lg bg-cream-deep/40 px-3 py-2 text-xs text-ink-soft">
                    还没有这个学生的长期记忆。
                  </p>
                ) : (
                  viewMemories.map((memory) => {
                    const importance = formatMemoryImportance(
                      memory.importance,
                    );

                    return (
                      <div
                        key={memory.id}
                        className="rounded-lg border border-line/60 bg-cream/40 p-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="blue">{memory.category}</Badge>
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
                        <p className="mt-1.5 text-[13px] leading-relaxed text-ink">
                          {memory.content}
                        </p>
                        <p className="mt-1 text-[10px] text-ink-soft">
                          {memory.sourceDate
                            ? formatDateCN(memory.sourceDate)
                            : "手动添加"}
                        </p>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            <section className="mt-5">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-ink-soft">
                <FileText className="h-3.5 w-3.5" />
                相关复盘
              </h3>

              <div className="mt-2 space-y-2">
                {viewReviews.length === 0 ? (
                  <p className="rounded-lg bg-cream-deep/40 px-3 py-2 text-xs text-ink-soft">
                    复盘正文里还没有提到这个学生。
                  </p>
                ) : (
                  viewReviews.slice(0, 10).map((review) => (
                    <div
                      key={review.id}
                      className="rounded-lg border border-line/60 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-ink">
                          {formatDateCN(review.reviewDate)}
                        </span>
                        {demoMode ? null : (
                          <Link
                            href={`/?date=${review.reviewDate}`}
                            className="inline-flex items-center gap-0.5 text-[11px] text-brand-deep hover:underline"
                          >
                            打开
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-soft">
                        {reviewSummary(review.finalText, 2)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}
      </DrawerContent>
    </Drawer>
  );
}
