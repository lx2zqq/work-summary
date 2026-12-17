import { formatDateCN } from "./date";
import type { Memory, ReviewRecord, Student, WeeklyReport } from "./types";
import { formatWeeklyReportPlainText } from "./weekly-report";

export type BackupCountEntry = {
  total: number;
  exported: number;
};

export type BackupCounts = {
  students: BackupCountEntry;
  memories: BackupCountEntry;
  reviews: BackupCountEntry;
  weeklyReports: BackupCountEntry;
};

/** 记忆内容压成一行，避免换行破坏列表结构 */
function normalizeInline(text: string): string {
  return text.replace(/\s*\n+\s*/g, " ").trim();
}

/** 复盘正文用引用块输出，避免正文里的 #、- 被 Markdown 当成结构 */
function quoteBlock(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => `> ${line.trimEnd()}`)
    .join("\n");
}

function studentStatusLabel(status: Student["status"] | null | undefined) {
  return status || "未知";
}

function formatCountEntry(entry: BackupCountEntry): string {
  return entry.total > entry.exported
    ? `${entry.exported}/${entry.total}`
    : String(entry.exported);
}

/** 设置页「导出 Markdown」用的人类可读备份 */
export function buildBackupMarkdown(input: {
  exportedAt: string;
  students: Student[];
  memories: Memory[];
  reviews: ReviewRecord[];
  weeklyReports?: WeeklyReport[];
  counts?: BackupCounts;
  truncated?: boolean;
}): string {
  const weeklyReports = [...(input.weeklyReports ?? [])].sort((a, b) =>
    b.weekStart.localeCompare(a.weekStart),
  );
  const counts: BackupCounts = input.counts ?? {
    students: {
      total: input.students.length,
      exported: input.students.length,
    },
    memories: {
      total: input.memories.length,
      exported: input.memories.length,
    },
    reviews: {
      total: input.reviews.length,
      exported: input.reviews.length,
    },
    weeklyReports: {
      total: weeklyReports.length,
      exported: weeklyReports.length,
    },
  };
  const truncated =
    input.truncated ??
    (counts.memories.total > counts.memories.exported ||
      counts.reviews.total > counts.reviews.exported ||
      counts.weeklyReports.total > counts.weeklyReports.exported);
  const statsLine = `导出统计：学生 ${formatCountEntry(counts.students)} 位 · 记忆 ${formatCountEntry(counts.memories)} 条 · 复盘 ${formatCountEntry(counts.reviews)} 篇 · 周报 ${formatCountEntry(counts.weeklyReports)} 份${truncated ? "（部分历史记录超出单次导出上限）" : ""}`;

  const lines: string[] = [
    "# 学管复盘助手 · 数据备份",
    "",
    `导出时间：${input.exportedAt}`,
    statsLine,
    "",
    "## 长期记忆",
    "",
  ];

  const studentById = new Map(
    input.students.map((student) => [student.id, student]),
  );
  // 优先按 studentId 分组，同名但不同学生不会被合并成一组
  const groups = new Map<string, { title: string; items: Memory[] }>();

  for (const memory of input.memories) {
    let key: string;
    let title: string;

    if (memory.scope === "general") {
      key = "general";
      title = "通用记忆";
    } else if (memory.studentId) {
      key = `id:${memory.studentId}`;
      title =
        studentById.get(memory.studentId)?.name ??
        memory.studentName ??
        "未关联学生";
    } else {
      key = `name:${memory.studentName ?? ""}`;
      title = memory.studentName ?? "未关联学生";
    }

    const bucket = groups.get(key) ?? { title, items: [] };
    bucket.items.push(memory);
    groups.set(key, bucket);
  }

  if (groups.size === 0) {
    lines.push("（还没有长期记忆）", "");
  } else {
    for (const { title, items } of groups.values()) {
      lines.push(`### ${title}`, "");

      for (const memory of items) {
        const source = memory.sourceDate
          ? formatDateCN(memory.sourceDate)
          : "手动添加";
        const archived = memory.status === "archived" ? "（已归档）" : "";
        const importance = Math.min(3, Math.max(1, memory.importance));

        lines.push(
          `- [${memory.category}] 重要度 ${importance}/3 · ${source}${archived}：${normalizeInline(memory.content)}`,
        );
      }

      lines.push("");
    }
  }

  lines.push("## 历史复盘", "");

  const reviews = input.reviews.filter((review) => review.finalText.trim());

  if (reviews.length === 0) {
    lines.push("（还没有历史复盘）", "");
  } else {
    for (const review of reviews) {
      lines.push(
        `### ${formatDateCN(review.reviewDate)}（${review.style === "concise" ? "简洁" : "详细"}）`,
        "",
        quoteBlock(review.finalText.trim()),
        "",
      );
    }
  }

  lines.push("## 工作周报", "");

  if (weeklyReports.length === 0) {
    lines.push("（还没有工作周报）", "");
  } else {
    for (const report of weeklyReports) {
      const statusLabel = report.status === "finalized" ? "已定稿" : "草稿";
      const plainText = formatWeeklyReportPlainText(report.content, {
        weekStart: report.weekStart,
        weekEnd: report.weekEnd,
      });

      lines.push(
        `### ${formatDateCN(report.weekStart)} 至 ${formatDateCN(report.weekEnd)}（${statusLabel}）`,
        "",
        quoteBlock(plainText),
        "",
      );
    }
  }

  const studentLine =
    input.students
      .map(
        (student) =>
          `${student.name}（${studentStatusLabel(student.status)}）`,
      )
      .join("、") || "暂无";

  lines.push("---", "", `学生名单：${studentLine}`, "");

  // 备注与续费计划属于用户私人记录，只在个人备份里补充，不进入任何 AI 路径
  const privateStudents = input.students
    .map((student) => ({
      student,
      plan: student.renewalPlan ? normalizeInline(student.renewalPlan) : "",
      note: student.note ? normalizeInline(student.note) : "",
    }))
    .filter(
      ({ student, plan, note }) =>
        Boolean(student.renewalStatus || plan || note),
    );

  if (privateStudents.length > 0) {
    lines.push("### 学生备注与续费计划", "");

    for (const { student, plan, note } of privateStudents) {
      lines.push(
        `- ${student.name}（${studentStatusLabel(student.status)}）`,
      );

      if (student.renewalStatus) {
        lines.push(`  - 续费意向：${student.renewalStatus}`);
      }
      if (plan) {
        lines.push(`  - 续费计划：${plan}`);
      }
      if (note) {
        lines.push(`  - 备注：${note}`);
      }
    }

    lines.push("");
  }

  return lines.join("\n");
}
