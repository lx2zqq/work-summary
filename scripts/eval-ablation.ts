import "./load-env";

import fs from "node:fs";
import path from "node:path";
import { PROMPT_VERSION } from "@/lib/ai/prompt";
import {
  EVAL_CASES,
  validateCase,
  type EvalCase,
} from "@/eval/cases";
import {
  formatAblationComparisonMarkdown,
  formatAblationJudgeComparisonMarkdown,
  summarizeMultiRunJudge,
} from "@/lib/eval/metrics";
import {
  executeMultiRunEval,
  type EvalPassOutput,
  type MultiRunEvalOutput,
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

function readPositiveIntArg(name: string, fallback: number): number {
  const value = Number(readArg(name, String(fallback)));
  return Number.isFinite(value) && value >= 1
    ? Math.trunc(value)
    : fallback;
}

function readNonNegativeIntArg(name: string, fallback: number): number {
  const value = Number(readArg(name, String(fallback)));
  return Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : fallback;
}

function aggregateTagRates(runs: EvalPassOutput[]) {
  const totals = new Map<string, { passed: number; total: number }>();

  for (const run of runs) {
    for (const item of run.byTag) {
      const current = totals.get(item.tag) ?? { passed: 0, total: 0 };
      current.passed += item.passed;
      current.total += item.total;
      totals.set(item.tag, current);
    }
  }

  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tag, value]) => ({
      tag,
      passed: value.passed,
      total: value.total,
      rate: value.total === 0 ? 0 : value.passed / value.total,
    }));
}

function formatTagComparison(
  auto: MultiRunEvalOutput,
  off: MultiRunEvalOutput,
): string {
  const autoTags = new Map(
    aggregateTagRates(auto.runs).map((item) => [item.tag, item]),
  );
  const offTags = new Map(
    aggregateTagRates(off.runs).map((item) => [item.tag, item]),
  );
  const allTags = Array.from(
    new Set([...autoTags.keys(), ...offTags.keys()]),
  ).sort();

  const lines = [
    "| 标签 | `auto` 通过率 | `off` 通过率 | 差值（auto - off） |",
    "| --- | --- | --- | --- |",
  ];

  for (const tag of allTags) {
    const a = autoTags.get(tag);
    const o = offTags.get(tag);
    const aText = a
      ? `${(a.rate * 100).toFixed(1)}% (${a.passed}/${a.total})`
      : "—";
    const oText = o
      ? `${(o.rate * 100).toFixed(1)}% (${o.passed}/${o.total})`
      : "—";
    const delta =
      a && o ? `${((a.rate - o.rate) * 100 >= 0 ? "+" : "")}${((a.rate - o.rate) * 100).toFixed(1)} pp` : "—";
    lines.push(`| ${tag} | ${aText} | ${oText} | ${delta} |`);
  }

  return lines.join("\n");
}

function writeFile(outDir: string, name: string, content: string): void {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, name), content, "utf8");
}

async function main() {
  if (!process.env.REVIEW_DEEPSEEK_API_KEY?.trim()) {
    console.error(
      "未配置 REVIEW_DEEPSEEK_API_KEY，无法运行消融实验。可先使用 npm run eval 离线校验数据集。",
    );
    process.exit(1);
  }

  const tags = readArg("tags")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const limit = readNonNegativeIntArg("limit", 0);
  const runs = readPositiveIntArg("runs", 3);
  const concurrency = readPositiveIntArg("concurrency", 2);
  const useJudge = hasFlag("judge");
  const judgeLimit = readNonNegativeIntArg("judge-limit", 10);
  const outDir = readArg("out", "eval");

  let cases: EvalCase[] = EVAL_CASES.filter(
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

  console.log(
    `\n开始 REVIEW_TOOLS_MODE 消融实验：${cases.length} 条用例 × ${runs} 轮 × 2 模式（并发 ${concurrency}）${useJudge ? `，judge 前 ${judgeLimit} 条` : ""}\n`,
  );

  const auto = await executeMultiRunEval({
    cases,
    toolsMode: "auto",
    runs,
    useJudge,
    judgeLimit,
    concurrency,
    onRunStart: (runIndex, totalRuns) => {
      console.log(`→ [auto] 第 ${runIndex}/${totalRuns} 轮`);
    },
  });

  const off = await executeMultiRunEval({
    cases,
    toolsMode: "off",
    runs,
    useJudge,
    judgeLimit,
    concurrency,
    onRunStart: (runIndex, totalRuns) => {
      console.log(`→ [off] 第 ${runIndex}/${totalRuns} 轮`);
    },
  });

  const generatedAt = new Date().toISOString();
  const judgeSummary = useJudge
    ? {
        auto: summarizeMultiRunJudge(auto.runs),
        off: summarizeMultiRunJudge(off.runs),
      }
    : undefined;

  const sections = [
    "# REVIEW_TOOLS_MODE 消融对比报告",
    "",
    `- 生成时间：${generatedAt}`,
    `- Prompt 版本：${PROMPT_VERSION}`,
    `- 用例数：${cases.length}${tags.length ? `（标签：${tags.join(", ")}）` : ""}`,
    `- 每模式轮数：${runs}`,
    `- Judge：${useJudge ? `开启（每轮前 ${judgeLimit} 条非追问用例）` : "关闭"}`,
    "",
    "## 核心指标对比",
    "",
    formatAblationComparisonMarkdown({
      auto: auto.summary,
      off: off.summary,
    }),
  ];

  if (judgeSummary) {
    sections.push(
      "",
      "## LLM Judge 对比",
      "",
      formatAblationJudgeComparisonMarkdown(judgeSummary),
    );
  }

  sections.push(
    "",
    "## 分标签通过率对比",
    "",
    formatTagComparison(auto, off),
  );

  const markdown = sections.join("\n");

  const report = {
    generatedAt,
    promptVersion: PROMPT_VERSION,
    caseCount: cases.length,
    tags,
    runsPerMode: runs,
    useJudge,
    ...(judgeSummary ? { judgeSummary } : {}),
    auto,
    off,
  };

  writeFile(outDir, "ablation-report.json", JSON.stringify(report, null, 2));
  writeFile(outDir, "ablation-report.md", markdown);
  console.log(`\n${markdown}`);

  const totalErrors =
    auto.runs.reduce((sum, run) => sum + run.summary.errors, 0) +
    off.runs.reduce((sum, run) => sum + run.summary.errors, 0);
  process.exit(totalErrors > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error("消融实验失败：", error);
  process.exit(1);
});
