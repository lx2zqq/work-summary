"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { Segmented } from "@/components/ui/segmented";
import {
  usePageScrollState,
  usePersistedPageState,
} from "@/hooks/use-page-state";
import {
  answersFromConversation,
  type QuestionAnswer,
} from "@/lib/answers";
import { trackClientEvent } from "@/lib/analytics/client";
import { copyText } from "@/lib/clipboard";
import { isValidISODate, relativeDateLabel, todayISO } from "@/lib/date";
import {
  computeInputSignature,
  isDraftInputStale,
  normalizeDraft,
} from "@/lib/draft";
import { clearFollowUpDraft } from "@/lib/followup-draft-store";
import {
  getGenerationJob,
  getUsedMemories,
  getUsedMemoriesServerSnapshot,
  rememberUsedMemories,
  subscribeUsedMemories,
} from "@/lib/generation-store";
import {
  appendFollowUpInputLine,
  formatFollowUpInputLine,
  hasFollowUpInputLine,
  isMemoryExtractionStale,
} from "@/lib/memory";
import {
  createMemoryExtractSignature,
  runAutoMemoryExtract,
  shouldKeepaliveMemoryExtract,
  shouldSaveBeforeMemoryExtract,
  shouldTriggerMemoryAutoExtract,
  type MemoryExtractState,
} from "@/lib/memory-auto-extract";
import {
  beginMemoryExtraction,
  clearMemoryExtractionResult,
  completeMemoryExtraction,
  finishMemoryExtraction,
  getMemoryExtractionResult,
  getMemoryExtractionServerSnapshot,
  isMemoryExtracting,
  subscribeMemoryExtraction,
} from "@/lib/memory-extract-store";
import { getPageState } from "@/lib/page-state-store";
import { SAMPLE_DRAFT } from "@/lib/sample";
import { invalidateRouterCache } from "@/lib/router-cache";
import { setSelectedDate } from "@/lib/selected-date";
import { renderReview } from "@/lib/template";
import {
  MAX_FOLLOW_UP_ROUNDS,
  emptyDraft,
  hasDraftContent,
  type AppSettings,
  type Memory,
  type MemoryPromptItem,
  type QAPair,
  type ReviewDraft,
  type ReviewRecord,
  type ReviewStyle,
  type SavedMemorySummary,
  type Student,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { DraftCard } from "./draft-card";
import { DraftEditor } from "./draft-editor";
import { FollowUpRemindersCard } from "./followup-reminders-card";
import { QuestionsCard } from "./questions-card";
import { RawInputCard } from "./raw-input-card";
import { MemoryArchiveBanner } from "./memory-archive-banner";
import { NewMemoriesBanner } from "./new-memories-banner";
import { RecoveryBanner } from "./recovery-banner";
import { useReviewGeneration } from "./use-review-generation";
import { useWorkspaceAutosave } from "./use-workspace-autosave";
import type { SaveStatus } from "./workspace-date";
import {
  QUESTION_LOADING_MESSAGES,
  type LoadingKind,
  type WorkspacePageState,
} from "./workspace-shared";

type MemoryExtractResponse = {
  error?: string;
  skipped?: boolean;
  count?: number;
  savedMemories?: SavedMemorySummary[];
  extractedAt?: string;
};

type Props = {
  initialDate: string;
  initialReview: ReviewRecord | null;
  initialStudents: Student[];
  initialSettings: AppSettings;
  initialFollowUpMemories: Memory[];
  initialPendingMemories?: Memory[];
};

/** 稳定的空数组引用，避免默认值在每次渲染时触发状态重置 */
const EMPTY_MEMORIES: Memory[] = [];

/** 切换详略后静默记住偏好，失败不打扰用户 */
function rememberDefaultStyle(style: ReviewStyle): void {
  void fetch("/api/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ defaultStyle: style }),
  })
    .then((response) => {
      if (response.ok) invalidateRouterCache();
    })
    .catch(() => {});
}

export function Workspace({
  initialDate,
  initialReview,
  initialStudents,
  initialSettings,
  initialFollowUpMemories,
  initialPendingMemories = EMPTY_MEMORIES,
}: Props) {
  const router = useRouter();
  const initialJob = getGenerationJob();
  const jobForDate =
    initialJob && initialJob.date === initialDate ? initialJob : null;
  const jobWaiting =
    jobForDate?.status === "loading" || jobForDate?.status === "saving";

  const [date, setDate] = useState(initialDate);
  const [rawInput, setRawInput] = useState(
    jobForDate?.rawInput ?? initialReview?.rawInput ?? "",
  );
  const [style, setStyle] = useState<ReviewStyle>(
    jobForDate?.style ?? initialReview?.style ?? initialSettings.defaultStyle,
  );
  const [draft, setDraft] = useState<ReviewDraft>(() => {
    if (jobForDate?.result && jobForDate.status !== "error") {
      return normalizeDraft(jobForDate.result.draft);
    }
    return initialReview ? normalizeDraft(initialReview.draft) : emptyDraft();
  });
  const [conversation, setConversation] = useState<QAPair[]>(
    jobForDate?.conversationAfter ?? initialReview?.conversation ?? [],
  );
  const [round, setRound] = useState(
    jobForDate?.round ?? initialReview?.round ?? 0,
  );
  const [loadingKind, setLoadingKind] = useState<LoadingKind>(() => {
    if (jobWaiting) {
      return jobForDate?.mode === "questions" ? "questions" : "final";
    }
    return null;
  });
  const [loadingMessage, setLoadingMessage] = useState(
    jobForDate?.mode === "questions"
      ? QUESTION_LOADING_MESSAGES[0]
      : jobForDate
        ? "正在生成复盘正文…"
        : QUESTION_LOADING_MESSAGES[0],
  );
  // 记录上次生成用的流水账，用来判断左侧按钮是否该恢复炭黑
  const [rawBaseline, setRawBaseline] = useState(
    (jobForDate?.rawInput ?? initialReview?.rawInput ?? "").trim(),
  );
  const [memoryExtractedAt, setMemoryExtractedAt] = useState<
    string | null
  >(initialReview?.memoryExtractedAt ?? null);
  const [newMemories, setNewMemories] = useState<
    SavedMemorySummary[] | null
  >(null);
  const [pendingMemories, setPendingMemories] =
    useState<Memory[]>(initialPendingMemories);
  // 父级传入新列表时在渲染阶段重置，避免 effect 内的级联 setState
  const [syncedInitialPendingMemories, setSyncedInitialPendingMemories] =
    useState(initialPendingMemories);

  if (initialPendingMemories !== syncedInitialPendingMemories) {
    setSyncedInitialPendingMemories(initialPendingMemories);
    setPendingMemories(initialPendingMemories);
  }
  const [pendingMemoryBusyId, setPendingMemoryBusyId] = useState<
    string | null
  >(null);
  const [followUpMemories, setFollowUpMemories] = useState(
    initialFollowUpMemories,
  );
  // 本轮用到的记忆按日期缓存，切页回来仍能从 store 恢复
  const usedMemories = useSyncExternalStore(
    subscribeUsedMemories,
    () => getUsedMemories(date),
    getUsedMemoriesServerSnapshot,
  );
  // 提取锁放在模块级 store，切到其他路由再回来时按钮仍保持禁用
  const extractingMemory = useSyncExternalStore(
    subscribeMemoryExtraction,
    () => isMemoryExtracting(date),
    getMemoryExtractionServerSnapshot,
  );
  const setUsedMemories = useCallback(
    (memories: MemoryPromptItem[]) => {
      rememberUsedMemories(date, memories);
    },
    [date],
  );
  const [restoredAnswers, setRestoredAnswers] = useState<
    Record<string, QuestionAnswer>
  >(() => {
    if (jobForDate?.status === "error") {
      return answersFromConversation(
        draft.questions,
        jobForDate.conversationAfter,
      );
    }

    return {};
  });
  // 记录本页已触发过自动提取的正文签名，避免同一内容重复请求
  const autoExtractStateRef = useRef<MemoryExtractState>({
    lastTriggeredSignature: null,
  });
  const pendingMemoryLockRef = useRef(false);
  // 设置页不再提供默认详略，切换后在本会话内立即作为空白日期的默认值
  const defaultStyleRef = useRef(initialSettings.defaultStyle);
  const dateRef = useRef(date);
  const mountedRef = useRef(false);
  const pageUnloadingRef = useRef(false);
  const activeJobIdRef = useRef<string | null>(null);
  const [activeTab, setActiveTab] = useState<"input" | "preview">(
    jobWaiting || jobForDate?.status === "done" ? "preview" : "input",
  );
  const [editorOpen, setEditorOpen] = useState(false);
  const [hydratedDate, setHydratedDate] = useState(initialDate);

  const pageKey = "workspace";
  // 只在挂载时读一次缓存，之后的状态变化由下面的 hook 写回
  const savedPageState = useMemo(
    () => getPageState<WorkspacePageState>(pageKey),
    [pageKey],
  );
  const [archiveBannerExpanded, setArchiveBannerExpanded] = useState(
    savedPageState?.archiveBannerExpanded ?? false,
  );
  const [followUpCollapsed, setFollowUpCollapsed] = useState(
    savedPageState?.followUpCollapsed ?? false,
  );
  const [followUpExpanded, setFollowUpExpanded] = useState(
    savedPageState?.followUpExpanded ?? false,
  );

  usePersistedPageState(pageKey, {
    archiveBannerExpanded,
    followUpCollapsed,
    followUpExpanded,
  });

  // 首屏内容来自服务端 props，滚动恢复不等待待归档横幅等补充数据
  usePageScrollState(pageKey);

  useEffect(() => {
    dateRef.current = date;
    setSelectedDate(date);
  }, [date]);

  useEffect(() => {
    mountedRef.current = true;

    const markUnloading = () => {
      pageUnloadingRef.current = true;
    };

    window.addEventListener("pagehide", markUnloading);
    window.addEventListener("beforeunload", markUnloading);

    return () => {
      mountedRef.current = false;
      window.removeEventListener("pagehide", markUnloading);
      window.removeEventListener("beforeunload", markUnloading);
    };
  }, []);

  // 提取可能在其他路由期间完成；挂载时和 store 更新时都消费一次结果，
  // 统一恢复提取时间、新记忆 Banner 和手动提取的 toast。
  useEffect(() => {
    const consume = () => {
      if (dateRef.current !== date) return;

      const result = getMemoryExtractionResult(date);
      if (!result) return;

      clearMemoryExtractionResult(date);

      if (result.extractedAt) {
        setMemoryExtractedAt(result.extractedAt);
      }

      // skipped 只同步提取时间，不用空结果覆盖已有的新记忆 Banner
      if (result.skipped) return;

      setNewMemories(
        result.savedMemories.length > 0 ? result.savedMemories : null,
      );

      if (result.silentSuccess) return;

      if (result.count > 0) {
        toast.success(
          result.quiet
            ? `已更新 ${result.count} 条长期记忆`
            : `已提取 ${result.count} 条长期记忆`,
        );
      } else if (!result.quiet) {
        toast.info("今天没有新的记忆需要提取");
      }
    };

    queueMicrotask(consume);
    return subscribeMemoryExtraction(consume);
  }, [date]);

  const handlePendingMemoryAction = useCallback(
    async (id: string, action: "keep_permanent" | "archive") => {
      if (pendingMemoryLockRef.current) return;

      pendingMemoryLockRef.current = true;
      setPendingMemoryBusyId(id);

      try {
        const response = await fetch(`/api/memories/${id}/lifecycle`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
        };

        if (!response.ok) {
          throw new Error(data.error || "操作失败");
        }

        invalidateRouterCache();

        if (!mountedRef.current) return;

        setPendingMemories((previous) =>
          previous.filter((item) => item.id !== id),
        );
        toast.success(
          action === "keep_permanent"
            ? "已保留为长期记忆"
            : "已归档",
        );
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "操作失败",
        );
      } finally {
        pendingMemoryLockRef.current = false;
        if (mountedRef.current) setPendingMemoryBusyId(null);
      }
    },
    [],
  );

  const handleCloseNewMemories = useCallback(() => {
    setNewMemories(null);
  }, []);

  const loading = loadingKind !== null;
  const questioning = draft.questions.length > 0;
  // 轮次到上限后即使还残留旧问题，也不再把用户带回追问卡
  const showQuestions =
    questioning && !loading && round < MAX_FOLLOW_UP_ROUNDS;
  const hasFinalContent = hasDraftContent(draft);
  // 移动端右侧 Tab 的状态提示：待回答追问显示数量，已有正文显示圆点
  const previewBadge = questioning
    ? draft.questions.length
    : hasFinalContent
      ? ("dot" as const)
      : undefined;

  const finalText = useMemo(
    () => renderReview(draft, date, initialSettings),
    [draft, date, initialSettings],
  );
  const inputStale = useMemo(
    () => isDraftInputStale(draft, rawInput),
    [draft, rawInput],
  );

  const {
    saving,
    saveFailed,
    savedAt,
    dirty,
    archived,
    savedAtRef,
    editRevisionRef,
    markDirty,
    saveNow,
    persistReview,
    setSavedAt,
    setSaveFailed,
    setDirty,
    setArchived,
  } = useWorkspaceAutosave({
    date,
    rawInput,
    draft,
    style,
    conversation,
    round,
    loading,
    hydratedDate,
    initialSavedAt: jobForDate?.savedAt ?? initialReview?.updatedAt ?? null,
    initialSavedAtRef: initialReview?.updatedAt ?? null,
    initialDirty: Boolean(
      jobForDate?.status === "done" && jobForDate.saveFailed,
    ),
    initialSaveFailed: Boolean(
      jobForDate?.status === "done" && jobForDate.saveFailed,
    ),
    initialArchived: Boolean(initialReview?.finalText.trim()),
    activeJobIdRef,
  });

  const handleAddFollowUpToToday = useCallback(
    (memory: Memory) => {
      const line = formatFollowUpInputLine(memory);

      if (hasFollowUpInputLine(rawInput, line)) {
        toast("今天已经记入过了");
        return;
      }

      setRawInput((current) => appendFollowUpInputLine(current, line));
      markDirty();
      toast.success("已记入今天的流水账");
    },
    [markDirty, rawInput],
  );

  const handleFollowUpArchived = useCallback((id: string) => {
    setFollowUpMemories((previous) =>
      previous.filter((memory) => memory.id !== id),
    );
  }, []);

  const applyReviewRecord = useCallback(
    (review: ReviewRecord | null) => {
      setRawInput(review?.rawInput ?? "");
      setDraft(review ? normalizeDraft(review.draft) : emptyDraft());
      setStyle(review?.style ?? defaultStyleRef.current);
      setConversation(review?.conversation ?? []);
      setRound(review?.round ?? 0);
      setRawBaseline((review?.rawInput ?? "").trim());
      savedAtRef.current = review?.updatedAt ?? null;
      setSavedAt(review?.updatedAt ?? null);
      setArchived(Boolean(review?.finalText.trim()));
      setMemoryExtractedAt(review?.memoryExtractedAt ?? null);
      setRestoredAnswers({});
      // 让仍挂在旧数据上的保存请求失效，避免误标新状态为已保存
      editRevisionRef.current += 1;
      setDirty(false);
      setSaveFailed(false);
      setActiveTab(
        review && review.draft.questions.length > 0 ? "preview" : "input",
      );
    },
    [
      savedAtRef,
      editRevisionRef,
      setSavedAt,
      setArchived,
      setDirty,
      setSaveFailed,
    ],
  );

  const {
    recoveryJob,
    checkingRecovery,
    runFinal,
    runQuestions,
    handleCheckRecovery,
    handleRetryRecovery,
  } = useReviewGeneration({
    date,
    rawInput,
    draft,
    loadingKind,
    setLoadingKind,
    setLoadingMessage,
    setRawInput,
    setStyle,
    setDraft,
    setConversation,
    setRound,
    setRawBaseline,
    setUsedMemories,
    setRestoredAnswers,
    setActiveTab,
    markDirty,
    persistReview,
    savedAtRef,
    setSavedAt,
    setSaveFailed,
    setDirty,
    setArchived,
    activeJobIdRef,
    mountedRef,
    pageUnloadingRef,
    dateRef,
    onLoadReview: applyReviewRecord,
  });

  const extractAbortRef = useRef<AbortController | null>(null);
  const extractTokenRef = useRef<{
    date: string;
    token: string;
  } | null>(null);

  const extractMemory = useCallback(
    async (
      force: boolean,
      options: {
        skipSave?: boolean;
        quiet?: boolean;
        /** 自动提取时不再补成功提示，交给顶部 Banner 展示结果 */
        silentSuccess?: boolean;
      } = {},
    ): Promise<boolean> => {
      if (!initialSettings.enableMemory) return false;

      const targetDate = date;
      const token = beginMemoryExtraction(targetDate);

      if (!token) return false;
      extractTokenRef.current = { date: targetDate, token };

      // 切日或重复触发时中止旧提取
      extractAbortRef.current?.abort();
      const controller = new AbortController();
      extractAbortRef.current = controller;

      try {
        // 内容未改动且已有保存记录时不再补保存，
        // 否则会刷新 reviews.updated_at，击穿服务端的提取去重。
        if (
          !options.skipSave &&
          shouldSaveBeforeMemoryExtract({ dirty, savedAt })
        ) {
          const saved = await saveNow({ silent: true });

          if (!saved) {
            toast.error("保存失败，暂时不能提取记忆");
            return false;
          }
        }

        const body = JSON.stringify({ date: targetDate, force });
        const response = await fetch("/api/memories/extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          // 页面秒关时让浏览器把请求发完；超过 60KB 回退普通 fetch
          keepalive: shouldKeepaliveMemoryExtract(body),
          signal: controller.signal,
        });
        let data: MemoryExtractResponse;

        try {
          data = (await response.json()) as MemoryExtractResponse;
        } catch {
          // 页面卸载导致响应读不完时静默结束，服务端仍会完成入库
          return false;
        }

        if (!response.ok) {
          throw new Error(data.error || "提取记忆失败");
        }

        const savedMemories = Array.isArray(data.savedMemories)
          ? data.savedMemories
          : [];

        // 结果写入 store，由当前挂载（或其他路由返回后挂载）的 Workspace
        // 统一更新提取时间、Banner 和 toast。
        completeMemoryExtraction(targetDate, token, {
          extractedAt:
            data.extractedAt ??
            (data.skipped ? null : new Date().toISOString()),
          savedMemories,
          count: data.count ?? 0,
          skipped: Boolean(data.skipped),
          quiet: Boolean(options.quiet),
          silentSuccess: Boolean(options.silentSuccess),
        });

        // 提取改动了记忆或提取时间，切回其他路由时需要拿新数据
        if (
          !data.skipped &&
          (savedMemories.length > 0 || Boolean(data.extractedAt))
        ) {
          invalidateRouterCache();
        }

        return true;
      } catch (error) {
        // 页面卸载或切日导致响应读取中断时静默忽略
        if (controller.signal.aborted || pageUnloadingRef.current) {
          return false;
        }

        if (dateRef.current === targetDate) {
          toast.error(
            error instanceof Error ? error.message : "提取记忆失败",
          );
        }

        return false;
      } finally {
        if (extractAbortRef.current === controller) {
          extractAbortRef.current = null;
        }

        const active = extractTokenRef.current;
        if (active?.date === targetDate && active.token === token) {
          extractTokenRef.current = null;
        }

        // 只释放本次 token；快速切日 A→B→A 时不会误释放新任务的锁
        finishMemoryExtraction(targetDate, token);
      }
    },
    [
      date,
      dirty,
      savedAt,
      initialSettings.enableMemory,
      saveNow,
    ],
  );

  // 后台自动提取始终读取最新实现，避免闭包指向旧日期
  const extractMemoryRef = useRef(extractMemory);

  useEffect(() => {
    extractMemoryRef.current = extractMemory;
  }, [extractMemory]);

  const triggerAutoMemoryExtract = useCallback(
    (text: string) => {
      const signature = createMemoryExtractSignature(text);

      if (
        !shouldTriggerMemoryAutoExtract({
          enabled: initialSettings.enableMemory,
          extracting: isMemoryExtracting(date),
          signature,
          lastTriggeredSignature:
            autoExtractStateRef.current.lastTriggeredSignature,
        })
      ) {
        return;
      }

      // 不 await：复制反馈已经给出，提取在后台完成
      void runAutoMemoryExtract({
        signature,
        state: autoExtractStateRef.current,
        extract: () =>
          extractMemoryRef.current(false, {
            quiet: true,
            silentSuccess: true,
          }),
      });
    },
    [initialSettings.enableMemory, date],
  );

  // 不在这里 abort 提取请求：页面秒关时 keepalive 需要把请求发完，
  // 服务端也不再透传 request.signal，会继续入库。

  const memoryStale = useMemo(() => {
    if (!memoryExtractedAt) return false;
    if (dirty) return true;
    if (!savedAt) return false;

    return isMemoryExtractionStale({
      extractedAt: memoryExtractedAt,
      updatedAt: savedAt,
    });
  }, [memoryExtractedAt, dirty, savedAt]);

  // 有成品或追问时左侧按钮默认降级，改过流水账才恢复炭黑
  const generatePrimary =
    (!questioning && !hasFinalContent) || rawInput.trim() !== rawBaseline;

  const hasAnyInput = rawInput.trim().length > 0 || hasFinalContent;

  // 只有有内容时才显示保存状态，空白日期不出现「尚未保存」
  const saveStatus: SaveStatus = !hasAnyInput
    ? "idle"
    : saveFailed
      ? "failed"
      : saving
        ? "saving"
        : dirty
          ? "dirty"
          : archived
            ? "archived"
            : savedAt
              ? "saved"
              : "idle";

  const sampleText = useMemo(
    () => renderReview(SAMPLE_DRAFT, date, initialSettings),
    [date, initialSettings],
  );

  /**
   * 「保存」= 显式归档。
   * 自动暂存仍会写库防丢，但只有这里会把状态标记为已归档。
   */
  const handleArchive = useCallback(async () => {
    if (!hasAnyInput) {
      toast.error("还没有可保存的内容");
      return;
    }

    const revision = editRevisionRef.current;
    const saved = await saveNow({ silent: true });

    if (!saved) {
      toast.error("保存失败，请稍后重试");
      return;
    }

    // 保存期间用户又改了内容，不能再标记为已归档
    if (editRevisionRef.current !== revision) {
      setArchived(false);
      toast.info("内容有更新，已自动暂存；完成后再保存归档");
      return;
    }

    const canArchive =
      hasDraftContent(draft) && draft.questions.length === 0;

    setArchived(canArchive);
    toast.success(
      canArchive ? "已归档到历史" : "已暂存；补齐追问后可以归档",
    );
  }, [hasAnyInput, draft, saveNow, editRevisionRef, setArchived]);

  // 桌面端 Ctrl / ⌘ + S：拦掉浏览器保存网页，转为保存归档
  useEffect(() => {
    function handleSaveShortcut(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "s"
      ) {
        return;
      }

      event.preventDefault();
      if (loading || editorOpen || !hasAnyInput) return;
      void handleArchive();
    }

    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, [loading, editorOpen, hasAnyInput, handleArchive]);

  const handleGenerate = useCallback(() => {
    // 手动重新生成视为新一轮追问：重置轮次，但保留已输入内容和问答记录
    clearFollowUpDraft("live", date);
    void runQuestions({
      style,
      answers: conversation,
      round: 0,
      conversationAfter: conversation,
    });
  }, [runQuestions, style, conversation, date]);

  const handleAnswers = useCallback(
    async (answers: QAPair[]): Promise<boolean> => {
      const nextConversation = [...conversation, ...answers];
      const nextRound = Math.min(round + 1, MAX_FOLLOW_UP_ROUNDS);

      trackClientEvent("question_answered", date, {
        round,
        questionCount: draft.questions.length,
        answeredCount: answers.length,
        skipped: false,
      });

      if (nextRound >= MAX_FOLLOW_UP_ROUNDS) {
        toast.info(`已问完 ${MAX_FOLLOW_UP_ROUNDS} 轮，正在生成复盘`);
        return runFinal({
          style,
          answers: nextConversation,
          round: nextRound,
          conversationAfter: nextConversation,
        });
      }

      return runQuestions({
        style,
        answers: nextConversation,
        round: nextRound,
        conversationAfter: nextConversation,
      });
    },
    [conversation, round, style, draft, date, runQuestions, runFinal],
  );

  const handleSkipQuestions = useCallback(async (): Promise<boolean> => {
    if (loading) return false;

    const nextRound = Math.min(round + 1, MAX_FOLLOW_UP_ROUNDS);

    trackClientEvent("question_answered", date, {
      round,
      questionCount: draft.questions.length,
      answeredCount: 0,
      skipped: true,
    });

    return runFinal({
      style,
      answers: conversation,
      round: nextRound,
      conversationAfter: conversation,
    });
  }, [loading, round, style, draft, date, conversation, runFinal]);

  const handleStyleChange = useCallback(
    (nextStyle: ReviewStyle) => {
      if (nextStyle === style || loading) return;

      defaultStyleRef.current = nextStyle;
      rememberDefaultStyle(nextStyle);

      if (questioning || !hasDraftContent(draft) || !rawInput.trim()) {
        setStyle(nextStyle);
        markDirty();
        return;
      }

      void runFinal({
        style: nextStyle,
        answers: conversation,
        round,
        conversationAfter: conversation,
        restyle: true,
      });
    },
    [
      style,
      loading,
      questioning,
      draft,
      rawInput,
      conversation,
      round,
      runFinal,
      markDirty,
    ],
  );

  const dateChangeAbortRef = useRef<AbortController | null>(null);

  const handleDateChange = useCallback(
    async (nextDate: string) => {
      if (!isValidISODate(nextDate) || nextDate === date || loading) {
        return;
      }

      const previousDate = date;
      const hasSomething =
        rawInput.trim().length > 0 || hasDraftContent(draft);

      // 切日后旧的记忆提取和提示都失效，先清理掉；
      // 只释放本组件当前任务的 token，旧请求 finally 会幂等地再尝试一次。
      extractAbortRef.current?.abort();
      extractAbortRef.current = null;

      const activeExtract = extractTokenRef.current;
      if (activeExtract?.date === previousDate) {
        finishMemoryExtraction(activeExtract.date, activeExtract.token);
        extractTokenRef.current = null;
      }

      setNewMemories(null);
      autoExtractStateRef.current.lastTriggeredSignature = null;

      // 先锁住编辑和生成，等保存及新日期加载完成再解锁
      setLoadingKind("date");
      setLoadingMessage("正在切换日期…");

      if (dirty && (hasSomething || savedAt !== null)) {
        const saved = await saveNow({ silent: true });
        if (!saved) {
          setLoadingKind(null);
          toast.error("当前内容保存失败，先不切换日期");
          return;
        }
      }

      // 连续切日时中止上一次加载
      dateChangeAbortRef.current?.abort();
      const controller = new AbortController();
      dateChangeAbortRef.current = controller;

      setHydratedDate("");
      setDate(nextDate);

      try {
        const response = await fetch(`/api/reviews?date=${nextDate}`, {
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          review?: ReviewRecord | null;
        };

        if (!response.ok) {
          throw new Error(data.error || "加载失败");
        }

        const review = data.review ?? null;

        applyReviewRecord(review);
        setHydratedDate(nextDate);
        router.replace(
          nextDate === todayISO() ? "/" : `/?date=${nextDate}`,
          { scroll: false },
        );

        toast.success(
          review
            ? `已加载 ${relativeDateLabel(nextDate)} 的复盘`
            : `开始写 ${relativeDateLabel(nextDate)} 的复盘`,
        );
      } catch (error) {
        if (controller.signal.aborted) return;

        setDate(previousDate);
        setHydratedDate(previousDate);
        toast.error(
          error instanceof Error ? error.message : "加载失败",
        );
      } finally {
        if (dateChangeAbortRef.current === controller) {
          dateChangeAbortRef.current = null;
          setLoadingKind(null);
        }
      }
    },
    [
      date,
      loading,
      dirty,
      savedAt,
      rawInput,
      draft,
      saveNow,
      applyReviewRecord,
      router,
    ],
  );

  const handleCopy = useCallback(async () => {
    if (questioning) {
      toast.error("还有追问没回答，先回答或点“跳过追问并生成”");
      return false;
    }

    if (!hasDraftContent(draft)) {
      toast.error("还没有可复制的内容");
      return false;
    }

    const okay = await copyText(finalText);
    if (!okay) {
      toast.error("复制失败，请手动选中文字复制");
      return false;
    }

    trackClientEvent("review_copied", date, {
      charCount: finalText.length,
      itemCount: Object.values(draft.sections).reduce(
        (total, items) => total + items.length,
        0,
      ),
    });

    // 先给出复制成功反馈，记忆提取放到后台，绝不阻塞剪贴板结果
    toast.success("已复制，去钉钉粘贴吧");
    triggerAutoMemoryExtract(finalText);

    return true;
  }, [questioning, draft, finalText, date, triggerAutoMemoryExtract]);

  const handleExtractMemory = useCallback(() => {
    const signature = createMemoryExtractSignature(finalText);

    void (async () => {
      const okay = await extractMemory(true);

      // 手动提取成功后记录签名，避免紧接着复制又触发一次自动提取
      if (okay) {
        autoExtractStateRef.current.lastTriggeredSignature = signature;
      }
    })();
  }, [extractMemory, finalText]);

  const handleEditorSave = useCallback(
    (nextDraft: ReviewDraft) => {
      const verifiedDraft: ReviewDraft = {
        ...nextDraft,
        sourceInputSignature: computeInputSignature(rawInput),
        isFallback: false,
      };
      setDraft(verifiedDraft);
      markDirty();
      toast.success("内容已更新");

      void persistReview(
        {
          date,
          rawInput,
          draft: verifiedDraft,
          style,
          conversation,
          round,
        },
        { silent: true },
      );
    },
    [date, rawInput, style, conversation, round, persistReview, markDirty],
  );

  return (
    <div className="space-y-4">
      {newMemories && newMemories.length > 0 ? (
        <NewMemoriesBanner
          memories={newMemories}
          onClose={handleCloseNewMemories}
        />
      ) : null}

      {pendingMemories.length > 0 ? (
        <MemoryArchiveBanner
          memories={pendingMemories}
          busyId={pendingMemoryBusyId}
          expanded={archiveBannerExpanded}
          onExpandedChange={setArchiveBannerExpanded}
          onKeep={(id) => {
            void handlePendingMemoryAction(id, "keep_permanent");
          }}
          onArchive={(id) => {
            void handlePendingMemoryAction(id, "archive");
          }}
        />
      ) : null}

      {recoveryJob ? (
        <RecoveryBanner
          checking={checkingRecovery}
          loading={loading}
          onCheck={() => {
            void handleCheckRecovery();
          }}
          onRetry={handleRetryRecovery}
        />
      ) : null}

      <div className="lg:hidden">
        <Segmented
          options={
            questioning
              ? [
                  { value: "input" as const, label: "流水账" },
                  {
                    value: "preview" as const,
                    label: "追问",
                    badge: previewBadge,
                  },
                ]
              : [
                  { value: "input" as const, label: "输入" },
                  {
                    value: "preview" as const,
                    label: "预览",
                    badge: previewBadge,
                  },
                ]
          }
          value={activeTab}
          onChange={setActiveTab}
          className="w-full [&>button]:flex-1"
          ariaLabel="输入或预览"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div
          className={cn(
            "space-y-4",
            activeTab !== "input" && "hidden lg:block",
          )}
        >
          <RawInputCard
            key={date}
            value={rawInput}
            students={initialStudents}
            hasDraft={hasFinalContent}
            questioning={questioning}
            loading={loading}
            style={style}
            date={date}
            today={todayISO()}
            saveStatus={saveStatus}
            switchingDate={loadingKind === "date"}
            canSave={hasAnyInput}
            primaryAction={generatePrimary}
            onChange={(value) => {
              setRawInput(value);
              markDirty();
            }}
            onStyleChange={handleStyleChange}
            onGenerate={handleGenerate}
            onDateChange={(nextDate) => {
              void handleDateChange(nextDate);
            }}
            onSave={() => {
              void handleArchive();
            }}
          />

          {initialSettings.enableMemory ? (
            <FollowUpRemindersCard
              memories={followUpMemories}
              onAddToToday={handleAddFollowUpToToday}
              isAdded={(memory) =>
                hasFollowUpInputLine(rawInput, formatFollowUpInputLine(memory))
              }
              onArchived={handleFollowUpArchived}
              addDisabled={loading}
              collapsed={followUpCollapsed}
              onCollapsedChange={setFollowUpCollapsed}
              expanded={followUpExpanded}
              onExpandedChange={setFollowUpExpanded}
            />
          ) : null}
        </div>

        <div
          className={cn(
            "lg:sticky lg:top-20",
            activeTab !== "preview" && "hidden lg:block",
          )}
        >
          <div
            key={
              showQuestions
                ? "questions"
                : loading
                  ? "draft-loading"
                  : "draft"
            }
            className="panel-swap"
          >
            {showQuestions ? (
              <QuestionsCard
                key={`${date}-${round}-${draft.questions
                  .map((question) => `${question.id}:${question.text}`)
                  .join("|")}`}
                questions={draft.questions}
                round={round}
                maxRounds={MAX_FOLLOW_UP_ROUNDS}
                loading={loading}
                memories={usedMemories}
                initialAnswers={restoredAnswers}
                date={date}
                mode="live"
                onSubmit={handleAnswers}
                onSkip={handleSkipQuestions}
              />
            ) : (
              <DraftCard
                finalText={finalText}
                hasContent={hasFinalContent}
                loading={loading}
                loadingMessage={loadingMessage}
                notes={draft.notes}
                memories={usedMemories}
                memoryEnabled={initialSettings.enableMemory}
                memoryExtractedAt={memoryExtractedAt}
                memoryStale={memoryStale}
                extractingMemory={extractingMemory}
                isToday={date === todayISO()}
                sampleText={sampleText}
                isFallback={draft.isFallback === true}
                inputStale={inputStale}
                onCopy={handleCopy}
                onEdit={() => setEditorOpen(true)}
                onExtractMemory={handleExtractMemory}
              />
            )}
          </div>
        </div>
      </div>

      <DraftEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        draft={draft}
        settings={initialSettings}
        onSave={handleEditorSave}
      />
    </div>
  );
}
