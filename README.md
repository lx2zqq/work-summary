# 学管复盘助手

把学管师每天零散的口语流水账拆成「追问补齐 → 结构化成稿」两步，直接输出可粘贴到钉钉的工作复盘；同时支持周报 Excel 导出、长期记忆、学生续费跟进和家长沟通话术。

## 线上运行数据

以下来自生产服务器 `npm run stats -- --days=60` 的埋点统计（上线约 1 个月，每周一休假不用，共 30 个活跃日、462 条事件）：

| 指标 | 数值 | 说明 |
| --- | --- | --- |
| 活跃天数 | 30 天 | 上线约 1 个月，每周使用 6 天（周一不用） |
| 生成请求 / 成功率 | 122 次 / 100.0% | 121 成功 / 0 失败（成功率分母为终态 `成功 + 失败`，另 1 次未落终态事件/中途中断），首次输出通过率 99.2% |
| 延迟 P50 / P95 | 8,190 ms / 11,071 ms | 思考模式 + 工具调用下的实际耗时 |
| 追问回答率 | 97.7% | 累计 87 次追问提交 |
| 复制率（按天） | 100.0% | 生成终稿的日期当天均有复制 |
| 平均改动量 | 0.2 条 / 30 字 | 终稿与保存稿的差值均值 |
| 工具记忆命中率 | 92.6% | 平均工具调用 4.68 次，记忆提取 33 次 |
| 平均 tokens | prompt 6,410 / completion 1,443 | 多轮工具调用累加 |
| 记忆注入率 | 10.7% | 降级或关闭工具时才预注入 |

## 在线演示

- **公网体验**：[https://qiuqiuxin.cn/demo](https://qiuqiuxin.cn/demo)（免登录，7 个页面都可操作；正式入口 [https://qiuqiuxin.cn](https://qiuqiuxin.cn)）。
- **本地运行**：启动后访问 `/demo`，数据来自 `lib/demo-data.ts`，刷新后恢复初始状态。

### 界面预览

**1. 追问补全**

![追问补全](docs/assets/01-workspace-followup.png)

**2. 结构化成稿**

![结构化成稿](docs/assets/02-structured-draft.png)

**3. 周报与 Excel 导出**

![周报与 Excel 导出](docs/assets/03-weekly-export.png)

## 一个真实例子

取自 `lib/demo-data.ts` 演示数据：

- **输入**：「今天林小满的数学作业写完了，错题讲了两道。她妈妈微信问这周的排课，我说周四晚上有空位。」
- **追问**：「林小满妈妈的排课最后确认了吗？」选项：`已确认周四` / `还在等她回复` / `没有`
- **成稿**（模型只返回 `sections`，渲染时自动补栏目符号和序号）：

```text
【学情跟进】
林小满：完成今日数学作业，错题已讲解。

【家校沟通】
林小满妈妈（微信）：沟通本周排课，周四晚有空位，已确认。
```

```mermaid
flowchart TD
  U["文本 / 语音输入"] --> Q["追问阶段<br/>最多 3 轮 × 3 问"]
  Q --> F["成稿阶段（后台请求 + 服务端落库）"]
  Q -.->|按需| T["只读工具循环<br/>4 轮 / 30s 预算 / 参数缓存"]
  F -.->|按需| T
  T -.->|400/404 不支持 tools| P["降级：全量预注入"]
  T --> V["JSON 提取 + Zod 校验（失败重试一次）"]
  P --> V
  V --> G["草稿保护 + sourceInputSignature 校验"]
  G --> C["钉钉正文 → 自动记忆提取"]
```

## 核心设计

### 1. 两阶段生成与状态一致

- 追问阶段只输出问题（最多 `3 轮 × 3 问`），不生成正文。五个核心栏目为空时自动补一个带「没有」选项的确认问题，日常工作复盘支持单独跳过（`AI_SKIP_ANSWER`），追问进度按日期和问题签名存到 `sessionStorage`。
- `ReviewDraft` 里存了 `sourceInputSignature` 和 `isFallback`，直接区分「待生成 / 临时草稿 / 流水账有更新 / 可发送」几种预览状态。空正文不覆盖原稿，已清空栏目不静默回填（未否定却清空时只补 1 条提示），改详略条目数对不上时直接抛错保留原稿。
- `lib/generation-store.ts`（模块级 + `sessionStorage`）和 `lib/weekly-generation-store.ts`（按 `weekStart` 去重的内存 `Map`）都在前端管理后台任务，切页不中断请求；服务端 `POST /api/generate` 和 `POST /api/weekly-reports/generate` 不透传 `request.signal`，完成后直接写库。刷新或回前台时分别用 `generationMatchesReview` 和 `isWeeklyReportGeneratedSince` 和服务端对账恢复。

### 2. 工具循环、降级与评测

- 学生名单、长期记忆、历史复盘默认不塞进 prompt，由模型按需调用 `search_students`、`search_memories`、`search_reviews`（`lib/ai/agent.ts`）：最多 4 次模型调用（前 3 次 `auto`，末轮强制 `none`）、总预算 30 秒（单次取 25 秒与剩余时间的较小值）、同轮相同参数复用缓存，工具异常转成 `{"error": "..."}` 返回给模型，不中断整次生成。
- 第一轮返回 HTTP `400/404` 且报错提到 `tools` / `tool_choice` / `tool_calls` / `function calling` 时自动退回全量预注入（`REVIEW_TOOLS_MODE=off` 可强制关闭）。
- `eval/cases.ts` 有 42 条用例（含 12 条口语流水账用例 `realistic`）。CI 离线校验 `auto`/`off` 双模式 prompt 组装与模板渲染；在线支持 `npm run eval:ai -- --runs=3` 多轮汇总和 `npm run eval:ablation` 消融对比。

2026-12-25 全量评测（`deepseek-flash`，42 条用例，prompt `2026-11-26.2`，旧版 30 条基线见 [docs/eval.md](docs/eval.md)）：

| 指标 | `auto`（工具循环） | `off`（全量预注入） | 差值（auto - off） |
| --- | --- | --- | --- |
| 通过率均值（min–max） | 96.0%（92.9%–97.6%） | 96.8%（95.2%–97.6%） | -0.8 pp |
| 平均 / P95 耗时 | 3,730 ms / 6,902 ms | 5,301 ms / 11,676 ms | -1,571 ms / -4,774 ms |
| 3 轮累计 tokens（prompt / completion） | 552,944 / 84,092 | 201,633 / 77,625 | +351,311 / +6,467 |
| 平均工具调用 / 全量覆盖率 | 2.08 次 / 59.5% | 0.00 次 / 0.0% | +2.08 次 / +59.5 pp |
| 提及学生用例查记忆合规率 | 100.0%（每轮 25/25） | 不适用（预注入） | — |
| 降级次数（总计） | 0 | 0 | +0 |

在 42 条小记忆集上，两种模式通过率差不多（共同失败项主要在 `real-006`，系原用例「群里」未点明「家长群」导致，评测后已消除歧义）；工具模式因为多轮回传系统提示词和工具定义，累计 prompt tokens 是预注入的约 2.74 倍，但平均和 P95 延迟更低，后续记忆库变大时也能按需查询并在前端展示本次用到了哪些记忆（线上 30 天工具记忆命中率 92.6%）。

同期单轮 42 条 + LLM judge（前 10 条非追问用例）：规则通过率 95.2%（40/42），查记忆合规率 100.0%（25/25），0 次降级；judge 10/10 正常返回，事实一致性 2.00/2、完整性 2.00/2、可发送性 1.90/2（仅 `short-003` 因含「可再补充」得 1/2）。

### 3. 长期记忆去重与过期回收

- 首次复制新正文后按 FNV-1a 签名去重，在后台自动提取记忆（超过 60KB 时从 `keepalive` 回退到普通 `fetch`）。模型优先按 `id` 更新旧记录；没传 `id` 时用字符二元组 Dice 相似度兜底合并（同分类 `0.42`、跨分类 `0.55`）。
- 跑了 `npm run eval:threshold` 在 60 对标注样本（30 正 / 30 负）上扫描 `0.30–0.60`：`0.42` 处 TP=17、FP=2、FN=13，Precision 89.5%、Recall 56.7%、F1 69.4%；`0.30` 的 F1 最高（79.4%），但 FP 升至 8（Precision 降至 75.8%）；`0.44` 可进一步把 FP 压到 1（Recall 53.3%），零误合并要提到 `0.56`（Recall 16.7%）。因为 Dice 只是兜底，误合并会直接覆盖旧事实，保留 `0.42` 既拦住了 `0.32–0.41` 的共享句式难负例，又没有把 Recall 压得过低（完整表格见 [docs/architecture.md](docs/architecture.md)）。
- 记忆分长期（`permanent`）和阶段性（`ephemeral`，默认 7 天有效）。到期后进入 5 天待归档宽限期，顶部会提醒保留或归档；不操作就自动软归档，不再进入 prompt。推进通过 `syncMemoryLifecycleIfStale` 按 10 分钟节流 + 并发 Promise 去重惰性执行，也可配 `CRON_SECRET` 用 `POST /api/cron/memories-lifecycle` 定时跑。

## 真实反馈驱动的迭代

- **已清空栏目不再回填**（`375d742`、`dc14c33`）：用户在追问里否定某项内容后，成稿还是把旧草稿带了回来。查下来是 `finalizeDraft` 对空栏目做了旧稿回填。改成不再回填，只有未否定却被清空时才补一条提示；整篇清空直接删库，避免历史页留空行。
- **周一打开周报默认定位上一周**（`9e79841`）：原来默认按当天所在自然周定位，周一要交上周周报时每次都要点一次「上一周」。改成在 `Asia/Shanghai` 周一默认显示上一周，周二到周日显示本周。
- **续费计划不进 AI 上下文**（`36b548f`、`ffd9ece`）：学管想在学生档案里记自己的续费意向和打算，但不能让模型把它编进日报或直接写进家长话术。于是把 `note`、`renewal_status`、`renewal_plan` 从 Prompt、`search_students` 和家长话术接口里全隔开，只支持手动点选填进补充要点。
- **微信 WebView 键盘顶起底栏**（`00e2324`、`fac59f1`）：安卓微信和部分 WebView 不遵守 `interactive-widget: resizes-visual`，打字时底部导航会挡住输入框。后来在 `MobileNav` 里监听 `focusin`/`focusout`、`pointerdown` 和 `visualViewport` 变化，聚焦时收起底栏，并补了横竖屏基线重置和路由切换复位。

## 踩坑记录

1. **`deepseek-flash` 思考模式必须回传 `reasoning_content`**：多轮工具调用时，如果裁掉了 assistant 原始消息里的 `reasoning_content`，下一轮直接 400。`lib/ai/agent.ts` 里直接 push 原始 message 对象。
2. **话术润色默认思考强度会把 token 吃光**：小文本润色不开低思考档位时，推理把输出 token 占满导致正文为空，还经常超过 25 秒。`lib/ai/phrase.ts`、`lib/ai/parent-script.ts`、`lib/eval/judge.ts` 都加上了 `reasoning_effort: "low"`。
3. **`tools` 和 `response_format: json_object` 一起用时 prompt 必须带 `json`**：否则兼容接口会报错。system 和 user prompt 都保留了「只输出 JSON」，工具模式和降级模式共用同一套解析与校验。
4. **微信浏览器对 `blob:` 下载支持差**：全量备份 `/api/export` 在非微信端用 `fetch + Blob` 读取 `X-Export-Truncated` 截断头，微信端（`/MicroMessenger/i`）降级原生下载；周报导出不需要读截断头，统一走 `Content-Disposition` 原生下载（live 用隐藏 `<a>` GET，demo 用隐藏 `<form>` POST）。

## 其他功能、技术栈与部署

- **周报 Excel 导出**：支持自定义 14 天以内的汇总区间，在读年级人数由程序统计并覆盖模型结果，用 `exceljs` 填进 `templates/weekly-report-template.xlsx`，保留宋体、边框和合并单元格。
- **家长话术与独立话术库**：学生抽屉支持按场景和语气生成微信话术（`lib/parent-script-cache.ts` 做模块级缓存）；`/phrases` 页面统一管理 49 条内置话术停用和最多 50 条自定义话术润色。
- **语音、PWA 与切页**：优先 Web Speech API，不支持的环境录音上传转发 SiliconFlow SenseVoiceSmall 转写（不写库）；支持 PWA 添加到主屏幕；配了 `staleTimes` 和 300ms 防抖刷新总线（`lib/router-cache.ts`），学生详情抽屉按需请求 `GET /api/students/[id]`。

| 层 | 选型 |
| --- | --- |
| 前端 | Next.js 16 App Router、React 19、TypeScript、Tailwind CSS 4 |
| 后端与 AI | Route Handlers、Zod、OpenAI SDK（DeepSeek `deepseek-flash`） |
| 数据 | Drizzle ORM；本地 PGlite，生产本机 PostgreSQL 17（也可接云托管） |
| 导出与语音 | `exceljs` 模板填充；Web Speech API + SiliconFlow SenseVoiceSmall |
| 测试与部署 | Vitest（54 个测试文件 / 619 条用例）；腾讯云轻量服务器 + systemd + Caddy + GitHub Actions |

生产环境把数据库从云托管迁到了服务器本机 PostgreSQL 17（`127.0.0.1:5432` 直连），省了云库费用，查询也没有跨网延迟。`main` 分支通过 GitHub Actions CI（`lint` → `typecheck` → 单测 → 离线 `eval` → `build`）后，通过 SSH 跑 `scripts/deploy.sh` 自动迁移、构建并重启 systemd 服务；Caddy 负责 HTTPS 和反向代理。

### 快速开始（Windows PowerShell）

```powershell
npm install
Copy-Item .env.example .env.local  # 至少填 APP_PASSWORD、AUTH_SECRET；按需填 REVIEW_DEEPSEEK_API_KEY
npm run db:migrate
npm run dev
```

本地默认使用 PGlite（`.data/pglite`），不用装数据库；不填 `REVIEW_DEEPSEEK_API_KEY` 也能启动，会按原文生成兜底草稿。打开 `http://localhost:3000` 登录，或直接访问 `/demo`。

<details>
<summary>目录结构</summary>

```text
app/              页面与 Route Handlers（含 7 个 /demo 页面）
components/       工作台、历史、周报、学生、记忆、话术库、设置与基础 UI
hooks/            页面状态保持、缓存同步与交互 Hook
lib/ai/           DeepSeek 调用、Prompt、工具循环、记忆抽取、周报聚合、家长话术
lib/db/           Drizzle schema、连接池与聚合查询
lib/eval/         规则检查、指标聚合与 judge
eval/             42 条评测用例与历史基线
drizzle/          数据库迁移 SQL
scripts/          迁移、评测、统计、部署脚本
templates/        周报 Excel 模板
tests/            Vitest 单元测试（54 个文件 / 619 条用例）
docs/             架构、评测、部署、FAQ
```

</details>

<details>
<summary>环境变量</summary>

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `REVIEW_DEEPSEEK_API_KEY` | 否（不填走兜底草稿） | DeepSeek Key，只在服务端读取 |
| `REVIEW_DEEPSEEK_MODEL` | 否 | 默认 `deepseek-flash` |
| `REVIEW_DEEPSEEK_BASE_URL` | 否 | 默认 `https://api.deepseek.com` |
| `REVIEW_TOOLS_MODE` | 否 | `auto`（默认，按需工具 + 降级）或 `off`（强制全量预注入） |
| `REVIEW_ASR_API_KEY` | 否 | SiliconFlow Key，用于录音转写 |
| `REVIEW_ASR_BASE_URL` | 否 | 默认 `https://api.siliconflow.cn/v1` |
| `REVIEW_ASR_MODEL` | 否 | 默认 `FunAudioLLM/SenseVoiceSmall` |
| `APP_PASSWORD` | 是 | 访问密码 |
| `AUTH_SECRET` | 是 | Cookie 签名密钥，至少 32 字节 |
| `DATABASE_URL` | 生产必填 | PostgreSQL 连接串；本地留空使用 PGlite |
| `DB_POOL_MAX` | 否 | `postgres.js` 连接池上限，1–20，默认 `5` |
| `DB_PREPARE` | 否 | 默认开启 Prepared Statements；接 PgBouncer 事务池时设为 `false` |
| `PGLITE_DATA_DIR` | 否 | 本地 PGlite 目录，默认 `.data/pglite` |
| `DISABLE_HSTS` | 否 | 反代统一加 HSTS 或无 HTTPS 调试时设为 `1` |
| `CRON_SECRET` | 否 | 可选，定时推进记忆生命周期的接口密钥；不配置时返回 503 |

</details>

<details>
<summary>全部命令</summary>

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发服务器 |
| `npm run build` | 生产构建 |
| `npm run typecheck` | TypeScript 检查 |
| `npm run lint` | ESLint 检查 |
| `npm test` | Vitest 单元测试 |
| `npm run eval` | 离线评测（42 条用例 + 双模式 Prompt + 模板） |
| `npm run eval:threshold` | 离线扫描记忆去重 Dice 阈值（不调用模型） |
| `npm run eval:ai` | 真实模型评测（支持 `--runs=N`、`--tools-mode=auto\|off`、`--judge`） |
| `npm run eval:ablation` | `REVIEW_TOOLS_MODE=auto` vs `off` 多轮消融对比（默认 3 轮） |
| `npm run stats` | 读取 `usage_events` 输出使用统计 |
| `npm run memories:classify` | 存量记忆生命周期分类，默认 dry-run，加 `--apply` 才写库 |
| `npm run db:generate` | 根据 schema 生成迁移 SQL |
| `npm run db:migrate` | 应用迁移 |
| `npm run db:push` | 推送 schema 到数据库（生产不要用） |

</details>

## 隐私与安全

- 学生姓名与家长沟通内容会发送给 DeepSeek API，当前不做脱敏；学生档案里的备注、`renewal_status` 和 `renewal_plan` 不会自动进入 AI Prompt 或工具结果。
- 语音优先使用浏览器 Web Speech；录音转写会转发给 SiliconFlow，音频不写库。
- 模型 Key 只在服务端读取，不会进入浏览器 bundle；登录 Cookie 为 `HttpOnly` + `SameSite=Lax`，生产环境自动加 `Secure`。
- 埋点只保存事件名、数量、枚举和耗时，不记录原文、学生姓名或问题内容。
- 仓库里的演示和评测数据均为虚拟内容，真实数据只在私有环境保存。

## 延伸文档

- [架构说明](docs/architecture.md)：状态机、工具循环、记忆与周报设计、阈值扫描结果
- [评测说明](docs/eval.md)：42 条用例、指标定义、消融对比与历史基线
- [部署指南](docs/deploy.md)：PostgreSQL 17 + 腾讯云轻量服务器 + Caddy + GitHub Actions
- [常见问题](docs/faq.md)：配置、部署与使用

## License

[MIT](LICENSE)
