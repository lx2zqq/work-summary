// 仅服务端使用：不要在客户端组件里 import 这个文件
import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { MAX_NOTES, countDraftItems, normalizeDraft } from "@/lib/draft";
import { draftSchema } from "@/lib/schema";
import {
  MAX_FOLLOW_UP_ROUNDS,
  MAX_QUESTIONS_PER_ROUND,
  SECTION_META,
  SECTION_ORDER,
  emptySections,
  type MemoryPromptItem,
  type QAPair,
  type ReviewDraft,
  type SectionKey,
} from "@/lib/types";
import {
  AGENT_BUDGET_MS,
  isToolsUnsupportedError,
  runAgent,
} from "./agent";
import { AiError, createAbortError, isAbortError } from "./errors";
import { buildPromptMessages, type PromptContext } from "./prompt";
import type { ToolDeps } from "./tools";

export { AiError } from "./errors";
export type { AiErrorKind } from "./errors";

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-flash";
const DEFAULT_TIMEOUT_MS = 25_000;

/** 整个生成请求的预算，路由 maxDuration 是 60 秒 */
const TOTAL_BUDGET_MS = 50_000;
/** 格式纠错重试的最后期限保护，留时间给兜底和响应 */
const MIN_RETRY_BUDGET_MS = 8_000;

export function isAiConfigured(): boolean {
  return Boolean(process.env.REVIEW_DEEPSEEK_API_KEY?.trim());
}

export function getAiModelName(): string {
  return process.env.REVIEW_DEEPSEEK_MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * 工具模式开关。
 * auto：优先用工具，模型不支持时自动降级到预注入；
 * off：强制使用原来的全量预注入。
 */
export function resolveToolsMode(): "auto" | "off" {
  return process.env.REVIEW_TOOLS_MODE?.trim() === "off" ? "off" : "auto";
}

export function createClient(options: { timeout?: number } = {}): OpenAI {
  const apiKey = process.env.REVIEW_DEEPSEEK_API_KEY?.trim();
  if (!apiKey) {
    throw new AiError(
      "服务端未配置 REVIEW_DEEPSEEK_API_KEY",
      "config",
    );
  }

  const baseURL =
    process.env.REVIEW_DEEPSEEK_BASE_URL?.trim() || DEFAULT_BASE_URL;

  return new OpenAI({
    apiKey,
    baseURL,
    // 日报生成默认 25 秒，给重试和兜底留时间；
    // 周报等长任务可以显式传入更大的 timeout。
    timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    maxRetries: 0,
  });
}

/**
 * 去掉 Markdown 代码块。
 * 模型经常先写“好的，以下是 JSON：”再给代码块，
 * 所以不能只判断字符串开头。
 */
function stripCodeFence(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();

  // 只有半个围栏时，清掉围栏标记本身，保留中间内容
  return text.replace(/```(?:json)?/gi, "").trim();
}

export function extractJson(text: string): string {
  const value = stripCodeFence(text.trim());

  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return value.slice(start, end + 1);
  }

  return value;
}

function parseDraft(content: string): {
  draft: ReviewDraft | null;
  error: string;
} {
  let parsed: unknown;

  try {
    parsed = JSON.parse(extractJson(content));
  } catch {
    return { draft: null, error: "输出不是合法 JSON" };
  }

  const result = draftSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 4)
      .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
      .join("；");
    return { draft: null, error: `JSON 字段不符合要求：${issues}` };
  }

  return { draft: normalizeDraft(result.data), error: "" };
}

export type AiUsage = {
  promptTokens: number;
  completionTokens: number;
  retried: boolean;
};

export type GenerateResult = {
  draft: ReviewDraft;
  usage: AiUsage;
  /** 实际请求模型的轮数，1 表示没有走工具循环 */
  toolRounds: number;
  /** 是否因为模型不支持工具而退回预注入 */
  degraded: boolean;
  /** 按顺序记录的工具名，用于埋点和评测 */
  toolCallNames: string[];
  /** 本次实际用到的记忆，回传给前端展示 */
  memories: MemoryPromptItem[];
};

export type GenerateOptions = {
  /** 工具执行依赖；没传时退回单次调用 */
  toolDeps?: ToolDeps;
  /** 测试用：注入 OpenAI client，生产环境不传 */
  client?: OpenAI;
  /** 客户端断开时中止模型请求与后续重试 */
  signal?: AbortSignal;
  /**
   * 工具模式降级时才补查的预注入数据。
   * 正常路径不调用，避免生成前预查库；不传则沿用 context 自带的数据。
   */
  loadFallbackContext?: () => Promise<
    Pick<PromptContext, "students" | "memories" | "recentReviews">
  >;
};

/** 保留原有调用方式；需要 token、工具和重试信息时用 generateDraftWithUsage */
export async function generateDraft(
  context: PromptContext,
  options: GenerateOptions = {},
): Promise<ReviewDraft> {
  const { draft } = await generateDraftWithUsage(context, options);
  return draft;
}

type CallOnceResult = {
  content: string;
  promptTokens: number;
  completionTokens: number;
};

async function callOnce(input: {
  client: OpenAI;
  model: string;
  messages: ChatCompletionMessageParam[];
  temperature: number;
  timeout: number;
  signal?: AbortSignal;
}): Promise<CallOnceResult> {
  let completion;

  try {
    completion = await input.client.chat.completions.create(
      {
        model: input.model,
        messages: input.messages,
        temperature: input.temperature,
        max_tokens: 3000,
        response_format: { type: "json_object" },
      },
      { timeout: input.timeout, signal: input.signal },
    );
  } catch (error) {
    // 中止不是失败，保持原始错误名供路由识别
    if (isAbortError(error, input.signal)) throw error;

    // 原始 SDK 错误只写服务端日志
    console.error("[ai:model]", error);
    throw new AiError("模型调用失败，请稍后重试", "request");
  }

  const content = completion.choices[0]?.message?.content?.trim() ?? "";

  if (completion.usage) {
    console.info(
      `[ai] ${input.model} tokens: prompt=${completion.usage.prompt_tokens}, completion=${completion.usage.completion_tokens}`,
    );
  }

  return {
    content,
    promptTokens: completion.usage?.prompt_tokens ?? 0,
    completionTokens: completion.usage?.completion_tokens ?? 0,
  };
}

function toMessages(context: PromptContext): ChatCompletionMessageParam[] {
  return buildPromptMessages(context).map((message) => ({
    role: message.role,
    content: message.content,
  }));
}

/** 工具循环和降级路径可能重复命中同一条记忆，按 id 去重后返回 */
function uniqueMemoriesById(
  items: MemoryPromptItem[],
): MemoryPromptItem[] {
  const map = new Map<string, MemoryPromptItem>();

  for (const item of items) map.set(item.id, item);

  return [...map.values()];
}

export async function generateDraftWithUsage(
  context: PromptContext,
  options: GenerateOptions = {},
): Promise<GenerateResult> {
  const client = options.client ?? createClient();
  const model = getAiModelName();
  const startedAt = Date.now();

  if (options.signal?.aborted) throw createAbortError();

  const usage: AiUsage = {
    promptTokens: 0,
    completionTokens: 0,
    retried: false,
  };

  let messages = toMessages(context);
  let content = "";
  let toolRounds = 1;
  let degraded = false;
  let toolCallNames: string[] = [];
  let memories = uniqueMemoriesById(context.memories);

  const useTools =
    context.toolsEnabled === true &&
    context.mode !== "restyle" &&
    options.toolDeps !== undefined;

  if (useTools && options.toolDeps) {
    try {
      const result = await runAgent({
        client,
        model,
        messages,
        deps: options.toolDeps,
        budgetMs: AGENT_BUDGET_MS,
        signal: options.signal,
      });

      content = result.content;
      usage.promptTokens += result.promptTokens;
      usage.completionTokens += result.completionTokens;
      toolRounds = result.rounds;
      toolCallNames = result.toolCallNames;
      memories = uniqueMemoriesById(result.memories);
    } catch (error) {
      // 模型不支持 tools 时退回预注入，保证换模型后线上不中断
      if (!isToolsUnsupportedError(error)) throw error;

      // 已经断开就不再触发降级调用
      if (options.signal?.aborted) throw createAbortError();

      console.warn(
        "[ai] 当前模型不支持工具调用，已降级到预注入模式：",
        error instanceof Error ? error.message : error,
      );

      degraded = true;
      toolRounds = 1;

      // 懒加载模式下 context 里没有预注入数据，只有确定降级时才补查一次
      const fallbackContext = options.loadFallbackContext
        ? await options.loadFallbackContext()
        : undefined;

      messages = toMessages({
        ...context,
        ...fallbackContext,
        toolsEnabled: false,
      });
      memories = uniqueMemoriesById(
        fallbackContext?.memories ?? context.memories,
      );

      const fallback = await callOnce({
        client,
        model,
        messages,
        temperature: 0.25,
        timeout: Math.min(
          25_000,
          Math.max(1_000, TOTAL_BUDGET_MS - (Date.now() - startedAt)),
        ),
        signal: options.signal,
      });

      content = fallback.content;
      usage.promptTokens += fallback.promptTokens;
      usage.completionTokens += fallback.completionTokens;
    }
  } else {
    const result = await callOnce({
      client,
      model,
      messages,
      temperature: 0.25,
      timeout: 25_000,
      signal: options.signal,
    });

    content = result.content;
    usage.promptTokens += result.promptTokens;
    usage.completionTokens += result.completionTokens;
  }

  const first = parseDraft(content);
  if (first.draft) {
    return {
      draft: finalizeDraft(first.draft, context),
      usage,
      toolRounds,
      degraded,
      toolCallNames,
      memories,
    };
  }

  // 客户端已断开时不再做格式纠错重试
  if (options.signal?.aborted) throw createAbortError();

  // 第一次格式不对时，把错误告诉模型再试一次；重试不再带工具，避免继续消耗预算
  const remaining = TOTAL_BUDGET_MS - (Date.now() - startedAt);
  if (remaining < MIN_RETRY_BUDGET_MS) {
    throw new AiError(first.error || "返回内容格式不对", "output");
  }

  usage.retried = true;

  const retry = await callOnce({
    client,
    model,
    messages: [
      ...messages,
      { role: "assistant", content: content || "（空输出）" },
      {
        role: "user",
        content: `上面的输出不能使用：${first.error}。请只输出修正后的完整 JSON，不要输出解释或 Markdown 代码块。`,
      },
    ],
    temperature: 0.1,
    timeout: Math.min(25_000, remaining),
    signal: options.signal,
  });

  usage.promptTokens += retry.promptTokens;
  usage.completionTokens += retry.completionTokens;

  const second = parseDraft(retry.content);
  if (second.draft) {
    return {
      draft: finalizeDraft(second.draft, context),
      usage,
      toolRounds,
      degraded,
      toolCallNames,
      memories,
    };
  }

  throw new AiError(
    "返回内容格式不对，已自动重试一次，请稍后再试",
    "output",
  );
}

// 单字“无”只在独立出现时算否定，避免“无法确认…”这类正常表述被误判
const NEGATION_PREFIX_PATTERN =
  /^(?:没有|暂无|无(?=$|[。.!！,，;；\s])|没|不需要|不用|取消|撤销|未发生|今天没|今天没有|暂时没有|暂无进展)/;
const NEGATION_TERM_PATTERN =
  /(?:没有|暂无|无进展|无续费|无沟通|无试听|无记录|取消|撤销|未成交|没续费|未续费|没试听|没沟通|没录入|没开会|不算|删掉|去掉)/;
const SECTION_ANSWER_PATTERNS: Record<SectionKey, RegExp> = {
  xueqing: /学情|作业|错题|上课|排课|自习/,
  jiaoxiao: /家校|家长|微信|电话|面聊|沟通/,
  yeji: /业绩|试听|续费|签单|转介绍|扩科|课耗|到访|定金/,
  richang: /日常|复盘|反思|改进/,
  xiaocheng: /小橙|录入/,
  kunnan: /困难|卡点/,
  jiaoyan: /教研|教讨会|研讨/,
};

function isSectionNegatedInAnswers(
  key: SectionKey,
  answers: QAPair[],
): boolean {
  for (const pair of answers) {
    const answer = pair.answer.trim();
    if (!answer) continue;

    const hasNegation =
      NEGATION_PREFIX_PATTERN.test(answer) ||
      NEGATION_TERM_PATTERN.test(answer);
    if (!hasNegation) continue;

    if (pair.target === key) return true;

    if (!pair.target || pair.target === "general") {
      const combined = `${pair.question} ${answer}`;
      if (SECTION_ANSWER_PATTERNS[key].test(combined)) {
        return true;
      }
    }
  }

  return false;
}

export function finalizeDraft(
  draft: ReviewDraft,
  context: PromptContext,
): ReviewDraft {
  const maxQuestions =
    context.mode === "questions" && context.round < MAX_FOLLOW_UP_ROUNDS
      ? MAX_QUESTIONS_PER_ROUND
      : 0;

  const normalized = normalizeDraft(draft, { maxQuestions });
  const current = context.currentDraft;

  // 追问阶段只替换问题，必须保留已有正文；否则“重新生成”会清空用户编辑
  if (context.mode === "questions") {
    return {
      ...normalized,
      sections: current?.sections ?? emptySections(),
      dailyPhrase: current?.dailyPhrase ?? normalized.dailyPhrase,
      ...(current?.sourceInputSignature
        ? { sourceInputSignature: current.sourceInputSignature }
        : {}),
      ...(typeof current?.isFallback === "boolean"
        ? { isFallback: current.isFallback }
        : {}),
    };
  }

  // 调整详略不允许增删条目。模型漏栏目时宁可保留原稿，也不接受残缺结果。
  if (context.mode === "restyle") {
    const countsMatch =
      current !== undefined &&
      SECTION_ORDER.every(
        (key) =>
          normalized.sections[key].length === current.sections[key].length,
      );

    if (!countsMatch) {
      throw new AiError(
        "调整详略结果不完整，已保留原稿，请稍后重试",
        "output",
      );
    }

    // 调整详略只改正文，固定话术与来源标记保持原样
    return {
      ...normalized,
      dailyPhrase: current?.dailyPhrase ?? normalized.dailyPhrase,
      ...(current?.sourceInputSignature
        ? { sourceInputSignature: current.sourceInputSignature }
        : {}),
      ...(typeof current?.isFallback === "boolean"
        ? { isFallback: current.isFallback }
        : {}),
    };
  }

  // 最终稿返回空内容时不要覆盖已有正文，交给路由走兜底并提示用户
  if (countDraftItems(normalized) === 0) {
    throw new AiError(
      "这次没有生成有效正文，已保留当前草稿，请稍后重试",
      "output",
    );
  }

  // 绝不静默回填被清空的栏目，防止用户改口否定后旧稿内容复活；
  // 仅当旧栏目未在问答中被否定且被清空时，补 1 条提示供用户核对。
  if (current) {
    const clearedKeys = SECTION_ORDER.filter(
      (key) =>
        current.sections[key].length > 0 &&
        normalized.sections[key].length === 0,
    );
    const unexplained = clearedKeys.filter(
      (key) => !isSectionNegatedInAnswers(key, context.answers),
    );

    if (unexplained.length > 0 && normalized.notes.length < MAX_NOTES) {
      const titles = unexplained
        .map((key) => SECTION_META[key].title)
        .join("、");
      normalized.notes = [
        ...normalized.notes,
        `本次生成后「${titles}」已清空，如需保留可在编辑内容中补充。`,
      ];
    }
  }

  return normalized;
}

/**
 * 返回给前端的错误文案。
 * 只有 timeout / output 两种是我们自己构造的中文提示；
 * request / config 以及未知异常一律中性化，避免暴露环境变量名和 SDK 细节。
 */
export function getAiErrorMessage(error: unknown): string {
  if (error instanceof AiError) {
    if (error.kind === "timeout" || error.kind === "output") {
      return error.message;
    }
  }

  return "生成服务暂时出了点问题，请稍后重试";
}
