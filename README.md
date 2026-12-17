# 学管复盘助手

学管师每天要交固定格式的工作复盘，原始输入通常是「林小满作业写完了，错题讲了两道，跟她妈妈说了下」这类口语流水账，缺主语、缺结果、缺渠道。这个项目把「补全」和「成文」拆成两步：先追问补齐信息，再生成可以直接粘贴到钉钉的结构化正文；同时覆盖周报汇总导出、长期记忆治理、学生续费跟进与家长沟通话术。

> **演示**：启动项目后访问 `/demo` — 免登录，工作台、历史、周报、记忆、学生、话术库、设置七个页面均可操作。数据来自 `lib/demo-data.ts`，刷新后恢复初始状态。

## 一个真实例子

以下取自演示数据（`lib/demo-data.ts`），不是真实学生。

**输入**

> 今天林小满的数学作业写完了，错题讲了两道。她妈妈微信问这周的排课，我说周四晚上有空位。

**追问**

> 林小满妈妈的排课最后确认了吗？ 选项：`已确认周四` / `还在等她回复` / `没有`

**成稿**（模型只返回 `sections`，渲染时自动补栏目符号和序号）

```text
【学情跟进】
林小满：完成今日数学作业，错题已讲解。

【家校沟通】
林小满妈妈（微信）：沟通本周排课，周四晚有空位，已确认。
```

## 工作流程

```mermaid
flowchart TD
  U["文本 / 语音输入"] --> Q["追问阶段<br/>最多 3 轮 × 3 问"]
  Q --> F["成稿阶段（后台化落库）"]
  Q -.->|每轮按需| T["只读工具循环<br/>最多 4 次调用 / 30 秒预算<br/>末轮 tool_choice: none"]
  F -.->|按需| T
  T -.->|不支持 tools| P["降级：全量预注入"]
  T --> V["JSON 提取 + Zod 校验"]
  P --> V
  V -.->|格式错误| R["回传纠错，重试一次"]
  R --> V
  V --> G["草稿保护与输入签名校验"]
  G --> C["钉钉正文"]
  C --> M["长期记忆抽取与合并"]
```

草稿保护包括：空正文不覆盖当前草稿、已清空栏目不静默回填（防止否定后的旧事实复活）、改详略条目数不一致时保留原稿、清空已保存空复盘时自动删库避免历史页残留空行。

## 核心工程设计

### 两阶段生成与状态一致性

追问阶段只输出问题，不写正文：最多 3 轮、每轮 3 个问题；追问草稿按日期与问题签名持久化到 `sessionStorage`，切页或刷新不丢进度。五个核心栏目（学情跟进、家校沟通、业绩跟踪、日常工作复盘、小橙Ai推进）为空时，本轮问题数没满就必须生成一个带「没有」选项的确认问题；用户确认后保持空数组。成稿阶段才合并流水账与问答，生成任务后台化运行并在服务端落库（`lib/generation-store.ts`），切页不中断。`richang` 恰好 1 条、不少于 25 字、推荐 30-70 字，另外 3 条中性化通用话术只在渲染时追加，不写进 `sections`（支持在独立 `/phrases` 话术库页面停用或自定义）。

`ReviewDraft` JSONB 内置 `sourceInputSignature` 与 `isFallback` 字段（零迁移成本），精确区分「待生成 / 临时草稿 / 流水账有更新 / 可发送」四种预览状态。改详略是独立模式，以当前草稿为唯一底稿，条目数必须一致。

### 工具循环

学生名单、长期记忆、历史复盘默认不进 prompt，由模型按需调用 `search_students`、`search_memories`、`search_reviews`；生成完成后可在工作台侧边抽屉查看本次实际命中的历史记忆。循环最多 4 次模型调用：前 3 次允许 `tool_choice: auto`，最后一次强制 `none` 收尾；整体 30 秒预算，单次取 25 秒与剩余预算的较小值。相同参数的查询在一次生成内复用缓存，工具异常转成 `{"error": "..."}` 返回给模型，不打断整次生成。

模型不支持 tools（400/404 且提到 tools）时自动降级为全量预注入，`REVIEW_TOOLS_MODE=off` 可强制关闭。`deepseek-flash` 是思考模式，assistant 消息里的 `reasoning_content` 必须原样回传，否则下一轮直接 400。

### 结构化输出与草稿保护

模型输出先截取 JSON，再过 Zod。格式错误时把错误信息回传给模型，temperature 降到 0.1，只重试一次。最终稿空正文不覆盖当前草稿；不再对已清空的栏目做静默回填（防止用户否定或撤回的事实复活），无解释清空时最多附 1 条提示；改详略条目数不一致直接抛错保留原稿。没有配置 Key 或模型持续失败时，按标点拆分原文生成兜底草稿（每栏上限 30 条），接口不会 500。

### 长期记忆与生命周期

第一次复制一份新正文时，会在复制成功后自动在后台提取记忆（基于 FNV-1a 内容签名去重，页面卸载前使用 `keepalive` 兜底）；同一份正文重复复制不会重复请求，正文修改或重新生成后会再次触发。未点复制时，仍可用预览区的「提取记忆」按钮手动触发。提取结果支持跨路由同步展示，模型返回 `id` 和新的 `content`；同一件事即使措辞变化，也必须返回旧 `id` 更新，避免「已报名」和「已交费」并存。模型没按 `id` 返回时，用字符二元组 Dice 相似度（同学生、同分类，阈值 0.42）合并。

提取时同时区分生命周期：学生特点、家长长期偏好、固定工作规范记为长期；本周待办、某次补课或临时安排记为阶段性，默认 7 天有效。阶段性记忆到期后进入 5 天待归档宽限期，复盘页顶部会提示，可保留为长期或立即归档；不操作则自动软归档，不再进入生成和追问上下文，记忆页可随时恢复。全局 `enableMemory` 开关统一控制复盘、周报与家长话术是否注入记忆。

没有引入向量库：记忆量在几百条以内，字符二元组相似度足够覆盖措辞变化。工具模式下按需查询；降级模式按「通用记忆 + 今天提到的学生」预注入，最多 40 条。

### 学生档案、家长话术与跟进提醒

- **私人续费计划隔离**：学生档案支持维护 `renewal_status` 与 `renewal_plan`，作为学管师私人工作记录严格隔离，**绝不自动注入任何 AI Prompt**。
- **AI 家长沟通话术**：学生详情抽屉内置 `ParentScriptPanel`，按场景结合学生信息与活跃记忆（受 `enableMemory` 开关约束）生成沟通话术，配合模块级缓存（修改/删除/切换记忆开关/登出自动失效）减少重复调用。
- **近期跟进提醒与独立话术库**：复盘首页新增近期跟进提醒卡片；通用话术拆分为独立 `/phrases` 页面，支持停用或编辑内置话术。
- **可校验全量备份**：`/api/export` 完整导出复盘、学生、记忆、设置与周报（含 `version`、`counts`、`truncated` 标记与 `X-Export-Truncated` 响应头），前端通过 `fetch` + `Blob` 下载并兼容微信端。

### 周报

每周把 7 天（或自定义 14 天以内）的日报汇总成一份可以直接提交的周报，保存在 `weekly_reports` 表，`week_start` 唯一，支持自动保存、手工编辑和导出。

周次统一按 `Asia/Shanghai` 计算，周一到周日。**周一打开时默认定位上一周**，避免把还没过完的本周当成完整周；周二到周日默认本周。顶部可以切上一周 / 本周 / 下一周，也可以任选一天自动归一到所在自然周。右侧可以展开「自定义汇总日期范围」，用于周五收口或跨到周一补录，区间最长 14 天。

生成时先读取区间内日报（自动剥离日报固定模板话术避免噪音），再并发读取当前活跃的长期记忆（遵循 `enableMemory` 开关）和在读学员，先由程序统计各年级人数，再让模型只做归纳：严禁编造未出现的学生、数量或业务事件，日报没提到的请假/预警/停课/结课/扩科/新签/续费统一填「无」，没有求助填「暂无」，年级人数始终以程序统计为准。模型结果先做宽松 JSON 截取，再过 Zod 校验，首次失败静默重试一次。

导出走 `templates/weekly-report-template.xlsx`，用 `exceljs` 填充模板，保留宋体、边框和合并单元格；`/weekly` 是正式工作台，`/demo/weekly` 用内存样例演示同样的切周、模拟生成、编辑、复制和真实 `.xlsx` 导出。接口细节与单元格映射见 [docs/architecture.md](docs/architecture.md)。

### 性能与交互优化

- **数据库与查询优化**：生产环境采用服务器本机自建 PostgreSQL（`127.0.0.1` 直连），配置 `postgres.js` 连接池（`max` 默认 5、Prepared Statements 开启）与只读查询并发化；记忆生命周期同步采用进程内节流（10 分钟 TTL + 并发 Promise 去重）。
- **无感切页与按需加载**：配置 Next.js `staleTimes` 动态路由缓存，搭配全局 300ms 防抖缓存失效总线（`lib/router-cache.ts`）仅在真实写操作后精准刷新；学生页首屏改为服务端聚合卡片统计，详情抽屉按需请求 `GET /api/students/[id]`，切页自动保留筛选条件与滚动位置。

### 语音与移动端

支持 Web Speech API 的浏览器直接用浏览器识别；不支持的环境（安卓微信等）自动切到录音上传，服务端转发 SiliconFlow SenseVoiceSmall 转写，音频不写库。PWA manifest 支持添加到主屏幕。

## 自动化评测

`eval/cases.ts` 有 30 条用例，覆盖短、中、长流水账，空输入，否定回答，多学生，记忆冲突和改详略。

```bash
npm run eval      # 离线：数据集自检、Prompt 组装、模板渲染，不调用模型
npm run eval:ai   # 在线：真实模型生成 + 规则检查，可选 LLM judge
```

| 维度 | 检查内容 | 离线 | 在线 |
| --- | --- | --- | --- |
| 数据集 | 必含事实能在输入里找到，禁止学生不在输入里 | 是 | — |
| Prompt 与模板 | 模式说明、栏目、话术渲染、去重 | 是 | — |
| 结构 | 栏目为数组、无空条目、问题 ≤ 3、notes ≤ 3 | — | 是 |
| 日常工作复盘 | 恰好 1 条，不少于 25 字 | — | 是 |
| 事实 | 必含事实、禁止内容、名单外学生 | — | 是 |
| 栏目覆盖 | 每栏最小/最大条目数 | — | 是 |
| 追问 | 数量、选项、关键词、不泄露内部概念 | — | 是 |
| 工具 | 指定工具必须调用；提到学生必须查记忆 | — | 是 |
| 改详略 | 条目数不变，详细版更长 | — | 是 |
| LLM judge | 事实一致性、完整性、可发送性，各 0-2 分 | — | 可选 |

2026-11-26 全量（`deepseek-flash`，prompt `2026-11-26.2`，无 judge）：29 / 30 通过，平均 4,429 ms，P95 8,426 ms，平均 prompt tokens 4,047，completion tokens 529，平均工具调用 1.57 次，53.3% 的用例发生工具调用，0 次降级。未通过的 medium-002 属 xueqing 栏目覆盖波动（实际 0 条），与 richang 无关；日常工作复盘检查 21 / 21 通过，richang 标签 1 / 1，memory 标签 5 / 5 通过。指标定义见 [docs/eval.md](docs/eval.md)。

## 技术栈与快速开始

| 层 | 选型 |
| --- | --- |
| 前端 | Next.js 16 App Router、React 19、TypeScript、Tailwind CSS 4 |
| 后端 | Route Handlers、Zod、OpenAI SDK |
| 数据 | Drizzle ORM；本地 PGlite，生产本机自建 PostgreSQL 17（支持云托管） |
| 模型 | DeepSeek OpenAI 兼容接口，默认 `deepseek-flash` |
| 导出 | `exceljs` 填充 Excel 模板，保留宋体、边框和合并单元格 |
| 语音 | Web Speech API + SiliconFlow SenseVoiceSmall |
| 测试与部署 | Vitest（47 个测试文件 / 587 条用例）、Playwright 验证脚本；腾讯云轻量服务器 + Caddy + GitHub Actions CI/CD |

```bash
npm install
cp .env.example .env.local   # 至少填 APP_PASSWORD、AUTH_SECRET；按需填 REVIEW_DEEPSEEK_API_KEY
npm run db:migrate
npm run dev
```

本地默认 PGlite，不需要安装数据库。没配 `REVIEW_DEEPSEEK_API_KEY` 也能启动，会按原文拆分生成兜底草稿。打开 `http://localhost:3000`，输入 `APP_PASSWORD` 登录。

## 部署

生产环境部署在腾讯云轻量服务器：Node.js 常驻 + systemd，Caddy/Nginx 反向代理，本机自建 PostgreSQL 17（`127.0.0.1:5432` 直连）。

`main` 分支每次推送都会先执行 GitHub Actions `CI`（`lint` → `typecheck` → 587 条 Vitest 单测 → 离线 `eval` → `build`），全部通过后由 `Deploy production` 工作流按对应提交 SHA 自动通过 SSH 执行 `scripts/deploy.sh`：拉取代码 → `npm ci` → `npm run db:migrate` → `npm run build` → 重启 systemd 服务 → 检查 `/login`。仓库 Secrets 需要配置 `SERVER_HOST`、`SERVER_USER`、`SERVER_SSH_KEY`、`SSH_KNOWN_HOSTS`；服务器环境变量按 `.env.example` 配置。HSTS 默认开启，如果由反代统一添加，可设置 `DISABLE_HSTS=1` 关闭应用层重复头。

<details>
<summary>目录结构</summary>

```text
app/              页面与 Route Handlers（含 7 个 /demo 页面）
components/       工作台、历史、周报、学生、记忆、话术库、设置与基础 UI
hooks/            页面状态保持、缓存同步与交互 Hook
lib/ai/           DeepSeek 调用、Prompt、工具循环、记忆抽取、周报聚合、家长话术
lib/db/           Drizzle schema、连接池与聚合查询
lib/eval/         评测规则检查和 judge
eval/             评测数据集与基线
drizzle/          迁移 SQL
scripts/          迁移、评测、统计、UI 验证脚本
templates/        周报 Excel 模板
tests/            Vitest 单元测试（47 个文件 / 587 条用例）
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
| `REVIEW_TOOLS_MODE` | 否 | `auto`（默认，模型自主查询，失败时降级）或 `off`（强制全量预注入） |
| `REVIEW_ASR_API_KEY` | 否 | SiliconFlow Key，用于录音转写 |
| `REVIEW_ASR_BASE_URL` | 否 | 默认 `https://api.siliconflow.cn/v1` |
| `REVIEW_ASR_MODEL` | 否 | 默认 `FunAudioLLM/SenseVoiceSmall` |
| `APP_PASSWORD` | 是 | 访问密码 |
| `AUTH_SECRET` | 是 | Cookie 签名密钥，至少 32 字节 |
| `DATABASE_URL` | 生产必填 | PostgreSQL 连接串（本机自建或云托管）；本地留空用 PGlite |
| `DB_POOL_MAX` | 否 | 连接池上限，1–20，默认 `5` |
| `DB_PREPARE` | 否 | 默认开启 Prepared Statements；接 PgBouncer 事务池时设为 `false` |
| `PGLITE_DATA_DIR` | 否 | 本地 PGlite 目录，默认 `.data/pglite` |
| `DISABLE_HSTS` | 否 | 仅无 HTTPS 调试时设为 `1`，关闭应用层 HSTS |
| `CRON_SECRET` | 否 | 可选，定时推进记忆生命周期的接口密钥；不配置时接口返回 503 |

部署细节见 `scripts/deploy.sh` 与 `.github/workflows/deploy.yml`。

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
| `npm run eval` | 离线评测 |
| `npm run eval:ai` | 真实模型评测 |
| `npm run stats` | 使用统计 |
| `npm run memories:classify` | 存量记忆生命周期分类，默认 dry-run，加 `--apply` 才写库 |
| `npm run db:generate` | 根据 schema 生成迁移 SQL |
| `npm run db:migrate` | 应用迁移 |
| `npm run db:push` | 推送 schema 到数据库（生产不要用） |

</details>

## 隐私与安全

- 学生姓名和家长沟通内容会发送给 DeepSeek API，当前不做脱敏；学生档案中的私人续费状态与续费计划严格隔离，绝不自动进入 AI Prompt。
- 语音在浏览器内优先使用 Web Speech；录音转写会上传到服务端后转发给 SiliconFlow，不写入数据库。
- DeepSeek Key 只在服务端读取，不会出现在浏览器 bundle。
- 页面使用单密码登录，Cookie 为 HttpOnly + SameSite=Lax，生产环境自动加 Secure。
- 埋点只保存事件名、数量、枚举和耗时，不保存复盘原文、学生姓名或问题内容。
- 仓库中的姓名和内容均为虚构；真实数据保存在私有环境。

## 延伸文档

- [架构说明](docs/architecture.md)：状态机、工具循环、可靠性设计
- [评测说明](docs/eval.md)：数据集、指标定义、历史结果
- [部署指南](docs/deploy.md)：PostgreSQL + 腾讯云轻量服务器 + GitHub Actions
- [常见问题](docs/faq.md)：配置、部署与使用

## License

[MIT](LICENSE)
