"use client";

import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Info,
  RefreshCw,
  Save,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateText } from "@/components/ui/date-text";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  usePageScrollState,
  usePersistedPageState,
} from "@/hooks/use-page-state";
import { copyText } from "@/lib/clipboard";
import {
  addDaysISO,
  formatDateShort,
  getDefaultWeeklyReportRange,
  getWeekRange,
  isValidISODate,
  shiftWeek,
  todayISO,
  weekdayCN,
} from "@/lib/date";
import { getPageState } from "@/lib/page-state-store";
import { invalidateRouterCache } from "@/lib/router-cache";
import {
  buildDemoWeeklyGeneratedContent,
  buildDemoWeeklyReports,
  buildDemoWeeklyReviewDates,
  DEMO_STUDENTS,
  DEMO_THINKING_MS,
} from "@/lib/demo-data";
import type {
  Student,
  WeeklyReport,
  WeeklyReportContent,
  WeeklyReportLoadResult,
  WeeklyReportStatus,
} from "@/lib/types";
import {
  clearWeeklyGeneration,
  getWeeklyGenerationJob,
  getWeeklyGenerationServerSnapshot,
  isWeeklyReportGeneratedSince,
  shouldCheckWeeklyGenerationRecovery,
  shouldReportWeeklyGenerationFailure,
  startWeeklyGeneration,
  subscribeWeeklyGeneration,
} from "@/lib/weekly-generation-store";
import {
  createEmptyWeeklyReportContent,
  formatWeeklyReportPlainText,
  summarizeActiveStudentsByGrade,
} from "@/lib/weekly-report";
import { cn } from "@/lib/utils";

type Mode = "live" | "demo";

type Props = {
  mode: Mode;
  /** 服务端传入今天，避免服务端与浏览器时区不同导致水合不一致 */
  today?: string;
  /** live 模式首屏数据，由服务端并发查好 */
  initialData?: WeeklyReportLoadResult;
  /** demo 模式使用演示 Provider 里的学员 */
  demoStudents?: Student[];
  /** demo 模式可纳入汇总的日报日期 */
  demoReviewDates?: string[];
};

type SaveOptions = {
  silent?: boolean;
};

type WeeklyPageState = {
  weekStart?: string;
  sourceExpanded?: boolean;
};

// 统一输入框常态与只读态，避免 Chromium 对 disabled textarea 的底色差异
const FIELD_BASE_CLASS =
  "border-line bg-paper text-ink placeholder:text-ink-soft/60";
const FIELD_READONLY_CLASS =
  "text-ink-soft focus:border-line focus:ring-0";

function fieldClass(readOnly: boolean): string {
  return cn(FIELD_BASE_CLASS, readOnly && FIELD_READONLY_CLASS);
}

/** 和空白模板逐字段比较，避免把默认的“无/暂无”误判成用户已填写 */
function isPristineWeeklyContent(
  content: WeeklyReportContent,
  activeStudentsByGrade: string,
): boolean {
  const empty = createEmptyWeeklyReportContent(activeStudentsByGrade);

  return (
    content.summary.miantan === empty.summary.miantan &&
    content.summary.weixin === empty.summary.weixin &&
    (
      Object.keys(empty.metrics) as Array<
        keyof WeeklyReportContent["metrics"]
      >
    ).every((key) => content.metrics[key] === empty.metrics[key]) &&
    content.reflection === empty.reflection &&
    content.nextWeek.zhongdianHuifang ===
      empty.nextWeek.zhongdianHuifang &&
    content.nextWeek.jiazhanghui === empty.nextWeek.jiazhanghui &&
    content.supportNeeded === empty.supportNeeded
  );
}

function upsertDemoReport(
  reports: WeeklyReport[],
  next: WeeklyReport,
): WeeklyReport[] {
  const exists = reports.some((item) => item.weekStart === next.weekStart);

  return exists
    ? reports.map((item) => (item.weekStart === next.weekStart ? next : item))
    : [...reports, next];
}

/** 真实 HTTP GET，依赖接口的 Content-Disposition 触发原生下载 */
function triggerHttpDownload(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/** 演示导出用原生表单提交，避免微信不支持 blob: 下载 */
function submitDemoExportForm(payload: string): void {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = "/api/demo/weekly-export";
  form.style.display = "none";

  const input = document.createElement("input");
  input.type = "hidden";
  input.name = "payload";
  input.value = payload;
  form.appendChild(input);

  document.body.appendChild(form);
  form.submit();
  form.remove();
}

function isWeChatBrowser(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /MicroMessenger/i.test(navigator.userAgent)
  );
}

function parseExportFilename(
  header: string | null,
  fallback: string,
): string {
  if (!header) return fallback;

  const utf8Match = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ""));
    } catch {
      // 解码失败时继续尝试普通 filename
    }
  }

  const asciiMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return asciiMatch?.[1]?.trim() || fallback;
}

/**
 * 周报工作台，live 和 demo 共用。
 * live 走正式 API；demo 只使用 lib/demo-data 里的内存数据。
 */
export function WeeklyReportWorkspace({
  mode,
  today = todayISO(),
  initialData,
  demoStudents,
  demoReviewDates,
}: Props) {
  const isDemo = mode === "demo";
  const baseToday = isValidISODate(today) ? today : todayISO();
  const currentWeek = useMemo(() => getWeekRange(baseToday), [baseToday]);
  const initialDefault = useMemo(
    () =>
      getDefaultWeeklyReportRange(
        new Date(`${baseToday}T12:00:00+08:00`),
      ),
    [baseToday],
  );
  const students = demoStudents ?? DEMO_STUDENTS;
  const reviewDates = useMemo(
    () => demoReviewDates ?? buildDemoWeeklyReviewDates(baseToday),
    [demoReviewDates, baseToday],
  );
  const initialDemoReports = useMemo(
    () => (isDemo ? buildDemoWeeklyReports(baseToday) : []),
    [isDemo, baseToday],
  );

  const pageKey = isDemo ? "demo:weekly" : "weekly";
  // 只在挂载时读一次缓存，之后的状态变化由下面的 hook 写回
  const savedState = useMemo(
    () => getPageState<WeeklyPageState>(pageKey),
    [pageKey],
  );
  // 缓存里的周次可能来自旧版本或被手动改坏，非法值直接忽略
  const restoredWeek = useMemo(() => {
    const value = savedState?.weekStart;
    return value && isValidISODate(value) ? getWeekRange(value) : null;
  }, [savedState]);

  const [weekStart, setWeekStart] = useState(
    restoredWeek?.weekStart ??
      initialData?.weekStart ??
      initialDefault.weekStart,
  );
  const [sourceStartDate, setSourceStartDate] = useState(
    restoredWeek?.weekStart ??
      initialData?.weekStart ??
      initialDefault.weekStart,
  );
  const [sourceEndDate, setSourceEndDate] = useState(
    restoredWeek?.weekEnd ??
      initialData?.weekEnd ??
      initialDefault.weekEnd,
  );
  const [content, setContent] = useState<WeeklyReportContent>(
    () =>
      initialData?.report?.content ??
      createEmptyWeeklyReportContent(
        initialData?.computedActiveStudentsByGrade ?? "暂无",
      ),
  );
  const [report, setReport] = useState<WeeklyReport | null>(
    initialData?.report ?? null,
  );
  const [status, setStatus] = useState<WeeklyReportStatus>(
    initialData?.report?.status ?? "draft",
  );
  const [sourceReviews, setSourceReviews] = useState<string[]>(
    initialData?.sourceReviews ?? [],
  );
  const [computedActiveStudentsByGrade, setComputedActiveStudentsByGrade] =
    useState(initialData?.computedActiveStudentsByGrade ?? "暂无");
  // 恢复的周次与首屏默认周不同时，先进入加载态，避免短暂展示错周内容
  const [loading, setLoading] = useState(
    () => !initialData || weekStart !== initialData.weekStart,
  );
  const [refreshingSource, setRefreshingSource] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [manualEdited, setManualEdited] = useState(() =>
    Boolean(
      initialData?.report &&
        (initialData.report.status === "finalized" ||
          !initialData.report.generatedAt),
    ),
  );
  const [sourceExpanded, setSourceExpanded] = useState(
    savedState?.sourceExpanded ?? false,
  );
  const [customRangeOpen, setCustomRangeOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [showMondayHint, setShowMondayHint] = useState(
    initialData?.isMondayDefaultLastWeek ??
      initialDefault.isMondayDefaultLastWeek,
  );
  const [sourceError, setSourceError] = useState("");
  const [loadError, setLoadError] = useState("");

  const mountedRef = useRef(true);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const generatingRef = useRef(false);
  const exportingRef = useRef(false);
  const loadedWeekRef = useRef<string | null>(
    initialData?.weekStart ?? null,
  );
  const initialLoadKeyRef = useRef<string | null>(
    initialData
      ? `${initialData.weekStart}|${initialData.weekStart}|${initialData.weekEnd}`
      : null,
  );
  const requestIdRef = useRef(0);
  const demoReportsRef = useRef<WeeklyReport[]>(initialDemoReports);
  // 生成发起时间用于判断服务端落库的版本是否属于本轮
  const generationStartedAtRef = useRef<number | null>(null);
  const generationFailedRef = useRef<{
    weekStart: string;
    startedAt: number;
  } | null>(null);
  // 同一轮恢复可能被失败回调和 visibilitychange 同时触发，复用同一个 Promise
  const recoveringReportRef = useRef<{
    key: string;
    promise: Promise<boolean>;
  } | null>(null);
  const weekStartRef = useRef(weekStart);
  // 已经采用过的 generatedAt，避免恢复轮询和原请求重复提示
  const appliedGeneratedAtRef = useRef<string | null>(
    initialData?.report?.generatedAt ?? null,
  );

  usePersistedPageState(pageKey, { weekStart, sourceExpanded });

  // 非首屏周次需要先加载数据，加载完成后再恢复滚动位置
  usePageScrollState(pageKey, { ready: !loading });

  const weekEnd = useMemo(
    () => getWeekRange(weekStart).weekEnd,
    [weekStart],
  );
  const hasContent = !isPristineWeeklyContent(
    content,
    computedActiveStudentsByGrade,
  );
  // 已保存周报是否非空；重新打开页面后也要拦住误覆盖
  const hasSavedReport = Boolean(
    report &&
      !isPristineWeeklyContent(
        report.content,
        computedActiveStudentsByGrade,
      ),
  );
  const weeklyGenerationJob = useSyncExternalStore(
    subscribeWeeklyGeneration,
    () => getWeeklyGenerationJob(weekStart),
    getWeeklyGenerationServerSnapshot,
  );
  const generationRunning =
    weeklyGenerationJob?.status === "running";
  const busy =
    loading ||
    refreshingSource ||
    saving ||
    isGenerating ||
    generationRunning;
  const isCustomSourceRange =
    sourceStartDate !== weekStart || sourceEndDate !== weekEnd;

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    setDirty(true);
    setManualEdited(true);
  }, []);

  const clearDirty = useCallback(() => {
    dirtyRef.current = false;
    setDirty(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    weekStartRef.current = weekStart;
  }, [weekStart]);

  /**
   * 页面切后台或网络中断后，原 POST 可能已经断开，
   * 但服务端仍会完成生成并落库。回到前台时静默补查一次，
   * 只有服务端版本晚于本次发起时间才采用，避免旧数据覆盖编辑。
   */
  const recoverGeneratedReport = useCallback(
    (
      targetWeekStart: string,
      startedAt: number | null,
    ): Promise<boolean> => {
      if (isDemo || startedAt === null) return Promise.resolve(false);
      if (weekStartRef.current !== targetWeekStart) {
        return Promise.resolve(false);
      }

      const key = `${targetWeekStart}:${startedAt}`;
      const inFlight = recoveringReportRef.current;
      if (inFlight?.key === key) return inFlight.promise;

      const task = (async (): Promise<boolean> => {
        try {
          const params = new URLSearchParams({
            weekStart: targetWeekStart,
          });
          const response = await fetch(
            `/api/weekly-reports?${params.toString()}`,
          );
          const payload = (await response.json().catch(() => ({}))) as
            | (WeeklyReportLoadResult & { error?: string })
            | { error?: string };

          if (
            !response.ok ||
            !mountedRef.current ||
            weekStartRef.current !== targetWeekStart
          ) {
            return false;
          }

          const recovered =
            "report" in payload ? (payload.report ?? null) : null;

          if (
            !isWeeklyReportGeneratedSince(recovered, startedAt) ||
            !recovered
          ) {
            return false;
          }

          // 原请求可能已经先一步返回并写入同一份结果，这里不再重复提示
          const alreadyApplied =
            appliedGeneratedAtRef.current === recovered.generatedAt;

          setReport(recovered);
          setContent(recovered.content);
          setStatus(recovered.status);
          setManualEdited(false);
          clearDirty();
          setLoadError("");
          loadedWeekRef.current = recovered.weekStart;
          appliedGeneratedAtRef.current = recovered.generatedAt;
          generationStartedAtRef.current = null;
          generationFailedRef.current = null;
          generatingRef.current = false;
          setIsGenerating(false);
          clearWeeklyGeneration(targetWeekStart);

          if (!alreadyApplied) toast.success("周报已生成并保存");
          return true;
        } catch {
          // 恢复只是兜底，网络仍不可用时保持现状
          return false;
        }
      })();

      recoveringReportRef.current = { key, promise: task };
      void task.finally(() => {
        if (recoveringReportRef.current?.promise === task) {
          recoveringReportRef.current = null;
        }
      });

      return task;
    },
    [isDemo, clearDirty],
  );

  // 有未保存修改时，刷新/关闭页面前让浏览器弹出确认
  useEffect(() => {
    if (!dirty) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;

      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty]);

  // 订阅后台生成任务；切页回来时在订阅回调里同步已完成的结果
  useEffect(() => {
    let cancelled = false;

    const handleJob = () => {
      if (cancelled) return;

      const job = getWeeklyGenerationJob(weekStart);
      if (!job) return;

      if (job.status === "running") {
        generatingRef.current = true;
        return;
      }

      if (job.status === "succeeded") {
        const generated = job.report;

        if (generated && job.weekStart === weekStart) {
          if (isDemo) {
            demoReportsRef.current = upsertDemoReport(
              demoReportsRef.current,
              generated,
            );
          }

          // 恢复逻辑已经采用过同一份结果时不再重复提示
          const alreadyApplied =
            appliedGeneratedAtRef.current === generated.generatedAt;

          setReport(generated);
          setContent(generated.content);
          setStatus(generated.status);
          setManualEdited(false);
          clearDirty();
          setLoadError("");
          loadedWeekRef.current = generated.weekStart;
          appliedGeneratedAtRef.current = generated.generatedAt;

          if (!alreadyApplied) {
            toast.success(
              isDemo ? "演示周报已生成" : "周报已生成并保存",
            );
          }
        }

        generationStartedAtRef.current = null;
        generationFailedRef.current = null;
        clearWeeklyGeneration(job.weekStart);
        generatingRef.current = false;
        setIsGenerating(false);
        return;
      }

      if (job.status === "failed") {
        const startedAt =
          generationStartedAtRef.current ?? job.startedAt;

        generationStartedAtRef.current = null;
        generationFailedRef.current = null;

        // 先解除忙碌态，再补查服务端是否其实已经生成完成
        clearWeeklyGeneration(job.weekStart);
        generatingRef.current = false;
        setIsGenerating(false);

        if (job.weekStart !== weekStart) return;

        void (async () => {
          const recovered = await recoverGeneratedReport(
            job.weekStart,
            startedAt,
          );

          // 恢复成功只保留成功提示；未恢复且仍在同一周才记录失败并报错
          if (
            !mountedRef.current ||
            !shouldReportWeeklyGenerationFailure({
              recovered,
              jobWeekStart: job.weekStart,
              currentWeekStart: weekStartRef.current,
            })
          ) {
            return;
          }

          generationFailedRef.current = {
            weekStart: job.weekStart,
            startedAt,
          };
          toast.error(job.error || "生成周报失败");
        })();
      }
    };

    // 挂载时可能已有任务完成或正在运行，异步处理一次
    queueMicrotask(handleJob);
    const unsubscribe = subscribeWeeklyGeneration(handleJob);

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [weekStart, isDemo, clearDirty, recoverGeneratedReport]);

  // 切后台/锁屏可能掐断 fetch，回到前台时补查服务端是否已生成
  useEffect(() => {
    if (isDemo) return;

    const handleVisibility = () => {
      if (document.visibilityState !== "visible") return;

      const job = getWeeklyGenerationJob(weekStart);
      const failed = generationFailedRef.current;

      if (
        !shouldCheckWeeklyGenerationRecovery({
          weekStart,
          job,
          failedWeekStart: failed?.weekStart ?? null,
        })
      ) {
        return;
      }

      const startedAt =
        job?.status === "running"
          ? generationStartedAtRef.current ?? job.startedAt
          : failed?.startedAt ?? generationStartedAtRef.current;

      void recoverGeneratedReport(weekStart, startedAt);
    };

    document.addEventListener("visibilitychange", handleVisibility);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibility);
  }, [weekStart, isDemo, recoverGeneratedReport]);

  function updateSummary(field: "miantan" | "weixin", value: string) {
    setContent((current) => ({
      ...current,
      summary: { ...current.summary, [field]: value },
    }));
    markDirty();
  }

  function updateMetric(
    field: keyof WeeklyReportContent["metrics"],
    value: string,
  ) {
    setContent((current) => ({
      ...current,
      metrics: { ...current.metrics, [field]: value },
    }));
    markDirty();
  }

  function updateNextWeek(
    field: "zhongdianHuifang" | "jiazhanghui",
    value: string,
  ) {
    setContent((current) => ({
      ...current,
      nextWeek: { ...current.nextWeek, [field]: value },
    }));
    markDirty();
  }

  function updateReflection(value: string) {
    setContent((current) => ({ ...current, reflection: value }));
    markDirty();
  }

  function updateSupport(value: string) {
    setContent((current) => ({ ...current, supportNeeded: value }));
    markDirty();
  }

  async function loadWeek(
    targetWeekStart: string,
    sourceStart: string,
    sourceEnd: string,
    options: { full: boolean; signal?: AbortSignal },
  ) {
    const targetWeek = getWeekRange(targetWeekStart);
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    const stop = () => {
      if (options.full) setLoading(false);
      else setRefreshingSource(false);
    };

    if (!isValidISODate(sourceStart) || !isValidISODate(sourceEnd)) {
      setSourceError("汇总日期格式不对");
      stop();
      return;
    }
    if (sourceStart > sourceEnd) {
      setSourceError("开始日期不能晚于结束日期");
      stop();
      return;
    }
    if (sourceEnd > addDaysISO(sourceStart, 13)) {
      setSourceError("汇总区间不能超过 14 天");
      stop();
      return;
    }

    setSourceError("");
    setLoadError("");
    if (options.full) setLoading(true);
    else setRefreshingSource(true);

    try {
      let data: WeeklyReportLoadResult;

      if (isDemo) {
        const demoReport =
          demoReportsRef.current.find(
            (item) => item.weekStart === targetWeek.weekStart,
          ) ?? null;
        const dates = reviewDates
          .filter((date) => date >= sourceStart && date <= sourceEnd)
          .sort();

        data = {
          weekStart: targetWeek.weekStart,
          weekEnd: targetWeek.weekEnd,
          isMondayDefaultLastWeek: false,
          report: demoReport,
          sourceReviews: dates,
          computedActiveStudentsByGrade:
            summarizeActiveStudentsByGrade(students),
        };
      } else {
        const params = new URLSearchParams({
          weekStart: targetWeek.weekStart,
          sourceStartDate: sourceStart,
          sourceEndDate: sourceEnd,
        });
        const response = await fetch(
          `/api/weekly-reports?${params.toString()}`,
          { signal: options.signal },
        );
        const payload = (await response.json().catch(() => ({}))) as
          | (WeeklyReportLoadResult & { error?: string })
          | { error?: string };

        if (!response.ok) {
          throw new Error(
            ("error" in payload && payload.error) || "加载周报失败",
          );
        }

        data = payload as WeeklyReportLoadResult;
      }

      if (
        requestId !== requestIdRef.current ||
        options.signal?.aborted ||
        !mountedRef.current
      ) {
        return;
      }

      setSourceReviews(data.sourceReviews);
      setComputedActiveStudentsByGrade(
        data.computedActiveStudentsByGrade,
      );

      if (!options.full) return;

      const nextContent =
        data.report?.content ??
        createEmptyWeeklyReportContent(
          data.computedActiveStudentsByGrade,
        );

      setReport(data.report);
      setStatus(data.report?.status ?? "draft");
      setContent(nextContent);
      appliedGeneratedAtRef.current = data.report?.generatedAt ?? null;
      clearDirty();
      setManualEdited(
        Boolean(
          data.report &&
            (data.report.status === "finalized" ||
              !data.report.generatedAt),
        ),
      );
      loadedWeekRef.current = targetWeek.weekStart;
    } catch (error) {
      if (options.signal?.aborted) return;
      if (!mountedRef.current) return;
      setLoadError(
        error instanceof Error ? error.message : "加载周报失败",
      );
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        if (options.full) setLoading(false);
        else setRefreshingSource(false);
      }
    }
  }

  // 用 ref 指向最新的 loadWeek，避免 effect 依赖函数本身导致重复请求
  const loadWeekRef = useRef(loadWeek);
  useEffect(() => {
    loadWeekRef.current = loadWeek;
  });

  useEffect(() => {
    const currentKey = `${weekStart}|${sourceStartDate}|${sourceEndDate}`;

    // 服务端首屏数据对应的周次不再发重复请求；
    // 保留 key 不立即清空，兼容 StrictMode 下的二次 effect
    if (initialLoadKeyRef.current === currentKey) {
      return;
    }

    initialLoadKeyRef.current = null;

    const controller = new AbortController();
    const weekChanged = loadedWeekRef.current !== weekStart;
    // 只改汇总日期时，如果还有未保存修改，就只刷新来源篇数，不覆盖正文
    const full = weekChanged || !dirtyRef.current;

    void loadWeekRef.current(weekStart, sourceStartDate, sourceEndDate, {
      full,
      signal: controller.signal,
    });

    return () => controller.abort();
  }, [weekStart, sourceStartDate, sourceEndDate]);

  async function saveReport(options: SaveOptions = {}): Promise<boolean> {
    if (savingRef.current) return false;

    savingRef.current = true;
    setSaving(true);

    try {
      let nextReport: WeeklyReport;

      if (isDemo) {
        const stamp = new Date().toISOString();
        nextReport = {
          id: report?.id ?? `demo-weekly-${weekStart}`,
          weekStart,
          weekEnd,
          content,
          status,
          sourceReviewCount: sourceReviews.length,
          generatedAt: report?.generatedAt ?? null,
          createdAt: report?.createdAt ?? stamp,
          updatedAt: stamp,
        };
        demoReportsRef.current = upsertDemoReport(
          demoReportsRef.current,
          nextReport,
        );
      } else {
        const response = await fetch(`/api/weekly-reports/${weekStart}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content, status }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
          report?: WeeklyReport;
        };

        if (!response.ok || !payload.report) {
          throw new Error(payload.error || "保存周报失败");
        }

        invalidateRouterCache();
        nextReport = payload.report;
      }

      if (!mountedRef.current) return true;

      setReport(nextReport);
      setContent(nextReport.content);
      setStatus(nextReport.status);
      appliedGeneratedAtRef.current = nextReport.generatedAt;
      clearDirty();
      if (!options.silent) toast.success("周报已保存");
      return true;
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error ? error.message : "保存周报失败",
        );
      }
      return false;
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  async function handleWeekChange(nextWeekStart: string) {
    if (busy) return;

    const target = getWeekRange(nextWeekStart);
    if (target.weekStart === weekStart) return;

    if (dirtyRef.current) {
      const saved = await saveReport({ silent: true });
      if (!saved) return;
    }

    setShowMondayHint(false);
    setCustomRangeOpen(false);
    setWeekStart(target.weekStart);
    setSourceStartDate(target.weekStart);
    setSourceEndDate(target.weekEnd);
  }

  function runGenerate() {
    if (generatingRef.current || generationRunning) return;

    generatingRef.current = true;
    generationStartedAtRef.current = Date.now();
    generationFailedRef.current = null;
    setConfirmOpen(false);
    setIsGenerating(true);
    setLoadError("");

    const targetWeekStart = weekStart;
    const targetWeekEnd = weekEnd;
    const targetSourceStart = sourceStartDate;
    const targetSourceEnd = sourceEndDate;
    const customRange = isCustomSourceRange;
    const currentReport = report;
    const currentReviewCount = sourceReviews.length;
    const activeGrades = computedActiveStudentsByGrade;

    void startWeeklyGeneration({
      weekStart: targetWeekStart,
      request: async () => {
        if (isDemo) {
          await new Promise((resolve) =>
            window.setTimeout(resolve, DEMO_THINKING_MS),
          );
          const stamp = new Date().toISOString();
          const generated = buildDemoWeeklyGeneratedContent(activeGrades);

          return {
            id: currentReport?.id ?? `demo-weekly-${targetWeekStart}`,
            weekStart: targetWeekStart,
            weekEnd: targetWeekEnd,
            content: generated,
            status: "draft",
            sourceReviewCount: currentReviewCount,
            generatedAt: stamp,
            createdAt: currentReport?.createdAt ?? stamp,
            updatedAt: stamp,
          } satisfies WeeklyReport;
        }

        const body: {
          weekStart: string;
          sourceStartDate?: string;
          sourceEndDate?: string;
        } = { weekStart: targetWeekStart };

        if (customRange) {
          body.sourceStartDate = targetSourceStart;
          body.sourceEndDate = targetSourceEnd;
        }

        const response = await fetch("/api/weekly-reports/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
          report?: WeeklyReport;
        };

        if (!response.ok || !payload.report) {
          throw new Error(payload.error || "生成周报失败");
        }

        // request 不绑定组件生命周期，切走后完成也要让 AppShell 触发刷新
        invalidateRouterCache();
        return payload.report;
      },
    });
  }

  function requestGenerate() {
    if (busy || generatingRef.current) {
      return;
    }
    if (sourceError) {
      toast.error(sourceError);
      return;
    }
    if (sourceReviews.length === 0) {
      toast.info("该日期范围内暂无日报，可先手动填写");
      return;
    }
    // 已保存的非空周报、本次会话的编辑或未保存修改都要先确认
    if (hasSavedReport || manualEdited || dirty) {
      setConfirmOpen(true);
      return;
    }

    void runGenerate();
  }

  async function handleExport() {
    if (
      exportingRef.current ||
      isGenerating ||
      generationRunning ||
      saving
    ) {
      return;
    }

    exportingRef.current = true;
    setIsExporting(true);

    try {
      if (!report && !hasContent) {
        toast.error("还没有可导出的内容");
        return;
      }

      // 从未保存过，或存在未保存修改时先保存，
      // 避免自动带入年级人数后直接导出命中 404（demo 保存到内存）
      let autoSaved = false;
      if (!report || dirtyRef.current) {
        autoSaved = true;
        const saved = await saveReport({ silent: true });
        if (!saved) return;
      }

      if (isWeChatBrowser()) {
        if (isDemo) {
          // 原生表单提交，避免微信内置浏览器不支持 blob: 下载
          submitDemoExportForm(
            JSON.stringify({ weekStart, weekEnd, content }),
          );
        } else {
          // 真实 HTTP GET，依赖接口的 Content-Disposition 与 Cookie 鉴权
          triggerHttpDownload(
            `/api/weekly-reports/${weekStart}/export`,
          );
        }

        toast.info(
          "微信内若未自动保存文件，请点右上角『···』选择在浏览器中打开后导出",
        );
        return;
      }

      const response = isDemo
        ? await fetch("/api/demo/weekly-export", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ weekStart, weekEnd, content }),
          })
        : await fetch(`/api/weekly-reports/${weekStart}/export`);

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        toast.error(payload.error || "导出失败");
        return;
      }

      const fallbackFilename = `周报_${weekStart}_${weekEnd}.xlsx`;
      const filename = parseExportFilename(
        response.headers.get("Content-Disposition"),
        fallbackFilename,
      );
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      toast.success(autoSaved ? "已自动保存并导出 Excel" : "已导出 Excel");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      exportingRef.current = false;
      if (mountedRef.current) setIsExporting(false);
    }
  }

  async function handleCopy() {
    const text = formatWeeklyReportPlainText(content, {
      weekStart,
      weekEnd,
    });
    const okay = await copyText(text);

    if (okay) toast.success("纯文本已复制");
    else toast.error("复制失败，请手动选择文本");
  }

  function handleSyncGrades() {
    const next = computedActiveStudentsByGrade.trim() || "暂无";

    if (content.metrics.activeStudentsByGrade === next) {
      toast.info("年级人数已是最新");
      return;
    }

    updateMetric("activeStudentsByGrade", next);
    toast.success("已从学员库同步人数");
  }

  function handleResetSourceRange() {
    setSourceStartDate(weekStart);
    setSourceEndDate(weekEnd);
  }

  function retryLoad() {
    void loadWeekRef.current(
      weekStart,
      sourceStartDate,
      sourceEndDate,
      // 有未保存修改时只刷新来源，避免把正文冲掉
      { full: !dirtyRef.current },
    );
  }

  const statusInfo = useMemo(() => {
    if (!report && !hasContent) {
      return { text: "未生成", tone: "stone" as const };
    }
    if (dirty) {
      return { text: "有改动", tone: "amber" as const };
    }

    return { text: "已保存", tone: "green" as const };
  }, [report, hasContent, dirty]);

  return (
    <>
      <div className="space-y-4">
        <section className="paper-card overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 px-3 py-3 sm:px-4">
            <div className="flex flex-wrap items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  void handleWeekChange(
                    shiftWeek(weekStart, -1).weekStart,
                  );
                }}
              >
                <ChevronLeft className="h-4 w-4" />
                上一周
              </Button>
              <Button
                variant={
                  weekStart === currentWeek.weekStart
                    ? "secondary"
                    : "ghost"
                }
                size="sm"
                disabled={busy || weekStart === currentWeek.weekStart}
                onClick={() => {
                  void handleWeekChange(currentWeek.weekStart);
                }}
              >
                本周
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  void handleWeekChange(shiftWeek(weekStart, 1).weekStart);
                }}
              >
                下一周
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <div className="relative rounded-lg px-2 py-1.5 transition-colors hover:bg-cream-deep/60">
              <input
                type="date"
                value={weekStart}
                disabled={busy}
                aria-label="选择周报日期"
                onChange={(event) => {
                  const value = event.target.value;
                  if (value) {
                    void handleWeekChange(getWeekRange(value).weekStart);
                  }
                }}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              />
              <span className="pointer-events-none flex items-baseline gap-1.5 text-sm text-ink">
                <DateText
                  iso={weekStart}
                  numeralClassName="font-serif text-[1.1em] font-normal tracking-[-0.01em]"
                />
                <span className="text-ink-soft">~</span>
                <DateText
                  iso={weekEnd}
                  numeralClassName="font-serif text-[1.1em] font-normal tracking-[-0.01em]"
                />
              </span>
            </div>

            <Badge tone={statusInfo.tone}>{statusInfo.text}</Badge>

            <button
              type="button"
              onClick={() => setSourceExpanded((value) => !value)}
              aria-expanded={sourceExpanded}
              className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-soft transition-colors hover:text-ink"
            >
              <FileText className="h-3.5 w-3.5" />
              已关联 {sourceReviews.length} 篇日报
              {sourceExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {showMondayHint ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-butter/50 bg-butter-soft px-3 py-2 text-xs leading-relaxed text-warning-deep sm:px-4">
              <span>今天是周一，已默认定位上一周方便写周报。</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void handleWeekChange(currentWeek.weekStart);
                }}
                className="shrink-0 font-medium underline underline-offset-2 disabled:opacity-50"
              >
                切到本周
              </button>
            </div>
          ) : null}

          {sourceReviews.length === 0 ? (
            <div className="flex items-start gap-2 border-t border-line/60 bg-cream/60 px-3 py-2 text-xs leading-relaxed text-ink-soft sm:px-4">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand/70" />
              <span>这一周还没有日报，暂无法生成周报。</span>
            </div>
          ) : null}

          {sourceExpanded ? (
            <div className="border-t border-line/60 bg-cream/40 px-3 py-2.5 sm:px-4">
              {sourceReviews.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {sourceReviews.map((date) => (
                    <span
                      key={date}
                      className="inline-flex items-baseline gap-1 rounded-md bg-paper px-2 py-1 text-[11px] text-ink-soft ring-1 ring-line/70"
                    >
                      <span className="font-medium text-ink">
                        {formatDateShort(date)}
                      </span>
                      <span>{weekdayCN(date)}</span>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-ink-soft">
                  暂无纳入汇总的日报。
                </p>
              )}
            </div>
          ) : null}
        </section>

        {loadError ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
            <span>{loadError}</span>
            <Button variant="ghost" size="sm" onClick={retryLoad}>
              重试
            </Button>
          </div>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
          <div className="relative">
            <section className="paper-card overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-line/70 px-4 py-3 sm:px-5">
              <h2 className="text-sm font-semibold tracking-tight text-ink">
                周报内容
              </h2>
              {refreshingSource ? (
                <span className="flex items-center gap-1 text-[11px] text-ink-soft">
                  <Spinner className="h-3 w-3" />
                  刷新日报
                </span>
              ) : null}
            </div>

            <div className="divide-y divide-line/70">
              <EditorSection index="01" title="本周工作总结">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="面谈" htmlFor="weekly-miantan">
                  <Textarea
                    id="weekly-miantan"
                    value={content.summary.miantan}
                    readOnly={busy}
                    className={fieldClass(busy)}
                    onChange={(event) =>
                      updateSummary("miantan", event.target.value)
                    }
                    rows={4}
                    placeholder="按学员或事项分条，例如：林小满：沟通续费，家长确认周六到店。"
                  />
                </Field>
                <Field label="微信" htmlFor="weekly-weixin">
                  <Textarea
                    id="weekly-weixin"
                    value={content.summary.weixin}
                    readOnly={busy}
                    className={fieldClass(busy)}
                    onChange={(event) =>
                      updateSummary("weixin", event.target.value)
                    }
                    rows={4}
                    placeholder="按学员或事项分条，例如：林小满妈妈：微信同步作业完成情况。"
                  />
                </Field>
              </div>
            </EditorSection>

            <EditorSection index="02" title="本周数据汇总">
              <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:grid-cols-3">
                {[
                  ["qingjia", "请假"],
                  ["yujing", "预警名单"],
                  ["tingke", "停课名单"],
                  ["jieke", "结课名单"],
                  ["kuoke", "扩科"],
                  ["xinqian", "新签"],
                  ["xufei", "续费"],
                ].map(([field, label]) => (
                  <MetricField
                    key={field}
                    label={label}
                    value={
                      content.metrics[
                        field as keyof WeeklyReportContent["metrics"]
                      ]
                    }
                    busy={busy}
                    onChange={(value) =>
                      updateMetric(
                        field as keyof WeeklyReportContent["metrics"],
                        value,
                      )
                    }
                  />
                ))}
              </div>

              <div className="mt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label
                    htmlFor="weekly-active-grades"
                    className="text-xs font-medium text-ink-soft"
                  >
                    在读学员年级及人数
                  </Label>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={handleSyncGrades}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    从学员库同步人数
                  </Button>
                </div>
                <Textarea
                  id="weekly-active-grades"
                  value={content.metrics.activeStudentsByGrade}
                  readOnly={busy}
                  onChange={(event) =>
                    updateMetric(
                      "activeStudentsByGrade",
                      event.target.value,
                    )
                  }
                  rows={4}
                  placeholder={"高一：3人\n高二：2人\n合计：5人"}
                  className={cn(fieldClass(busy), "mt-1.5")}
                />
              </div>
            </EditorSection>

            <EditorSection index="03" title="本周工作心得">
              <Textarea
                id="weekly-reflection"
                aria-label="本周工作心得"
                value={content.reflection}
                readOnly={busy}
                className={fieldClass(busy)}
                onChange={(event) =>
                  updateReflection(event.target.value)
                }
                rows={5}
                placeholder="写 2~4 条有具体落脚点的心得，例如：续费沟通要先确认家长到店时间……"
              />
            </EditorSection>

            <EditorSection index="04" title="下周工作安排">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="重点回访"
                  htmlFor="weekly-zhongdian-huifang"
                >
                  <Textarea
                    id="weekly-zhongdian-huifang"
                    value={content.nextWeek.zhongdianHuifang}
                    readOnly={busy}
                    className={fieldClass(busy)}
                    onChange={(event) =>
                      updateNextWeek(
                        "zhongdianHuifang",
                        event.target.value,
                      )
                    }
                    rows={4}
                    placeholder="学员 + 事由，例如：陈一鸣：确认周六补课到课情况。"
                  />
                </Field>
                <Field label="家长会" htmlFor="weekly-jiazhanghui">
                  <Textarea
                    id="weekly-jiazhanghui"
                    value={content.nextWeek.jiazhanghui}
                    readOnly={busy}
                    className={fieldClass(busy)}
                    onChange={(event) =>
                      updateNextWeek("jiazhanghui", event.target.value)
                    }
                    rows={4}
                    placeholder="没有就填无。"
                  />
                </Field>
              </div>
            </EditorSection>

            <EditorSection index="05" title="需要的支持">
              <Textarea
                id="weekly-support"
                aria-label="需要的支持"
                value={content.supportNeeded}
                readOnly={busy}
                className={fieldClass(busy)}
                onChange={(event) =>
                  updateSupport(event.target.value)
                }
                rows={3}
                placeholder="没有就填暂无。"
              />
            </EditorSection>
            </div>
          </section>

          {loading ? (
            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-paper/70 backdrop-blur-[1px]">
              <span className="flex items-center gap-2 rounded-full bg-paper px-3.5 py-2 text-xs text-ink-soft shadow-sm ring-1 ring-line">
                <Spinner className="h-3.5 w-3.5" />
                正在切换周次…
              </span>
            </div>
          ) : null}
          </div>

          <aside className="order-first space-y-3 lg:order-last lg:sticky lg:top-20">
            <div className="paper-card space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-ink">
                  周报操作
                </h2>
                <Badge tone={statusInfo.tone}>{statusInfo.text}</Badge>
              </div>

              <div className="space-y-1.5">
                <Button
                  className="w-full"
                  loading={isGenerating || generationRunning}
                  disabled={
                    busy ||
                    Boolean(sourceError) ||
                    !sourceReviews.length
                  }
                  title={
                    sourceReviews.length === 0
                      ? "该日期范围内暂无日报"
                      : undefined
                  }
                  onClick={requestGenerate}
                >
                  <Sparkles className="h-4 w-4" />
                  {report || hasContent ? "重新生成周报" : "生成周报"}
                </Button>
                {isGenerating || generationRunning || sourceError ? (
                  <p
                    className={cn(
                      "text-center text-[11px] leading-relaxed",
                      sourceError ? "text-danger" : "text-ink-soft",
                    )}
                  >
                    {isGenerating || generationRunning
                      ? "正在整理本周日报…"
                      : sourceError}
                  </p>
                ) : null}
              </div>

              <div className="border-t border-line/70 pt-3">
                <button
                  type="button"
                  onClick={() => setCustomRangeOpen((value) => !value)}
                  aria-expanded={customRangeOpen}
                  className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium text-ink-soft transition-colors hover:text-ink"
                >
                  <span className="flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5" />
                    自定义汇总日期范围
                  </span>
                  {customRangeOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>

                {customRangeOpen ? (
                  <div className="mt-2.5 space-y-2.5 rounded-xl border border-line/70 bg-cream/50 p-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="block text-[11px] text-ink-soft">
                          开始
                        </span>
                        <Input
                          type="date"
                          value={sourceStartDate}
                          max={sourceEndDate}
                          readOnly={busy}
                          onChange={(event) => {
                            if (busy) return;
                            if (event.target.value) {
                              setSourceStartDate(event.target.value);
                            }
                          }}
                          className={cn(fieldClass(busy), "h-9 text-xs")}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block text-[11px] text-ink-soft">
                          结束
                        </span>
                        <Input
                          type="date"
                          value={sourceEndDate}
                          min={sourceStartDate}
                          readOnly={busy}
                          onChange={(event) => {
                            if (busy) return;
                            if (event.target.value) {
                              setSourceEndDate(event.target.value);
                            }
                          }}
                          className={cn(fieldClass(busy), "h-9 text-xs")}
                        />
                      </label>
                    </div>

                    {sourceError ? (
                      <p className="text-[11px] text-danger">
                        {sourceError}
                      </p>
                    ) : null}

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-ink-soft">
                        已关联 {sourceReviews.length} 篇
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || !isCustomSourceRange}
                        onClick={handleResetSourceRange}
                      >
                        恢复默认整周
                      </Button>
                    </div>
                  </div>
                ) : isCustomSourceRange ? (
                  <p className="mt-1 text-[11px] text-ink-soft">
                    当前汇总 {formatDateShort(sourceStartDate)} ~{" "}
                    {formatDateShort(sourceEndDate)}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2 border-t border-line/70 pt-3">
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={saving}
                  disabled={!dirty || busy}
                  onClick={() => {
                    void saveReport();
                  }}
                >
                  <Save className="h-4 w-4" />
                  保存修改
                </Button>
                <p
                  className={cn(
                    "text-center text-[11px]",
                    dirty ? "text-brand-deep" : "text-ink-soft",
                  )}
                >
                  {dirty ? "有未保存改动" : report ? "已保存" : "尚未保存"}
                </p>
              </div>

              <div className="space-y-2 border-t border-line/70 pt-3">
                <Button
                  className="w-full"
                  loading={isExporting}
                  disabled={busy || (!report && !hasContent)}
                  onClick={() => {
                    void handleExport();
                  }}
                >
                  <Download className="h-4 w-4" />
                  导出 Excel (.xlsx)
                </Button>
                <Button
                  variant="secondary"
                  className="w-full"
                  disabled={busy}
                  onClick={() => {
                    void handleCopy();
                  }}
                >
                  <Copy className="h-4 w-4" />
                  复制纯文本
                </Button>
              </div>
            </div>
          </aside>
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent
          title="覆盖当前周报？"
          description="重新生成会覆盖当前周报正文，已手动修改的内容不会保留。"
        >
          <div className="mt-5 flex justify-end gap-2">
            <Button
              variant="ghost"
              disabled={isGenerating}
              onClick={() => setConfirmOpen(false)}
            >
              取消
            </Button>
            <Button
              loading={isGenerating}
              onClick={() => {
                void runGenerate();
              }}
            >
              继续生成
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function EditorSection({
  index,
  title,
  children,
}: {
  index: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="px-4 py-4 sm:px-5">
      <div className="flex items-baseline gap-2">
        <span className="font-serif text-[11px] text-ink-soft/60">
          {index}
        </span>
        <h3 className="text-sm font-semibold tracking-tight text-ink">
          {title}
        </h3>
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label
        htmlFor={htmlFor}
        className="text-xs font-medium text-ink-soft"
      >
        {label}
      </Label>
      {children}
    </div>
  );
}

function MetricField({
  label,
  value,
  busy,
  onChange,
}: {
  label: string;
  value: string;
  busy: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="space-y-1">
      <span className="block text-[11px] font-medium text-ink-soft">
        {label}
      </span>
      <Input
        value={value}
        readOnly={busy}
        aria-label={label}
        placeholder="无"
        onChange={(event) => onChange(event.target.value)}
        className={cn(fieldClass(busy), "h-9 text-sm")}
      />
    </label>
  );
}
