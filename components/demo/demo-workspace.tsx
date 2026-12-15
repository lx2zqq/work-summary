"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useDemo } from "@/components/demo/demo-provider";
import { Segmented } from "@/components/ui/segmented";
import { DraftCard } from "@/components/workspace/draft-card";
import { DraftEditor } from "@/components/workspace/draft-editor";
import { FollowUpRemindersCard } from "@/components/workspace/followup-reminders-card";
import { QuestionsCard } from "@/components/workspace/questions-card";
import { RawInputCard } from "@/components/workspace/raw-input-card";
import type { WorkspacePageState } from "@/components/workspace/workspace-shared";
import {
  usePageScrollState,
  usePersistedPageState,
} from "@/hooks/use-page-state";
import { copyText } from "@/lib/clipboard";
import {
  DEMO_DRAFT_CONCISE,
  DEMO_DRAFT_DETAILED,
  DEMO_QUESTIONS,
  DEMO_THINKING_MS,
} from "@/lib/demo-data";
import { clearFollowUpDraft } from "@/lib/followup-draft-store";
import {
  appendFollowUpInputLine,
  formatFollowUpInputLine,
  hasFollowUpInputLine,
  selectUpcomingFollowUpMemories,
} from "@/lib/memory";
import { getPageState } from "@/lib/page-state-store";
import { SAMPLE_DRAFT } from "@/lib/sample";
import { renderReview } from "@/lib/template";
import {
  MAX_FOLLOW_UP_ROUNDS,
  emptyDraft,
  hasDraftContent,
  type Memory,
  type MemoryPromptItem,
  type ReviewDraft,
  type ReviewStyle,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type Tab = "input" | "preview";

function cloneDraft(source: ReviewDraft): ReviewDraft {
  return JSON.parse(JSON.stringify(source)) as ReviewDraft;
}

/**
 * 游客演示：完整走一遍「流水账 → 追问 → 复盘」，
 * 所有内容来自 lib/demo-data，不发起任何请求。
 */
export function DemoWorkspace() {
  const {
    today,
    students,
    memories,
    settings,
    workspace,
    setWorkspace,
    memoryStore,
    updateSettings,
    addDemoReview,
  } = useDemo();

  const { rawInput, draft, stage, style } = workspace;

  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("input");

  const pageKey = "demo:workspace";
  // 只在挂载时读一次缓存，之后的状态变化由下面的 hook 写回
  const savedPageState = useMemo(
    () => getPageState<WorkspacePageState>(pageKey),
    [pageKey],
  );
  // 演示模式暂无待归档横幅，保留同构字段，与 live 页面共用状态结构
  const [archiveBannerExpanded] = useState(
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
  usePageScrollState(pageKey);

  // 记录上次生成用的流水账，用来判断左侧按钮是否该恢复炭黑
  const [baseline, setBaseline] = useState(rawInput.trim());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const runStep = useCallback((message: string, next: () => void) => {
    setLoading(true);
    setLoadingMessage(message);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setLoading(false);
      next();
    }, DEMO_THINKING_MS);
  }, []);

  const presetDraft = useCallback(
    (next: ReviewStyle) =>
      cloneDraft(
        next === "concise" ? DEMO_DRAFT_CONCISE : DEMO_DRAFT_DETAILED,
      ),
    [],
  );

  function handleGenerate() {
    if (loading) return;
    clearFollowUpDraft("demo", today);
    setBaseline(rawInput.trim());
    setActiveTab("preview");
    runStep("正在检查有没有漏掉的信息…", () => {
      setWorkspace({
        draft: { ...emptyDraft(), questions: DEMO_QUESTIONS },
        stage: "questions",
      });
    });
  }

  function handleFinishQuestions() {
    setActiveTab("preview");
    runStep("正在整理复盘…", () => {
      const next = presetDraft(style);
      setWorkspace({ draft: next, stage: "draft" });
      addDemoReview({
        date: today,
        style,
        finalText: renderReview(next, today, settings),
      });
    });
  }

  function handleStyleChange(next: ReviewStyle) {
    // 演示模式只改内存设置，后续新建复盘沿用这次选择
    void updateSettings({ defaultStyle: next });

    if (stage === "draft") {
      setWorkspace({ style: next, draft: presetDraft(next) });
      return;
    }
    setWorkspace({ style: next });
  }

  const finalText =
    stage === "draft" && hasDraftContent(draft)
      ? renderReview(draft, today, settings)
      : "";

  const sampleText = renderReview(SAMPLE_DRAFT, today, settings);

  // 演示里的记忆是完整的 Memory，展示组件只要精简字段
  const promptMemories: MemoryPromptItem[] = memories.map((memory) => ({
    id: memory.id,
    scope: memory.scope,
    studentName: memory.studentName,
    category: memory.category,
    content: memory.content,
    importance: memory.importance,
    lifecycle: memory.lifecycle,
  }));

  const followUpMemories = settings.enableMemory
    ? selectUpcomingFollowUpMemories(memories, { limit: 20 })
    : [];

  function handleAddFollowUpToToday(memory: Memory) {
    const line = formatFollowUpInputLine(memory);

    if (hasFollowUpInputLine(rawInput, line)) {
      toast("今天已经记入过了");
      return;
    }

    setWorkspace({
      rawInput: appendFollowUpInputLine(rawInput, line),
    });
    toast.success("已记入今天的流水账");
  }

  async function handleCopy() {
    const ok = await copyText(finalText);

    if (ok) toast.success("已复制，可以粘贴到钉钉");
    else toast.error("复制失败，请手动选择文本");

    return ok;
  }

  const hasContent = hasDraftContent(draft);
  const questioning = stage === "questions";
  const generatePrimary =
    (!questioning && !hasContent) || rawInput.trim() !== baseline;

  return (
    <div className="space-y-4">
      <div className="lg:hidden">
        <Segmented
          options={
            questioning
              ? [
                  { value: "input" as const, label: "流水账" },
                  { value: "preview" as const, label: "追问" },
                ]
              : [
                  { value: "input" as const, label: "输入" },
                  { value: "preview" as const, label: "预览" },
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
            value={rawInput}
            students={students}
            hasDraft={hasContent}
            questioning={questioning}
            loading={loading}
            style={style}
            date={today}
            today={today}
            saveStatus="idle"
            switchingDate={false}
            canSave={false}
            primaryAction={generatePrimary}
            onChange={(value) => setWorkspace({ rawInput: value })}
            onStyleChange={handleStyleChange}
            onGenerate={handleGenerate}
            onDateChange={() => {}}
            onSave={() => {}}
            demoMode
            dateReadOnly
          />

          {settings.enableMemory ? (
            <FollowUpRemindersCard
              memories={followUpMemories}
              onAddToToday={handleAddFollowUpToToday}
              isAdded={(memory) =>
                hasFollowUpInputLine(rawInput, formatFollowUpInputLine(memory))
              }
              archiveMemory={(id) =>
                memoryStore.setLifecycle(id, "archive")
              }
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
              questioning && !loading
                ? "questions"
                : loading
                  ? "draft-loading"
                  : "draft"
            }
            className="panel-swap"
          >
            {questioning && !loading ? (
              <QuestionsCard
                questions={draft.questions}
                round={0}
                maxRounds={MAX_FOLLOW_UP_ROUNDS}
                loading={loading}
                memories={promptMemories}
                date={today}
                mode="demo"
                onSubmit={handleFinishQuestions}
                onSkip={handleFinishQuestions}
                demoMode
              />
            ) : (
              <DraftCard
                finalText={finalText}
                hasContent={hasContent}
                loading={loading}
                loadingMessage={loadingMessage}
                notes={draft.notes}
                memories={stage === "idle" ? [] : promptMemories}
                memoryEnabled={settings.enableMemory}
                memoryExtractedAt={null}
                memoryStale={false}
                extractingMemory={false}
                isToday
                sampleText={sampleText}
                onCopy={handleCopy}
                onEdit={() => setEditorOpen(true)}
                onExtractMemory={() => {
                  toast.info("登录后可用记忆提取");
                }}
                demoMode
              />
            )}
          </div>
        </div>
      </div>

      <DraftEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        draft={draft}
        settings={settings}
        onSave={(next) => {
          setWorkspace({ draft: next, stage: "draft" });
        }}
      />
    </div>
  );
}
