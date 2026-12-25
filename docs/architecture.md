# 架构说明

## 总览

应用是一个单体的 Next.js 16 项目：页面、接口、模型调用和数据库访问都在同一个仓库里。这样做的原因是使用规模小、部署简单，不需要为单用户或小团队使用量引入微服务。

```text
浏览器（正式 7 页 + /demo/* 免登录演示）
  │  /  /history  /weekly  /memories  /students  /phrases  /settings
  │
  ├── Server Components / Client Components
  │
  └── Route Handlers
        ├── /api/generate                       追问、最终稿与改详略（不透传 abort，直接落库）
        ├── /api/reviews（含 /[id]）             保存、读取、分页与删除复盘
        ├── /api/export                         全量数据备份（JSON / Markdown，含 X-Export-Truncated）
        ├── /api/memories                       长期记忆 CRUD
        ├── /api/memories/extract               最终复盘提取记忆（不透传 abort）
        ├── /api/memories/pending               待归档宽限期记忆列表
        ├── /api/memories/[id]（含 /lifecycle） 单条编辑/删除与保留/顺延/归档/恢复
        ├── /api/cron/memories-lifecycle        POST 可选定时推进生命周期（CRON_SECRET）
        ├── /api/students（含 /[id]）            学生列表/新建与按需详情/编辑/删除
        ├── /api/students/[id]/parent-script    POST 家长沟通话术生成（私人续费字段隔离）
        ├── /api/phrases（含 /preview、/[id]）   话术润色预览与自定义话术 CRUD
        ├── /api/weekly-reports                 周报读取（支持自定义 14 天内汇总区间）
        ├── /api/weekly-reports/generate        POST AI 汇总周报并落库（不透传 abort）
        ├── /api/weekly-reports/[weekStart]     PUT 保存周报；/export GET 导出 Excel
        ├── /api/demo/weekly-export             POST 演示周报模板导出（免登录 + 限流）
        ├── /api/settings                       全局设置（含停用内置话术列表）
        ├── /api/transcribe                     录音上传转发 SiliconFlow 转写
        ├── /api/events                         客户端埋点白名单上报
        └── /api/auth/login（含 /logout）        单密码登录与退出
```

## 数据模型

| 表 | 作用 | 关键字段 |
| --- | --- | --- |
| `students` | 学生名单与私人续费记录 | `name`、`grade`、`subjects`、`status`、`note`、`renewal_status`、`renewal_plan`（注：`note`、`renewal_status`、`renewal_plan` 为私人记录，绝不进入 AI Prompt 与 `search_students`） |
| `reviews` | 每天的复盘 | `review_date`（唯一）、`raw_input`、`draft`（JSONB）、`final_text`、`style`、`conversation`、`round`、`status`、`memory_extracted_at` |
| `settings` | 全局设置（单行 `id=1`） | `default_style`、`show_jiaoyan`、`show_kunnan`、`show_fixed_phrase`、`enable_memory`、`custom_phrases`（JSONB）、`disabled_builtin_phrases`（JSONB） |
| `memories` | 长期记忆 | `scope`、`student_id`、`student_name`、`category`、`content`、`importance`、`status`、`lifecycle`、`expires_at`、`archive_after`、`archive_reason`、`source_date` |
| `weekly_reports` | 每周周报 | `week_start`（唯一，周一）、`week_end`、`content`（JSONB）、`status`、`source_review_count`、`generated_at` |
| `usage_events` | 使用埋点 | `event`、`review_date`、`properties`（只存数量/枚举/耗时） |

`reviews.draft` 是整个生成链路的核心 JSONB 结构：

```ts
{
  sections: Record<SectionKey, string[]>,
  dailyPhrase?: string,          // 旧版字段，仅用于兼容历史复盘
  sourceInputSignature?: string, // 生成正文时对应的流水账短指纹，用于识别“流水账有更新”
  isFallback?: boolean,          // 是否为 AI 失败/未配置时的规则兜底草稿
  questions: FollowUpQuestion[],
  notes: string[]
}
```

`conversation` 保存历史问答，`round` 记录当前追问轮次。手动重新生成会重置轮次，但保留问答记录。

## 生成状态机

```text
                    ┌──────────────┐
                    │  raw input   │
                    └──────┬───────┘
                           ▼
                    ┌──────────────┐
              ┌─────│  questions   │◀────┐
              │     └──────┬───────┘     │
              │            │ 用户回答     │ 还有缺口
              │            ▼             │
              │     ┌──────────────┐     │
              │     │   round + 1  │─────┘
              │     └──────┬───────┘
              │            │ 回答完 / 跳过 / 3 轮
              ▼            ▼
       ┌──────────────┐  ┌──────────────┐
       │   restyle    │  │    final     │
       └──────┬───────┘  └──────┬───────┘
              │                 │
              └────────┬────────┘
                       ▼
              normalizeDraft + 保护逻辑
                       ▼
                 save / render / copy
```

`finalizeDraft`（`lib/ai/deepseek.ts`）的约束：

- `questions` 模式只替换问题，保留已有正文以及 `sourceInputSignature` / `isFallback`；
- `restyle` 模式各栏目条目数必须与改前一致，否则抛错保留原稿；
- `final` 模式空正文直接抛错（由路由走兜底草稿，且前端不覆盖已有正文）；**绝不静默回填被清空的栏目**，防止用户否定或撤回后旧事实复活；仅当某旧栏目未在问答中被否定却被清空、且 `notes.length < 3` 时，追加 1 条核对提示。

日常复盘追问可以单独跳过（详见「通用复盘话术」），不会跳过整轮追问；提交时用 `AI_SKIP_ANSWER` 标记，最终稿仍然结合当天流水账生成 1 条 AI 优化建议。

## 前端模块级后台任务与刷新对账

日报和周报均采用**前端模块级后台任务管理**（而非服务端任务队列 / Redis Worker），配合服务端路由不透传 `request.signal` 的设计，兼顾单机部署简洁性与移动端切页/息屏可靠性：

| 链路 | 前端 store | 持久化与去重 | 服务端配合 | 刷新/回前台对账方式 |
| --- | --- | --- | --- | --- |
| 日报生成 | `lib/generation-store.ts` | 模块级单任务 + `sessionStorage`（另有 `usedMemoriesByDate` 最多缓存 12 天） | `POST /api/generate` 不透传 `request.signal`，完成后直接写库并返回 `savedAt` | `generationMatchesReview`：有结果指纹时比对 `sections`/`questions`/`style`/`conversation`/`round`；无指纹时比对 `round`、`conversationAfter` 与 `updatedAt !== baselineSavedAt` |
| 周报生成 | `lib/weekly-generation-store.ts` | 模块级按 `weekStart` 去重的 `Map` + `Promise`（纯内存，不落 `sessionStorage`） | `POST /api/weekly-reports/generate` 不透传 `request.signal`，完成后 upsert `weekly_reports` | `shouldCheckWeeklyGenerationRecovery` 触发补查，`isWeeklyReportGeneratedSince(report, startedAt)` 判断服务端 `generatedAt` 是否晚于发起时间 |

因此：
- 切到其他页面不会取消进行中的请求，切回后自动消费已完成的结果或继续展示等待态；
- 页面彻底刷新或手机锁屏断连后，只要服务端已完成落库，下次加载或回到前台即可对账恢复，避免误报失败或重复覆盖；
- 代价是如果进程本身在请求中途重启，任务不会自动续跑，用户需要重新点击生成。

## Prompt 组织

`lib/ai/prompt.ts` 负责拼装 system prompt 和 user prompt。system prompt 按模式组装：

| 模式 | 内容 |
| --- | --- |
| `questions` | 栏目说明、追问规则、好问题示例 |
| `final` | 栏目规则、最终稿规则、详略示例 |
| `restyle` | 改详略规则、详略对比示例 |

`final` 模式下 `richang` 只输出 1 条温和优化建议，推荐 30~70 字，至少 25 字（`RICHANG_MIN_CHARS`），不写工作总结；`questions` 模式下日常复盘追问必须带 `section: "richang"`，其他追问不带。用户跳过日常复盘追问时，user prompt 会额外注入「用户已跳过日常工作复盘追问」，要求结合当天流水账提炼。

每次请求只带必要上下文：

- 今天日期；
- 流水账、历史问答、当前草稿；
- 工具模式关闭或降级时才带学生名单、长期记忆和最近两天复盘。

追问阶段不生成正文，是为了避免半成品预览，也避免为最终会被替换的内容付费。

## 工具调用

学生名单、长期记忆和历史复盘默认不预注入，由模型在生成过程中自行查询。

| 工具 | 用途 | 单次结果上限 |
| --- | --- | --- |
| `search_students` | 按姓名片段、状态、年级查学生（不含私人备注与续费计划） | 20 条 |
| `search_memories` | 按学生、关键词、范围查长期记忆（默认 8 条） | 20 条 |
| `search_reviews` | 按关键词和日期查历史复盘正文（默认 2 条） | 5 条，每条截断 1200 字 |

`lib/ai/agent.ts` 负责循环：

1. 最多调用 4 次模型，前 3 次允许 `tool_choice: auto`，最后一次强制 `none` 收尾；
2. 整体预算 30 秒（`AGENT_BUDGET_MS`），单次调用取「25 秒」（`SINGLE_CALL_TIMEOUT_MS`）和「剩余预算」的较小值；
3. 同一次生成内相同工具和参数（键排序归一化）复用缓存；
4. 工具异常转成 `{"error": "..."}` 回给模型，不让一次坏调用打断整次生成，且失败结果不写入缓存；
5. `deepseek-flash` 是思考模式模型，assistant 消息里的 `reasoning_content` 必须原样回传，否则下一轮直接 400。

追问阶段使用同一套工具循环，额外要求：流水账里出现学生姓名时必须先查该学生的记忆，再生成问题。

**降级**：第一轮调用若返回 HTTP `400` 或 `404` 且错误信息（转小写）包含 `tools`、`tool_choice`、`tool_calls` 或 `function calling`（见 `isToolsUnsupportedError`），自动退回全量预注入路径（懒加载模式下此时才补查预注入数据），并在埋点里记 `degraded=true`。`REVIEW_TOOLS_MODE=off` 可以强制关闭工具模式。

## 生成方式

最终稿一次性返回完整 JSON。生成期间前端显示等待态并隐藏旧复盘，完成后整体替换预览，避免旧内容与新结果混在一起。

`deepseek-flash` 是思考模式，首字前有 2~4 秒推理时间，逐字流式在真实使用中几乎不可见，因此不提供流式输出。

## 可靠性设计

1. **JSON 提取**：模型偶尔输出 Markdown 代码块或前后解释，`extractJson` 会截取第一个 `{` 到最后一个 `}`。
2. **Zod 校验**：字段类型、长度、问题数量都在 `lib/schema.ts` 约束。
3. **一次纠错重试**：格式错误时把错误信息回传模型，温度降到 0.1；整体请求预算 50 秒（路由 `maxDuration = 60` 秒），剩余不足 8 秒时不再发起重试。
4. **兜底草稿**：没有 Key 或模型持续失败时，按标点拆分原文生成草稿（标记 `isFallback: true`），接口不返回 500；若用户已有编辑好的正文，前端不会用兜底草稿覆盖原稿。
5. **数据保护**：空正文抛错不覆盖原稿；`final` 模式绝不静默回填已清空栏目（仅在未否定却清空时补 1 条提示）；`restyle` 模式条目数变化直接抛错保留原稿。
6. **记忆解析容错**：Markdown 围栏、裸数组、单条字段漂移都会先清洗，单条坏数据只跳过自身；首次解析失败会把具体校验错误回传模型重试一次，服务端日志记录 `finish_reason`、失败原因和原始输出前 500 字符。提取路由不透传客户端 `request.signal`，页面提前关闭时后台仍会完成入库。
7. **周报解析容错**：输出先清掉 Markdown 围栏再按括号配对截取 JSON，兼容包装层和中文 key，缺字段补「无/暂无」；首次失败静默重试一次，年级人数始终覆盖为程序统计值。请求日志会记录 `finish_reason` 和 token 用量，输出被截断时能直接定位。

## 数据导出差异化策略

应用有两类下载接口，根据是否需要读取自定义响应头采取了不同实现：

| 场景 | 实现位置 | 非微信浏览器 | 微信内置浏览器（`/MicroMessenger/i`） | 设计原因 |
| --- | --- | --- | --- | --- |
| 全量数据备份（JSON / Markdown） | `app/api/export/route.ts` + `components/settings/data-backup.tsx` | `fetch + Blob` 读取 `X-Export-Truncated` 响应头并解析文件名，截断时弹警告提示；异常时兜底原生下载 | 降级为隐藏 `<a>` 原生 HTTP GET 下载，并提示可在外部浏览器打开 | 必须告知用户是否触达单次导出上限；同时规避微信 WebView 对 `blob:` 下载的兼容性问题 |
| 周报导出（`.xlsx`） | `app/api/weekly-reports/[weekStart]/export/route.ts`、`app/api/demo/weekly-export/route.ts` + `components/weekly-report-workspace.tsx` | live 隐藏 `<a>` GET；demo 隐藏 `<form>` POST | 同左，统一走 `Content-Disposition` 原生下载 | 周报单份体积小、无截断头需求，统一原生下载逻辑最简单且两端一致 |

## 长期记忆

```text
最终复盘
   │
   ▼
extractMemories（独立 prompt）
   │  返回 id / scope / studentName / category / content / importance
   │      / lifecycle / ttlDays
   ▼
resolveMemoryStudent（按 id 或唯一姓名匹配学生）
   │
   ▼
完全重复 → 跳过
同分类相似度 ≥ 0.42（跨分类 ≥ 0.55）→ 更新同一条
否则 → 新增
```

相似度使用字符二元组 Dice 系数（`lib/memory.ts` 的 `memorySimilarity`），只在同一 `scope` 且同一学生下参与匹配。它不能替代语义检索，但在模型漏传 `id` 时可作为零成本兜底，覆盖常见措辞微调。

提取时同步判断生命周期：学生特点、学习习惯、家长长期偏好、固定工作规范记为 `permanent`；本周待办、某次补课或临时安排记为 `ephemeral`，由 `ttlDays`（默认 7 天，最长 90 天）算出 `expires_at`。判断不确定时默认长期，避免误归档长期信息。

工具模式下由 `search_memories` 按需查询，只返回 `active` 且未过期的记忆。降级模式仍用 `selectMemoriesForPrompt` 预注入：

- 所有通用记忆；
- 今天流水账/问答里提到的学生的记忆；
- 按重要度和更新时间排序，限制 40 条。

### 阈值 0.42 离线标定实验

为量化字符二元组 Dice 系数在学管场景下的误合并/漏合并边界，仓库内置零 API 成本标定脚本 `scripts/eval-memory-threshold.ts`（`npm run eval:threshold`），直接复用 `lib/memory.ts` 的 `memorySimilarity`，在 **48 对虚构脱敏样本**（24 对正样本应合并 + 24 对负样本不应合并，含共享句式难负例与高难度语义改写）上扫描 `0.30–0.60`（步长 `0.02`）。实测分布：正样本 min `0.182` / P50 `0.444` / 均值 `0.442` / max `0.756`；负样本 min `0.000` / P50 `0.195` / P90 `0.286` / 均值 `0.183` / max `0.545`。

| 阈值 | TP | FP（误合并） | FN（漏合并） | Precision | Recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.30（最佳F1） | 20 | 2 | 4 | 90.9% | 83.3% | 87.0% |
| 0.32 | 19 | 2 | 5 | 90.5% | 79.2% | 84.4% |
| 0.34 | 19 | 2 | 5 | 90.5% | 79.2% | 84.4% |
| 0.36 | 17 | 2 | 7 | 89.5% | 70.8% | 79.1% |
| 0.38 | 16 | 2 | 8 | 88.9% | 66.7% | 76.2% |
| 0.40 | 16 | 2 | 8 | 88.9% | 66.7% | 76.2% |
| **0.42（当前）** | **14** | **2** | **10** | **87.5%** | **58.3%** | **70.0%** |
| 0.44 | 13 | 1 | 11 | 92.9% | 54.2% | 68.4% |
| 0.46 | 11 | 1 | 13 | 91.7% | 45.8% | 61.1% |
| 0.48 | 9 | 1 | 15 | 90.0% | 37.5% | 52.9% |
| 0.50 | 9 | 1 | 15 | 90.0% | 37.5% | 52.9% |
| 0.52 | 6 | 1 | 18 | 85.7% | 25.0% | 38.7% |
| 0.54 | 6 | 1 | 18 | 85.7% | 25.0% | 38.7% |
| 0.56 | 3 | 0 | 21 | 100.0% | 12.5% | 22.2% |
| 0.58 | 3 | 0 | 21 | 100.0% | 12.5% | 22.2% |
| 0.60 | 3 | 0 | 21 | 100.0% | 12.5% | 22.2% |

**结论与取舍**：
- 离线样本上 `0.30` 取得最高 F1（`87.0%`，FP=2，FN=4），零误合并需提升到 `0.56`（Recall 骤降至 `12.5%`）。
- 当前生产阈值 `0.42` 取得 Precision `87.5%`、Recall `58.3%`、F1 `70.0%`（FP=2，FN=10）。FP 集中在同学生共享句式模板的排课事件（如「林小满周四晚数学课请假，已同步家长」vs「林小满下周二晚数学课安排补课，已同步家长」，得分 `0.545`；「周子航周五晚数学课临时请假…」vs「…周日上午物理课申请加课…」，得分 `0.432`）；FN 主要来自近义词重写与短句语序变化（如「已报名秋季数学」vs「数学秋季班已交费」，得分 `0.308`；「电学计算老是忘换算单位」vs「电路题经常因为单位不统一而丢分」，得分 `0.182`）。
- **为何暂不直接下调至 `0.30`**：生产环境里模型先负责按 `id` 更新，Dice 只是兜底层；误合并（FP）会直接覆写旧事实、代价远大于漏合并（FN，仅多一条记录可在记忆页人工合并）。下调到 `0.30` 虽在这 48 对样本上未增加 FP，但在真实长句模板高度重合场景（如同一位学管反复使用固定句式记排课）会显著放大误覆盖风险。后续若需提升 Recall，更合理的路线是对排课/请假事件做日期+科目槽位校验或仅在实测线上 FP 可控后再微调，而非盲目压低字符重叠阈值。

## 记忆生命周期

`memories.status` 有三种状态，存量数据默认 `active`：

```text
active ──(阶段性记忆过期)──▶ pending_archive ──(宽限期结束)──▶ archived
   ▲                                │
   └──────── keep / restore ────────┘
```

- `lifecycle=permanent`：长期有效，`expires_at` 为空；
- `lifecycle=ephemeral`：阶段性有效，提取时按 `ttlDays`（默认 7 天，最长 90 天）计算 `expires_at`；
- 到期后 `syncMemoryLifecycle` 把记忆推进到 `pending_archive`，设置 `archive_after = now + 5 天`、`archive_reason = '已过建议时效'`；
- 宽限期结束仍未被保留，则软归档为 `archived`。

推进采用惰性方式：生成、提取和记忆页读取前，以及 `GET /api/memories/pending`，都会经 `syncMemoryLifecycleIfStale` 按 10 分钟 TTL 节流执行；首页首屏只非阻塞触发，不阻塞渲染；并发调用复用同一个进行中的 Promise。该机制不依赖定时任务。需要固定节奏时，可以配置 `CRON_SECRET` 后由外部在凌晨调用 `POST /api/cron/memories-lifecycle`（该入口始终直接执行 `syncMemoryLifecycle`）；不配置不影响主流程。

只有 `active` 且未过期的记忆会进入 Prompt，`archived` 永远不会注入。用户可以：

- 保留：`keepMemory(id, "permanent")` 转为长期，或 `extend_7d` 顺延 7 天；
- 立即归档：`archiveMemory`；
- 恢复：`restoreMemory` 默认转回长期，避免恢复后立刻再次过期。

选择软归档而不是物理删除，是因为记忆里可能有家长偏好、学生特点等不可再生的信息；删除不可逆，5 天宽限期让用户有机会纠正误判。物理删除仍然只由用户在记忆页手动触发。

## 关键工程常量依据

| 常量 | 当前值 | 所在位置 | 工程 / 业务依据 |
| --- | --- | --- | --- |
| 同分类 / 跨分类 Dice 阈值 | `0.42` / `0.55` | `lib/memory.ts` | 仅在模型未按 `id` 更新时兜底；跨分类阈值更严防误并。见上方 48 对标定实验与 FP/FN 不对称代价分析 |
| 工具循环预算 / 单次超时 | `30s` / `25s`（路由 `60s`，总预算 `50s`） | `lib/ai/agent.ts`、`lib/ai/deepseek.ts` | 生产 30 天真实延迟 `P50 8,190 ms / P95 11,071 ms`（121 成功 / 0 失败），42 条 3 轮消融 `auto` P95 为 `6,902 ms`（旧 30 条基线 `8,426 ms`）；30s 给多轮工具往返留足余量，同时保留至少 8s 供格式纠错重试或降级兜底 |
| 追问轮次 × 每轮问题数 | `3 轮 × 3 问` | `lib/types.ts` | 既能覆盖五个核心栏目的主要缺口，又把下班复盘的交互摩擦控制在可接受范围并保证状态机有界终止 |
| 阶段性记忆有效期 + 宽限期 | `7 天`（上限 90 天） + `5 天` | `lib/types.ts` | 7 天覆盖自然周排课/作业/跟进节律；5 天宽限期接近完整工作日，降低周末未登录或模型误判导致的误归档风险 |
| 生命周期惰性同步 TTL | `10 分钟` | `lib/db/queries.ts` | 结合并发 Promise 去重，避免切页高频打写库 SQL |
| 内存限流桶上限 | `10,000` | `lib/rate-limit.ts` | 覆盖登录与 7 个 AI/公开接口；满容时先清理过期桶，再仅淘汰计数最低的未封禁桶，防止攻击把已封禁 IP 挤出释放 |

## 家长沟通话术

学生详情抽屉支持按三种场景（学情反馈 `feedback` / 续费切入 `renewal` / 转介绍 `referral`）与两种语气（温和自然 `warm` / 简短直接 `concise`）生成可直接发微信的家长话术：

- 接口为 `POST /api/students/[id]/parent-script`，受 `enableMemory` 全局开关控制；
- 只向模型提供学生基础信息（姓名/年级/科目/状态）、活跃未过期记忆及按学生姓名裁剪的近期复盘片段；`students.note`、`students.renewal_status` 与 `students.renewal_plan` **严格隔离，绝不自动进入 Prompt**（学管仅可主动点选填入可编辑补充要点）；
- 模型请求同样设置 `reasoning_effort: "low"`，避免默认思考强度耗尽输出预算；
- 前端通过 `lib/parent-script-cache.ts` 维护按正式/演示隔离的模块级缓存，避免反复切换抽屉重复调用，修改/删除学生、切换记忆开关或登出时主动清理。

## 周报

每周把 7 天（或自定义 14 天以内）的日报汇总成一份可以直接提交的文档。数据流：

```text
选择周次 / 自定义汇总区间
        │
        ▼
GET /api/weekly-reports
  │ 并发：weekly_reports / reviews 日期 / 在读学员
  ▼
编辑 / AI 生成
        │
        ▼
POST /api/weekly-reports/generate
  │ 先查区间内日报，再并发查活跃长期记忆 / 在读学员
  ▼
lib/ai/weekly.ts（归纳 + extractJson + Zod + 一次重试）
  │ 程序统计的 activeStudentsByGrade 强制覆盖模型结果
  ▼
upsert weekly_reports → PUT 保存 → Excel 导出
```

**周次计算**

- `getWeekRange(date)` 把任意日期归一到所在自然周，周一到周日，统一按 `Asia/Shanghai`。
- `getDefaultWeeklyReportRange()` 在周一时默认上一周，返回 `isMondayDefaultLastWeek: true`；周二到周日默认本周。
- `shiftWeek(weekStart, ±1)` 计算上一周/下一周，跨月跨年沿用同一套字符串日期运算。

**数据组装**

- `GET /api/weekly-reports` 支持可选 `weekStart` 和自定义 `sourceStartDate` / `sourceEndDate`；未传时使用默认周次和整周。
- 并发查询周报记录、区间内日报日期和在读学员，返回 `report`、`sourceReviews`、`computedActiveStudentsByGrade`。
- `POST /api/weekly-reports/generate` 先查询日报正文，确认区间内有日报后再并发查询当前活跃的长期记忆（遵循 `enableMemory` 开关）和在读学员；没有日报时返回 400，不调用模型。
- 自定义区间必须同时传开始和结束，开始不晚于结束，最长 14 天；不传时默认 `[weekStart, weekEnd]`。

**前端状态**

- live 首屏由 `app/(app)/weekly/page.tsx` 并发查好默认周数据，通过 `initialData` 传入，首屏不再发重复请求；切换周次时在表单区域显示柔和加载遮罩。
- AI 生成任务放在模块级 `lib/weekly-generation-store.ts`，按 `weekStart` 去重并保留 running / succeeded / failed 状态；切去其他页面不会取消请求，回来时会同步结果并提示。
- live 导出用真实 GET 链接，demo 导出用隐藏表单 POST；两者都走 `Content-Disposition` 原生下载，不依赖 `blob:` URL，兼容微信内置浏览器。

**AI 汇总**

- `lib/ai/weekly.ts` 输入日报的最终稿、栏目草稿、原始流水账、活跃记忆和程序统计的年级人数。
- Prompt 明确禁止编造：日报没提到的请假/预警/停课/结课/扩科/新签/续费统一填「无」，没有求助填「暂无」，年级人数原样采用程序统计。
- `summary.miantan` 和 `summary.weixin` 分渠道归纳；`reflection` 要求 2~4 条有具体落脚点的心得；`nextWeek.zhongdianHuifang` 结合未闭环问题和长期记忆。
- 解析先用宽松 JSON 截取（兼容代码围栏、包装层、中文 key 和二次序列化），再过 `weeklyReportContentSchema`；缺字段补默认值，首次失败静默重试一次，重试提示会带上完整输出 schema。两次失败返回 502。

**保存与导出**

- `PUT /api/weekly-reports/[weekStart]` 保存手工编辑内容，`week_start` 归一为周一；已有记录保留 `source_review_count` 和 `generated_at`。
- `weekly_reports.status` 保留用于兼容历史数据和 API；当前界面只区分「未生成 / 有改动 / 已保存」，不再要求手动定稿，导出前有未保存修改会先自动保存。
- `GET /api/weekly-reports/[weekStart]/export` 读取已保存周报，用 `exceljs` 填充 `templates/weekly-report-template.xlsx`，返回 `.xlsx` 二进制流。
- 模板导出保留宋体、边框和原有合并单元格；写入 C3（面谈/微信）、C17-C24（数据汇总）、C31（心得）、C32-C33（下周安排）、C34（需要的支持）。
- 安全补充合并 `C17:N17` 到 `C23:N23`，跳过已存在的相交区域；清空模板里 J20 的孤立冒号；对写入单元格开启 `wrapText`，按内容行数估算并调高行高。
- `next.config.ts` 把 `exceljs` 放进 `serverExternalPackages`，避免打包器改写 Node 文件系统调用。
- 下载响应使用 `Content-Disposition: attachment; filename="..."; filename*=UTF-8''...`。

**演示**

- `/demo/weekly` 使用 `WeeklyReportWorkspace mode="demo"`，样例包含上一周、本周两份已保存样例和模拟 AI 生成结果，数据来自 `lib/demo-data.ts` 的内存状态。
- 演示的 AI 生成只做短暂 loading 后填充样例，不调用模型；导出仍通过隐藏表单调用真实 `POST /api/demo/weekly-export`，所以下载的是套用模板的真实 `.xlsx`。
- demo 导出接口免登录，同时兼容 JSON 和表单 `payload`，并接入限流和 `weeklyReportContentSchema` + 自然周校验，字段长度受限，不读写数据库。

## 通用复盘话术与 `/phrases` 话术库

【日常工作复盘】在 `showFixedPhrase` 开启时固定输出 4 条：1 条 AI 根据当天流水账生成的温和优化建议，加 3 条模板话术。

- AI 优化建议恰好 1 条，推荐 30~70 字，至少 25 字（`RICHANG_MIN_CHARS`）；它基于当天具体场景，不写工作总结；
- 模板话术存在 `lib/daily-phrase.ts`，按 `general` / `exam` / `meeting` / `mistake` 分组，共 49 条，每条 45~60 字；模板长度不要求和 AI 建议完全一致；
- `lib/template.ts` 的 `renderReview` 在渲染时调用 `resolveGeneralPhrases`：用 `pickDailyPhrases(dateISO, draft, GENERAL_PHRASE_COUNT + 2, customPhrases, disabledBuiltinPhrases)` 多取 2 条候选，过滤短于 `MIN_DAILY_PHRASE_LENGTH`（20 字）或与已有 AI 条目重复的话术，最终补足 3 条；
- 先按当天草稿判断主题，命中考试、会议、错题时第一条从对应主题池取，其余从 `general` 池补足；
- 用日期做索引确定起点，同一天刷新结果不变，连续两天组合不同；
- 话术只在渲染时追加，不写进 `sections`，也不计入 `itemCount`；
- 开关关闭时只保留 AI 生成的 1 条。

日常复盘追问可以单独跳过：`FollowUpQuestion.section === "richang"` 时前端显示「跳过，由 AI 提炼」，答案写入 `AI_SKIP_ANSWER`；`lib/answers.ts` 的 `parseStoredAnswer` 会还原为 `aiSkip`，生成失败重试时不会把标记当成用户手写内容。

### 独立话术库页面（`/phrases`）

话术库已拆分为独立页面 `/phrases`（演示环境对应 `/demo/phrases`），侧边导航中归属「设置」高亮项：

- 支持查看并按需停用内置 49 条话术（停用原文写入 `settings.disabled_builtin_phrases`，不修改内置源码）；
- 支持自定义话术管理（`POST /api/phrases/preview` 润色校验，确认后 `POST /api/phrases` 写入，`PATCH / DELETE /api/phrases/[id]` 编辑或删除，事务内读写防并发覆盖）；
- 存在 `settings.custom_phrases`（JSONB），最多 50 条，避免稀释内置库风格；
- 主题先用正则判断原话（`detectThemeFromText`），命中错题/考试/会议时，改写结果必须围绕该主题，不交给模型自由发挥；
- 重复判断用字符二元组 Dice 相似度，≥ 0.7 视为和已有话术重复；
- 润色请求带 `reasoning_effort: "low"`：默认思考强度会打满 token 上限，正文被挤成空字符串，单次请求超过 25 秒。

## 埋点

`usage_events` 是分析表，不是业务表。设计原则：

- 只记录事件名、数量、枚举、耗时；
- 不记录复盘原文、学生姓名、问题文本；
- 写入失败只告警，不影响生成或保存；
- 客户端只能上报 `review_copied` 和 `question_answered`，服务端有白名单校验。

统计脚本 `scripts/stats.ts` 读取事件表，输出成功率、P50/P95、token、追问回答率、复制率、编辑改动、记忆注入率。生成事件还记录工具调用次数、模型轮数、是否降级和实际查到的记忆条数，用于观察工具模式的真实使用情况。

## 关键取舍

**为什么不用 LangChain / LangGraph**
当前流程是固定的三段状态机，追问轮次和输出结构都由代码控制。工具循环是 4 轮上限的简单 `while`，不需要引入编排框架；等出现多 Agent 协作或复杂分支规划时再考虑。

**为什么用 PGlite + PostgreSQL 双环境**
本地开发不需要安装数据库，`npm install` 后即可跑；生产用本机自建 PostgreSQL 17（也可切云托管），数据独立于应用进程，重启或重新部署不会丢失。两套环境共用 Drizzle schema 和迁移。生产通过 `postgres.js` 连接池直连，默认上限 5，可用 `DB_POOL_MAX` 调整；接 PgBouncer 事务池时设置 `DB_PREPARE=false` 关闭 Prepared Statements。

**为什么 JSON mode 和工具调用同时用**
两者可以共存：带 `tools` 的请求仍然传 `response_format: json_object`，前提是 prompt 里出现 "json" 字样（现在是「只输出 JSON」）。工具轮次和最终输出共用同一套 JSON 解析和 Zod 校验，不需要两套代码。

**为什么工具化之后还保留预注入**
它是降级路径。模型或兼容层不支持 `tools` 时，HTTP `400/404` 且错误文案匹配关键词时会被识别并自动退回全量预注入，线上不会因为换模型中断。代价是两套上下文组装逻辑要同时维护，prompt 改动必须同时验证两种模式（`scripts/eval.ts` 离线检查已覆盖双模式）。

**为什么通用话术用固定库而不是 AI 生成**
通用话术需要稳定、可预期、零成本，也不能出现编造的学生或金额。AI 只负责结合当天流水账写 1 条温和优化建议，其余 3 条从人工整理的样例库轮换，既保持样例风格，又避免每天风格漂移。

**为什么周报用 Excel 模板而不是代码画表**
周报要直接交给主管，格式固定且需要保留宋体和合并单元格。用代码逐格画表很难和线下模板完全一致，所以把模板放仓库，`exceljs` 只负责填值、补合并和行高；模板调整不需要改代码，代价是单元格坐标和列结构耦合，模板改动时必须同步 `lib/weekly-export.ts`。

**为什么埋点不存内容**
复盘里包含学生姓名和家长沟通细节。分析只需要数量和比率，存原文会让分析表变成第二份隐私副本。

## 已知限制

- 记忆检索是字符串匹配，不是语义检索；字符二元组 Dice 阈值 `0.42` 在高重合排课句式和近义语义改写之间存在固有权衡；
- 工具模式下模型可能不调用工具，背景数据不保证一定被使用，只能靠 prompt 约束和评测兜底；
- 多轮工具调用会拉长延迟和累计 token，简单流水账也可能付出一次额外往返；
- 当前为单机常驻部署（腾讯云轻量服务器 + `Caddy` + 本机 PostgreSQL），`lib/rate-limit.ts` 内存限流器（覆盖登录与 7 个 AI/公开接口，依赖 `Caddy` 透传客户端 IP）在单实例下生效，若未来水平扩展至多实例需迁移至共享存储（如 Redis）；
- 前端模块级后台任务依赖进程稳定运行，若服务端进程在生成中途重启，未落库任务需用户重新触发；
- 评测集目前 42 条（含 12 条 `realistic` 真实分布脱敏用例），规则检查覆盖结构和显式事实，不能完全替代人工评审；
- 改详略依赖模型严格保持条目数，失败时会保留原稿并提示重试；
- 记忆生命周期靠惰性流转，长时间不访问时状态不会提前变化；需要固定节奏时用可选的定时接口；
- 周报导出依赖仓库内的 Excel 模板，模板缺失或列结构变化会导致导出失败；单元格映射目前固定在 C3、C17-C24、C31-C34；
- 周报一次最多汇总 14 天日报，超长日报会按块截断；生成不流式，长周报需要等待完整返回。
