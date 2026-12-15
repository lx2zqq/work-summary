// 仅服务端使用：生成家长沟通话术需要调用模型
import "server-only";
import type OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type {
  MemoryPromptItem,
  ParentScriptScenario,
  ParentScriptTone,
  ReviewSnippet,
  Student,
} from "@/lib/types";
import { createClient, getAiModelName, type AiUsage } from "./deepseek";
import { AiError, createAbortError, isAbortError } from "./errors";
import { parseJsonValue } from "./json";

/** 单次请求超时 */
const ATTEMPT_TIMEOUT_MS = 25_000;
/** 整个生成任务的预算，包含格式失败后的一次重试 */
const TOTAL_BUDGET_MS = 40_000;
/** 剩余预算低于这个值就不再发起重试 */
const MIN_ATTEMPT_MS = 6_000;

const MAX_REVIEW_EXCERPTS = 6;
const MAX_REVIEW_EXCERPT_CHARS = 1800;
const MAX_MEMORIES = 30;
const MAX_MEMORY_CONTENT_CHARS = 300;
const MAX_EXTRA_NOTE_CHARS = 300;
const MAX_PREVIOUS_SCRIPT_CHARS = 600;

export const PARENT_SCRIPT_SCENARIO_LABELS: Record<
  ParentScriptScenario,
  string
> = {
  feedback: "学情反馈",
  renewal: "续费切入",
  referral: "转介绍",
};

export const PARENT_SCRIPT_TONE_LABELS: Record<ParentScriptTone, string> = {
  warm: "温和自然",
  concise: "简短直接",
};

const SCENARIO_RULES: Record<ParentScriptScenario, string> = {
  feedback:
    "基于近期真实的上课、自习、作业与习惯细节，写一段适合发微信的家长学情反馈，体现关注度与具体进步，不要谈续费。",
  renewal:
    "结合近期学习表现与下一阶段提升方向，自然引出续费规划，说明后续怎么衔接更适合孩子，不要生硬催单或制造焦虑。",
  referral:
    "基于学生目前良好的学习状态，以轻松、不尴尬的口吻顺带表达欢迎推荐身边有需要的同学或朋友，不要强推，也不要承诺具体奖励。",
};

const TONE_RULES: Record<ParentScriptTone, string> = {
  warm: "温和亲切、自然口语，像学管老师日常发微信，约 100~220 个汉字。",
  concise: "简短直接、重点清晰，约 60~130 个汉字。",
};

export type StudentReviewExcerpt = {
  reviewDate: string;
  text: string;
};

export type ParentScriptStudent = Pick<
  Student,
  "name" | "grade" | "subjects" | "status"
>;

export type ParentScriptMemory = Pick<
  MemoryPromptItem,
  "category" | "content" | "importance"
>;

export type ParentScriptPromptInput = {
  student: ParentScriptStudent;
  memories: ParentScriptMemory[];
  reviewExcerpts?: StudentReviewExcerpt[];
  /** 也可以直接传原始复盘片段，内部会按学生姓名裁剪 */
  reviews?: ReviewSnippet[];
  scenario: ParentScriptScenario;
  tone?: ParentScriptTone;
  extraNote?: string;
  previousScript?: string;
};

/** 按码点硬截断，避免超长输入撑爆上下文 */
function clampText(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length > max ? chars.slice(0, max).join("") : value;
}

/**
 * 从近期复盘里只提取包含该学生姓名的行/句。
 * 同一篇日报里常有其他学生的记录，按行/句裁剪可避免把别人的表现写进话术。
 */
export function extractStudentReviewExcerpts(
  studentName: string,
  reviews: ReviewSnippet[],
  maxExcerpts: number = MAX_REVIEW_EXCERPTS,
): StudentReviewExcerpt[] {
  const name = studentName.trim();
  const limit = Math.max(0, Math.trunc(maxExcerpts));

  if (!name || limit === 0 || reviews.length === 0) return [];

  const excerpts: StudentReviewExcerpt[] = [];
  let totalChars = 0;

  for (const review of reviews) {
    if (excerpts.length >= limit || totalChars >= MAX_REVIEW_EXCERPT_CHARS) {
      break;
    }
    if (!review.finalText) continue;

    const segments = review.finalText
      .split(/\r?\n+/)
      .flatMap((line) => line.split(/(?<=[。！？!?；;])/))
      .map((segment) => segment.trim())
      .filter(Boolean);

    for (const segment of segments) {
      if (!segment.includes(name)) continue;
      if (excerpts.length >= limit || totalChars >= MAX_REVIEW_EXCERPT_CHARS) {
        break;
      }

      const remaining = MAX_REVIEW_EXCERPT_CHARS - totalChars;
      const chars = Array.from(segment);
      let text = segment;

      if (chars.length > remaining) {
        if (remaining <= 1) break;
        text = `${chars.slice(0, remaining - 1).join("")}…`;
      }

      excerpts.push({ reviewDate: review.reviewDate, text });
      totalChars += Array.from(text).length;
    }
  }

  return excerpts;
}

export function hasParentScriptMaterials(input: {
  memories: unknown[];
  reviewExcerpts: unknown[];
  extraNote?: string | null;
}): boolean {
  return (
    input.memories.length > 0 ||
    input.reviewExcerpts.length > 0 ||
    Boolean(input.extraNote?.trim())
  );
}

function resolveExcerpts(
  input: ParentScriptPromptInput,
): StudentReviewExcerpt[] {
  if (input.reviewExcerpts) return input.reviewExcerpts;
  if (input.reviews) {
    return extractStudentReviewExcerpts(input.student.name, input.reviews);
  }
  return [];
}

function resolveTone(input: ParentScriptPromptInput): ParentScriptTone {
  return input.tone ?? "warm";
}

/** 只读取学生基础信息，note / renewalStatus / renewalPlan 绝不进入 Prompt */
function formatStudent(student: ParentScriptStudent): string {
  const lines = [`姓名：${student.name.trim()}`];
  const grade = student.grade?.trim();
  const subjects = student.subjects?.trim();

  if (grade) lines.push(`年级：${grade}`);
  if (subjects) lines.push(`科目：${subjects}`);
  if (student.status) lines.push(`状态：${student.status}`);

  return lines.join("\n");
}

function formatMemories(memories: ParentScriptMemory[]): string {
  const items = memories
    .filter((memory) => memory.content.trim())
    .slice(0, MAX_MEMORIES);

  if (items.length === 0) return "暂无活跃学生记忆。";

  return items
    .map((memory) => {
      const content = clampText(
        memory.content.trim(),
        MAX_MEMORY_CONTENT_CHARS,
      );
      return `- [${memory.category}] ${content}（重要度 ${memory.importance}）`;
    })
    .join("\n");
}

function formatExcerpts(excerpts: StudentReviewExcerpt[]): string {
  if (excerpts.length === 0) return "暂无相关复盘片段。";

  return excerpts
    .map((excerpt) => `- ${excerpt.reviewDate}：${excerpt.text}`)
    .join("\n");
}

function buildSystemPrompt(input: ParentScriptPromptInput): string {
  const tone = resolveTone(input);

  return `你是教育培训机构学管师的家长沟通助手，负责帮学管师写一段可以直接发到微信的家长沟通话术。

【本次场景：${PARENT_SCRIPT_SCENARIO_LABELS[input.scenario]}】
${SCENARIO_RULES[input.scenario]}

【本次语气：${PARENT_SCRIPT_TONE_LABELS[tone]}】
${TONE_RULES[tone]}

【硬性约束】
- 只能引用下方材料里明确出现的真实记录和补充要点；严禁编造未出现的分数、考试名次、获奖、具体事件或承诺。
- 材料里缺少某方面细节时，用概括、自然的表达带过，不要补充材料之外的信息。
- 称呼自然使用“家长您好”“妈妈您好”“爸爸您好”等通用表达，不要出现“[家长姓氏]”之类的占位符。
- 只输出纯微信可直接发送的正文：不要 Markdown 符号、不要标题、不要分点列表、不要解释，也不要用引号包裹全文。
- 如果输入里提供了上一版话术，必须换一个切入角度和表达方式重写，避免复读。
- 如果输入里提供了【学管本次主动补充的要点】，它是学管本次主动补充的沟通重点或内部计划，请作为本次沟通方向自然融入话术，但必须转译成面向家长的委婉、得体措辞，不要生硬照搬内部表述（例如将“用现有课时消耗”转化为自然的后续课时安排沟通）。

【输出 JSON】
{"script":"话术正文"}`;
}

export function buildParentScriptMessages(
  input: ParentScriptPromptInput,
): ChatCompletionMessageParam[] {
  const tone = resolveTone(input);
  const reviewExcerpts = resolveExcerpts(input);
  const extraNote = clampText(
    (input.extraNote ?? "").trim(),
    MAX_EXTRA_NOTE_CHARS,
  );
  const previousScript = clampText(
    (input.previousScript ?? "").trim(),
    MAX_PREVIOUS_SCRIPT_CHARS,
  );

  const parts = [
    `【学生信息】\n${formatStudent(input.student)}`,
    `【活跃学生记忆】\n${formatMemories(input.memories)}`,
    `【近期相关复盘片段】\n${formatExcerpts(reviewExcerpts)}`,
  ];

  if (extraNote) {
    parts.push(
      `【学管本次主动补充的要点（学管自己的备忘/沟通意图，请自然转化为面向家长的得体表达，不要照抄内部口吻）】\n${extraNote}`,
    );
  }
  if (previousScript) {
    parts.push(`【上一版话术（请换一个切入角度重写，避免复读）】\n${previousScript}`);
  }

  parts.push(
    `【本次场景】${PARENT_SCRIPT_SCENARIO_LABELS[input.scenario]}；【语气】${PARENT_SCRIPT_TONE_LABELS[tone]}\n请只输出 JSON。`,
  );

  return [
    { role: "system", content: buildSystemPrompt(input) },
    { role: "user", content: parts.join("\n\n") },
  ];
}

/** 容错解析模型输出，兼容代码围栏、前后解释和常见字段别名 */
export function parseParentScriptResponse(raw: string): {
  script: string | null;
  error: string;
} {
  const parsed = parseJsonValue(raw);
  if (!parsed.ok) return { script: null, error: parsed.error };

  let script = "";

  if (typeof parsed.value === "string") {
    script = parsed.value.trim();
  } else if (
    parsed.value &&
    typeof parsed.value === "object" &&
    !Array.isArray(parsed.value)
  ) {
    const record = parsed.value as Record<string, unknown>;
    const candidate = record.script ?? record.text ?? record.content;
    if (typeof candidate === "string") script = candidate.trim();
  }

  if (!script) {
    return { script: null, error: "JSON 里没有可用的 script 字段" };
  }

  // 模型偶尔仍会把正文包在代码围栏里，这里再清理一次
  script = script
    .replace(/^```(?:text|markdown)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!script) {
    return { script: null, error: "话术内容为空" };
  }

  return { script, error: "" };
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "APIConnectionTimeoutError") return true;

  return /timed out|timeout/i.test(error.message);
}

export async function generateParentScript(
  input: ParentScriptPromptInput,
  options?: {
    client?: OpenAI;
    signal?: AbortSignal;
    onUsage?: (usage: AiUsage) => void;
  },
): Promise<{ script: string }> {
  if (
    !hasParentScriptMaterials({
      memories: input.memories,
      reviewExcerpts: resolveExcerpts(input),
      extraNote: input.extraNote,
    })
  ) {
    throw new AiError("暂无近期记录，请先填一句补充要点", "output");
  }

  if (options?.signal?.aborted) throw createAbortError();

  const client = options?.client ?? createClient();
  const model = getAiModelName();
  const messages = buildParentScriptMessages(input);
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const usage: AiUsage = {
    promptTokens: 0,
    completionTokens: 0,
    retried: false,
  };

  let lastContent = "";
  let feedback = "";

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remaining = deadline - Date.now();

      if (remaining < MIN_ATTEMPT_MS) {
        throw new AiError("话术生成超时，请稍后重试", "timeout");
      }
      if (options?.signal?.aborted) throw createAbortError();

      const requestMessages: ChatCompletionMessageParam[] = feedback
        ? [
            ...messages,
            { role: "assistant", content: lastContent || "（空输出）" },
            {
              role: "user",
              content: `上面的输出不能使用：${feedback}。请只输出修正后的完整 JSON，不要输出解释或 Markdown 代码块。`,
            },
          ]
        : messages;

      let completion;

      try {
        completion = await client.chat.completions.create(
          {
            model,
            messages: requestMessages,
            temperature: attempt === 0 ? 0.6 : 0.2,
            max_tokens: 1200,
            reasoning_effort: "low",
          },
          {
            timeout: Math.min(ATTEMPT_TIMEOUT_MS, remaining),
            signal: options?.signal,
          },
        );
      } catch (error) {
        if (isAbortError(error, options?.signal)) throw error;

        console.error("[ai:parent-script] 请求失败", error);
        if (isTimeoutError(error)) {
          throw new AiError("话术生成超时，请稍后重试", "timeout");
        }
        throw new AiError("话术生成服务暂时不可用，请稍后重试", "request");
      }

      usage.promptTokens += completion.usage?.prompt_tokens ?? 0;
      usage.completionTokens += completion.usage?.completion_tokens ?? 0;
      if (attempt > 0) usage.retried = true;

      const content = completion.choices[0]?.message?.content?.trim() ?? "";
      lastContent = content;

      const parsed = parseParentScriptResponse(content);
      if (parsed.script) {
        return { script: parsed.script };
      }

      if (options?.signal?.aborted) throw createAbortError();

      feedback = parsed.error || "输出格式不对";
      console.warn(
        "[ai:parent-script] 模型输出无法解析：",
        content.slice(0, 300),
      );
    }

    throw new AiError("话术生成结果格式不对，请稍后再试", "output");
  } finally {
    options?.onUsage?.(usage);
  }
}
