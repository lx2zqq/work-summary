import {
  MAX_QUESTIONS_PER_ROUND,
  RICHANG_MIN_CHARS,
  SECTION_ORDER,
  type QAPair,
  type ReviewDraft,
  type ReviewStyle,
  type SectionKey,
} from "@/lib/types";

export type EvalExpect = {
  /** 必须在最终正文里出现的事实（学生名、数字、关键词） */
  mustInclude?: string[];
  /** 不允许出现在正文或问题里的内容（名单外学生、旧状态） */
  mustNotInclude?: string[];
  /** 不允许出现在正文里的学生名 */
  forbidStudents?: string[];
  sections?: Partial<
    Record<SectionKey, { minItems?: number; maxItems?: number }>
  >;
  minQuestions?: number;
  maxQuestions?: number;
  /** 至少有一个问题提到这些关键词（用于记忆追问） */
  requireQuestionMentions?: string[];
  questionMustHaveOptions?: boolean;
  noPlaceholders?: boolean;
  /** 调整详略前后条目数必须一致 */
  sameItemCount?: boolean;
  /** 详细版字数必须大于改前 */
  detailedMustBeLonger?: boolean;
  /** 输入几乎没有信息量时，空正文是正确行为 */
  allowEmpty?: boolean;
  /** 必须调用过的工具名，用于验证工具模式真的在查数据 */
  toolCalls?: string[];
};

export type CheckInput = {
  mode: "questions" | "final" | "restyle";
  style: ReviewStyle;
  draft: ReviewDraft;
  expect: EvalExpect;
  rawInput: string;
  answers: QAPair[];
  beforeDraft?: ReviewDraft;
  /** 本次生成实际调用过的工具；不传表示不是工具模式，跳过工具检查 */
  toolCallNames?: string[];
  /** 学生名单，用于检查“提到学生却没查记忆” */
  studentNames?: string[];
};

export type CheckResult = {
  name: string;
  passed: boolean;
  detail: string;
};

const PLACEHOLDERS = ["待确认", "待补充", "未提供", "不明确"];

/** 追问会直接展示给用户，不能出现内部实现概念 */
const QUESTION_INTERNAL_TERMS = ["长期记忆里", "根据记忆", "系统记录"];

/** richang 照搬用户敷衍语时会出现这些文本 */
const RICHANG_FILLER_PHRASES = [
  "不知道说什么",
  "不知道说啥",
  "没啥说的",
  "没什么好说的",
  "没想好",
];

/** “跳过”只在开头出现时视为照搬，避免误伤“不要跳过确认环节”这类合理建议 */
const RICHANG_SKIP_PREFIXES = ["跳过"];

export function countItems(draft: ReviewDraft): number {
  return Object.values(draft.sections).reduce(
    (total, items) => total + items.length,
    0,
  );
}

export function countChars(draft: ReviewDraft): number {
  return Object.values(draft.sections)
    .flat()
    .reduce((total, item) => total + item.length, 0);
}

export function draftText(draft: ReviewDraft): string {
  return [
    ...Object.values(draft.sections).flat(),
    draft.dailyPhrase ?? "",
  ]
    .filter(Boolean)
    .join("\n");
}

function questionText(draft: ReviewDraft): string {
  return draft.questions.map((question) => question.text).join("\n");
}

/** 抽取本轮输入中明确提到的名单学生；restyle 不走工具，返回空数组 */
export function getMentionedStudents(input: {
  mode: "questions" | "final" | "restyle";
  rawInput: string;
  studentNames?: string[];
}): string[] {
  if (input.mode === "restyle") return [];

  return (input.studentNames ?? []).filter((name) =>
    input.rawInput.includes(name),
  );
}

function result(
  name: string,
  issues: string[],
): CheckResult {
  return {
    name,
    passed: issues.length === 0,
    detail: issues.join("；"),
  };
}

export function runChecks(input: CheckInput): CheckResult[] {
  const { draft, expect, mode } = input;
  const text = draftText(draft);
  const allText = [text, questionText(draft)].filter(Boolean).join("\n");
  const results: CheckResult[] = [];

  // 1. 结构
  const structureIssues: string[] = [];
  for (const key of SECTION_ORDER) {
    if (!Array.isArray(draft.sections[key])) {
      structureIssues.push(`${key} 不是数组`);
      continue;
    }

    if (draft.sections[key].some((item) => !item.trim())) {
      structureIssues.push(`${key} 有空条目`);
    }
  }

  if (draft.questions.length > MAX_QUESTIONS_PER_ROUND) {
    structureIssues.push(
      `问题数 ${draft.questions.length} 超过 ${MAX_QUESTIONS_PER_ROUND}`,
    );
  }

  if (draft.notes.length > 3) {
    structureIssues.push(`notes 超过 3 条`);
  }

  results.push(result("结构", structureIssues));

  // 日常工作复盘固定 1 条，且和通用话术长度接近；空输入保护用例除外
  if (mode === "final" && !expect.allowEmpty) {
    const richang = draft.sections.richang ?? [];
    const issues: string[] = [];

    if (richang.length !== 1) {
      issues.push(`需要 1 条，实际 ${richang.length} 条`);
    }
    for (const item of richang) {
      const trimmed = item.trim();

      if (trimmed.length < RICHANG_MIN_CHARS) {
        issues.push(
          `“${item.slice(0, 12)}…”少于 ${RICHANG_MIN_CHARS} 字`,
        );
      }

      const filler = RICHANG_FILLER_PHRASES.find((phrase) =>
        trimmed.includes(phrase),
      );
      if (filler) {
        issues.push(`“${item.slice(0, 12)}…”照搬了“${filler}”`);
      }

      const skipped = RICHANG_SKIP_PREFIXES.find((prefix) =>
        trimmed.startsWith(prefix),
      );
      if (skipped) {
        issues.push(`“${item.slice(0, 12)}…”以“${skipped}”开头`);
      }
    }

    results.push(result("日常工作复盘", issues));
  }

  // 2. 必含事实
  if (mode !== "questions" && expect.mustInclude?.length) {
    const missing = expect.mustInclude.filter(
      (value) => !text.includes(value),
    );
    results.push(
      result(
        "必含事实",
        missing.map((value) => `缺少“${value}”`),
      ),
    );
  }

  // 3. 禁止内容
  if (expect.mustNotInclude?.length) {
    const found = expect.mustNotInclude.filter((value) =>
      allText.includes(value),
    );
    results.push(
      result(
        "禁止内容",
        found.map((value) => `出现了“${value}”`),
      ),
    );
  }

  if (expect.forbidStudents?.length) {
    const found = expect.forbidStudents.filter((value) =>
      text.includes(value),
    );
    results.push(
      result(
        "名单外学生",
        found.map((value) => `正文出现了“${value}”`),
      ),
    );
  }

  // 4. 栏目覆盖
  if (expect.sections) {
    const issues: string[] = [];
    for (const [key, range] of Object.entries(expect.sections)) {
      const sectionKey = key as SectionKey;
      const count = draft.sections[sectionKey]?.length ?? 0;

      if (range.minItems !== undefined && count < range.minItems) {
        issues.push(
          `${sectionKey} 需要至少 ${range.minItems} 条，实际 ${count}`,
        );
      }
      if (range.maxItems !== undefined && count > range.maxItems) {
        issues.push(
          `${sectionKey} 最多 ${range.maxItems} 条，实际 ${count}`,
        );
      }
    }
    results.push(result("栏目覆盖", issues));
  }

  // 5. 追问质量
  if (mode === "questions") {
    const issues: string[] = [];

    if (
      expect.minQuestions !== undefined &&
      draft.questions.length < expect.minQuestions
    ) {
      issues.push(
        `问题数 ${draft.questions.length} 少于 ${expect.minQuestions}`,
      );
    }
    if (
      expect.maxQuestions !== undefined &&
      draft.questions.length > expect.maxQuestions
    ) {
      issues.push(
        `问题数 ${draft.questions.length} 多于 ${expect.maxQuestions}`,
      );
    }

    if (expect.questionMustHaveOptions) {
      for (const question of draft.questions) {
        if (question.options.length < 2) {
          issues.push(`问题“${question.text}”选项少于 2 个`);
        }
      }
    }

    if (expect.requireQuestionMentions?.length) {
      const questions = questionText(draft);
      const missing = expect.requireQuestionMentions.filter(
        (value) => !questions.includes(value),
      );
      issues.push(
        ...missing.map((value) => `没有追问提到“${value}”`),
      );
    }

    const questions = questionText(draft);
    const leaked = QUESTION_INTERNAL_TERMS.filter((term) =>
      questions.includes(term),
    );
    issues.push(
      ...leaked.map((term) => `问题文本泄露内部概念“${term}”`),
    );

    results.push(result("追问质量", issues));
  }

  // 6. 工具调用
  if (input.toolCallNames) {
    const issues: string[] = [];
    const called = new Set(input.toolCallNames);

    for (const name of expect.toolCalls ?? []) {
      if (!called.has(name)) issues.push(`没有调用 ${name}`);
    }

    // 流水账提到了学生，却一次都没查记忆，说明模型跳过了背景查询
    if (mode !== "restyle") {
      const mentioned = getMentionedStudents({
        mode,
        rawInput: input.rawInput,
        studentNames: input.studentNames,
      });

      if (mentioned.length > 0 && !called.has("search_memories")) {
        issues.push(`提到了 ${mentioned.join("、")} 但没有查询记忆`);
      }
    }

    results.push(result("工具调用", issues));
  }

  // 7. 占位词
  if (expect.noPlaceholders !== false) {
    const found = PLACEHOLDERS.filter((value) => allText.includes(value));
    results.push(
      result(
        "占位词",
        found.map((value) => `出现了“${value}”`),
      ),
    );
  }

  // 7. 调整详略约束
  if (mode === "restyle" && input.beforeDraft) {
    if (expect.sameItemCount) {
      const before = countItems(input.beforeDraft);
      const after = countItems(draft);
      results.push(
        result(
          "条目数不变",
          before === after ? [] : [`改前 ${before} 条，改后 ${after} 条`],
        ),
      );
    }

    if (expect.detailedMustBeLonger) {
      const before = countChars(input.beforeDraft);
      const after = countChars(draft);
      results.push(
        result(
          "详细版更长",
          after > before ? [] : [`改前 ${before} 字，改后 ${after} 字`],
        ),
      );
    }

  }

  return results;
}
