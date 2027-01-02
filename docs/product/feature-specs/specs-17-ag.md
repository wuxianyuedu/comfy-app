# 17. AI 操作者（FR-AG）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.17 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

> AI 与人是**对等的操作者**（[overview §2.2](../overview.md)）。
> 与 `FR-WP-07 / FR-WP-08` 的分工：那两条是**工坊内**的服务端编排与自主 run；
> 本域是**跨入口**的 AI 操作者契约。

---

#### FR-AG-01 双操作者同一能力面

- 状态：已上线（#2482 补齐最后一格：MCP 会话绑定界面项目）
- 需求：人与 AI 读写**同一份状态与产物**，不存在第二套真值。应用内不再内置对话式指挥工具
  （原右下角「创作指挥 Agent」浮层 / `/api/agent/chat` / `lib/agent` 已移除，对应 #6935）：
  AI 指挥统一走对外暴露的 `pnpm agent:film` CLI 与工坊 MCP（stdio / HTTP），双操作者仍共享同一份真值。
- 行为与验收：① 人在界面改了镜头，AI 接着跑读到的是改动后的版本（同一 `production.id`
  两侧读出一致的 `shots`）；② AI 改了内容，界面刷新后可见（不需要重开应用）；
  ③ MCP 会话与界面**共享**：每个会话绑定一个 proj_*（缺省新建、可显式绑定既有项目），
  内容权威读在 production——`workshop_get_session` 读到的就是界面侧同一份；
  归属口径：userId 显式给必须存在，缺省落本机最早创建的用户。
- 落点：`src/server/workshop/production-bridge.ts`（桥：建/绑项目 + 内容读写）、
  `src/server/workshop/repository.ts`（get 读 production、update 写 production）、
  `src/server/mcp/workshop-mcp.ts`、`src/server/api/routers/run.ts`、
  `src/components/workshop/hooks/use-workshop-pipeline.ts`

#### FR-AG-02 自主编排含独立视频阶段与审批停点

- 状态：已上线——独立视频阶段、视频质检动作 `review_videos`、片段级审批停点与合成前独立停点均已落地；工作流选型决策日志与成本快照已上线
- 需求：自主成片的计划里有**独立的视频阶段**，并在关键节点有**人工审批停点**；
  AI 能全自动执行，但**不能自己判定质量**。
- 行为与验收：① 计划步骤里存在独立的 `render_videos`（不是合并进 `render_film` 一步触发），
  分镜规划后、生图前先有零成本的 `review_storyboard` 文本评审（未通过先改写提示词再出图）；
  `autoReview` 开启时对首版分镜的结构化质量问题（越轴 / 时长量级 / 相邻同景别）另做一次有界定向重拆，
  问题清单随重拆提示词下发；
  ② 三个停点（生图后 / 生视频后 / 合成前）各自可停：分镜批准停点、视频片段逐镜审批
  （默认 pending，可批准 / 驳回并写驳回理由；全部通过才推进，有驳回只重出被驳回镜头并回到审批）、
  片段全通过后停在 `render` 等一次合成前确认；`approvalMode=auto` 可自动跳过人工片段与合成前停点，
  但仍保留视频质检硬闸：片段未质检、未通过或没量到时停在 `video` 人工停点（reason 逐镜写明原因），
  人工 approve 写 `videoQcAcceptedRev` 放行当前已评 rev，重出片段后旧放行失效并重新质检；
  ③ 任一停点可「重出单镜」（`regenerateShot` / 成片 `retakeRejected`）而不回退整条链路；
  ④ 质量停点**默认停**（`approvalMode` 缺省 `stage`，不默认放行）；
  ⑤ 建片时把「用了哪个工作流、候选、来源（用户/推荐包）、帧数/fps/尺寸成本快照」写进影片日志与镜头参数，
  失败复盘可查，但不替用户改选、不内置模板；服务端入队时接不下去的参数（`unmatched`）
  写入任务参数 `warnings`，并透传到 run 摘要 / 影片日志 / MCP 回包，不静默沿用默认值；
  ⑥ `render_videos` 部分镜头失败时**复用同一条影片、只重跑失败镜头**（已成功镜头保留不重出），
  每镜最多 3 次尝试（含首次）、失败后指数退避 2s → 4s 自动重试；缺工作流 id / 缺首帧 /
  工作流不存在等前置条件失败一次判失败，错误写明镜头、原因与「不会自动重试」并保留影片；
  用满 3 次判失败并写明已达上限；失败原因落 `filmShot.params.videoError` / `videoNonRetryable`；
  ⑦ 片段决定随成片镜头 `params` 落 `clipDecision`（pending / approved / rejected）与
  `clipRejectReason`，成片工作室右栏逐镜批准 / 驳回 / 只重出这一镜，run 与成片仓共用同一套判据。
- 落点（现状）：`src/lib/production/run-types.ts`（`render_videos` / `review_videos`、`videoShotRev` / `videoReviewedRev` / `videoQcAcceptedRev` 与 `videoAttempts` 快照、视频质检闸、片段审批与合成前规划）、
  `src/server/agent/run-video-review.ts`（`review_videos` 实测 + 五帧评审写回）、
  `src/server/film/video-qc-measure.ts`（ffprobe 时长 / dHash 汉明距离 / 帧间差分闪烁分）、
  `src/lib/film/clip-approval.ts`、`src/lib/film/video-retry.ts` + `src/server/agent/run-video-retry.ts`（失败分类与重试判决）、
  `src/server/agent/run-videos.ts`（复用影片只补失败镜头、次数与退避、被驳回镜头重出）、
  `src/server/agent/run-engine.ts`（`execVideos` 起片不合成、`execFilm` 对同一份影片合成）、
  `src/server/film/orchestrator.ts` / `film-watch.ts`（`skipCompose` 透传、失败原因落盘与部分失败收口）、
  `src/server/api/routers/film.ts`（`setClipDecision` / `retakeRejected`）、
  `src/components/studio/film/FilmStudioShotFields.tsx`（逐镜片段审批）、
  `src/server/api/routers/run.ts`（`approve` / `reviewShot` / `regenerateShot`）

#### FR-AG-03 Skill 驱动的阶段策略

- 状态：已上线
- 需求：阶段的风格提示词 / 负向词 / 参数 / 评审阈值 / 重试与候选张数 / 定妆照张数由 **skill**
  决定；动作规划仍沿用现有 run 引擎状态机，skill 在参数层驱动各阶段执行器。
- 行为与验收：① 同一项目选两个不同 skill 跑 run，分镜提示词与逐镜生图负向词 / 画幅随 skill
  不同，动作序列不变（回归：`src/server/agent/run-engine-skill-policy.test.ts`）；
  ② 内置三条动漫阶段 skill（赛璐璐 TV 动画 / 三渲二 / 竖屏漫剧）携带风格模板、负向词、
  `reviewThreshold` / `maxRetry` / `candidateCount` / `portraitCount` 与画幅参数；新增一种风格
  **不改代码**（用户 skill 记录或导入 `SKILL.md` 后 run 立即可选可用，界面风格库提供导入 /
  导出入口），`run.start` / CLI `--skill` / MCP `workshop_run_to_next_stop` 贯通 `skillSlug`；
  ③ 阶段策略解析优先级为阶段覆盖 > skill 根配置 > 项目默认；未指定 skill、skill 缺失或未覆盖
  某阶段时 `source` / `fallbackReason` 明示回落原因，缺失 skill 写 warn 日志（生图同时进
  warnings），不静默用默认值；
  ④ skill 风格约束从剧本生成、角色提取、分镜规划 / 逐镜提示词、角色定妆照 / 三视图，
  到逐镜生图与成片风格锚（`styleSlug` 优先取 `skillSlug`）全链路注入；模型选择与评审阈值 /
  重试上限由策略覆盖（缺省仍回落既有默认）；
  ⑤ 技能包导入导出对齐 Agent Skills 开放规范（`SKILL.md` + YAML frontmatter
  `name` / `description` / `metadata.comfyapp` 与正文提示词），外部最简技能包也能安装；
  安装只创建用户 skill、不覆盖已有 slug（冲突 `CONFLICT`），导出产物可再次解析。
- 落点：`src/lib/production/skill-stage-policy.ts`（阶段策略纯函数，绑定链在 `skill-policy.ts`）、
  `src/server/agent/run-skill-policy.ts`（run 侧加载与回落）、
  `src/lib/skills/skills-seed-anime-stage.ts`（三条内置阶段 skill）、
  `src/lib/skills/skill-package.ts` + `src/server/api/routers/skill.ts`（`SKILL.md` 导入导出）、
  `src/server/agent/run-engine-execs-script.ts` / `run-images.ts` / `run-character-refs.ts` /
  `run-engine-execs-shot.ts` / `run-film-options.ts`（阶段执行器接入）、
  `src/components/agent-run/RunControlBarSections.tsx`（启动面板 Skill 选择）、
  `src/components/studio/styles/`（风格库导入 / 导出）

#### FR-AG-04 MCP 工具面覆盖六阶段 + 一键跑完

- 状态：已上线
- 需求：六阶段各有对应 MCP 工具；自主成片可**只用 MCP** 启动并全程管理（开始 / 状态查询 /
  有界等待 / 暂停 / 继续 / 批准 / 取消 / 重出单镜），一键运行复用既有 run 引擎；
  长片批量工具不再产生每镜两次以上的工具往返。
- 行为与验收：① 六阶段工具齐备（`workshop_generate_image` / `workshop_submit_video`
  支持 `shotIds` 批量与 `only: "missing" | "stale"` 过滤，`workshop_poll_task` /
  `workshop_poll_video` 支持批量，逐镜返回 `{ ok, failed: [{ shotId, error }] }`；
  视频提交回包 `taskId` 为成片 id 并带 `pollWith: "workshop_poll_video"`，
  `workshop_poll_task` / `workshop_get_task_status` / `workshop_cancel_task` 都能按该 id
  查询 / 取消（不再误报「任务不存在」）；`workshop_poll_video` 支持 `waitSeconds`（0–60）
  有界等待，`poll_task` / `poll_video` 超时回 `pending: true`、当前进度与 `nextPollSeconds`
  建议间隔（不是失败，可继续等）；
  ② 自主成片起 / 管：`workshop_start_run` 薄封装应用内 `run.start`（与界面 / CLI / tRPC
  同一份 run），入参覆盖 `approvalMode` / 图与视频工作流 / `skillSlug` / 视觉圣经 / 负向词 /
  画幅 / 帧率 / TTS / 预算等，默认立即返回 `runId`（兼 `handle`）与当前 run，不阻塞；
  带 `wait=true` 或 `waitSeconds`（1–60，默认 50）时复用有界轮询等到下一停点，超时回
  `pending: true`；`approvalMode=auto` + wait 可一键跑到终态。`workshop_control_run` 的
  `action` 覆盖 `pause | resume | approve | cancel | regenerate_shot`：前四者与 tRPC `run.*`
  共用 `runControlDecision` 写回同一份 `production.run`，`approve` 支持 `appendBudget`；
  `regenerate_shot` 需 `shotId` + `mode: gacha | reprompt`（可带 `newPrompt`），经应用媒体执行器
  转调同一重出执行器。`workshop_get_run_status` 保持只读并支持 `wait` / `waitSeconds` 续等；
  `workshop_run_to_next_stop` 与 `workshop_run_pause / resume / approve / cancel` 作为兼容入口
  保留：当前 run 仍在 `running` 时复用并继续等待，不重启 run、不清空审批停点 / 镜头裁决 /
  草稿与合成批准 / 视频重试账；到点未停回 `pending: true`，note 指向
  `workshop_get_run_status(wait=true, waitSeconds≤60)` 续等；stdio 经应用执行器启动同一份 run，
  应用内宿主拉起引擎；
  ③ `workshop_get_session` 支持 `include?: ("script" | "characters" | "scenes" | "shots")[]`
  投影（缺省只回镜头摘要：id / 序号 / 状态 / 有无图 / 有无片 / 有无音轨 / 评审结论，并含
  `description` / `sceneHeading` / `sceneId` / `shotType` / `cameraMove` / `dialogue` / `duration` /
  `characterIds` / `promptOverridden` / `motion` / `transition` / `lipSync` / `actionBeat` /
  `dialogueTiming` / `soundMood` / `notes` / `cameraFocalLength` 等创作字段），
  镜头支持 `shotOffset` / `shotLimit` 分页，`shotDetail: "full"` 才回镜头全文（含提示词与服务端状态）；
  ④ 工具清单与 `SERVER_INSTRUCTIONS` **一致**（含批量、投影与 `workshop_start_run` /
  `workshop_control_run` / `workshop_run_to_next_stop` 的推荐用法）；
  ⑤ 回归用例：`src/server/mcp/workshop-run-tool.test.ts` 覆盖 MCP 起 run → 状态工具看到
  running → 暂停 → 批准 → 终态 → 取消 / 重出单镜与 `wait` 续等；`workshop-mcp-batch.test.ts`
  覆盖 run 运行中再次调用 `workshop_run_to_next_stop` 不重启且保留 `runId` / 审批裁决 / 重试账。
- 落点：`src/server/mcp/workshop-mcp.ts`、`src/server/mcp/workshop-patch-tools.ts`、
  `src/server/mcp/workshop-mcp-parts.ts`、
  `src/server/mcp/workshop-run-tool.ts`、`src/server/mcp/workshop-run-input.ts`、
  `src/server/mcp/workshop-run-wait.ts`、`src/server/mcp/workshop-run-status-tool.ts`、
  `src/server/mcp/workshop-run-next-stop-tool.ts`、`src/server/mcp/workshop-session-projection.ts`、
  `src/server/mcp/workshop-media-batch.ts`、`src/server/workshop/orchestrator.ts`、
  `src/server/workshop/app-client.ts`、`src/server/api/routers/workshop.ts`

#### FR-AG-05 机器面可观测与干预

- 状态：已上线（控制面三入口对齐：界面 / CLI / MCP 同一组动词、同一份 run）
- 需求：AI 在跑什么、跑到哪、为什么停，人和外部 Agent 都**看得见、插得手**。
- 行为与验收：① `run` 控制面已提供 `status` / `start` / `pause` / `resume` /
  `approve` / `cancel` / `reviewShot` / `regenerateShot`（`src/server/api/routers/run.ts`）；
  ② 每个阶段有可读状态与停下的原因（不是只有一个「进行中」）；run 另带
  `currentStep` 活性状态（动作/开始时间/进度/说明）与 `source`（界面/CLI/MCP），
  界面可见「AI 正在做什么」；MCP 分阶段工具执行时上报 `liveActivity`（不改 run.status），
  同样在控制条/全局指示器可见；
  ③ MCP 侧提供 `workshop_get_run_status`（按会话绑定项目返回 run+action，含
  currentStep/source/log），可查运行中/停在哪一步/待审批/当前动作；控制面同批
  暴露 `workshop_run_pause / resume / approve / cancel` 四动词（转移裁决与
  tRPC 同一出处 `runControlDecision`，写回同一份 `production.run` 列；approve /
  resume 转入 running 后应用内宿主拉起引擎，stdio 宿主返回
  `engineKick=unavailable`，改走 CLI / 界面推进）；
  ④ CLI（`pnpm agent:film`）同批具备四个控制动词，与 `--idea` / `--status` 互斥；
  `--auto-approve` 在审批停点自动批准并继续观察（默认停点即退）；退码按终态可区分：
  `0`=done、`1`=failed、`2`=用法错误、`3`=超时、`10`=awaiting_approval、
  `11`=paused、`12`=cancelled；`--json` 输出始终带 `outcome` 字段；非 JSON 模式
  在停点直接打印「下一步该跑的命令」；
  ⑤ 干预只影响被干预的那一镜（不牵连已完成项）。
  ⑥ 系列 / 资产目录面与集归属接入机器面（ISSUE 7038）：`workshop_create_session` / `run.start` /
  `workshop_run_to_next_stop` 支持 `episodeId`（把项目挂到集，成片随集归档）；系列 / 集 /
  系列资产 / 资产库的最小 MCP 工具集与 CLI `--episode` 贯通，与界面共享同一份数据。
  ⑦ 成片参数贯通：`run.start` 接受 `visualBible` / `negativeExtra` / `styleSlug` /
  `size`（`{ ratio, clarity, multiple? }`）/ `fps` 并随 run 持久化（旧 run 行缺字段回落默认）；
  `execImages` 优先用 `run.size` 且把视觉圣经 / 负面并入逐镜生图提示词；`execFilm` / `execVideos`
  将这些参数传给 `createFilmFromProject`（风格锚并入逐镜提示词并落影片 `styleSlug`）；CLI 提供
  `--visual-bible-file` / `--negative-extra` / `--style` / `--size` + `--clarity` / `--fps` 与
  `--script-file`（起跑前直写项目剧本，跳过 `generate_script`）；`--idea` 超过 500 字符在本地先报
  可读错误。
  ⑧「从剧本直接建片」复用同一套分镜提示词 / schema（`storyboard-prompt.ts`）：`film.create`
  先建工坊项目记录并逐镜规划（保留 `dialogue` / 角色 / 逐镜描述，不再机械轮转机位词），再走
  `createFilmFromProject` 落片；模型失败时回落离线解析（不产生模板台词）并在影片日志记 warn。
  ⑨ 三入口能力矩阵（机器可读对照；`run.ts` procedure 为唯一能力源，用例逐行核对 CLI 解析器、
  MCP 工具注册表与 `run.ts` procedure 是否漂移）：

**三入口能力矩阵**

| 能力                 | tRPC procedure        | CLI 动词              | MCP 工具                     |
| -------------------- | --------------------- | --------------------- | ---------------------------- |
| 状态                 | `run.status`          | `--status`            | `workshop_get_run_status`    |
| 启动                 | `run.start`           | `--idea`              | `workshop_run_to_next_stop`  |
| 暂停                 | `run.pause`           | `--pause`             | `workshop_run_pause`         |
| 继续                 | `run.resume`          | `--resume`            | `workshop_run_resume`        |
| 批准                 | `run.approve`         | `--approve`           | `workshop_run_approve`       |
| 取消                 | `run.cancel`          | `--cancel`            | `workshop_run_cancel`        |
| 文本评审（剧本）     | `run.reviewScript`    | `--review-script`     | `workshop_review_script`     |
| 按评审改写剧本       | `run.reviseScript`    | `--revise-script`     | `workshop_revise_script`     |
| 文本评审（镜头）     | `run.reviewShot`      | `--review-shot`       | `workshop_review_shot`       |
| 视觉评审（镜头生图） | `run.reviewShotImage` | `--review-shot-image` | `workshop_review_shot_image` |
| 文本评审（角色卡）   | `run.reviewCharacter` | `--review-character`  | `workshop_review_character`  |
| 抽卡优选             | `run.autoselectShot`  | `--autoselect-shot`   | `workshop_autoselect_shot`   |
| 重出单镜             | `run.regenerateShot`  | `--regenerate-shot`   | `workshop_regenerate_shot`   |

> 说明：CLI 的评审 / 改写 / 重出经 `workshop.*` 薄执行器转调同一执行器并写回同一份项目；
> 启动默认 `--idea`，也可用 `--script-file` 直写剧本起跑。矩阵校验用例：
> `tests/fr-ag-05-capability-matrix.test.ts`。

- 落点：`src/server/api/routers/run.ts`、`src/lib/production/run-control.ts`、
  `src/lib/production/run-types.ts`、`src/lib/production/run-film-options.ts`、
  `src/server/agent/run-engine.ts`、`src/server/agent/run-images.ts`、
  `src/server/film/film-create.ts`、`src/server/mcp/workshop-mcp.ts`、
  `src/server/mcp/workshop-run-control-tool.ts`、`src/server/mcp/workshop-catalog-tools.ts`、
  `scripts/platform/agent-film.mjs`、`scripts/platform/agent-film-lib.mjs`、
  `scripts/platform/agent-film-options-lib.mjs`、`src/components/agent-run/*`

#### FR-AG-06 自主成片执行前预估 + 花费上限判定

- 状态：已上线（预估 + run 累计花费记账 + 循环内超限停点与追加预算）
- 需求：自主成片开跑之前能回答「这一集预计要跑多少次生成、大概多少钱」，
  并在花费将超上限时停住等审批 —— 与事后成本归集用**同一把尺**。
- 行为与验收：① 预估走 `estimateRunCost`（`src/lib/production/cost-ledger.ts`），
  与事后归集的 `costSummary` 共用 `priceCounts` 同一份单价口径；
  ② 缺单价落 `null` + `unmeasured` 原因，本机 GPU 档（`localOnly`）不编造远端价；
  ③ MCP 侧出口 `workshop_estimate_run`（`orchestrator.estimateRun`）只读、不起生成，
  按镜头数 × (1 + `REVIEW_MAX_RETRY`) 投影生图次数；
  ④ run 持有 `spend` 账本：按任务行 `claimedAt` / `createdAt → finishedAt` 归集实际 GPU 秒与
  API 调用次数，配了单价按同一把尺折算金额、否则按本机 GPU 秒记账；缺单价落 null + 没量到；
  ⑤ 每个付费动作前调 `runWouldExceedCap(已花, 下一动作预估, 上限)`，将超限则落
  `awaiting_approval` 并在 `awaitingReason` 写明预计超限；操纵台花费条显示已用 / 上限，
  可追加预算继续或停止，MCP 与 CLI 的 run JSON 状态同形带 `spend`。
- 落点：`src/lib/production/cost-ledger.ts`、`src/lib/production/run-spend.ts`、
  `src/server/agent/run-spend.ts`、`src/server/agent/run-engine-tick.ts`、
  `src/server/workshop/orchestrator.ts`（`estimateRun` / `controlRun`）、
  `src/server/mcp/workshop-mcp-parts.ts` / `workshop-run-control-tool.ts` /
  `workshop-run-next-stop-tool.ts`、`src/components/agent-run/RunControlBar.tsx`
