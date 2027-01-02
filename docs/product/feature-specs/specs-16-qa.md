# 16. 成片质量与一致性（FR-QA）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.16 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

> 六阶段各一条质量口径。逐阶段的**完整契约**（输入 / 输出 / 人的用法 / AI 的用法 /
> 验收 / 当前状态 / 已知缺口 / 代码落点）在
> [pipeline-stages.md](../pipeline-stages.md) 的同名阶段节 —— 本节只写「这一条要判什么」，
> 不重复那份契约。

---

#### FR-QA-01 剧本质量口径

- 状态：**已上线**——剧本评审闭环（`reviewScript` / `reviseScript`）与量表 `script-v2` 已落：在结构 / 具象 / 基调一致 / 台词之外新增**篇幅与节奏**（`lengthPacing`）、**重复度**（`repetition`）、**可拍性**（`filmability`）三维并作为硬维度；确定性分析（`src/lib/workshop/script-quality.ts`）先算 n-gram 段落 / 台词近重复、篇幅 / 场次 / 单场预算与拆场校验，作为评审分数上限并进入定向改写；类型 / 基调进入分镜系统消息、用户消息与逐镜提示词固定前缀；拆不出可用场景时在剧本阶段拦停并给出原因。
- 需求：剧本要**能被下游自动拆出场景**，且类型 / 基调要真的进入后续提示词；评审要能判出篇幅失控与重复段落。
- 行为与验收：
  ① 生成的剧本能被拆出 `Scene[]`，拆场最小判据为「场数 >= 1 且每场有可视觉化动作描述」；
  不满足时 `reviewScript` 判可拍性低分，run 规划器在剧本阶段返回 `awaiting_approval`（stage=`script`，原因含「剧本不可拆」），`execStoryboard` / 工坊 `buildStoryboard` 也直接拒绝，不再只等拆出 0 镜才报错；
  ② 改剧本的类型 / 基调后重跑分镜，分镜系统消息 / 用户消息与 `buildShotPrompt` 固定前缀变化
  （`src/lib/workshop/storyboard-prompt.ts`、`src/lib/workshop/prompt-builder.ts`；同一剧本标「热血」与「日常」产出的镜头提示词不同）；
  ③ 一份后半段重复的剧本经 `reviewScript` 得到重复度低分（<= 2）并强制 `pass=false`，低分维度与「重复度低」缺陷进入 `reviseScript` 定向改写；篇幅失控（超长、场次过多、单场过长）同样由 `lengthPacing` 低分判出并进入改写；
  ④ 确定性检查摘要随 `buildScriptReviewMessages` 交给模型，模型评分不得高于确定性上限；协作判据见 `src/lib/workshop/script-quality.test.ts`、`src/server/agent/review-script-quality.test.ts`、`src/server/agent/run-engine-script-quality.test.ts` 与分镜 / 提示词用例。

#### FR-QA-02 角色一致性口径

- 状态：已上线（定妆照锚定既有 + 视觉评审 #2479 + LoRA 绑定 #2622）
- 需求：同一角色跨镜、跨集可辨 —— 这是「多剧集能不能接上」的关键一条。
- 行为与验收：① 每个角色有且仅有一张**生效定妆照**（`portraitUrl`），缺锚定给出可见提示；
  ② 镜头按 `characterIds` 收集定妆照作为 `referenceImages` 上传，生图请求里能查到该字段；
  ③ **角色 ↔ 模型（LoRA）可绑定**（#2622 已落）：角色卡带 `loraName` / `loraStrength`
  （设计器下拉数据源 = 模型库 loras 目录）；提交时按镜头出场顺序收集全部绑定（同名去重），
  经标准契约口 `lora-name` / `lora-strength`（多槽依次 `-2`…）落到作者连线的 LoraLoader 端口——
  界面手动生图、自主 run 逐镜生图、成片逐镜视频共用同一份封装；工作流槽位不足时按序截断并回
  warnings，不静默丢；与 seed 口同款「连线才生效」口径，没连的工作流 unmatched 如实提示；
  ④ 视觉一致性评审可用（生图 rubric 对照定妆照）；定妆照评审量表 `characterPortrait-v1` 的单人主体 /
  全身立绘构图 / 无文字水印维度与生成端立绘约束（单人、全身站姿正面、纯色背景、角色设定图）同向对齐。
  ⑤ 自主 run 同样可达：拆镜时向模型要出场角色名，按已有角色名单匹配成 `characterIds`，
  匹配不到的名字在 run 日志点名；逐镜生图在镜头无自带参考图时按出场顺序注入各角色定妆照
  （identity 职责），镜头自带图时不抢槽位；建片时 `characterIds` 同步写入镜头 params 供连续性核对读取，
  拆出的分镜同时带齐五锚（同场景相邻镜逐字继承）、台词与尾帧接力来源（同场景 / 同角色 / 硬切才自动串链，`relay: "off"` 可关）。
  ⑥ 表演参考分图 / 视两路：生成表演参考视频时顺手抽中段代表帧写 `performanceFrameUrl`
  （旧数据只有视频时在角色定妆照阶段补抽）；逐镜生图只把代表帧按 `performance` 职责放进参考图槽，
  并在提示词标注「这是表演参考，只取神态与动作」，视频地址一律不进图片槽；
  成片逐镜视频阶段才拿整段视频走 `referenceVideos` 并带同一职责标注。
- 落点：`src/server/agent/run-engine-execs-script.ts`（自主分镜角色关联）、
  `src/lib/workshop/script-parse.ts`（角色名匹配共用规则）、
  `src/lib/workshop/acting-reference.ts` + `src/lib/workshop/reference-roles.ts`（定妆照收集与回落）、
  `src/lib/workshop/portrait-prompt.ts`（定妆照立绘约束与默认竖版 2:3 口径）、
  `src/server/agent/run-images.ts` + `src/lib/comfyui/firstframe.ts`（自主生图注入）、
  `src/server/film/acting-reference.ts` + `src/server/film/tail-frame.ts`（表演参考视频与中段代表帧）、
  `src/server/film/film-shot.ts` + `src/server/film/orchestrator.ts`（成片逐镜视频注入整段表演参考）、
  `src/lib/workshop/character-loras.ts`（按出场顺序收集 / 去重）、
  `src/lib/workshop/types.ts`（角色字段）、
  `src/components/workshop/CharacterDesigner.tsx` + `hooks/use-character-lora-options.ts`（绑定 UI）、
  `src/lib/workflow/workflow-exposed-params.ts` / `workflow-param-classes.ts`（契约口与多槽序号）、
  `src/lib/workshop/workflow-encapsulation.ts` + `workflow-encapsulation-loras.ts`（值映射与截断 warnings）、
  `src/components/workshop/ShotStudio.tsx` / `hooks/use-workshop-generation.ts` /
  `hooks/use-shot-studio-generation.ts`（提交收集）

#### FR-QA-03 分镜质量口径

- 状态：已上线（三条只读检查 + 低草图预览 + 审批停点；镜头级审批 UI 按钮：分镜阶段「批准/驳回」写回 `Shot.approved`，不触发提示词重算）。
- 提示词覆盖口径：「润色 / 手改」写入的 `shot.prompt` 带 `promptOverridden` 保留，改描述 / 景别 / 出场角色后恢复模板派生。
- 需求：镜头表可执行：指向存在的角色、提示词随输入变化、时长可用；正式生图前有廉价试错层与镜头级批准停点。
- 行为与验收：① 每镜的 `characterIds` 都指向存在的 `Character`（指向不存在 = 红）；
  ② 改场景 / 角色 / `skill` 任一输入后重跑，提示词必须变化（提示词与描述逐字相同 = 红）；
  ③ 镜头时长之和与成片目标时长同量级（全为 0 或空 = 分镜不可用）；④ 镜头顺序可回读不丢；
  ⑤ `Shot.approved === false` 的镜头不进正式生图，全部未批准时规划器停在 `storyboard` 等点头
  （缺省视为已批准，老分镜不突然停摆）；⑥ 每镜可出一张低草图（`previewUrl`，0.25M 预设），与正式图共用同一份提示词 / 角色标注 / 参考图 / 种子，种子写回 `Shot.params.seed`；已有草图且带种子时复用，旧草图缺种子则重出（重出失败清掉无法配对的旧草图）；失败只记缺失不影响正式生图；
  ⑦ 帧级评审（ISSUE #5502）：批注可锚到帧号 / 时间码 / 区域 / 台词，驳回与返修必须选原因模板并写必填说明，
  通过不需原因；结论写回 `Shot.review` 并驱动 `approved`（驳回/返修为 false）；评审报告可导出 CSV（逐镜结论 + 原因 + 未决批注数）。
  AI 只能提建议，终审由人签字（本机单用户形态下署名取当前操作者）；
  ⑧ 镜头版本（ISSUE #5503）：可「存一版」（原因必填、版本号严格递增）、锁定定稿（锁定版不能继续派生）、
  两版结构化 diff（提示词 / 参考图 / seed / 模型 / 结果图等键路径）、回滚（复制目标快照为新版本，不抹历史）、
  分支试拍（独立 branch 栈，不污染主线）。当前落本机版本库；项目内 JSON 列迁实体属 G-PROJ。
  ⑨ 自主链路的逐镜生图在昂贵出图前复核分镜质量，判据分 `blocking` 与 `warning`：无分镜、
  全部镜头无角色、镜头引用不存在的角色、镜头时长之和为 0、越轴与总时长量级偏差（与目标差 5 倍以上或不足 0.2 倍）
  属致命项 ⇒ 阻断本轮生图并把 run 落 failed，错误与日志逐条列出问题；提示词与描述相同、台词超语速、
  景别同档等仅记 warning、不阻断；界面手动路径仍只提示，不因质量口径被拦截。
  ⑩ 提示词覆盖：AI 润色或手改写入的 `Shot.prompt` 置 `promptOverridden: true`，
  后续重算（描述 / 景别 / 角色等任何 patch）保留该 prompt、仍重算 negative / params；
  改描述 / 景别 / 出场角色时清除标记并恢复模板派生；服务端 `rebuildShotPrompts` 与 MCP
  `workshop_set_storyboard`（仅在显式 `promptOverridden: true` 且带非空 `prompt` 时保留）同口径，
  最终生图请求使用覆盖后的 prompt。
  ⑪ 草图保真：草图只降清晰度（0.25M，保留正式目标画幅比例）、采样步数沿用工作流默认，
  不另换种子 / 参考图；审批界面写明清晰度与步数差异，避免「按草图批准、正式图却另一张」。
  ⑫ 镜号统一 1 起：自主 run 拆镜与界面 planner / 剧本拆分共用同一序位（`Shot.index` 从 1 起），
  界面、评审文本、导出与 MCP 回包一律经 `shotLabel` 取展示镜号；历史 0 号旧数据兜底为第 1 镜，
  不再出现「镜号 0」。
  ⑬ 分镜 schema 产出 `screenDirection` 与 `axisSide`（提示词要求逐镜填写；同场景相邻镜轴线侧保持一致、
  除明确叙事动机外不反转视线方向），解析与落库透传两字段，使 180° 轴线与景别判据有真实输入；
  `autoReview` 开启时，首版分镜若命中可修复问题（越轴、总时长量级偏差、相邻景别同档）带问题清单
  有界定向重拆一次并保留修正版，重拆后仍有阻断在 run 摘要写明；MCP 写分镜回包的质量结论与 run
  路径共用同一出口（含越轴与目标时长量级判据）。
  ⑭ 自主 run 拆镜不再写死空 `sceneId`：按场景标题匹配并传入场景，`row.scenes` 为空时从剧本解析场景并随
  分镜写回（生成 / 改写剧本同批写回 `scenes`）；先收口连续性五锚再拼提示词，`buildShotPrompt` 的
  空间段并入地理 / 时段 / 氛围锚、光线段采用光照锚、参考段并入服装锚，相邻镜锚一致时这三段逐字一致；
  回归用例断言 run 拆出镜头的 `sceneId` 非空率与场景标题可解析率均为 100%（`run-engine-script-quality.test.ts`
  与 `prompt-builder.test.ts`）。

#### FR-QA-04 生图质量口径

- 状态：已上线（视觉评审 #2479 + 原样重跑 #2481 + 自动优选 #2612）
- 需求：关键帧可复现、可追溯，且失败能只重跑失败项。
- 行为与验收：① 同一 seed + 同一工作流 + 同一参考图重跑产出一致（复现性可验；
  **本地 ComfyUI 通道**判此条，API 直连通道在上游声明同 seed 确定性时才判）；
  ② 每张图能追回 `taskId` 与参数快照；③ 只重跑失败镜，已完成的不被动
  （历史面的任务级重跑**已改防误触形态**：#2481 的 `task.retry` 曾按原行
  `execPayload` + 参数 / 参考图原样新建 QUEUED 行、只放行终态任务——
  #4841 起历史页「重试」改为把参数折成载荷带到「测试模型」统一输入预填，
  由人确认后点「生成」才真正重跑（见 FR-GN-05）；`task.retry` 端点唯一的
  消费方就是历史页直调，已随 #4841 退役；带修改的重跑见 FR-QA-09）；
  ④ **自动优选（抽卡 N 选 1）**可用（#2612 已落）：镜头卡「抽卡 ×N」（2~4）
  连发 → `run.autoselectShot` 逐张按生图 rubric 视觉评审 → 均分最高者上镜
  （服务端不直写 imageUrl/taskId，赢家经镜头草稿回写，字段所有权见 #2615；
  赢家判定落 `shot.imageReview`）。
- 落点（现状）：`src/server/agent/review.ts`（`autoselectShotImage` 编排 + 评审内核）、
  `src/components/workshop/ShotStudio.tsx`（抽卡入口）、
  `src/lib/production/run-client.ts`（封装）

#### FR-QA-05 生视频质量口径

- 状态：已上线（质检判据 / 返修队列 / 生视频后独立审批停点；实测读数与视频评审接进自主 run；口型通道与「口型与对白」质检项）；**片段级人审能否掉一条仍未实现**。
- 返修出口与 FR-QA-10 硬一致性门禁共用（`src/lib/workshop/qc-report.ts` 的 `groupQcReports`）。
- 需求：片段首帧即关键帧、时长与分镜一致、片段级可重试可审批；有对白的镜头嘴部运动由对白音轨驱动，而不是后期贴音。
- 行为与验收：① 首帧确实是 `Shot.imageUrl`（是图生视频，不是文生视频另起一张）；
  ② `clipStatus` 有终态、失败可单独重跑；③ 片段时长与分镜设定一致（差一个数量级 = 参数没传进工作流）；
  ④ 合成前所有镜头 `clipUrl` 非空；⑤ 片段级审批（人能否掉一条片段）⇒ 当前未实现；
  ⑥ 可量化质检项（首帧一致 / 身份相似度 / 闪烁 / 肢体畸变 / 运动符合度 / 时长偏差 / 口型与对白 / 视频评审结论）按阈值判；
  自主 run 的 `review_videos` 动作对每支片段落实测读数：ffprobe 时长、首帧与定稿图 dHash 汉明距离、
  相邻抽样帧差分闪烁分，并抽五帧做多模态评审补角色相似度 / 畸变 / 运动评分；外部评测读数仍可写 `Shot.videoQC`；
  ⑦ 缺读数落「没量到」——既不冒充通过、也不判失败，面板明示「未实现或尚未评测」，不用计划时长冒充实测时长；
  ⑧ 失败项进返修队列并阻断「去合成」，只有达标（没量到不阻断手动合成）才放行；自主 run 的视频质检闸对未通过
  或没量到的片段一律停在人工停点（`approvalMode=auto` 也不跳过），人工 approve 后按当前已评 rev 放行；
  ⑨ 生视频后有独立停点（`render_videos` / `review_videos`→`video`），与成片合成（`render_film`→`render`）分开；
  ⑩ **口型通道**：镜头有 `audioUrl` 且配置了口型工作流时，工坊 MCP、自主 run 与成片管线的逐镜
  生成都走口型通道（`Shot.videoVia=lipSync`，任务可追到 `{{audio}}` 音频）；缺对白、未配工作流
  或本镜关闭口型时回落图生视频，并在 `Shot.lipSyncNotice` / 影片日志里给出可见提示，不阻断后续阶段。
  口型工作流可按影片配置 `film.lipSyncWorkflowId`（成片视图下拉只列工作流库里带 `{{audio}}` 占位的视频
  工作流；缺省回落项目默认 / 全局 `lipSyncWorkflow`）；逐镜开关 `Shot.lipSync = auto | on | off`
  （缺省 auto = 有对白且配了口型工作流才走口型；off 强制走图生视频），成片右栏可逐镜切换。
  成片合成日志与交付自检汇总「N 镜有对白但未走口型通道」读数（交付自检同时给出口型覆盖 x/y）。
  「口型与对白」只在带对白的镜头上要求读数，缺评测分落「没量到」。

#### FR-QA-06 合成质量口径

- 状态：已上线（ffprobe 产物闸、逐镜配音混音、TTS 任务回写、项目默认 TTS / 角色 voiceId 贯通自主 run 建片、BGM 曲库与音量 / 淡入淡出 / 循环、统一 loudnorm 响度读数、交付承诺/观感自检、独立字幕轨（台词唯一来源 / 一句一条 / 词轴对齐 / 样式预设 / 校对页签 / 单独重烧）与烧录失败显性化）。
- 需求：成片可交付：能播、时长对、缺镜不可合成、有黑帧 / 静音校验；有配音的镜头对白轨按起点对齐、与 BGM 分开混，静音镜可缺席。
- 行为与验收：① 产出文件能播，时长按同一条转场时间线计算——默认每镜硬切，仅成片首镜淡入、末镜淡出各 0.5 秒（整片级，不是逐镜）；
  逐镜 `transition` 真正生效：`cut` 直接拼接、`dissolve` 相邻两镜 0.5 秒叠化（`xfade`，占下一镜开头）、`fade` 镜间插 0.4 秒黑场；
  尾帧接力链上的镜头强制 `cut`；硬切时相邻镜头之间无淡变黑场；
  ② **缺任一镜头的 `clipUrl` 时不可进入合成**（不是合成出一部缺镜的片）；
  ③ 合成失败能定位到「哪一镜没就绪」；④ 成片有基础校验（黑帧 / 静音 / 分辨率不符）；
  ⑤ 工坊阶段⑥（客户端清单）与 `film`（服务端 MP4）**两条链路不混用**，且⑥有「去成片」的出口指引；
  ⑥ 成片默认过 EBU 响度归一（`loudnorm`），自检用 `loudnorm` 回读整片 LUFS 并写进质检日志；
  有对白 / BGM 却缺音轨时交付自检硬失败。自主 run 建片透传项目默认 `ttsWorkflowId` 与角色 `voiceId`
  生成逐镜配音载荷，默认带程序化 BGM。
- 落点（现状）：`src/server/film/compose-film.ts`（真合成）、
  `src/components/workshop/FinalComposer.tsx`（清单）

#### FR-QA-07 质量评审与评分闭环

- 状态：已上线（评分地基 #2477 + 剧本闭环 #2478 + 图像评审 #2479）
- 需求：让 FR-QA-01 ~ 06 的静态口径**可执行**——评审产出**维度化数字评分**
  （每维度 1~5 分 + 分值锚点 + rubric 版本号），判定与每轮分数落库留痕，
  收敛条件是「分数阈值达线」而不是只有过 / 不过；剧本、角色、分镜、生图四环节
  用**同一套判定形状**（`ReviewVerdict` 扩展），剧本补上评审位（当前完全不在评审面）。
- 行为与验收：① `ReviewVerdict` 带 `scores`（维度 → 分 + 一句话依据）与 rubric 版本，
  旧数据（无 scores）读作「未评分」不报错（**#2477 已落地**：`review-types.ts` +
  `review-rubrics.ts`）；② `run.reviewScript` 可用，判定写回 `production` 的
  `scriptReview` 列（**#2477 已落地**：列 + 执行器 + 路由 + 轮次历史）；③ 剧本 /
  角色卡 / 分镜各有一张 rubric（每分值有锚点描述），评审温度走 `temperatureByTask`
  的 `review` 档（**#2477 已落地**：`TASK_TYPES.review` + 路由白名单 + 评审器接入）；
  ④ run 引擎按「低分维度定向改写 → 再评」
  迭代，有界收敛（复用 `REVIEW_MAX_RETRY` 的有界思路），每轮分数可回看（分数曲线可查）
  （**#2478 已落地**：引擎 `review_script` / `revise_script` 两动作——剧本指纹
  （`scriptDigestOf`）≠ 评审收口快照即待评审，人改剧本同判据触发（人机接力）；达标 =
  pass 且维度均分 ≥ `SCRIPT_REVIEW_SCORE_THRESHOLD`；改写前旧版留档到独立的
  `scriptRevision` 表（缺省保留最近 30 版，环境变量 `COMFY_SCRIPT_REVISION_LIMIT`
  可调，旧 `scriptReview.revisions` 的 JSON 留档首次访问一次性迁入）；分镜联动 = `storyboardScriptDigest` 落后即重排
  分镜（FR-QA-01「改剧本重跑分镜，镜头描述随之改变」的执行面）；工坊剧本面板
  「AI 评审剧本」入口（分数条 + 轮次曲线 + 按意见改写）；MCP 侧评估结论：本轮不暴露
  `workshop_review_script` / `workshop_revise_script`——MCP 工坊会话与 production
  统一项目仍是两套存储，评审执行器落在 production 列而 MCP 工具层只有 sessionId 语境；
  外部 AI 打磨走 run 控制面（`FR-AG-05` 的缺口另立））；
  ⑤ 视觉评审可用（#2479 · P8-2 已落）：生图后按生图 rubric 打分（与提示词对齐 /
  角色一致性对照定妆照 / 构图景别 / 画面瑕疵），判定写回 `shot.imageReview`；自动 run 的
  `review_shots` 升级为「文本 + 图」双裁判（图没过 = 不过），不合格自动走 `gacha` /
  `reprompt`：重出统一经 `applyShotRedo` 写入新的随机 `params.seed` 并清掉旧草图（草图与正式图仍共享本轮种子），
  连续抽卡不会再沿用旧种子复现同图；抽卡达 `REVIEW_MAX_RETRY` 上限后自动改写提示词重出一次，仍不过转人工；
  出图前文本评审前移：分镜拆完后、生图之前先跑 `review_storyboard`（文本评审）——
  通过记 `storyboardPassedRev` 后交给 `render_images`，出图后的 `review_shots` 对已通过
  的 rev 跳过重复文本评审、只做视觉评审；未通过先 `reprompt` 改写提示词并把新 rev 记入
  `storyboardReviewedRev` 再出图（`reprompt` 不再只吃文本意见：`revisePrompt` 合并
  `imageReview.issues`（优先）与 `review` 的缺陷及建议）；
  评审本身失败（文本 / 视觉抛错）记为未评审并停在人工停点，不冒充通过且写日志；
  ⑥ 评测量表数据化：`src/lib/production/review-rubrics/*.json` 带 `version` / `appliesTo` / 硬维度阈值，
  加载即校验；`type: "animation"` 默认选 `shotImage-anime-v1`（脸部完整度 / 线条 / 角色一致性 / 手部 /
  透视与背景美术 / 赛璐璐着色六维），硬维度（脸部 / 手部 / 角色一致性）低于阈值即判不过，旧判定的
  `rubricVersion` 仍可回看；**六个评审对象各有动漫专属量表**（`script-anime-v1` / `shot-anime-v1` /
  `character-anime-v1` / `characterPortrait-anime-v1` / `characterThreeView-anime-v1` / `shotImage-anime-v1`），
  都带 `appliesTo: ["animation"]` 与硬维度（剧本：篇幅节奏 / 可拍性 / 关键姿态；分镜：关键姿态 / 景别与机位角度；
  角色卡：设定具象度 / 配色；定妆照：脸部完整度 / 与角色卡一致；三视图：三视图比例 / 发型与瞳色），
  项目 `type = animation` 时各阶段按 `appliesTo` 自动选中，剧本评审入口的维度名也按项目类型取表；
  分镜的景别与机位角度**拆成两个字段**（`shotType` 景别 + `cameraAngle`：平视 / 仰拍 / 俯拍 / 顶拍 / 斜角），
  「低角度特写」可表达、可评审（老数据的 `poi` / `pod` 由归一器拆进 `cameraAngle`）；
  ⑦ 视觉评审不再回落主文本模型：`getVisionLLMConfig` 只选显式声明图片输入的启用模型，没有可用多模态
  模型时返回 null 并抛可行动错误（去「设置 → 模型适配」勾图片输入 + 示例模型），run 侧记为未评审并停在
  人工停点；角色卡文本评审作为 run 的 `review_characters` 动作（复用 `reviewContent(..., "character", ...)`），
  定妆照 / 三视图渲染后各跑一次 `characterPortrait` / `characterThreeView` 视觉评审，不过则走
  `redo_character` 有界重做，次数耗尽转人工；资产判定写回 `character.portraitReview` / `character.threeViewReview`；
  ⑧ 剧本历史版本：AI 改写前与回退覆盖前均写入独立 `scriptRevision` 表（`id / projectId / at / reason / markdown / reviewSnapshot`，
  缺省保留最近 30 版，上限可配）；工坊剧本阶段新增「历史版本」页签，列出版本列表与「当前 vs 选中版本」并排行级差异
  （增删高亮），可回退到任一版本；回退写回选中版本并作废当前 AI 评审与人工裁决（`scriptReview.invalidatedAt`、
  `review/history/humanVerdict` 清空，run 的剧本评审指纹清空待复评），且回退前版本已留档可「撤销回退」；
  `run.scriptRevisions` / `run.restoreScriptRevision`、`workshop.scriptRevisions` / `workshop.restoreScriptRevision`、
  MCP `workshop_list_script_revisions` / `workshop_restore_script_revision` 与 CLI
  `--script-revisions` / `--restore-script-revision <id>` 均可达同一份落库语义；
  验收：连续 4 次改写后 4 条版本记录都在（旧上限 3 不再截断），回退后剧本回到旧版且旧判定已作废、可再次回退撤销。
- 落点（现状）：`src/lib/production/review-types.ts`（判定形状 + `applyImageReview`）、
  `src/lib/production/character-asset-review.ts`（角色资产判定写回）、
  `src/lib/production/review-rubrics.ts` + `src/lib/production/review-rubrics/*.json`（默认量表、动漫专属 `shotImage-anime-v1` 与角色资产量表）、
  `src/server/agent/review.ts`（`reviewShotImage` / `reviewCharacterAsset` 执行器）、
  `src/server/agent/run-engine.ts` / `run-engine-execs-script.ts` / `run-character-refs.ts`
  （`review_shots` / `review_characters` 与角色资产评审接线）、
  `src/lib/llm/server.ts` + `src/lib/llm/vision-model.ts`（多模态 `messagesToWire` +
  `getVisionLLMConfig` 只选显式图片输入模型）、`src/lib/llm/prompts.ts` /
  `src/lib/llm/character-asset-prompts.ts`（视觉评审提示词）、
  `src/lib/production/run-types.ts` / `run-character-plan.ts`（剧本指纹与角色评审规划判据）、
  `src/components/workshop/ScriptReviewButton.tsx`（工坊评审入口）、
  `src/lib/production/script-revision.ts` + `src/lib/core/repository-script-revision.ts` +
  `src/server/agent/script-revisions.ts`（剧本历史版本纯逻辑 / 仓储 / 列表与回退服务）、
  `src/components/workshop/ScriptRevisionPanel.tsx`（历史版本页签与并排对比）

#### FR-QA-08 人工评分与校准

- 状态：已上线（#2480；角色卡裁决补于 #2623）
- 需求：人的判断**留痕且优先**——产物级人工评分 / 收藏，实体级人工裁决
  （approved / rejected + 理由）**优先于 AI 判定**；人评过的样本成为 AI 评审的校准基准。
- 行为与验收：① 镜头评审弹窗（`ShotReviewDialog` 内嵌 `HumanVerdictRow`）可直接
  给产物打分 / 收藏，评分可查（`taskImage.humanRating` / `isFavorite` 列；
  写侧端点 `task.setImageFeedback` 带归属校验——历史详情弹窗的评分 / 收藏入口
  **已撤**（#4841：任务详情回归纯查看），`ImageFeedbackRow` 与该端点随消费方
  一起退役，列与校准读数（读侧）保留）；② 人判废的镜头 / 剧本
  不因 AI 判过而放行进下一阶段（与 FR-AG-02「质量停点由人拍板」同口径）：人工裁决是
  **快照式**——镜头带 `rev`、剧本带内容指纹（`scriptDigestOf`），快照与当前内容一致
  才新鲜生效（人再改内容 → 裁决自然失效）；人通过且新鲜 → 定稿豁免 AI 评审，
  人否决且新鲜 → 即使 AI 已定稿也拉回评审循环（达 `REVIEW_MAX_RETRY` 上限保留，
  人的出路是改内容后重新纳入或点通过放行）（规划器 `run-types.ts` +
  引擎 `run-engine.ts`；端点 `run.setHumanVerdict` / `run.setScriptHumanVerdict`）；
  ③ 按维度聚合「人评分 vs AI 维度分」的偏差读数（只读）：人评 0~5 → 1~5 映射
  （达线口径 `HUMAN_PASS_THRESHOLD`），MAE / 判定一致率 / 按维度偏差
  （`review-calibration.ts` 纯函数 + `run.reviewCalibration` 端点，读数内嵌镜头
  评审弹窗），作为调 rubric 提示词的依据；④ 图像评审（FR-QA-07⑤）达上限转人工时，
  落到本条的裁决入口（`ShotReviewDialog` 内嵌 `HumanVerdictRow`）而不是无处可去。
- 角色卡裁决（#2623）：角色卡评审弹窗内嵌同一 `HumanVerdictRow`，否决时可选
  `reextract`（按剧本 + 角色名 + 理由重抽单张角色卡，清旧定妆照 / 表演参考 / 三视图）或 `rewrite`
  （据理由定向改写字段，保留人工微调）；两条都 `rev +1`，旧裁决随 rev 失效。
  视觉字段变化时所有派生资产一起失效并重置三视图完成位，避免旧脸三视图继续注入后续生图。
  规划器自动评审下把「人否决且快照新鲜」的角色纳入 `redo_character`，人通过且新鲜
  则跳过返工。端点 `run.setHumanCharacterVerdict`，写回
  `applyHumanCharacterVerdict`；角色 `rev` 由工坊编辑 / AI 润色递增。
- 边界：人工裁决覆盖**镜头、剧本与角色卡**；收藏复用 `taskImage` 字段，`favorite`
  表仍只挂模型库。
- 落点（现状）：`src/lib/production/review-types.ts`（`HumanVerdict` 形状 + 宽容解析 +
  `applyHumanVerdict` / `applyHumanRating` / `applyScriptHumanVerdict`）、
  `src/lib/production/review-calibration.ts`（校准纯函数）、
  `src/lib/production/run-types.ts`（规划器人工裁决优先）、
  `src/lib/production/review-calibration.ts`（校准纯函数）之前的落点不变，
  `src/components/workshop/HumanVerdictRow.tsx`（共享裁决 + 星评行；
  历史页评分 / 收藏组件 `ImageFeedbackRow` 与写侧端点
  `task.setImageFeedback`（含仓储方法 `patchImageFeedback`）已随 #4841 删除）

#### FR-QA-09 带修改的重跑（局部重绘 / 放大）

- 状态：**已上线**（入口在镜头编辑器「局部重绘与放大」分区，以及项目设置
  「成片规格」的「交付前放大到目标分辨率」；`task.parentId` 追溯链路保留）
- 需求：图「方向对、局部有瑕疵」时不必整张重抽——定稿图上可发起**局部重绘
  （inpaint）**与**放大（upscale）**，两者都是「带修改的重跑」，走既有 task 链路。
- 现状与验收：
  - 镜头编辑器对已有定稿图的镜头提供「局部重绘」（在图上拖框选区域 + 可选新提示词，
    生成黑白蒙版 PNG 并上传到 ComfyUI 输入目录）与「放大 2× / 4×」；工作流只从
    工作流库按声明模式选取（`Inpaint` / `Upscale`），不内置硬编码模板。
  - 新任务带 `parentId` 指回原任务，局部重绘带 `mask`（已上传文件名）与
    `maskRegion`，放大带 `upscaleFactor`；成功后新图写回镜头并把
    `parentTaskId → taskId` 记进 `Shot.reworkHistory`，原任务行不动。
  - 成片规格新增「交付前放大到目标分辨率」：勾选后合成阶段按 lanczos 重采样到
    当前规格的 `W×H`，交付自检（ffprobe 质量闸）核对成片分辨率等于该目标值。
  - 历史任务详情弹窗仍保持纯查看（重绘 / 放大入口在镜头编辑器，不在历史弹窗）。
- 落点：`src/lib/workshop/shot-rework.ts`（模式筛选 / 蒙版矩形 / 追溯入参 / 历史）、
  `src/components/workshop/ShotReworkSection.tsx` 与
  `src/components/workshop/hooks/use-shot-rework.ts`（入口与上传 / 任务观察）、
  `src/lib/film/film-output.ts` 与 `src/components/studio/project-canvas/ProjectFilmOutputSection.tsx`
  （成片交付前放大）、`src/server/film/compose-film-prepare.ts`（lanczos 合成）、
  `src/server/db/schema.ts`（`task.parentId`）与
  `src/components/studio/canvas/ProjectOutputsMetadataSheet.tsx`（来源任务展示）

#### FR-QA-10 硬一致性门禁与角色 / 场景 / 道具圣经

- 状态：部分实现：角色卡归一为圣经资产、生成前锚点检查、生成后色板直方图命中、
  提示词合规、面板与 MCP 只读读数已接；人脸 / 道具 / 画风 embedding 评测器未实现，读数与面板明示「未实现」。
- 需求：让视觉一致性从「看图打分」升级为可量化、可阈值化、可自动返修的硬门禁，防换脸 / 换衣 / 换道具 / 场景漂移。
- 行为与验收：① 角色 / 场景 / 道具圣经是结构化资产：三视图 / 表情包 / 服装套装变体 / 色号 / 道具正反面 / 场景空间图，
  可被系列 / 集 / 镜头**引用**（返回资产本体，不复制字段）；本轮角色卡经 `normalizeBibleAsset` 落资产与锚点，
  道具 / 场景实体化仍属后续；
  ② 生成前做约束检查：本镜声明使用哪些锚点，缺资产或数据模型已支持的结构锚点给可读提示并进返修队列；
  表情包锚点因数据模型无对应字段明示「未实现」，不按缺锚点阻断；
  ③ 生成后按色板直方图命中阈值评分（阈值可配置且版本可追溯）；角色人脸 embedding 相似度 /
  道具出现检测 / 画风 embedding 漂移尚无评测器，明示「未实现」，**不产出伪造分数**；
  ④ 不达标进返修队列，与 FR-QA-05 生视频质检**共用出口**（`groupQcReports`），结果按镜头可追溯；
  ⑤ 缺图 / 解码失败落「没量到」并附可读原因，与「未实现」分开表达，两者都不冒充通过也不判失败；
  ⑥ 分镜评审叠加 `promptLintIssues` 核对视觉圣经 / 额外负面词是否仍在提示词里；
  ⑦ 只读 MCP `workshop_check_consistency(sessionId)` 与界面面板消费同一份读数；纯函数判据与读数生产者均有单测。
- 落点：`src/lib/workshop/consistency-bible.ts`（资产 / 锚点模型与引用解析）、
  `src/lib/workshop/consistency-measure.ts`（色板直方图命中与能力缺口声明）、
  `src/lib/workshop/consistency-gate.ts`（锚点检查 + 阈值评分 + 队列）、
  `src/lib/workshop/qc-report.ts`（与生视频质检共用的报告 / 队列出口）、
  `src/lib/production/prompt-lint.ts`（提示词合规判据，接进 `src/server/agent/review-parts.ts` 的分镜评审）、
  `src/server/workshop/consistency-check.ts`（会话 / 项目读数生产者）、
  `src/server/mcp/workshop-consistency-tool.ts`（MCP 只读工具）、
  `src/components/workshop/ConsistencyPanel.tsx` 与 `ConsistencyCheckSection.tsx`（面板与挂载容器）。
  数据库圣经实体化属后续，不在这里暗改列。
