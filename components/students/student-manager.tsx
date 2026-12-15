"use client";

import { Pencil, Plus, Trash2, UserRound } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { HachiwareMascot } from "@/components/mascots";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import {
  usePageScrollState,
  usePersistedPageState,
} from "@/hooks/use-page-state";
import { avatarTone } from "@/lib/avatar-tone";
import { daysSinceDate, formatDateShort, todayISO } from "@/lib/date";
import { getPageState } from "@/lib/page-state-store";
import type { ParentScriptCache } from "@/lib/parent-script-cache";
import { invalidateRouterCache } from "@/lib/router-cache";
import {
  RENEWAL_STATUSES,
  type Memory,
  type MemoryInput,
  type RenewalStatus,
  type ReviewSnippet,
  type Student,
  type StudentCardStats,
  type StudentDetailData,
  type StudentStatus,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { StudentDetail } from "./student-detail";

const STATUS_OPTIONS: StudentStatus[] = [
  "在读",
  "停课",
  "潜在",
  "已结课",
];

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

type RenewalFilter = "all" | RenewalStatus | "unassessed";

const RENEWAL_DISTRIBUTION: Array<{
  filter: RenewalStatus | "unassessed";
  label: string;
}> = [
  { filter: "有意向", label: "有意向" },
  { filter: "观望", label: "观望" },
  { filter: "暂不续费", label: "暂不续费" },
  { filter: "已续费", label: "已续费" },
  { filter: "unassessed", label: "未评估" },
];

function getFollowUpHint(
  student: Student,
  lastReviewDate: string | null,
  today: string,
): string | null {
  if (student.status !== "在读") return null;
  if (student.renewalStatus !== "有意向" && student.renewalStatus !== "观望") {
    return null;
  }
  if (!lastReviewDate) return "尚未跟进";

  const days = daysSinceDate(lastReviewDate, today);
  return days >= 14 ? `${days} 天未跟进` : null;
}

type FormState = {
  name: string;
  grade: string;
  subjects: string;
  status: StudentStatus;
  note: string;
  renewalStatus: RenewalStatus | "";
  renewalPlan: string;
};

const EMPTY_FORM: FormState = {
  name: "",
  grade: "",
  subjects: "",
  status: "在读",
  note: "",
  renewalStatus: "",
  renewalPlan: "",
};

/** 新建学生还没有服务端统计，先按空数据处理 */
const EMPTY_STATS: StudentCardStats = {
  memoryCount: 0,
  lastReviewDate: null,
};

type StudentPageState = {
  query?: string;
  statusFilter?: "all" | StudentStatus;
  renewalFilter?: RenewalFilter;
};

/** 演示模式用内存实现；生产不传，走接口 */
export type StudentStore = {
  save: (id: string | null, input: Omit<Student, "id">) => Promise<Student>;
  remove: (id: string) => Promise<void>;
};

/** 演示模式用内存实现创建提醒；生产不传，走 /api/memories */
export type ReminderMemoryStore = {
  save: (id: string | null, input: MemoryInput) => Promise<Memory>;
};

export function StudentManager({
  initialStudents,
  initialStats,
  store,
  memories = [],
  reviews = [],
  demoMode = false,
  memoryStore,
  today,
}: {
  initialStudents: Student[];
  /** 非演示模式下由服务端算好的卡片统计，不再随页面传全量记忆和复盘 */
  initialStats?: Record<string, StudentCardStats>;
  store?: StudentStore;
  memories?: Memory[];
  reviews?: ReviewSnippet[];
  demoMode?: boolean;
  memoryStore?: ReminderMemoryStore;
  /** 统一日期基准，避免服务端与浏览器时区不同造成水合不一致 */
  today?: string;
}) {
  const pageKey = demoMode ? "demo:students" : "students";
  const baseToday = today ?? todayISO();
  // 只在挂载时读一次缓存，之后的状态变化由下面的 hook 写回
  const savedState = useMemo(
    () => getPageState<StudentPageState>(pageKey),
    [pageKey],
  );

  const [students, setStudents] = useState(initialStudents);
  const [query, setQuery] = useState(savedState?.query ?? "");
  const [statusFilter, setStatusFilter] = useState<"all" | StudentStatus>(
    savedState?.statusFilter ?? "all",
  );
  const [renewalFilter, setRenewalFilter] = useState<RenewalFilter>(
    savedState?.renewalFilter ?? "all",
  );
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Student | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [detailStudent, setDetailStudent] = useState<Student | null>(null);
  const [memoryCountDelta, setMemoryCountDelta] = useState<
    Record<string, number>
  >({});

  // 只保留筛选条件和滚动位置，弹窗打开状态不恢复
  usePersistedPageState(pageKey, { query, statusFilter, renewalFilter });
  usePageScrollState(pageKey);

  const mountedRef = useRef(true);
  const saveLockRef = useRef(false);
  const deleteLockRef = useRef(false);
  const saveAbortRef = useRef<AbortController | null>(null);
  const deleteAbortRef = useRef<AbortController | null>(null);
  const renewalAbortRef = useRef<AbortController | null>(null);
  // 详情抽屉按需加载后的内存缓存；编辑、删除或服务端统计刷新后失效
  const detailCacheRef = useRef<Map<string, StudentDetailData>>(new Map());
  // 家长沟通话术按学生缓存，刷新页面清空
  const scriptCacheRef = useRef<ParentScriptCache>(new Map());

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      saveAbortRef.current?.abort();
      deleteAbortRef.current?.abort();
      renewalAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    detailCacheRef.current.clear();
  }, [initialStats]);

  // 服务端统计更新时清掉本地增量，避免和最新 initialStats 叠加
  const [statsSnapshot, setStatsSnapshot] = useState(initialStats);

  if (statsSnapshot !== initialStats) {
    setStatsSnapshot(initialStats);
    setMemoryCountDelta({});
  }

  // 服务端刷新后同步 props；在渲染期间比较，避免 effect 里 setState
  const [initialSnapshot, setInitialSnapshot] = useState(initialStudents);

  if (initialSnapshot !== initialStudents) {
    setInitialSnapshot(initialStudents);
    setStudents(initialStudents);
    // 抽屉打开时同步为服务端最新对象，学生被删除则自动关闭
    setDetailStudent((current) =>
      current
        ? (initialStudents.find((student) => student.id === current.id) ??
          null)
        : null,
    );
  }

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();

    return students.filter((student) => {
      if (statusFilter !== "all" && student.status !== statusFilter) {
        return false;
      }
      if (renewalFilter === "unassessed" && student.renewalStatus) {
        return false;
      }
      if (
        renewalFilter !== "all" &&
        renewalFilter !== "unassessed" &&
        student.renewalStatus !== renewalFilter
      ) {
        return false;
      }
      if (!keyword) return true;

      return [
        student.name,
        student.grade ?? "",
        student.subjects ?? "",
        student.note ?? "",
        student.renewalPlan ?? "",
      ].some((value) => value.toLowerCase().includes(keyword));
    });
  }, [students, query, statusFilter, renewalFilter]);

  const filtering = Boolean(
    query.trim() ||
      statusFilter !== "all" ||
      renewalFilter !== "all",
  );

  const renewalCounts = useMemo(() => {
    const counts: Record<RenewalStatus | "unassessed", number> = {
      有意向: 0,
      观望: 0,
      暂不续费: 0,
      已续费: 0,
      unassessed: 0,
    };

    for (const student of students) {
      if (statusFilter !== "all" && student.status !== statusFilter) continue;
      const key = student.renewalStatus ?? "unassessed";
      counts[key] += 1;
    }

    return counts;
  }, [students, statusFilter]);

  function memoriesFor(student: Student): Memory[] {
    return memories.filter(
      (memory) =>
        memory.status === "active" &&
        (memory.studentId === student.id ||
          (!memory.studentId && memory.studentName === student.name)),
    );
  }

  function handleMemoryAdded(studentId: string) {
    setMemoryCountDelta((previous) => ({
      ...previous,
      [studentId]: (previous[studentId] ?? 0) + 1,
    }));
  }

  function reviewsFor(student: Student): ReviewSnippet[] {
    return reviews.filter((review) =>
      review.finalText.includes(student.name),
    );
  }

  function openCreate(prefillName = "") {
    setEditing(null);
    setForm({ ...EMPTY_FORM, name: prefillName });
    setOpen(true);
  }

  function openEdit(student: Student) {
    setEditing(student);
    setForm({
      name: student.name,
      grade: student.grade ?? "",
      subjects: student.subjects ?? "",
      status: student.status,
      note: student.note ?? "",
      renewalStatus: student.renewalStatus ?? "",
      renewalPlan: student.renewalPlan ?? "",
    });
    setOpen(true);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const name = form.name.trim();

    if (!name) {
      toast.error("请填写学生姓名");
      return;
    }

    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSaving(true);

    saveAbortRef.current?.abort();
    const controller = new AbortController();
    saveAbortRef.current = controller;

    const payload = {
      // 姓名和年级提交前统一去掉首尾空格，避免出现看不见的空格
      name,
      grade: form.grade.trim() || null,
      subjects: form.subjects.trim() || null,
      status: form.status,
      note: form.note.trim() || null,
      renewalStatus: form.renewalStatus || null,
      renewalPlan: form.renewalPlan.trim() || null,
    };

    try {
      const student = store
        ? await store.save(editing?.id ?? null, payload)
        : await (async () => {
            const response = await fetch(
              editing ? `/api/students/${editing.id}` : "/api/students",
              {
                method: editing ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: controller.signal,
              },
            );
            const data = (await response.json().catch(() => ({}))) as {
              error?: string;
              student?: Student;
            };

            if (!response.ok || !data.student) {
              throw new Error(data.error || "保存失败");
            }

            invalidateRouterCache();
            return data.student;
          })();

      if (!mountedRef.current || saveAbortRef.current !== controller) return;

      // 改名或改状态后，缓存里的详情可能已经过期
      if (editing) {
        detailCacheRef.current.delete(editing.id);
        scriptCacheRef.current.delete(editing.id);
      }

      setStudents((previous) =>
        editing
          ? previous.map((item) =>
              item.id === student.id ? student : item,
            )
          : [...previous, student],
      );
      // 从详情边页唤起编辑时，同步刷新边页上的学生信息
      if (editing) {
        setDetailStudent((current) =>
          current?.id === student.id ? student : current,
        );
      }
      setOpen(false);
      if (!editing) {
        setQuery("");
        setStatusFilter("all");
        setRenewalFilter("all");
      }
      toast.success(editing ? "已更新学生信息" : "已添加学生");
    } catch (error) {
      if (controller.signal.aborted) return;
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      if (saveAbortRef.current === controller) {
        saveAbortRef.current = null;
        saveLockRef.current = false;
        if (mountedRef.current) setSaving(false);
      }
    }
  }

  async function handleSaveRenewal(input: {
    renewalStatus: RenewalStatus | null;
    renewalPlan: string | null;
  }): Promise<Student> {
    const target = detailStudent;
    if (!target) throw new Error("没有找到这个学生");

    renewalAbortRef.current?.abort();
    const controller = new AbortController();
    renewalAbortRef.current = controller;

    // 续费字段和其他资料一起提交，避免 PATCH 只带部分字段时清空其他内容
    const payload = {
      name: target.name,
      grade: target.grade,
      subjects: target.subjects,
      status: target.status,
      note: target.note,
      renewalStatus: input.renewalStatus,
      renewalPlan: input.renewalPlan,
    };

    try {
      let student: Student;

      if (store) {
        student = await store.save(target.id, payload);
      } else {
        const response = await fetch(`/api/students/${target.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          student?: Student;
        };

        if (!response.ok || !data.student) {
          throw new Error(data.error || "保存失败");
        }

        invalidateRouterCache();
        student = data.student;
      }

      if (
        !mountedRef.current ||
        renewalAbortRef.current !== controller ||
        controller.signal.aborted
      ) {
        return student;
      }

      setStudents((previous) =>
        previous.map((item) => (item.id === student.id ? student : item)),
      );
      setDetailStudent((current) =>
        current?.id === student.id ? student : current,
      );

      return student;
    } finally {
      if (renewalAbortRef.current === controller) {
        renewalAbortRef.current = null;
      }
    }
  }

  async function handleDelete() {
    const target = deleteTarget;
    if (!target || deleteLockRef.current) return;

    deleteLockRef.current = true;
    setDeleting(true);

    deleteAbortRef.current?.abort();
    const controller = new AbortController();
    deleteAbortRef.current = controller;

    try {
      if (store) {
        await store.remove(target.id);
      } else {
        const response = await fetch(`/api/students/${target.id}`, {
          method: "DELETE",
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
        };

        if (!response.ok) {
          throw new Error(data.error || "删除失败");
        }

        invalidateRouterCache();
      }

      if (!mountedRef.current || deleteAbortRef.current !== controller) {
        return;
      }

      detailCacheRef.current.delete(target.id);
      scriptCacheRef.current.delete(target.id);
      setStudents((previous) =>
        previous.filter((item) => item.id !== target.id),
      );
      if (detailStudent?.id === target.id) setDetailStudent(null);
      setDeleteTarget(null);
      toast.success("已删除");
    } catch (error) {
      if (controller.signal.aborted) return;
      toast.error(error instanceof Error ? error.message : "删除失败");
    } finally {
      if (deleteAbortRef.current === controller) {
        deleteAbortRef.current = null;
        deleteLockRef.current = false;
        if (mountedRef.current) setDeleting(false);
      }
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-soft">
          {filtering
            ? `筛选出 ${filtered.length} 位`
            : students.length > 0
              ? `${students.length} 位学生`
              : "还没有学生"}
        </p>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder="搜索姓名、年级、备注、续费…"
            className="min-w-0 flex-1 sm:w-48 sm:flex-none"
          />

          <Select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as "all" | StudentStatus)
            }
            className="h-9 w-28 text-xs"
            aria-label="按状态筛选"
          >
            <option value="all">全部状态</option>
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </Select>

          <Select
            value={renewalFilter}
            onChange={(event) =>
              setRenewalFilter(event.target.value as RenewalFilter)
            }
            className="h-9 w-28 text-xs"
            aria-label="按续费意向筛选"
          >
            <option value="all">全部续费</option>
            {RENEWAL_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
            <option value="unassessed">未评估</option>
          </Select>

          <Button size="sm" onClick={() => openCreate()}>
            <Plus className="h-4 w-4" />
            添加学生
          </Button>
        </div>
      </div>

      {filtering ? (
        <p className="text-[11px] text-ink-soft">
          {filtered.length === 0 ? "没有匹配的学生" : null}
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setStatusFilter("all");
              setRenewalFilter("all");
            }}
            className="ml-2 text-brand-deep underline underline-offset-2"
          >
            清除筛选
          </button>
        </p>
      ) : null}

      {students.length > 0 ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="续费意向分布"
        >
          {RENEWAL_DISTRIBUTION.map((item) => {
            const count = renewalCounts[item.filter];
            const active = renewalFilter === item.filter;

            return (
              <button
                key={item.filter}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  setRenewalFilter((current) =>
                    current === item.filter ? "all" : item.filter,
                  )
                }
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors",
                  active
                    ? "border-brand/30 bg-brand-soft text-brand-deep"
                    : "border-line/60 bg-paper text-ink-soft hover:border-brand/20 hover:text-ink",
                  count === 0 && !active && "opacity-55",
                )}
              >
                <span>{item.label}</span>
                <span
                  className={cn(
                    "font-medium tabular-nums",
                    active ? "text-brand-deep" : "text-ink",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {students.length === 0 ? (
        <div className="paper-card border-dashed px-6 py-12 text-center">
          <HachiwareMascot className="mx-auto h-20 w-20" mood="sad" />
          <p className="mt-3 text-sm font-medium text-ink">
            先添加第一位学生吧
          </p>
          <Button className="mt-4" onClick={() => openCreate()}>
            <UserRound className="h-4 w-4" />
            添加学生
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="paper-card px-6 py-12 text-center">
          <p className="text-sm text-ink-soft">没有匹配的学生</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {filtered.map((student) => {
            // 演示模式继续用内存数据算，正式模式直接读服务端统计
            const baseStats = demoMode
              ? {
                  memoryCount: memoriesFor(student).length,
                  lastReviewDate:
                    reviewsFor(student)[0]?.reviewDate ?? null,
                }
              : (initialStats?.[student.id] ?? EMPTY_STATS);
            const stats = demoMode
              ? baseStats
              : {
                  ...baseStats,
                  memoryCount:
                    baseStats.memoryCount +
                    (memoryCountDelta[student.id] ?? 0),
                };
            const followUpHint = getFollowUpHint(
              student,
              stats.lastReviewDate,
              baseToday,
            );

            return (
              <article
                key={student.id}
                role="button"
                tabIndex={0}
                aria-label={`查看 ${student.name} 的详情`}
                onClick={() => setDetailStudent(student)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setDetailStudent(student);
                  }
                }}
                className="paper-card cursor-pointer p-4 transition-colors hover:border-brand/30"
              >
                <div className="flex items-start gap-3">
                  <div
                    className={cn(
                      "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-sm font-medium",
                      avatarTone(student.name),
                    )}
                  >
                    {student.name.slice(0, 1)}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-ink">
                        {student.name}
                      </h2>
                      <Badge
                        tone={STATUS_TONE[student.status] ?? "stone"}
                      >
                        {student.status}
                      </Badge>
                      {student.renewalStatus ? (
                        <Badge tone={RENEWAL_TONE[student.renewalStatus]}>
                          {student.renewalStatus}
                        </Badge>
                      ) : null}
                    </div>

                    {student.grade || student.subjects ? (
                      <p className="mt-0.5 text-xs text-ink-soft">
                        {[student.grade, student.subjects]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}

                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-soft">
                      <span>
                        记忆{" "}
                        <span className="font-medium text-ink">
                          {stats.memoryCount}
                        </span>{" "}
                        条
                      </span>
                      <span>
                        最近跟进{" "}
                        <span className="font-medium text-ink">
                          {stats.lastReviewDate
                            ? formatDateShort(stats.lastReviewDate)
                            : "暂无"}
                        </span>
                      </span>
                      {followUpHint ? (
                        <span className="rounded-md bg-butter-soft px-1.5 py-0.5 text-[10px] font-medium text-warning-deep">
                          {followUpHint}
                        </span>
                      ) : null}
                    </div>

                    {student.note ? (
                      <p className="mt-2 line-clamp-1 text-[11px] leading-relaxed text-ink-soft">
                        {student.note}
                      </p>
                    ) : null}

                    {student.renewalPlan ? (
                      <p className="mt-2 line-clamp-1 text-[11px] leading-relaxed text-ink-soft">
                        续费：{student.renewalPlan}
                      </p>
                    ) : null}
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-0.5"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Button
                      variant="ghost"
                      size="icon"
                      title="编辑学生"
                      aria-label={`编辑 ${student.name}`}
                      onClick={() => openEdit(student)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title="删除学生"
                      aria-label={`删除 ${student.name}`}
                      onClick={() => setDeleteTarget(student)}
                    >
                      <Trash2 className="h-4 w-4 text-danger" />
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={editing ? "编辑学生" : "添加学生"}>
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="student-name">姓名 *</Label>
              <Input
                id="student-name"
                value={form.name}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
                placeholder="林小满"
                maxLength={20}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="student-grade">年级</Label>
                <Input
                  id="student-grade"
                  value={form.grade}
                  onChange={(event) =>
                    setForm({ ...form, grade: event.target.value })
                  }
                  placeholder="初一"
                  maxLength={20}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="student-subjects">科目</Label>
                <Input
                  id="student-subjects"
                  value={form.subjects}
                  onChange={(event) =>
                    setForm({ ...form, subjects: event.target.value })
                  }
                  placeholder="数学、英语"
                  maxLength={60}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="student-status">状态</Label>
                <Select
                  id="student-status"
                  value={form.status}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      status: event.target.value as StudentStatus,
                    })
                  }
                >
                  {STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="student-renewal-status">续费意向</Label>
                <Select
                  id="student-renewal-status"
                  value={form.renewalStatus}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      renewalStatus: event.target.value as
                        | RenewalStatus
                        | "",
                    })
                  }
                >
                  <option value="">未评估</option>
                  {RENEWAL_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="student-note">备注</Label>
              <Textarea
                id="student-note"
                value={form.note}
                onChange={(event) =>
                  setForm({ ...form, note: event.target.value })
                }
                placeholder="比如：基础较弱，重点盯错题"
                rows={2}
                maxLength={300}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="student-renewal-plan">续费计划</Label>
              <Textarea
                id="student-renewal-plan"
                value={form.renewalPlan}
                onChange={(event) =>
                  setForm({ ...form, renewalPlan: event.target.value })
                }
                placeholder="记录是否计划续费、打算续什么课、切入点等"
                rows={2}
                maxLength={1000}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                取消
              </Button>
              <Button type="submit" loading={saving}>
                {editing ? "保存修改" : "添加"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        title="删除学生"
        description={
          deleteTarget
            ? `确定删除「${deleteTarget.name}」吗？历史复盘不会受影响。`
            : undefined
        }
        loading={deleting}
        onConfirm={() => {
          void handleDelete();
        }}
      />

      <StudentDetail
        student={detailStudent}
        open={Boolean(detailStudent)}
        onOpenChange={(next) => {
          if (!next) setDetailStudent(null);
        }}
        onEdit={openEdit}
        memories={detailStudent ? memoriesFor(detailStudent) : []}
        reviews={detailStudent ? reviewsFor(detailStudent) : []}
        demoMode={demoMode}
        detailCache={detailCacheRef}
        onSaveRenewal={handleSaveRenewal}
        onCreateReminder={
          demoMode && memoryStore
            ? (input) => memoryStore.save(null, input)
            : undefined
        }
        onMemoryAdded={handleMemoryAdded}
        scriptCache={scriptCacheRef}
      />
    </div>
  );
}
