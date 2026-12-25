# 评测说明

评测分三类：

1. **离线检查**：数据集自检、`auto` / `off` 双模式 Prompt 组装、模板渲染，不调用模型，可进 CI；
2. **记忆去重阈值扫描**：复用 `lib/memory.ts` 的 Dice 相似度在 60 对标注样本上扫描 `0.30–0.60`，不调用模型；
3. **真实模型评测与消融对比**：调用 DeepSeek 生成结果，支持单轮/多轮统计、`REVIEW_TOOLS_MODE=auto|off` 对比和可选 LLM judge。

另外，`npm run stats` 读取真实使用埋点，和评测互补：评测看质量下限，埋点看真实使用情况。

## 数据集

`eval/cases.ts` 目前有 42 条用例：

| 分类 | 数量 | 覆盖内容 |
| --- | --- | --- |
| 短流水账（`short`） | 5 | 单学生、单事项、空内容、业绩 |
| 中等流水账（`medium`） | 5 | 多栏目、多学生、家长沟通、金额 |
| 长流水账（`long`） | 5 | 多事项、多学生、教研、困难 |
| 边界异常（`edge`） | 5 | 空输入、超长输入、数字、否定回答 |
| 长期记忆（`memory`） | 5 | 相关记忆、无关记忆、冲突状态、追问 |
| 改详略（`style`） | 5 | 简洁→详细、详细→简洁、空栏目、日常工作复盘 |
| 口语流水账（`realistic`） | 12 | 口语化多学生记录、未出分安抚、临时改期、定金单尾款、跳过复盘追问（`AI_SKIP_ANSWER`）、手机和排课流程冲突、缩写语音风、否定问答与草稿改详略 |

每条用例包含：

```ts
{
  id: "short-001",
  tags: ["short", "final", "core-sections"],
  mode: "final" | "questions" | "restyle",
  rawInput: "...",
  style: "concise" | "detailed",
  studentNames: ["林小满"],
  answers: [],
  memories: [],
  currentDraft?: ReviewDraft,
  settings?: Partial<AppSettings>,
  promptIncludes?: string[],
  expect: { ... }
}
```

`validateCase` 会检查期望值是否自洽：`mustInclude` 必须能在输入里找到，`forbidStudents` 不能出现在输入里。避免用错误标准评判模型。

## 规则检查

`lib/eval/checks.ts` 实现以下检查：

| 检查 | 内容 |
| --- | --- |
| 结构 | 栏目都是数组、无空条目、问题数 ≤3、notes ≤3 |
| 日常工作复盘 | 最终稿恰好 1 条，且不少于 25 字；不得照搬“不知道说什么/跳过”等敷衍语 |
| 必含事实 | `mustInclude` 中的学生名、数字、关键词必须出现 |
| 禁止内容 | `mustNotInclude` 不得出现，包括旧状态和占位词 |
| 名单外学生 | `forbidStudents` 不得出现在正文 |
| 栏目覆盖 | 每个栏目有最小/最大条目数 |
| 追问质量 | 问题数量、选项数量、必须提到指定关键词、不泄露内部概念 |
| 工具调用 | 用例要求的工具必须被调用；非 `restyle` 模式下提及名单学生却没查记忆会失败（预注入 `off` 模式跳过此项） |
| 占位词 | 不出现「待确认」「待补充」「未提供」「不明确」 |
| 改详略 | 条目数不变、详细版更长 |

日常工作复盘检查使用 `RICHANG_MIN_CHARS=25`；敷衍语来自 `RICHANG_FILLER_PHRASES`，`跳过` 只检查开头（`RICHANG_SKIP_PREFIXES`），避免误伤「不要跳过确认环节」这类合理建议。

空输入用例可以设置 `allowEmpty: true`。模型返回空正文时会被 `finalizeDraft` 拦下，这属于保护逻辑，按通过处理并记录「空输入保护」。

## 运行方式（兼容 Windows PowerShell）

### 离线检查与阈值扫描

```powershell
npm run eval            # 42 条用例自检、auto/off 双模式 Prompt 组装与模板检查
npm run eval:threshold  # 60 对记忆样本的 Dice 阈值（0.30–0.60）扫描
```

### 在线模型评测

需要 `.env.local` 配置有效的 `REVIEW_DEEPSEEK_API_KEY`，默认并发 2。

```powershell
npm run eval:ai
npm run eval:ai -- --tags=realistic --limit=5
npm run eval:ai -- --runs=3
npm run eval:ai -- --tools-mode=off
npm run eval:ai -- --judge --judge-limit=10
npm run eval:ai -- --baseline=eval/baseline.json
npm run eval:ai -- --strict
```

### `REVIEW_TOOLS_MODE` 消融对比

`scripts/eval-ablation.ts` 会对同一批用例依次运行 `auto`（工具循环）与 `off`（全量预注入）两种模式，输出核心指标对比表（通过率均值与波动区间、平均/P95 耗时、累计 prompt/completion tokens、平均工具调用次数、双口径覆盖率/合规率、降级次数）及分标签通过率对比（开启 `--judge` 时同步输出 LLM Judge 对比），报告写入 `eval/ablation-report.md` 与 `eval/ablation-report.json`（已加入 `.gitignore`）。

```powershell
npm run eval:ablation -- --runs=3
npm run eval:ablation -- --tags=memory --limit=2 --runs=1  # 小样本验证
```

### CLI 参数说明

| 参数 | 作用 |
| --- | --- |
| `--tags=short,realistic` | 只跑指定标签 |
| `--limit=5` | 限制用例数 |
| `--runs=3` | 重复运行 N 轮，输出均值与 min–max 波动区间（`eval:ablation` 默认 3，`eval:ai` 默认 1） |
| `--tools-mode=auto\|off` | 仅 `eval:ai` 有效，覆盖 `REVIEW_TOOLS_MODE` 环境变量 |
| `--concurrency=2` | 并发请求数，默认 2 |
| `--judge` | 可选：对前 N 条非追问用例调用 LLM judge |
| `--judge-limit=10` | judge 数量上限，默认 10 |
| `--baseline=path` | 和基线报告对比通过率 |
| `--strict` | 有质量失败项也返回非零退出码 |
| `--out=eval` | 报告输出目录 |

## 指标定义

工具调用统计拆成两个口径，避免把不走工具的 `restyle` 和纯事务用例算进查记忆的分母：

| 指标 | 定义 |
| --- | --- |
| 通过率 | 通过用例 / 总用例（多轮时报告均值与 min–max 区间） |
| 平均耗时 / P95 | 单次生成接口耗时 |
| 平均 / 累计 prompt 与 completion tokens | 模型返回的 usage，重试与多轮工具请求均累加 |
| **全量用例工具调用覆盖率** | **至少调用过 1 次工具的用例 / 全部用例**（包含 5 条不启用工具的 `restyle` 及未提及学生的纯事务/空输入用例） |
| **提及学生用例查记忆合规率** | **流水账明确提及名单学生且启用工具（非 `restyle`）的用例中，实际调用 `search_memories` 的比例**（仅工具模式适用，预注入 `off` 模式记为不适用） |
| 平均工具调用次数 | 每次生成调用工具的平均次数 |
| 降级次数 | 因模型返回 400/404 不支持 tools 而退回预注入的次数 |
| 追问回答率 | 非跳过提交 / 全部追问提交（线上埋点） |
| 复制率 | 当天有复制事件且有终稿的天数 / 有最终稿的天数（线上埋点） |
| 平均条目改动数 | 同一天最终稿与保存稿的条目数差绝对值均值（线上埋点） |
| 记忆注入率 | 生成前服务端准备了记忆的请求 / 全部生成请求（工具模式下不代表模型真的查过） |
| 工具记忆命中率 | 模型实际查到记忆的生成 / 全部成功生成，只有工具模式的数据才有 |

## 最新评测结果（2026-12-25，42 条用例）

### 1. `REVIEW_TOOLS_MODE` 3 轮消融对比

执行 `npm run eval:ablation -- --runs=3`（`deepseek-flash`，Prompt `2026-11-26.2`，42 条 × 3 轮 × 2 模式，无 judge，来源 `eval/ablation-report.md`）：

| 指标 | `REVIEW_TOOLS_MODE=auto` | `REVIEW_TOOLS_MODE=off` | 差值（auto - off） |
| --- | --- | --- | --- |
| 通过率均值（min–max） | 96.0%（92.9%–97.6%） | 96.8%（95.2%–97.6%） | -0.8 pp |
| 平均耗时 | 3,730 ms | 5,301 ms | -1,571 ms |
| P95 耗时 | 6,902 ms | 11,676 ms | -4,774 ms |
| 累计 prompt tokens（全部轮次） | 552,944 | 201,633 | +351,311 |
| 累计 completion tokens（全部轮次） | 84,092 | 77,625 | +6,467 |
| 平均工具调用次数 | 2.08 | 0.00 | +2.08 |
| 全量用例工具调用覆盖率 | 59.5% | 0.0% | +59.5 pp |
| 提及学生用例查记忆合规率 | 100.0%（每轮 25 条，3 轮 75/75） | 不适用（预注入） | — |
| 降级次数（总计） | 0 | 0 | +0 |

说明：
- `memory`（18/18）、`questions`（12/12）、`restyle`（18/18）、`parent`（9/9）、`performance`（15/15）、`multi-student`（6/6）、`short`（15/15）、`richang`（3/3）在两种模式下都是 100%。
- 共同失败项主要在 `real-006`（两种模式都是 3/3 未通过，集中在 `jiaoxiao` 栏目覆盖）：原用例仅写「下午群里发了自习表现反馈」未点明「家长群」，模型遵守“不编造家长身份”规则归入了 `xueqing`。2026-12-25 评测后已在 `eval/cases.ts` 中将其消除歧义为「下午家长群里发了自习表现反馈」（上方历史实测表保持原样）。`auto` 第 1 轮另有 `long-004` 失败和 `edge-005` 空正文保护报错，后两轮都是 41/42。
- 在 42 条小记忆集上，两种模式通过率差不多；`auto` 因为多轮回传系统提示词和工具定义，累计 prompt tokens 是 `off` 的约 2.74 倍，但平均和 P95 延迟更低，后续记忆库变大时也方便按需查询。

### 2. 单轮 42 条 + LLM Judge（前 10 条非追问用例）

执行 `npm run eval:ai -- --judge --judge-limit=10`（`deepseek-flash`，Prompt `2026-11-26.2`，工具模式 `auto`，来源 `eval/report.md`）：

| 指标 | 结果 |
| --- | --- |
| 通过 / 失败 / 错误 | 40 / 2 / 0 |
| 通过率 | 95.2% |
| 平均 / P95 耗时 | 4,066 ms / 7,797 ms |
| 平均 prompt / completion tokens | 4,660 / 623 |
| 累计 prompt / completion tokens | 195,704 / 26,161 |
| 平均工具调用次数 | 2.07 |
| 全量用例工具调用覆盖率 | 59.5%（25 / 42） |
| 提及学生用例查记忆合规率 | 100.0%（25 / 25） |
| 降级次数 | 0 |
| LLM judge（10 / 10 成功，0 错误） | 事实一致性 **2.00 / 2**、完整性 **2.00 / 2**、可发送性 **1.90 / 2** |

规则未通过项为 `medium-002`（`xueqing` 实际 0 条）与 `real-006`（`jiaoxiao` 实际 0 条，同上，评测后已消除「群里/家长群」歧义）；judge 10 条中 9 条满分，仅 `short-003` 因正文出现「可再补充」提示语在可发送性维度得 1/2。

## 历史基线（2026-11-26，旧版 30 条集）

2026-11-26 基线（`eval/baseline.json`），`deepseek-flash`，旧版 30 条用例集，工具模式，未启用 LLM judge：

| 指标 | 结果 |
| --- | --- |
| Prompt 版本 | 2026-11-26.2 |
| 通过 / 失败 / 错误 | 29 / 1 / 0 |
| 通过率 | 96.7% |
| 平均耗时 | 4,429 ms |
| P95 耗时 | 8,426 ms |
| 平均 prompt tokens | 4,047 |
| 平均 completion tokens | 529 |
| 平均工具调用次数 | 1.57 |
| 全量用例工具调用覆盖率 | 53.3%（16 / 30；含 5 条 `restyle` 与 9 条纯事务/空输入用例） |
| 提及学生用例查记忆合规率 | 100.0%（15 / 15；另有 `long-004` 模型主动查记忆） |
| 降级次数 | 0 |

未通过的 `medium-002` 是 `xueqing` 栏目覆盖波动（实际 0 条），与 `richang` 无关。日常工作复盘检查 21 / 21 通过；`richang` 标签 1 / 1；`memory` 标签 5 / 5。

工具模式下 prompt tokens 是同一用例多轮请求的累计值，比较时应以 `npm run eval:ablation` 输出的「累计 prompt tokens」同批次对比为准。

## LLM judge（可选工具）

`--judge` 是按需触发的辅助评分工具（`lib/eval/judge.ts`），默认不启用，已在 2026-12-25 对前 10 条非追问用例实测运行（见上文）。开启后会额外调用一次低思考强度模型（`reasoning_effort: "low"`），按三个维度 0–2 分打分：

- `factuality` 事实一致性：是否编造学生、金额、渠道或结果；
- `completeness` 完整性：核心信息是否归类、空栏目是否硬凑；
- `usability` 可发送性：是否可以直接粘贴到钉钉。

对 `richang`，基于当天真实工作提出的合理改进建议不算幻觉；只有编造当天未发生的客观事实才扣分。judge 结果仅作人工抽检辅助，不替代规则检查。

## 基线与回归

建议每次改 `lib/ai/prompt.ts` 后：

1. 递增 `PROMPT_VERSION`；
2. 跑 `npm run eval:ai -- --runs=3 --out=eval`（或 `npm run eval:ablation -- --runs=3`）；
3. 如需更新基线，把单轮 `eval/report.json` 复制为 `eval/baseline.json`；
4. 下次改动后用 `--baseline=eval/baseline.json` 对比通过率。

`eval/report.md`、`eval/report.json`、`eval/ablation-report.md`、`eval/ablation-report.json` 均已加入 `.gitignore`，基线文件按需提交。

## 已知限制

- 规则检查能发现结构和显式事实问题，不能完全判断文字是否自然；
- 42 条用例均为虚拟样本，和真实数据的分布仍有差距；
- judge 有模型偏差，同一个结果多次打分可能不同；
- 真实使用指标需要持续积累埋点数据。
