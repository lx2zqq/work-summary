"use client";

import {
  ArrowUpRight,
  Brain,
  FileText,
  Pencil,
  RefreshCw,
  StickyNote,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { avatarTone } from "@/lib/avatar-tone";
import { formatDateCN } from "@/lib/date";
import { formatMemoryImportance } from "@/lib/memory";
import { reviewSummary } from "@/lib/review-text";
import {
  RENEWAL_STATUSES,
  type Memory,
  type RenewalStatus,
  type ReviewSnippet,
  type Student,
  type StudentDetailData,
  type StudentStatus,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { ParentScriptPanel } from "./parent-script-panel";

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

  const studentId = student?.id ?? null;

  // 抽屉保持打开时切换学生，立即丢弃上一位学生的编辑态和草稿
  const [lastStudentId, setLastStudentId] = useState(studentId);
  if (studentId !== lastStudentId) {
    setLastStudentId(studentId);
    setRenewalEditingFor(null);
    setRenewalDraft(EMPTY_RENEWAL_DRAFT);
  }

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
      setResult(null);
      setRenewalEditingFor(null);
      setRenewalDraft(EMPTY_RENEWAL_DRAFT);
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
              <button
                type="button"
                onClick={startEditingRenewal}
                className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-brand-deep hover:underline"
              >
                {student.renewalStatus || student.renewalPlan ? "编辑" : "添加"}
              </button>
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
          ) : student.renewalPlan ? (
            <p className="mt-2 whitespace-pre-wrap rounded-xl border border-line/60 bg-cream/40 p-3 text-xs leading-relaxed text-ink">
              {student.renewalPlan}
            </p>
          ) : (
            <p className="mt-2 rounded-lg bg-cream-deep/40 px-3 py-2 text-xs text-ink-soft">
              暂未填写续费计划
            </p>
          )}
        </section>

        {loading ? (
          <DetailListSkeleton />
        ) : loadError ? null : (
          <>
            <ParentScriptPanel
              key={student.id}
              student={student}
              memories={viewMemories}
              reviews={viewReviews}
              demoMode={demoMode}
            />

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
