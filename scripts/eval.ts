import "./load-env";

import fs from "node:fs";
import path from "node:path";
import { resolveToolsMode } from "@/lib/ai/deepseek";
import { buildPromptMessages, PROMPT_VERSION } from "@/lib/ai/prompt";
import {
  EVAL_CASES,
  buildEvalContext,
  validateCase,
  type EvalCase,
} from "@/eval/cases";
import { pickDailyPhrases } from "@/lib/daily-phrase";
import { normalizeDraft } from "@/lib/draft";
import {
  formatMultiRunMarkdown,
  type EvalRunSummary,
  type MultiRunSummary,
  type TagPassSummary,
} from "@/lib/eval/metrics";
import { renderReview } from "@/lib/template";
import {
  DEFAULT_SETTINGS,
  emptyDraft,
  type AppSettings,
  type ReviewDraft,
} from "@/lib/types";
import {
  executeMultiRunEval,
  type EvalCaseResult,
  type EvalToolsMode,
} from "./eval-runner";

const args = process.argv.slice(2);

function hasFlag(name: string): boolean {
  return args.includes(`--${name}`);
}

function readArg(name: string, fallback = ""): string {
  const prefix = `--${name}=`;
  return (
    args.find((value) => value.startsWith(prefix))?.slice(prefix.length) ??
    fallback
  );
}

function readNumberArg(name: string, fallback: number): number {
  const value = Number(readArg(name, String(fallback)));
  return Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : fallback;
}

function readPositiveIntArg(name: string, fallback: number): number {
  const value = Number(readArg(name, String(fallback)));
  return Number.isFinite(value) && value >= 1
    ? Math.trunc(value)
    : fallback;
}

function readToolsMode(): EvalToolsMode {
  const explicit = readArg("tools-mode").trim().toLowerCase();
  if (explicit === "off") return "off";
  if (explicit === "auto") return "auto";
  return resolveToolsMode();
}

function writeFile(outDir: string, name: string, content: string): void {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, name), content, "utf8");
}

function checkTemplate(): string[] {
  const issues: string[] = [];
  const settings: AppSettings = { ...DEFAULT_SETTINGS };
  const draft: ReviewDraft = {
    ...emptyDraft(),
    sections: {
      ...emptyDraft().sections,
      xueqing: ["林小满：完成今日校内作业，错题已讲解。"],
      jiaoxiao: ["林小满妈妈（微信）：沟通今日作业完成情况。"],
      richang: ["服务再细致一些。"],
      xiaocheng: ["林小满的数学错题已录入小橙AI系统。"],
      jiaoyan: ["参加学管部教研。"],
    },
  };

  const text = renderReview(draft, "2026-11-15", settings);
  if (!text.startsWith("学管部工作复盘⬇️")) issues.push("标题应固定");
  if (!text.includes("2026年11月15日工作复盘")) issues.push("日期应正确");
  if (!text.includes("🍊【学情跟进】")) issues.push("应包含学情跟进");
  if (!text.includes("🍊【业绩跟踪】")) issues.push("空栏目也应保留");
  if (text.includes("🍊【工作困难】")) issues.push("工作困难默认关闭");
  if (!text.includes("🍊【教研相关】")) issues.push("教研相关应显示");

  const withKunnan = renderReview(draft, "2026-11-15", {
    ...settings,
    showKunnan: true,
    showFixedPhrase: true,
  });
  if (!withKunnan.includes("🍊【工作困难】")) {
    issues.push("开启后应显示工作困难");
  }
  if (
    !withKunnan.includes("目前没有困难，有困难都已经想办法解决。")
  ) {
    issues.push("无困难时应写标准句");
  }
  for (const phrase of pickDailyPhrases("2026-11-15", draft, 3)) {
    if (!withKunnan.includes(phrase)) {
      issues.push("开启通用话术后应自动补 3 条");
      break;
    }
  }

  const normalized = normalizeDraft({
    sections: {
      xueqing: ["1️⃣ 林小满：完成作业。", "林小满：完成作业。"],
      jiaoxiao: [],
      yeji: [],
      richang: [],
      xiaocheng: ["林小满：完成作业。"],
      kunnan: [],
      jiaoyan: [],
    },
    questions: [
      { text: "问题1", options: ["没有", "有"] },
      { text: "问题2", options: ["微信", "电话"] },
      { text: "问题3", options: [] },
      { text: "问题4", options: [] },
    ],
  });

  if (normalized.sections.xueqing.length !== 1) {
    issues.push("重复条目应去重");
  }
  if (normalized.questions.length !== 3) {
    issues.push("追问最多 3 条");
  }

  return issues;
}

function checkPrompts(
  cases: EvalCase[],
): Array<{ id: string; issues: string[] }> {
  return cases.map((item) => {
    const issues: string[] = [];
    const autoPrompt = buildPromptMessages(
      buildEvalContext(item, { toolsMode: "auto" }),
    )
      .map((message) => message.content)
      .join("\n\n");
    const offPrompt = buildPromptMessages(
      buildEvalContext(item, { toolsMode: "off" }),
    )
      .map((message) => message.content)
      .join("\n\n");

    // 调整详略只带当前草稿，不带流水账，这是刻意设计
    if (item.mode !== "restyle" && !autoPrompt.includes(item.rawInput)) {
      issues.push("auto prompt 缺少流水账");
    }
    if (item.mode !== "restyle" && !offPrompt.includes(item.rawInput)) {
      issues.push("off prompt 缺少流水账");
    }

    const usesTools = item.mode !== "restyle";
    // 工具模式下学生和记忆不再进 prompt，但必须能通过工具查到
    const background = [
      ...(item.studentNames ?? []),
      ...(item.memories ?? []).map(
        (memory) => `${memory.studentName ?? ""} ${memory.content}`,
      ),
    ].join("\n");

    for (const value of item.promptIncludes ?? []) {
      if (!autoPrompt.includes(value) && !(usesTools && background.includes(value))) {
        issues.push(`auto prompt 缺少“${value}”`);
      }
      if (!offPrompt.includes(value)) {
        issues.push(`off prompt 缺少“${value}”`);
      }
    }

    if (usesTools && !autoPrompt.includes("【可用工具】")) {
      issues.push("工具模式缺少工具说明");
    }
    if (usesTools && offPrompt.includes("【可用工具】")) {
      issues.push("预注入模式不应包含工具说明");
    }

    if (item.mode === "questions" && !autoPrompt.includes("只输出 questions")) {
      issues.push("questions 提示词不完整");
    }
    if (item.mode === "final" && !autoPrompt.includes("输出完整的 sections")) {
      issues.push("final 提示词不完整");
    }
    if (item.mode === "restyle" && !autoPrompt.includes("只改详略")) {
      issues.push("restyle 提示词不完整");
    }

    // 预注入模式下名单必须直接出现在 prompt 里
    for (const name of item.studentNames ?? []) {
      if (!offPrompt.includes(name)) {
        issues.push(`off prompt 缺少学生“${name}”`);
      }
    }

    return { id: item.id, issues };
  });
}

function runOffline(cases: EvalCase[], outDir: string): number {
  const prompts = checkPrompts(cases).filter(
    (entry) => entry.issues.length > 0,
  );
  const template = checkTemplate();

  console.log(`\nPrompt 组装检查（auto + off 双模式）：${cases.length} 条`);
  if (prompts.length === 0) {
    console.log("✓ Prompt 通过");
  }
  for (const entry of prompts) {
    console.error(`✗ ${entry.id}：${entry.issues.join("；")}`);
  }

  console.log("\n模板与草稿检查：");
  if (template.length === 0) {
    console.log("✓ 模板通过");
  }
  for (const issue of template) {
    console.error(`✗ ${issue}`);
  }

  const failed = prompts.length + template.length;
  console.log(
    failed === 0
      ? "\n✓ 离线评测全部通过"
      : `\n✗ 离线评测失败 ${failed} 项`,
  );

  const report = {
    generatedAt: new Date().toISOString(),
    promptVersion: PROMPT_VERSION,
    mode: "offline",
    caseCount: cases.length,
    failed,
    prompts,
    template,
  };

  writeFile(outDir, "report.json", JSON.stringify(report, null, 2));
  writeFile(
    outDir,
    "report.md",
    [
      "# Work-Summary Eval Report",
      "",
      `- 模式：offline`,
      `- Prompt 版本：${PROMPT_VERSION}`,
      `- 用例数：${cases.length}`,
      `- 失败项：${failed}`,
    ].join("\n"),
  );

  return failed === 0 ? 0 : 1;
}

function formatSingleRunMarkdown(report: {
  generatedAt: string;
  promptVersion: string;
  toolsMode: EvalToolsMode;
  caseCount: number;
  summary: EvalRunSummary;
  byTag: TagPassSummary[];
  results: EvalCaseResult[];
}): string {
  const { summary } = report;
  const compliance =
    summary.memoryLookupComplianceRate === null
      ? "—"
      : `${(summary.memoryLookupComplianceRate * 100).toFixed(1)}% (${summary.memoryLookupCompliantCount}/${summary.memoryLookupRequiredCount})`;

  const lines = [
    "# Work-Summary Eval Report",
    "",
    `- 生成时间：${report.generatedAt}`,
    `- Prompt 版本：${report.promptVersion}`,
    `- 工具模式：${report.toolsMode}`,
    `- 用例数：${report.caseCount}`,
    "",
    "## 汇总",
    "",
    "| 指标 | 数值 |",
    "| --- | --- |",
    `| 通过 / 失败 / 错误 | ${summary.passed} / ${summary.failed} / ${summary.errors} |`,
    `| 通过率 | ${(summary.passRate * 100).toFixed(1)}% |`,
    `| 平均耗时 | ${summary.avgDurationMs?.toFixed(0) ?? "—"} ms |`,
    `| P95 耗时 | ${summary.p95DurationMs?.toFixed(0) ?? "—"} ms |`,
    `| 平均 prompt tokens | ${summary.avgPromptTokens?.toFixed(0) ?? "—"} |`,
    `| 平均 completion tokens | ${summary.avgCompletionTokens?.toFixed(0) ?? "—"} |`,
    `| 累计 prompt / completion tokens | ${summary.totalPromptTokens} / ${summary.totalCompletionTokens} |`,
    `| 平均工具调用次数 | ${summary.avgToolCalls?.toFixed(2) ?? "—"} |`,
    `| 全量用例工具调用覆盖率 | ${(summary.toolCallRate * 100).toFixed(1)}% (${summary.toolCallCases}/${summary.total}) |`,
    `| 提及学生用例查记忆合规率 | ${compliance} |`,
    `| 降级次数 | ${summary.degradedCount} |`,
    "",
    "## 分类",
    "",
    "| 标签 | 通过 / 总数 |",
    "| --- | --- |",
    ...report.byTag.map(
      (item) => `| ${item.tag} | ${item.passed} / ${item.total} |`,
    ),
    "",
    "## 明细",
  ];

  for (const result of report.results) {
    lines.push("", `### ${result.id} — ${result.status}`);
    if (result.error) {
      lines.push(`- 错误：${result.error}`);
    }
    for (const check of result.checks.filter((item) => !item.passed)) {
      lines.push(`- ${check.name}：${check.detail}`);
    }
    if (result.judge) {
      lines.push(
        `- judge：事实 ${result.judge.factuality}/2，完整 ${result.judge.completeness}/2，可用 ${result.judge.usability}/2`,
      );
      lines.push(`- judge 理由：${result.judge.reason}`);
    }
    if (result.judgeError) {
      lines.push(`- judge 失败：${result.judgeError}`);
    }
  }

  return lines.join("\n");
}

function formatMultiRunReportMarkdown(report: {
  generatedAt: string;
  promptVersion: string;
  toolsMode: EvalToolsMode;
  caseCount: number;
  summary: MultiRunSummary;
  runs: Array<{ runIndex: number; summary: EvalRunSummary }>;
}): string {
  const lines = [
    "# Work-Summary Eval Report（多轮汇总）",
    "",
    `- 生成时间：${report.generatedAt}`,
    `- Prompt 版本：${report.promptVersion}`,
    `- 工具模式：${report.toolsMode}`,
    `- 每轮用例数：${report.caseCount}`,
    `- 运行轮数：${report.summary.runCount}`,
    "",
    "## 多轮汇总",
    "",
    formatMultiRunMarkdown(report.summary),
    "",
    "## 分轮明细",
    "",
    "| 轮次 | 通过 / 失败 / 错误 | 通过率 | 平均耗时 | P95 耗时 | 累计 prompt tokens | 累计 completion tokens | 降级 |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const run of report.runs) {
    const s = run.summary;
    lines.push(
      `| 第 ${run.runIndex} 轮 | ${s.passed} / ${s.failed} / ${s.errors} | ${(s.passRate * 100).toFixed(1)}% | ${s.avgDurationMs?.toFixed(0) ?? "—"} ms | ${s.p95DurationMs?.toFixed(0) ?? "—"} ms | ${s.totalPromptTokens} | ${s.totalCompletionTokens} | ${s.degradedCount} |`,
    );
  }

  return lines.join("\n");
}

function compareBaseline(
  passRate: number,
  baselinePath: string,
): string {
  if (!baselinePath || !fs.existsSync(baselinePath)) return "";

  try {
    const baseline = JSON.parse(
      fs.readFileSync(baselinePath, "utf8"),
    ) as { summary?: { passRate?: number; passRateMean?: number } };
    const baseRate =
      baseline.summary?.passRate ?? baseline.summary?.passRateMean;

    if (typeof baseRate !== "number") return "";

    const delta = (passRate - baseRate) * 100;
    return [
      "",
      "## 与基线对比",
      "",
      `- 基线通过率：${(baseRate * 100).toFixed(1)}%`,
      `- 本次变化：${delta >= 0 ? "+" : ""}${delta.toFixed(1)} 个百分点`,
    ].join("\n");
  } catch {
    return "";
  }
}

async function runAi(cases: EvalCase[], outDir: string): Promise<number> {
  if (!process.env.REVIEW_DEEPSEEK_API_KEY?.trim()) {
    console.error(
      "未配置 REVIEW_DEEPSEEK_API_KEY，无法运行 AI 评测。先用 npm run eval 跑离线检查。",
    );
    return 1;
  }

  const useJudge = hasFlag("judge");
  const judgeLimit = readNumberArg("judge-limit", 10);
  const runs = readPositiveIntArg("runs", 1);
  const concurrency = readPositiveIntArg("concurrency", 2);
  const toolsMode = readToolsMode();
  const strict = hasFlag("strict");

  console.log(
    `\n开始 AI 评测：${cases.length} 条 × ${runs} 轮（工具模式 ${toolsMode}）${useJudge ? `，judge 前 ${judgeLimit} 条` : ""}\n`,
  );

  const output = await executeMultiRunEval({
    cases,
    toolsMode,
    runs,
    useJudge,
    judgeLimit,
    concurrency,
    onRunStart:
      runs > 1
        ? (runIndex, totalRuns) => {
            console.log(`→ 第 ${runIndex}/${totalRuns} 轮`);
          }
        : undefined,
  });

  const generatedAt = new Date().toISOString();

  if (runs === 1) {
    const single = output.runs[0];
    const report = {
      generatedAt,
      promptVersion: PROMPT_VERSION,
      toolsMode,
      caseCount: cases.length,
      summary: single.summary,
      byTag: single.byTag,
      results: single.results,
    };

    const markdown =
      formatSingleRunMarkdown(report) +
      compareBaseline(single.summary.passRate, readArg("baseline"));

    writeFile(outDir, "report.json", JSON.stringify(report, null, 2));
    writeFile(outDir, "report.md", markdown);
    console.log(markdown);

    return strict
      ? single.summary.failed + single.summary.errors > 0
        ? 1
        : 0
      : single.summary.errors > 0
        ? 1
        : 0;
  }

  const report = {
    generatedAt,
    promptVersion: PROMPT_VERSION,
    toolsMode,
    caseCount: cases.length,
    runsPerConfig: runs,
    summary: output.summary,
    runs: output.runs,
  };

  const markdown =
    formatMultiRunReportMarkdown(report) +
    compareBaseline(output.summary.passRateMean, readArg("baseline"));

  writeFile(outDir, "report.json", JSON.stringify(report, null, 2));
  writeFile(outDir, "report.md", markdown);
  console.log(markdown);

  const totalFailed = output.runs.reduce(
    (sum, run) => sum + run.summary.failed,
    0,
  );
  const totalErrors = output.runs.reduce(
    (sum, run) => sum + run.summary.errors,
    0,
  );

  return strict
    ? totalFailed + totalErrors > 0
      ? 1
      : 0
    : totalErrors > 0
      ? 1
      : 0;
}

async function main() {
  const tags = readArg("tags")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const limit = readNumberArg("limit", 0);

  let cases = EVAL_CASES.filter(
    (item) =>
      tags.length === 0 || item.tags.some((tag) => tags.includes(tag)),
  );

  if (limit > 0) cases = cases.slice(0, limit);

  if (cases.length === 0) {
    console.error("没有匹配的用例");
    process.exit(1);
  }

  const validation = cases
    .map((item) => ({ id: item.id, issues: validateCase(item) }))
    .filter((entry) => entry.issues.length > 0);

  if (validation.length > 0) {
    console.error("数据集自检失败：");
    for (const entry of validation) {
      console.error(`✗ ${entry.id}：${entry.issues.join("；")}`);
    }
    process.exit(1);
  }

  const mode = readArg("mode", "offline");
  const outDir = readArg("out", "eval");
  const exitCode =
    mode === "ai" ? await runAi(cases, outDir) : runOffline(cases, outDir);

  process.exit(exitCode);
}

main().catch((error) => {
  console.error("评测失败：", error);
  process.exit(1);
});
