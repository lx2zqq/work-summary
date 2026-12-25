# 学管复盘助手

把学管师每天的口语流水账拆成「追问补全 → 结构化成稿」，直接输出可粘贴到钉钉的工作复盘，并覆盖周报汇总 Excel 导出、长期记忆治理、学生续费私密记录与家长沟通话术。

## 线上运行数据

以下来自生产服务器 `npm run stats -- --days=60` 的真实埋点统计（上线约 1 个月，每周一公休不使用，累计 30 个活跃工作天约 5 周周期；`usage_events` 共 462 条事件，不含原文与姓名）：

| 指标 | 真实线上表现 | 说明 |
| --- | --- | --- |
| 活跃天数 | **30 天**（约 5 周） | 上线约 1 个月，每周使用 6 天（周一公休不用） |
| 生成请求与成功率 | **100.0%**（121 成功 / 0 失败） | 共发起 122 次生成请求；**首次输出通过率 99.2%** |
| 延迟 P50 / P95 | **8,190 ms / 11,071 ms** | 思考模式 + 多轮工具调用真实生产延迟 |
| 追问回答率 | **97.7%** | 累计 87 次追问提交 |
| 复制率（按天） | **100.0%** | 当天生成终稿后全部直接复制发钉钉 |
| 平均改动量 | **0.2 条 / 30 字** | 终稿与最终保存稿差值均值，几乎免编辑可用 |
| 工具记忆命中率 | **92.6%**（均 4.68 次调用） | 记忆提取 33 次；平均 tokens：prompt 6,410 / completion 1,443 |
| 记忆注入率（预注入口径） | **10.7%** | 仅降级或关闭工具时预注入；日常以按需工具调用为主 |

## 在线体验与演示

- **公网演示入口**：[https://qiuqiuxin.cn/demo](https://qiuqiuxin.cn/demo)（免登录，工作台、历史、周报、记忆、学生、话术库、设置七个页面均可交互；正式入口 [https://qiuqiuxin.cn](https://qiuqiuxin.cn)）。
- **本地体验**：启动项目后访问 `/demo`，数据来自 `lib/demo-data.ts` 内存样例，刷新后恢复初始状态。

### 核心流程截图（取自 `/demo` 虚构样例）

**1. 工作台追问补全与命中记忆标签**

![工作台追问补全](docs/assets/01-workspace-followup.png)

**2. 结构化钉钉成稿与状态标签**

![结构化成稿](docs/assets/02-structured-draft.png)

**3. 周报汇总与模板 Excel 导出**

![周报汇总与导出](docs/assets/03-weekly-export.png)

## 一个真实例子

取自演示数据（`lib/demo-data.ts`），非真实学生：

- **输入**：「今天林小满的数学作业写完了，错题讲了两道。她妈妈微信问这周的排课，我说周四晚上有空位。」
- **追问**：「林小满妈妈的排课最后确认了吗？」选项：`已确认周四` / `还在等她回复` / `没有`
- **成稿**（模型只返回 `sections`，渲染时自动补栏目符号与序号）：

```text
【学情跟进】
林小满：完成今日数学作业，错题已讲解。

【家校沟通】
林小满妈妈（微信）：沟通本周排课，周四晚有空位，已确认。
```

```mermaid
flowchart TD
  U["文本 / 语音输入"] --> Q["追问阶段<br/>最多 3 轮 × 3 问"]
  Q --> F["成稿阶段（前端后台化 + 服务端落库）"]
  Q -.->|按需| T["只读工具循环<br/>4 轮 / 30s 预算 / 参数缓存"]
  F -.->|按需| T
  T -.->|400/404 不支持 tools| P["降级：全量预注入"]
  T --> V["JSON 提取 + Zod 校验（失败重试一次）"]
  P --> V
  V --> G["草稿保护 + sourceInputSignature 校验"]
  G --> C["钉钉正文 → 自动记忆提取"]
```

## 核心工程亮点

### 1. 两阶段生成与状态一致性

- **追问与成稿解耦**：追问阶段只输出问题（最多 `3 轮 × 3 问`），不生成半成品正文；五个核心栏目为空时自动补带「没有」的确认问题，日常工作复盘支持独立跳过（`AI_SKIP_ANSWER`），追问进度按日期与问题签名持久化到 `sessionStorage`。
- **四态草稿保护**：`ReviewDraft` JSONB 内置 `sourceInputSignature` 与 `isFallback`，零迁移成本区分「待生成 / 临时草稿 / 流水账有更新 / 可发送」；空正文不覆盖原稿，已清空栏目不静默回填（仅未否定且清空时附 1 条提示），`restyle` 改详略条目数不一致时直接抛错保原稿。
- **前端后台化 + 服务端落库 + 刷新对账**：`lib/generation-store.ts`（模块级 + `sessionStorage`）与 `lib/weekly-generation-store.ts`（按 `weekStart` 去重 `Map`）均为前端模块级任务管理，切页不取消请求；服务端 `POST /api/generate` 与 `POST /api/weekly-reports/generate` 不透传 `request.signal` 并直接落库。刷新或切回前台后分别按指纹/轮次/问答（`generationMatchesReview`）与 `generatedAt > startedAt`（`isWeeklyReportGeneratedSince`）自动对账恢复。

### 2. 按需工具循环、自动降级与自动化评测闭环

- **只读工具循环**：`search_students`、`search_memories`、`search_reviews` 默认按需调用（`lib/ai/agent.ts`）：最多 4 次模型调用（前 3 次 `auto`，末轮强制 `none`）、整体 30 秒预算（单次取 25 秒与剩余预算较小值）、同轮参数归一化缓存、异常转 `{"error": "..."}` 不中断生成。
- **自动降级**：第一轮返回 HTTP `400/404` 且错误文本提示不支持 `tools` / `tool_choice` / `tool_calls` / `function calling` 时自动退回全量预注入（`REVIEW_TOOLS_MODE=off` 可强制关闭）。
- **评测体系与双口径指标**：`eval/cases.ts` 共 **42 条用例**（含 12 条 `realistic` 真实分布脱敏用例）；CI 离线校验 `auto`/`off` 双模式 Prompt 组装与模板渲染；另提供 `npm run eval:ai -- --runs=3`（多轮均值与 min–max 波动区间）和 `npm run eval:ablation`（`auto` vs `off` 消融对比）。

2026-12-25 全量评测（`deepseek-flash`，42 条用例，prompt `2026-11-26.2`，历史 30 条基线见 [docs/eval.md](docs/eval.md)）：

**`REVIEW_TOOLS_MODE` 3 轮消融对比**（`npm run eval:ablation -- --runs=3`，42 条 × 3 轮 × 2 模式）：

| 指标 | `auto`（工具循环） | `off`（全量预注入） | 差值（auto - off） |
| --- | --- | --- | --- |
| 通过率均值（min–max） | **96.0%**（92.9%–97.6%） | 96.8%（95.2%–97.6%） | -0.8 pp |
| 平均 / P95 耗时 | **3,730 ms / 6,902 ms** | 5,301 ms / 11,676 ms | **-1,571 ms / -4,774 ms** |
| 3 轮累计 tokens（prompt / completion） | 552,944 / 84,092 | 201,633 / 77,625 | +351,311 / +6,467 |
| 平均工具调用 / 全量覆盖率 | 2.08 次 / **59.5%** | 0.00 次 / 0.0% | +2.08 次 / +59.5 pp |
| **提及学生用例查记忆合规率** | **100.0%（每轮 25/25）** | 不适用（预注入） | — |
| 降级次数（总计） | 0 | 0 | +0 |

> 权衡结论：在 42 条小记忆集上，两者通过率基本持平（`-0.8 pp`，共同失败项集中在 `real-006` 栏目归属边界）；工具模式因多轮回传系统提示词与工具定义，累计 prompt tokens 约为预注入的 2.74 倍，但平均 / P95 延迟更低，且支持按需检索大记忆库与前端溯源「本次命中的记忆」（线上 30 天工具记忆命中率达 **92.6%**）。

**单轮 42 条 + LLM Judge（前 10 条非追问用例）**（`npm run eval:ai -- --judge --judge-limit=10`）：规则通过率 **95.2%（40/42）**，提及学生查记忆合规率 **100.0%（25/25）**，`0` 次降级；LLM judge 10/10 成功返回，**事实一致性 2.00/2、完整性 2.00/2、可发送性 1.90/2**（9/10 满分，仅 `short-003` 因含「可再补充」提示语得 1/2）。

### 3. 长期记忆去重与生命周期治理

- **两层合并去重**：首次复制新正文后按 FNV-1a 签名去重并在后台自动提取记忆（超过 60KB 字节上限自动由 `keepalive` 回退普通 `fetch`）。模型优先按 `id` 更新；漏传 `id` 时按字符二元组 Dice 系数兜底（同分类 `0.42`、跨分类 `0.55`）。
- **0.42 阈值离线标定**：`npm run eval:threshold` 在 48 对虚构脱敏样本（24 正 / 24 负，含共享句式难负例）上实测：`0.42` 处 TP=14、FP=2、FN=10、Precision **87.5%**、Recall **58.3%**、F1 **70.0%**；`0.30` F1 最高（87.0%，FP=2，FN=4），零误合并需 `0.56`（Recall 12.5%）。因兜底层误合并覆盖旧事实代价远大于漏合并，暂保留 `0.42` 并记录完整扫描表与取舍（详见 [docs/architecture.md](docs/architecture.md)）。
- **生命周期治理**：长期（`permanent`）与阶段性（`ephemeral`，默认 7 天有效覆盖自然周节律）分离；到期进入 5 天待归档宽限期（覆盖完整工作日防误归档），不操作则软归档且永不注入 Prompt。通过 `syncMemoryLifecycleIfStale` 按 10 分钟 TTL + 并发 Promise 去重惰性推进，也可配置 `CRON_SECRET` 由 `POST /api/cron/memories-lifecycle` 定时推进。

## 真实反馈驱动的迭代

- **已清空栏目不再静默回填**（`375d742`、`dc14c33`）：**问题** 用户在追问里否定某项业务后，成稿仍把旧草稿条目带回来。**原因** `finalizeDraft` 曾对空栏目用旧草稿静默兜底。**改法** 严禁回填被清空的栏目，仅在未出现否定表达却被清空时追加 1 条核对提示；清空整篇复盘时直接删库避免历史页留空行。
- **周一打开周报默认定位上周**（`9e79841`）：**问题** 周一交上周周报时总要手动点一次「上一周」。**原因** 默认按当天所属自然周初始化，周一刚开局几乎没有本周日报。**改法** `getDefaultWeeklyReportRange` 在 `Asia/Shanghai` 周一默认定位上一周，周二至周日默认本周。
- **私人续费计划严格隔离不进 Prompt**（`36b548f`、`ffd9ece`）：**问题** 学管需要在学生档案记录续费意向与跟进策略，但不能让模型把它当客观事实编进日报或直接照抄给家长。**原因** 此前 `students` 信息可能被统一拼入上下文或工具结果。**改法** `students.renewal_status`、`students.renewal_plan` 与 `note` 在 Prompt、`search_students` 和家长话术路由中全部隔离，仅允许学管主动点选填入可编辑补充要点。
- **移动端微信 WebView 键盘弹起遮挡底部导航**（`00e2324`、`fac59f1`）：**问题** 安卓微信和部分 WebView 输入时底部导航栏顶在软键盘上方遮挡输入框。**原因** 部分 WebView 不遵守 `interactive-widget: resizes-visual`。**改法** `MobileNav` 监听 `focusin`/`focusout`、`pointerdown` 与 `visualViewport` 高度变化，输入聚焦时主动收起底栏，并处理横竖屏基线重置、延迟防抖和路由切换复位。

## 工程踩坑记录

1. **`deepseek-flash` 思考模式下 `reasoning_content` 必须原样回传**：多轮工具调用时若裁剪了 assistant 原始消息里的 `reasoning_content`，下一轮请求直接返回 HTTP 400。`lib/ai/agent.ts` 直接 push 原始 message 对象不做字段裁剪。
2. **话术润色默认思考强度打满 token 上限导致正文为空**：小文本润色任务使用默认思考档位时，推理内容挤占全部输出 token，导致 `content` 为空且耗时超过 25 秒。`lib/ai/phrase.ts`、`lib/ai/parent-script.ts` 与 `lib/eval/judge.ts` 显式设置 `reasoning_effort: "low"`。
3. **`tools` 与 `response_format: json_object` 共存时 prompt 必须显式包含 `json`**：否则兼容接口会拒收请求。系统提示词与用户提示词均保留「只输出 JSON」，使工具轮次与最终解析共用一套 JSON + Zod 校验。
4. **微信内置浏览器不支持 `blob:` 下载的差异化兜底**：全量备份 `/api/export` 在非微信端走 `fetch + Blob` 读取 `X-Export-Truncated` 截断头并弹警告，微信端（`/MicroMessenger/i`）降级原生 HTTP 下载；周报导出无截断头需求，统一走 `Content-Disposition` 原生下载（live 隐藏 `<a>` GET，demo 隐藏 `<form>` POST）。

## 其他功能、技术栈与部署

- **周报 Excel 模板导出**：支持自定义 14 天内汇总区间、程序统计年级人数覆盖模型结果，通过 `exceljs` 填充 `templates/weekly-report-template.xlsx`（保留宋体、边框与合并单元格）。
- **家长沟通话术与独立话术库**：学生详情抽屉内置按场景/语气生成微信话术（`lib/parent-script-cache.ts` 模块级缓存）；`/phrases` 独立页面管理 49 条内置话术停用与最多 50 条自定义话术润色。
- **语音、PWA 与切页体验**：支持 Web Speech API 与录音上传（SiliconFlow SenseVoiceSmall，不落库）；PWA 支持添加到主屏幕；配置 `staleTimes` 与 300ms 防抖失效总线（`lib/router-cache.ts`），学生详情抽屉按需请求 `GET /api/students/[id]`。

| 层 | 选型 |
| --- | --- |
| 前端 | Next.js 16 App Router、React 19、TypeScript、Tailwind CSS 4 |
| 后端与 AI | Route Handlers、Zod、OpenAI SDK（DeepSeek `deepseek-flash`） |
| 数据 | Drizzle ORM；本地 PGlite，生产本机自建 PostgreSQL 17（可切云托管） |
| 导出与语音 | `exceljs` 模板填充；Web Speech API + SiliconFlow SenseVoiceSmall |
| 测试与部署 | Vitest（54 个测试文件 / 616 条用例）；腾讯云轻量服务器 + systemd + `Caddy` + GitHub Actions CI/CD |

**部署权衡**：生产环境从云托管 PostgreSQL 迁至服务器本机自建 PostgreSQL 17（`127.0.0.1:5432` 直连），在单机小规模场景下以可控的运维成本换取更低月费与同机回环低延迟。`main` 分支通过 GitHub Actions CI（`lint` → `typecheck` → 单测 → 离线 `eval` → `build`）后由 SSH 执行 `scripts/deploy.sh` 自动迁移、构建并重启 systemd 服务；`Caddy` 统一负责 HTTPS 与反向代理。

### 快速开始（Windows PowerShell）

```powershell
npm install
Copy-Item .env.example .env.local  # 至少填 APP_PASSWORD、AUTH_SECRET；按需填 REVIEW_DEEPSEEK_API_KEY
npm run db:migrate
npm run dev
```

本地默认使用 PGlite（`.data/pglite`），无需安装数据库；未配置 `REVIEW_DEEPSEEK_API_KEY` 时按原文生成兜底草稿。打开 `http://localhost:3000` 登录，或直接访问 `/demo`。

<details>
<summary>目录结构</summary>

```text
app/              页面与 Route Handlers（含 7 个 /demo 页面）
components/       工作台、历史、周报、学生、记忆、话术库、设置与基础 UI
hooks/            页面状态保持、缓存同步与交互 Hook
lib/ai/           DeepSeek 调用、Prompt、工具循环、记忆抽取、周报聚合、家长话术
lib/db/           Drizzle schema、连接池与聚合查询
lib/eval/         评测规则检查、双口径指标聚合与 judge
eval/             42 条评测用例与历史基线
drizzle/          数据库迁移 SQL（最新 0007_student_renewal.sql）
scripts/          迁移、离线/多轮/消融/阈值标定评测、统计、部署脚本
templates/        周报 Excel 模板
tests/            Vitest 单元测试（54 个文件 / 616 条用例）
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
| `DISABLE_HSTS` | 否 | 仅由反代统一加 HSTS 或无 HTTPS 调试时设为 `1` |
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
| `npm run eval:threshold` | 记忆去重 Dice 阈值标定（48 对虚构样本，零 API 成本） |
| `npm run eval:ai` | 真实模型评测（支持 `--runs=N`、`--tools-mode=auto\|off`、`--judge`） |
| `npm run eval:ablation` | `REVIEW_TOOLS_MODE=auto` vs `off` 多轮消融对比（默认 3 轮） |
| `npm run stats` | 读取 `usage_events` 输出使用统计 |
| `npm run memories:classify` | 存量记忆生命周期分类，默认 dry-run，加 `--apply` 才写库 |
| `npm run db:generate` | 根据 schema 生成迁移 SQL |
| `npm run db:migrate` | 应用迁移 |
| `npm run db:push` | 推送 schema 到数据库（生产不要用） |

</details>

## 隐私与安全

- 学生姓名与家长沟通内容会发送给 DeepSeek API，当前版本不做 PII 占位符脱敏；学生档案中的私人备注、`renewal_status`、`renewal_plan` 严格隔离，绝不自动进入 AI Prompt 或工具结果。
- 语音优先使用浏览器 Web Speech；录音转写转发至 SiliconFlow，音频不写库。
- 所有模型 Key 仅在服务端读取，不进入浏览器 bundle；登录 Cookie 为 `HttpOnly` + `SameSite=Lax`，生产环境自动加 `Secure`。
- 埋点仅保存事件名、数量、枚举与耗时，不记录原文、学生姓名或问题内容。
- **仓库中的演示与评测姓名均为虚构**；`样例（按时间升序）.md` 已写入 `.gitignore` 且未提交进 Git 历史（仅作为本地参考，注意定期清理或移出项目目录）。

## 延伸文档

- [架构说明](docs/architecture.md)：状态机、前端后台任务、工具循环、导出分工、阈值标定表与工程常量依据
- [评测说明](docs/eval.md)：42 条数据集、双口径指标定义、消融与多轮运行指南
- [部署指南](docs/deploy.md)：PostgreSQL 17 + 腾讯云轻量服务器 + `Caddy` + GitHub Actions
- [常见问题](docs/faq.md)：配置、部署与使用

## License

[MIT](LICENSE)
