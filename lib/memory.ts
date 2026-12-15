import { todayISO } from "./date";
import {
  MEMORY_DEFAULT_TTL_DAYS,
  MEMORY_MAX_TTL_DAYS,
  type Memory,
  type MemoryLifecycle,
  type MemoryPromptItem,
  type MemoryScope,
  type Student,
} from "./types";

// 同一件事的不同说法大致在这个相似度以上，直接合并更新
export const MEMORY_MERGE_THRESHOLD = 0.42;
// 跨分类时模型可能把同一件事分到不同栏，阈值略高再兜底合并，避免误并无关记忆
export const MEMORY_CROSS_CATEGORY_MERGE_THRESHOLD = 0.55;

const DAY_MS = 24 * 60 * 60 * 1000;

const IMPORTANCE_LABELS = ["一般", "重要", "很重要"] as const;

/**
 * 根据生命周期计算过期时间。
 * permanent 返回 null；ephemeral 按 ttlDays 往后推，默认 7 天，最长 90 天。
 */
export function resolveMemoryExpiry(input: {
  lifecycle?: MemoryLifecycle;
  ttlDays?: number | null;
  now?: Date;
}): string | null {
  if ((input.lifecycle ?? "permanent") !== "ephemeral") return null;

  const rawDays = input.ttlDays ?? MEMORY_DEFAULT_TTL_DAYS;
  const days = Number.isFinite(rawDays)
    ? Math.min(MEMORY_MAX_TTL_DAYS, Math.max(1, Math.round(rawDays)))
    : MEMORY_DEFAULT_TTL_DAYS;

  return new Date(
    (input.now ?? new Date()).getTime() + days * DAY_MS,
  ).toISOString();
}

/** 重要度统一展示：实心圆点 + 中文标签，避免 2/3 这种机械写法 */
export function formatMemoryImportance(importance: number): {
  dots: string;
  label: string;
} {
  const level = Math.min(3, Math.max(1, Math.round(importance)));

  return {
    dots: `${"●".repeat(level)}${"○".repeat(3 - level)}`,
    label: IMPORTANCE_LABELS[level - 1] ?? "一般",
  };
}

/**
 * 正文在最近一次记忆提取之后又保存过，就认为记忆需要更新。
 * 时间缺失或格式异常时按“需要更新”处理，避免漏记。
 */
export function isMemoryExtractionStale(input: {
  extractedAt: string | null;
  updatedAt: string;
}): boolean {
  if (!input.extractedAt) return true;

  const extracted = new Date(input.extractedAt).getTime();
  const updated = new Date(input.updatedAt).getTime();

  if (!Number.isFinite(extracted) || !Number.isFinite(updated)) return true;

  return updated > extracted;
}

/** 记忆是否仍可用：状态活跃且尚未过期 */
export function isMemoryActiveUnexpired(
  memory: Pick<Memory, "status" | "expiresAt">,
  now = Date.now(),
): boolean {
  if (memory.status !== "active") return false;
  if (!memory.expiresAt) return true;

  return new Date(memory.expiresAt).getTime() > now;
}

/**
 * 阶段性记忆剩余天数；无过期时间或格式异常时返回空串。
 * 按上海时区的自然日计算，避免“3 天后到期”显示成“剩余 4 天”。
 */
export function formatMemoryRemaining(
  expiresAt: string | null,
  now: Date = new Date(),
): string {
  if (!expiresAt) return "";

  const target = new Date(expiresAt);
  if (!Number.isFinite(target.getTime())) return "";

  const start = Date.parse(todayISO(now));
  const end = Date.parse(todayISO(target));
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "";

  const days = Math.max(0, Math.round((end - start) / DAY_MS));
  return days === 0 ? "今天到期" : `剩余 ${days} 天`;
}

const FOLLOW_UP_URGENT_WINDOW_MS = 3 * DAY_MS;

/** 手动添加的续费提醒或 3 天内到期的紧急提醒优先展示 */
function isPriorityFollowUpMemory(memory: Memory, now: number): boolean {
  if (memory.sourceDate === null && memory.category === "报名续费") {
    return true;
  }

  if (!memory.expiresAt) return false;

  const expiresAt = new Date(memory.expiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt - now <= FOLLOW_UP_URGENT_WINDOW_MS;
}

/**
 * 首页「近期跟进」的本地筛选口径，和 listUpcomingFollowUpMemories 保持一致。
 * 演示页没有数据库，用它从内存记忆里挑出同样的数据。
 */
export function selectUpcomingFollowUpMemories(
  memories: Memory[],
  options: { limit?: number; now?: Date } = {},
): Memory[] {
  const limit = Math.max(0, Math.trunc(options.limit ?? 20));
  const now = (options.now ?? new Date()).getTime();

  return memories
    .filter((memory) => {
      if (
        memory.status !== "active" ||
        memory.lifecycle !== "ephemeral" ||
        !memory.expiresAt
      ) {
        return false;
      }

      const expiresAt = new Date(memory.expiresAt).getTime();
      return Number.isFinite(expiresAt) && expiresAt > now;
    })
    .sort((a, b) => {
      const priorityA = isPriorityFollowUpMemory(a, now) ? 0 : 1;
      const priorityB = isPriorityFollowUpMemory(b, now) ? 0 : 1;

      return (
        priorityA - priorityB ||
        (a.expiresAt ?? "").localeCompare(b.expiresAt ?? "") ||
        b.importance - a.importance
      );
    })
    .slice(0, limit);
}

/** 把阶段性记忆转成可直接追加进流水账的跟进句 */
export function formatFollowUpInputLine(
  memory: Pick<Memory, "scope" | "studentName" | "content">,
): string {
  const content = memory.content.trim();
  const summary = content.length > 48 ? `${content.slice(0, 48)}…` : content;

  if (memory.scope === "general") {
    return `跟进：${summary}`;
  }

  return `跟进${memory.studentName?.trim() || "学生"}：${summary}`;
}

/** 流水账里是否已经存在同一句跟进内容（按行 trim 后比对） */
export function hasFollowUpInputLine(rawInput: string, line: string): boolean {
  const target = line.trim();
  if (!target) return false;

  return rawInput
    .split(/\r?\n/)
    .some((existing) => existing.trim() === target);
}

/** 追加到流水账；已有内容时另起一行，已存在相同行时不重复追加 */
export function appendFollowUpInputLine(
  rawInput: string,
  line: string,
): string {
  if (hasFollowUpInputLine(rawInput, line)) return rawInput;
  if (!rawInput.trim()) return line;

  return `${rawInput}${rawInput.endsWith("\n") ? "" : "\n"}${line}`;
}

/**
 * 记忆在时间流里的展示日期：优先来源日期，否则取创建日期（上海时区）。
 * 卡片底部与排序共用，避免展示日期和排序结果对不上。
 */
export function memorySortDate(
  memory: Pick<Memory, "sourceDate" | "createdAt">,
): string {
  if (memory.sourceDate) return memory.sourceDate;

  const created = new Date(memory.createdAt);
  if (!Number.isFinite(created.getTime())) return "";

  return todayISO(created);
}

export type MemorySortMode = "group" | "newest" | "oldest";

/**
 * 「通用」范围下没有学生可分组，展示态回退为最新优先；
 * sortMode 本身不变，切回全部/学生时仍能恢复原来的分组选择。
 */
export function resolveMemorySortMode(
  scope: "all" | MemoryScope,
  sortMode: MemorySortMode,
): MemorySortMode {
  return scope === "general" && sortMode === "group" ? "newest" : sortMode;
}

/**
 * 学生分组是否收起。
 * 筛选或学生详情深链进入时临时展开，避免匹配结果被折叠隐藏。
 */
export function isStudentGroupCollapsed(
  groupKey: string,
  collapsedStudents: Set<string>,
  filtering: boolean,
  deepLinked: boolean,
): boolean {
  return !filtering && !deepLinked && collapsedStudents.has(groupKey);
}

/** 按展示日期排序，同一天再按最后更新时间排序；不修改原数组 */
export function sortMemoriesByTime(
  memories: Memory[],
  order: "newest" | "oldest",
): Memory[] {
  const direction = order === "newest" ? -1 : 1;

  return [...memories].sort((a, b) => {
    const byDate = memorySortDate(a).localeCompare(memorySortDate(b));
    if (byDate !== 0) return byDate * direction;

    return a.updatedAt.localeCompare(b.updatedAt) * direction;
  });
}

export function normalizeMemoryText(value: string): string {
  return value
    .replace(/[\s，。！？、；：""''（）()【】《》]/g, "")
    .toLowerCase();
}

/**
 * 生成时只带“通用记忆 + 今天提到的学生的记忆”，避免无关信息干扰模型。
 */
export function selectMemoriesForPrompt(
  memories: Memory[],
  options: { corpus: string; students: Student[]; limit?: number },
): MemoryPromptItem[] {
  const { corpus, students, limit = 40 } = options;
  const now = Date.now();
  const mentionedStudents = students.filter((student) =>
    corpus.includes(student.name),
  );
  const mentionedIds = new Set(
    mentionedStudents.map((student) => student.id),
  );

  return memories
    .filter((memory) => memory.status === "active")
    // 预注入路径的第二道保险：已过期但还没被惰性同步的记忆也不进 Prompt
    .filter((memory) => {
      if (!memory.expiresAt) return true;
      const expiresAt = new Date(memory.expiresAt).getTime();
      return Number.isFinite(expiresAt) && expiresAt > now;
    })
    .filter(
      (memory) =>
        memory.scope === "general" ||
        (memory.studentId !== null &&
          mentionedIds.has(memory.studentId)) ||
        // 学生不在名单里时，记忆可能只有名字，也要能匹配
        (memory.studentName !== null &&
          corpus.includes(memory.studentName)),
    )
    .sort(
      (a, b) =>
        b.importance - a.importance ||
        b.updatedAt.localeCompare(a.updatedAt),
    )
    .slice(0, limit)
    .map(
      ({
        id,
        scope,
        studentName,
        category,
        content,
        importance,
        lifecycle,
        sourceDate,
      }) => ({
        id,
        scope,
        studentName,
        category,
        content,
        importance,
        lifecycle,
        sourceDate,
      }),
    );
}

export function formatMemoriesForPrompt(
  items: MemoryPromptItem[],
): string {
  if (items.length === 0) return "";

  return items
    .map((item) => {
      const who =
        item.scope === "student"
          ? item.studentName || "未关联学生"
          : "通用";
      return `- [${who}] ${item.content}（${item.category}，重要度 ${item.importance}）`;
    })
    .join("\n");
}

export function resolveMemoryStudent(
  input: {
    scope: MemoryScope;
    studentId?: string | null;
    studentName?: string | null;
  },
  students: Student[],
): { studentId: string | null; studentName: string | null } {
  if (input.scope === "general") {
    return { studentId: null, studentName: null };
  }

  if (input.studentId) {
    const byId = students.find(
      (student) => student.id === input.studentId,
    );
    if (byId) return { studentId: byId.id, studentName: byId.name };
  }

  const name = input.studentName?.trim();
  if (!name) return { studentId: null, studentName: null };

  const byName = students.filter((student) => student.name === name);

  // 同名学生会撞车：只有唯一匹配时才绑定 id，否则只保留名字
  if (byName.length === 1) {
    return { studentId: byName[0].id, studentName: byName[0].name };
  }

  return { studentId: null, studentName: name };
}

export function hasSameMemoryContent(
  memory: Memory,
  content: string,
): boolean {
  return normalizeMemoryText(memory.content) === normalizeMemoryText(content);
}

function bigrams(value: string): Set<string> {
  if (value.length <= 2) return new Set([value]);

  const result = new Set<string>();

  for (let index = 0; index < value.length - 1; index += 1) {
    result.add(value.slice(index, index + 2));
  }

  return result;
}

/**
 * 用字符二元组 Dice 系数判断两条记忆是不是同一件事的不同说法。
 * 模型有时不按 id 更新，这里做一层兜底，避免越记越多、状态互相矛盾。
 */
export function memorySimilarity(a: string, b: string): number {
  const left = normalizeMemoryText(a);
  const right = normalizeMemoryText(b);

  if (!left || !right) return 0;
  if (left === right) return 1;

  const leftGrams = bigrams(left);
  const rightGrams = bigrams(right);
  let intersection = 0;

  for (const gram of leftGrams) {
    if (rightGrams.has(gram)) intersection += 1;
  }

  return (2 * intersection) / (leftGrams.size + rightGrams.size);
}
