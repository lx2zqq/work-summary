"use client";

import {
  ArrowLeft,
  BookOpen,
  Library,
  Pencil,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PageHeading } from "@/components/page-heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DAILY_PHRASES } from "@/lib/daily-phrase";
import { invalidateRouterCache } from "@/lib/router-cache";
import {
  MAX_CUSTOM_PHRASES,
  type AppSettings,
  type CustomPhrase,
  type PhraseTheme,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const THEME_LABEL: Record<PhraseTheme, string> = {
  general: "通用",
  exam: "考试",
  meeting: "会议",
  mistake: "错题",
};

const THEME_ORDER: PhraseTheme[] = [
  "general",
  "exam",
  "meeting",
  "mistake",
];

type ThemeFilter = "all" | PhraseTheme;

const FILTER_OPTIONS: Array<{ value: ThemeFilter; label: string }> = [
  { value: "all", label: "全部" },
  ...THEME_ORDER.map((theme) => ({
    value: theme,
    label: THEME_LABEL[theme],
  })),
];

const BUILTIN_GROUPS = THEME_ORDER.map((theme) => ({
  theme,
  phrases: DAILY_PHRASES[theme],
}));

const BUILTIN_TOTAL = BUILTIN_GROUPS.reduce(
  (total, group) => total + group.phrases.length,
  0,
);

type Preview = {
  phrase: string;
  theme: PhraseTheme;
};

/** 演示模式注入内存实现；正式环境不传，直接走接口 */
export type PhraseManagerStore = {
  updatePhrase: (
    id: string,
    input: { content: string; theme: PhraseTheme },
  ) => Promise<CustomPhrase[]>;
  removePhrase: (id: string) => Promise<CustomPhrase[]>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
};

type Props = {
  initialPhrases: CustomPhrase[];
  initialDisabledBuiltinPhrases: string[];
  backHref: string;
  /** 演示模式隐藏新增入口，编辑和停用只改内存 */
  demoMode?: boolean;
  store?: PhraseManagerStore;
};

async function readPhrases(response: Response): Promise<CustomPhrase[]> {
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    phrases?: CustomPhrase[];
  };

  if (!response.ok || !data.phrases) {
    throw new Error(data.error || "保存失败");
  }

  return data.phrases;
}

export function PhraseManager({
  initialPhrases,
  initialDisabledBuiltinPhrases,
  backHref,
  demoMode = false,
  store,
}: Props) {
  const [phrases, setPhrases] = useState(initialPhrases);
  const [disabledBuiltinPhrases, setDisabledBuiltinPhrases] = useState(
    initialDisabledBuiltinPhrases,
  );
  const [themeFilter, setThemeFilter] = useState<ThemeFilter>("all");

  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [polishing, setPolishing] = useState(false);
  const [adding, setAdding] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editTheme, setEditTheme] = useState<PhraseTheme>("general");
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [pendingBuiltin, setPendingBuiltin] = useState<string | null>(null);

  const full = phrases.length >= MAX_CUSTOM_PHRASES;
  const disabledSet = useMemo(
    () => new Set(disabledBuiltinPhrases),
    [disabledBuiltinPhrases],
  );
  const disabledCount = BUILTIN_GROUPS.flatMap(
    (group) => group.phrases,
  ).filter((phrase) => disabledSet.has(phrase)).length;

  const filteredPhrases =
    themeFilter === "all"
      ? phrases
      : phrases.filter((phrase) => phrase.theme === themeFilter);

  const visibleBuiltinGroups = BUILTIN_GROUPS.filter(
    (group) => themeFilter === "all" || group.theme === themeFilter,
  );

  async function handlePolish() {
    if (!text.trim() || polishing) return;

    setPolishing(true);
    setPreview(null);

    try {
      const response = await fetch("/api/phrases/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        phrase?: string;
        theme?: PhraseTheme;
      };

      if (!response.ok || !data.phrase || !data.theme) {
        throw new Error(data.error || "润色失败，换个说法再试");
      }

      setPreview({ phrase: data.phrase, theme: data.theme });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "润色失败");
    } finally {
      setPolishing(false);
    }
  }

  async function handleAdd() {
    if (!preview || adding) return;

    const content = preview.phrase.trim();
    if (!content) {
      toast.error("话术内容不能为空");
      return;
    }

    setAdding(true);

    try {
      const response = await fetch("/api/phrases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phrase: content, theme: preview.theme }),
      });
      const next = await readPhrases(response);

      invalidateRouterCache();
      setPhrases(next);
      setPreview(null);
      setText("");
      toast.success("已添加到话术库");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setAdding(false);
    }
  }

  function beginEdit(phrase: CustomPhrase) {
    setEditingId(phrase.id);
    setEditContent(phrase.content);
    setEditTheme(phrase.theme);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditContent("");
    setSavingEdit(false);
  }

  async function handleSaveEdit() {
    if (!editingId || savingEdit) return;

    const content = editContent.trim();
    if (!content) {
      toast.error("话术内容不能为空");
      return;
    }

    setSavingEdit(true);

    try {
      let next: CustomPhrase[];

      if (store) {
        next = await store.updatePhrase(editingId, {
          content,
          theme: editTheme,
        });
      } else {
        const response = await fetch(`/api/phrases/${editingId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content, theme: editTheme }),
        });
        next = await readPhrases(response);
        invalidateRouterCache();
      }

      setPhrases(next);
      setEditingId(null);
      setEditContent("");
      toast.success("已保存");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(id: string) {
    if (deletingId) return;

    setDeletingId(id);

    try {
      let next: CustomPhrase[];

      if (store) {
        next = await store.removePhrase(id);
      } else {
        const response = await fetch(`/api/phrases/${id}`, {
          method: "DELETE",
        });
        next = await readPhrases(response);
        invalidateRouterCache();
      }

      setPhrases(next);
      if (editingId === id) setEditingId(null);
      toast.success("已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleToggleBuiltin(content: string, enabled: boolean) {
    if (pendingBuiltin !== null) return;

    const previous = disabledBuiltinPhrases;
    const next = enabled
      ? previous.filter((phrase) => phrase !== content)
      : [...previous, content];

    setDisabledBuiltinPhrases(next);
    setPendingBuiltin(content);

    try {
      if (store) {
        const settings = await store.updateSettings({
          disabledBuiltinPhrases: next,
        });
        setDisabledBuiltinPhrases(settings.disabledBuiltinPhrases);
      } else {
        const response = await fetch("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ disabledBuiltinPhrases: next }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          settings?: AppSettings;
        };

        if (!response.ok || !data.settings) {
          throw new Error(data.error || "保存失败");
        }

        invalidateRouterCache();
        setDisabledBuiltinPhrases(data.settings.disabledBuiltinPhrases);
      }

      toast.success(
        demoMode
          ? "已保存（仅当前演示生效）"
          : enabled
            ? "已启用"
            : "已停用",
      );
    } catch (error) {
      setDisabledBuiltinPhrases(previous);
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setPendingBuiltin(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <Link
            href={backHref}
            className="inline-flex items-center gap-1 text-xs text-ink-soft transition-colors hover:text-brand-deep"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回设置
          </Link>
          <PageHeading title="话术库" />
        </div>
        <Segmented
          options={FILTER_OPTIONS}
          value={themeFilter}
          onChange={setThemeFilter}
          ariaLabel="按主题筛选话术"
        />
      </div>

      <section className="paper-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-butter-soft text-warning-deep">
              <BookOpen className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-semibold text-ink">添加自定义话术</h2>
          </div>
          <Badge tone={full ? "amber" : "stone"}>
            {phrases.length} / {MAX_CUSTOM_PHRASES}
          </Badge>
        </div>

        {demoMode ? (
          <p className="mt-3 rounded-lg bg-cream-deep/60 px-3.5 py-2.5 text-xs text-ink-soft">
            登录后可添加自定义话术
          </p>
        ) : (
          <>
            <Textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="输入常用话术，自动润色并查重…"
              className="mt-3 min-h-[90px] bg-paper text-sm"
              maxLength={300}
              disabled={polishing || adding}
            />

            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-ink-soft">
                {text.length} / 300
              </span>
              <Button
                size="sm"
                onClick={() => {
                  void handlePolish();
                }}
                loading={polishing}
                disabled={!text.trim() || full || adding}
              >
                润色并预览
              </Button>
            </div>

            {full ? (
              <p className="mt-2 text-[11px] text-danger">
                已经存满 {MAX_CUSTOM_PHRASES} 条，先删掉几条再加。
              </p>
            ) : null}

            {preview ? (
              <div className="mt-3 rounded-xl bg-cream-deep/60 p-3.5">
                <Textarea
                  value={preview.phrase}
                  onChange={(event) =>
                    setPreview({
                      ...preview,
                      phrase: event.target.value,
                    })
                  }
                  className="min-h-[76px] bg-paper text-sm"
                  maxLength={200}
                  disabled={polishing || adding}
                  aria-label="润色结果，可继续修改"
                />
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Badge tone="blue">{THEME_LABEL[preview.theme]}</Badge>
                    <span className="text-[11px] text-ink-soft">
                      {preview.phrase.length} 字
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={polishing || adding}
                      onClick={() => {
                        void handlePolish();
                      }}
                    >
                      重新润色
                    </Button>
                    <Button
                      size="sm"
                      loading={adding}
                      disabled={polishing || !preview.phrase.trim()}
                      onClick={() => {
                        void handleAdd();
                      }}
                    >
                      添加到话术库
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="paper-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand-deep">
              <Pencil className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-semibold text-ink">自定义话术</h2>
          </div>
          <Badge tone="stone">{filteredPhrases.length}</Badge>
        </div>

        {filteredPhrases.length === 0 ? (
          <p className="mt-3 rounded-lg bg-cream-deep/40 px-3.5 py-2.5 text-xs text-ink-soft">
            {phrases.length === 0
              ? "还没有添加过自定义话术。"
              : "这个主题下还没有自定义话术。"}
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {filteredPhrases.map((phrase) => (
              <li
                key={phrase.id}
                className="rounded-lg bg-cream-deep/40 px-3.5 py-2.5"
              >
                {editingId === phrase.id ? (
                  <div className="space-y-2">
                    <Textarea
                      value={editContent}
                      onChange={(event) =>
                        setEditContent(event.target.value)
                      }
                      className="min-h-[76px] bg-paper text-xs"
                      maxLength={200}
                      disabled={savingEdit}
                      aria-label="编辑话术内容"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Select
                        value={editTheme}
                        onChange={(event) =>
                          setEditTheme(event.target.value as PhraseTheme)
                        }
                        className="h-8 w-28 bg-paper text-xs"
                        disabled={savingEdit}
                        aria-label="选择话术主题"
                      >
                        {THEME_ORDER.map((theme) => (
                          <option key={theme} value={theme}>
                            {THEME_LABEL[theme]}
                          </option>
                        ))}
                      </Select>
                      <div className="flex gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={savingEdit}
                          onClick={cancelEdit}
                        >
                          取消
                        </Button>
                        <Button
                          size="sm"
                          loading={savingEdit}
                          onClick={() => {
                            void handleSaveEdit();
                          }}
                        >
                          保存
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs leading-relaxed text-ink">
                        {phrase.content}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <Badge
                          tone="stone"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          {THEME_LABEL[phrase.theme]}
                        </Badge>
                        <span className="text-[10px] text-ink-soft">
                          {phrase.content.length} 字
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-label="编辑这条话术"
                        onClick={() => beginEdit(phrase)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-paper hover:text-brand-deep"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="删除这条话术"
                        disabled={deletingId === phrase.id}
                        onClick={() => {
                          void handleDelete(phrase.id);
                        }}
                        className={cn(
                          "flex h-8 w-8 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-paper hover:text-danger",
                          deletingId === phrase.id && "opacity-50",
                        )}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="paper-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-soft text-info">
              <Library className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-semibold text-ink">内置话术</h2>
          </div>
          <Badge tone={disabledCount > 0 ? "amber" : "stone"}>
            启用 {BUILTIN_TOTAL - disabledCount} / {BUILTIN_TOTAL}
          </Badge>
        </div>

        <div className="mt-3 space-y-4">
          {visibleBuiltinGroups.map((group) => (
            <div key={group.theme}>
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-ink-soft">
                <span>{THEME_LABEL[group.theme]}</span>
                <span>
                  {group.phrases.filter(
                    (phrase) => !disabledSet.has(phrase),
                  ).length}{" "}
                  / {group.phrases.length}
                </span>
              </div>
              <ul className="mt-1 divide-y divide-line/60">
                {group.phrases.map((content) => {
                  const disabled = disabledSet.has(content);

                  return (
                    <li
                      key={content}
                      className="flex items-start justify-between gap-3 py-2.5"
                    >
                      <p
                        className={cn(
                          "text-xs leading-relaxed",
                          disabled ? "text-ink-soft/60" : "text-ink",
                        )}
                      >
                        {content}
                      </p>
                      <Switch
                        checked={!disabled}
                        disabled={pendingBuiltin !== null}
                        onCheckedChange={(checked) => {
                          void handleToggleBuiltin(content, checked);
                        }}
                        aria-label={`${disabled ? "启用" : "停用"}这条内置话术`}
                        className="mt-0.5"
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
