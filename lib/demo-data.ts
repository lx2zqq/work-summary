import { addDaysISO, getWeekRange, shiftWeek } from "./date";
import {
  DEFAULT_SETTINGS,
  emptySections,
  type AppSettings,
  type FollowUpQuestion,
  type Memory,
  type MemoryPromptItem,
  type ReviewDraft,
  type ReviewListItem,
  type Student,
  type WeeklyReport,
  type WeeklyReportContent,
} from "./types";
import { summarizeActiveStudentsByGrade } from "./weekly-report";

/**
 * 演示页面用的固定数据。
 * 全部是虚构姓名，不读数据库、不调用模型，也不包含任何真实学生信息。
 */

export const DEMO_RAW_INPUT = `今天林小满的数学作业写完了，错题讲了两道。她妈妈微信问这周的排课，我说周四晚上有空位。
陈一鸣今天没来上课，打电话问了下，感冒请假，改到周六补。
小橙AI录入了 3 道错题。业绩这边续费了 1 单。`;

export const DEMO_STUDENTS: Student[] = [
  {
    id: "demo-student-1",
    name: "林小满",
    grade: "高一",
    subjects: "数学",
    status: "在读",
    note: null,
    renewalStatus: "有意向",
    renewalPlan:
      "寒假班想继续上数学，妈妈担心和校内晚自习冲突；本周确认周四晚时段后再和她谈续费。",
  },
  {
    id: "demo-student-2",
    name: "陈一鸣",
    grade: "初三",
    subjects: "数学；物理",
    status: "在读",
    note: null,
    renewalStatus: "观望",
    renewalPlan:
      "数学基础还不稳，先看这周六补课后的状态，月底再和家长沟通是否续报物理。",
  },
];

export const DEMO_MEMORIES: MemoryPromptItem[] = [
  {
    id: "demo-memory-1",
    scope: "student",
    studentName: "林小满",
    category: "家长沟通",
    content: "林小满妈妈偏好微信沟通，比较关注排课时间。",
    importance: 2,
  },
  {
    id: "demo-memory-2",
    scope: "student",
    studentName: "陈一鸣",
    category: "学习习惯",
    content: "陈一鸣数学基础较弱，容易因为身体原因缺课。",
    importance: 2,
  },
];

export const DEMO_QUESTIONS: FollowUpQuestion[] = [
  {
    id: "demo-q1",
    text: "林小满妈妈的排课最后确认了吗？",
    options: ["已确认周四", "还在等她回复", "没有"],
    multiple: false,
    target: "jiaoxiao",
    reason: "家校沟通需要写清结果",
  },
  {
    id: "demo-q2",
    text: "陈一鸣周六补课的时间跟家长确认了吗？",
    options: ["已确认", "还没确认", "没有"],
    multiple: false,
    target: "xueqing",
    reason: "补课安排需要写清是否落实",
  },
  {
    id: "demo-q3",
    text: "今天有试听、转介绍或扩科的进展吗？",
    options: ["没有", "有，稍后补充"],
    multiple: false,
    target: "yeji",
    reason: "业绩栏目需要确认是否为空",
  },
];

const CONCISE_SECTIONS = {
  xueqing: [
    "林小满：完成今日数学作业，错题已讲解。",
    "陈一鸣：感冒请假未到课，课程调整到周六补。",
  ],
  jiaoxiao: [
    "林小满妈妈（微信）：沟通本周排课，周四晚有空位，已确认。",
    "陈一鸣家长（电话）：说明请假情况，确认周六补课。",
  ],
  yeji: ["完成续费 1 单。"],
  richang: [
    "跟进作业和排课这两件事时，可以先把到课确认和课消核对排个先后，家长同步完当天就复查一遍，第二天会轻松不少。",
  ],
  xiaocheng: ["小橙AI 录入 3 道错题。"],
  jiaoyan: ["参加学管部教研，讨论本周续费话术。"],
};

const DETAILED_SECTIONS = {
  xueqing: [
    "对接学员林小满，跟进今日数学作业完成情况，完成两道错题的讲解与整理，后续持续关注其订正质量。",
    "对接学员陈一鸣，今日因感冒请假未到课，已与家长电话确认情况，课程调整至周六补课。",
  ],
  jiaoxiao: [
    "与林小满妈妈微信沟通，同步本周排课安排，确认周四晚有空位并完成确认，后续按新课表执行。",
    "与陈一鸣家长电话沟通，说明今日缺课情况，确认周六补课安排，后续关注补课后的吸收情况。",
  ],
  yeji: ["完成续费 1 单，跟进续费后的课消进度，后续持续关注剩余课时。"],
  richang: [
    "两位学生的作业和排课调整可以拆成固定步骤：先确认到课，再同步家长，最后核对课消；每完成一步记一笔，第二天开头复查一遍，就不容易漏掉细节。",
  ],
  xiaocheng: ["小橙AI 完成 3 道错题录入，后续继续跟进错题订正情况。"],
  jiaoyan: ["参加学管部教研，讨论本周续费话术，整理后可复用到日常跟进中。"],
};

function draftFrom(
  sections: Partial<typeof CONCISE_SECTIONS>,
): ReviewDraft {
  return {
    sections: { ...emptySections(), ...sections },
    questions: [],
    notes: [],
  };
}

export const DEMO_DRAFT_CONCISE = draftFrom(CONCISE_SECTIONS);
export const DEMO_DRAFT_DETAILED = draftFrom(DETAILED_SECTIONS);

export const DEMO_SETTINGS: AppSettings = {
  ...DEFAULT_SETTINGS,
  customPhrases: [
    {
      id: "demo-phrase-1",
      theme: "general",
      content:
        "每天下班前把当天的排课和课时核对一遍，有调整的及时同步家长和任课老师，避免第二天上课前才发现信息对不上。",
      createdAt: "2026-11-01T10:00:00.000Z",
    },
    {
      id: "demo-phrase-2",
      theme: "mistake",
      content:
        "错题收集后按知识点整理，重点关注反复出错的孩子，及时和任课老师沟通调整练习，让订正真正落到日常。",
      createdAt: "2026-11-02T10:00:00.000Z",
    },
  ],
};

/** 模拟一次生成耗时，让演示更接近真实节奏 */
export const DEMO_THINKING_MS = 1200;

export const DEMO_AI_MODEL = "deepseek-flash";

/** 记忆管理页需要完整的 Memory 字段，日期按当天动态生成 */
export function buildDemoMemoryList(today: string): Memory[] {
  const stamp = `${today}T10:00:00.000Z`;

  return [
    {
      id: "demo-memory-1",
      scope: "student",
      studentId: "demo-student-1",
      studentName: "林小满",
      category: "家长沟通",
      content: "林小满妈妈偏好微信沟通，比较关注排课时间。",
      importance: 2,
      status: "active",
      lifecycle: "permanent",
      expiresAt: null,
      archiveAfter: null,
      archiveReason: null,
      sourceDate: addDaysISO(today, -3),
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: "demo-memory-2",
      scope: "student",
      studentId: "demo-student-2",
      studentName: "陈一鸣",
      category: "学习习惯",
      content: "陈一鸣数学基础较弱，容易因为身体原因缺课。",
      importance: 2,
      status: "active",
      lifecycle: "permanent",
      expiresAt: null,
      archiveAfter: null,
      archiveReason: null,
      sourceDate: addDaysISO(today, -5),
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: "demo-memory-3",
      scope: "general",
      studentId: null,
      studentName: null,
      category: "校区规则",
      content: "每天 18:30 前把当天复盘发到钉钉学管群。",
      importance: 3,
      status: "active",
      lifecycle: "permanent",
      expiresAt: null,
      archiveAfter: null,
      archiveReason: null,
      sourceDate: addDaysISO(today, -8),
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: "demo-memory-4",
      scope: "student",
      studentId: "demo-student-1",
      studentName: "林小满",
      category: "课时排课",
      content: "本周四晚的数学课调到周五同一时间。",
      importance: 2,
      status: "active",
      lifecycle: "ephemeral",
      expiresAt: `${addDaysISO(today, 3)}T10:00:00.000Z`,
      archiveAfter: null,
      archiveReason: null,
      sourceDate: addDaysISO(today, -1),
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: "demo-memory-5",
      scope: "general",
      studentId: null,
      studentName: null,
      category: "阶段安排",
      content: "寒假班续费名单已在 11 月初提交。",
      importance: 1,
      status: "archived",
      lifecycle: "ephemeral",
      expiresAt: `${addDaysISO(today, -10)}T10:00:00.000Z`,
      archiveAfter: null,
      archiveReason: "已过建议时效",
      sourceDate: addDaysISO(today, -12),
      createdAt: stamp,
      updatedAt: stamp,
    },
  ];
}

/** 历史页的演示列表：两条已完成，一条待补全 */
export function buildDemoReviews(today: string): ReviewListItem[] {
  return [
    {
      id: "demo-review-1",
      reviewDate: addDaysISO(today, -1),
      style: "concise",
      finalText: [
        "学管部工作复盘⬇️",
        "",
        `${addDaysISO(today, -1)}工作复盘`,
        "",
        "🍊【学情跟进】",
        "1️⃣林小满：完成校内数学作业，错题已讲解。",
        "",
        "🍊【家校沟通】",
        "1️⃣林小满妈妈（微信）：同步本周作业安排。",
        "",
        "🍊【日常工作复盘】",
        "1️⃣讲完错题后把订正检查的时间定下来，第二天上课前先核对一遍，跟进时心里更有数。",
      ].join("\n"),
      questions: 0,
      updatedAt: `${addDaysISO(today, -1)}T09:30:00.000Z`,
    },
    {
      id: "demo-review-2",
      reviewDate: addDaysISO(today, -2),
      style: "detailed",
      finalText: [
        "学管部工作复盘⬇️",
        "",
        `${addDaysISO(today, -2)}工作复盘`,
        "",
        "🍊【学情跟进】",
        "1️⃣对接学员陈一鸣，跟进本周数学作业完成情况，完成错题讲解与整理。",
        "",
        "🍊【业绩跟踪】",
        "1️⃣完成续费 1 单，后续关注剩余课时。",
      ].join("\n"),
      questions: 0,
      updatedAt: `${addDaysISO(today, -2)}T09:15:00.000Z`,
    },
    {
      id: "demo-review-3",
      reviewDate: addDaysISO(today, -3),
      style: "concise",
      finalText: "",
      questions: 2,
      updatedAt: `${addDaysISO(today, -3)}T18:40:00.000Z`,
    },
  ];
}

/** 演示周报里程序统计好的在读年级人数 */
export function demoWeeklyActiveGrades(): string {
  return summarizeActiveStudentsByGrade(DEMO_STUDENTS);
}

/** 演示页的模拟 AI 生成结果 */
export function buildDemoWeeklyGeneratedContent(
  activeStudentsByGrade: string = demoWeeklyActiveGrades(),
): WeeklyReportContent {
  return {
    summary: {
      miantan: [
        "林小满：沟通本周排课，确认周四晚数学课。",
        "陈一鸣：电话沟通感冒请假，确认周六补课。",
      ].join("\n"),
      weixin: [
        "林小满妈妈：微信同步作业完成情况。",
        "陈一鸣妈妈：微信确认补课时间。",
      ].join("\n"),
    },
    metrics: {
      qingjia: "陈一鸣（感冒请假 1 天）",
      yujing: "无",
      tingke: "无",
      jieke: "无",
      kuoke: "无",
      xinqian: "无",
      xufei: "林小满（续费 1 单）",
      activeStudentsByGrade,
    },
    reflection: [
      "1. 排课调整先确认到课，再同步家长，最后核对课消，顺序固定后不容易漏。",
      "2. 请假补课当天就写进课表，第二天不用再重复确认。",
    ].join("\n"),
    nextWeek: {
      zhongdianHuifang: [
        "陈一鸣：确认周六补课到课情况。",
        "林小满：跟进续费后的课消进度。",
      ].join("\n"),
      jiazhanghui: "无",
    },
    supportNeeded: "暂无",
  };
}

function buildDemoWeeklyFinalizedContent(
  activeStudentsByGrade: string,
): WeeklyReportContent {
  return {
    summary: {
      miantan:
        "陈一鸣：沟通数学错题订正计划，家长确认每周检查一次。",
      weixin:
        "林小满妈妈：微信沟通本周排课，确认周四晚有空位。",
    },
    metrics: {
      qingjia: "无",
      yujing: "陈一鸣（数学基础较弱）",
      tingke: "无",
      jieke: "无",
      kuoke: "无",
      xinqian: "无",
      xufei: "无",
      activeStudentsByGrade,
    },
    reflection: [
      "1. 错题订正计划要让家长知道检查节点，不能只发一句“多关注”。",
      "2. 排课确认后当天更新课表，避免家长第二天再问。",
    ].join("\n"),
    nextWeek: {
      zhongdianHuifang: "陈一鸣：跟进错题订正执行情况。",
      jiazhanghui: "周六下午，提前准备本周学情汇总。",
    },
    supportNeeded: "暂无",
  };
}

function buildDemoWeeklyDraftContent(
  activeStudentsByGrade: string,
): WeeklyReportContent {
  const generated = buildDemoWeeklyGeneratedContent(activeStudentsByGrade);

  return {
    ...generated,
    summary: {
      miantan: "林小满：沟通本周排课，确认周四晚数学课。",
      weixin: "",
    },
    reflection: "排课确认后当天更新课表，避免家长第二天再问。",
    nextWeek: {
      zhongdianHuifang: "",
      jiazhanghui: "无",
    },
  };
}

/** 演示周报可关联的日报日期：上周工作日 + 本周到今天 + 历史页已有日报 */
export function buildDemoWeeklyReviewDates(today: string): string[] {
  const current = getWeekRange(today);
  const last = shiftWeek(current.weekStart, -1);
  const dates = new Set<string>();

  for (let index = 0; index < 5; index += 1) {
    dates.add(addDaysISO(last.weekStart, index));
  }

  for (let index = 0; index < 7; index += 1) {
    const date = addDaysISO(current.weekStart, index);
    if (date > today) break;
    dates.add(date);
  }

  for (const review of buildDemoReviews(today)) {
    dates.add(review.reviewDate);
  }

  return [...dates].sort();
}

/** 演示页初始周报：上一周已定稿，本周草稿 */
export function buildDemoWeeklyReports(today: string): WeeklyReport[] {
  const current = getWeekRange(today);
  const last = shiftWeek(current.weekStart, -1);
  const active = demoWeeklyActiveGrades();
  const reviewDates = buildDemoWeeklyReviewDates(today);
  const countIn = (start: string, end: string) =>
    reviewDates.filter((date) => date >= start && date <= end).length;
  const stamp = `${today}T10:00:00.000Z`;

  return [
    {
      id: "demo-weekly-last",
      weekStart: last.weekStart,
      weekEnd: last.weekEnd,
      content: buildDemoWeeklyFinalizedContent(active),
      status: "finalized",
      sourceReviewCount: countIn(last.weekStart, last.weekEnd),
      generatedAt: `${last.weekEnd}T10:00:00.000Z`,
      createdAt: `${last.weekStart}T10:00:00.000Z`,
      updatedAt: `${last.weekEnd}T10:00:00.000Z`,
    },
    {
      id: "demo-weekly-current",
      weekStart: current.weekStart,
      weekEnd: current.weekEnd,
      content: buildDemoWeeklyDraftContent(active),
      status: "draft",
      sourceReviewCount: countIn(current.weekStart, current.weekEnd),
      // 当前草稿视为人工写过的版本，重新生成前会弹确认框
      generatedAt: null,
      createdAt: stamp,
      updatedAt: stamp,
    },
  ];
}
