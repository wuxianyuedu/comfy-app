# 08. 产出与成片（FR-OP）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.8 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-OP-01 产出网格

- 状态：已上线
- 需求：项目产出以网格汇总，大数量不卡。
- 行为与验收：列表虚拟化（`@tanstack/react-virtual`）；产物行来自
  `taskImage`（含封面 / 排序）；空项目有空状态。
- 落点：`src/components/studio/canvas/ProjectOutputs.tsx`

#### FR-OP-02 视频队列弹窗（只读）

- 状态：已上线（批量提交已退役）
- 需求：视频类任务的队列可集中查看；4s 轮询刷新。
- 入口：队列屏顶部操作条「视频队列」按钮（ISSUE #6165）。
- 行为与验收：**只读**——批量提交草稿页签已整格撤掉（#2169），
  本弹窗不再承担提交；点任务进详情（入口以历史视图为准，
  见 #2422）。
  顶栏「刷新」为 24×24 命中区图标按钮（WCAG 2.5.8，#5976）；
  加载失败以 `ui/alert` 错误块呈现：发生了什么 + 可能原因 +
  根因详情 + 「重试」直连重新拉取，成功后清掉旧错误；
  空态走 `ui/empty-state`，说明本队列只显示已提交的 VIDEO 任务、
  新视频在创作台「视频」模式生成（#5976）。
- 落点：`src/components/studio/VideoQueueModal.tsx`、
  `src/lib/media/video-queue-client.ts`

#### FR-OP-03 成片项目

- 状态：已上线
- 需求：成片是独立项目实体：自由建片 / 从统一项目建片；逐镜管理；
  可起跑 / 取消。
- 行为与验收：`filmProject` ↔ `filmShot` 一对多；逐镜关联
  `production.shots[].id` 与 taskId；从项目建片不复制素材、
  只建关联。项目级成片规格存 `ProjectMeta.output` / `production.output`
  （缺省 16:9 / 1080p / 24 fps），项目画布设置可改，建片与自主 run 缺省取它。未接编辑历史前不露出播放 / 撤销 / 重做空操作；时间线明确
  标注只读示意；镜头属性按来源只读展示；底部状态栏只报可核实的
  ComfyUI 连接、视频工作流与 ffmpeg 条件（#5957）。空项目不拿样例冒充产出：
  项目来源且镜头数为 0 时左栏给空态（含去工坊「镜头生图」的出口）；剧本来源的
  样例逐行标「示例」、不出现真实状态徽标（#6100）。
- 落点：`src/server/api/routers/film.ts`、
  `src/components/studio/film/FilmStudio.tsx`

#### FR-OP-04 成片合成（服务端 ffmpeg + BGM）

- 状态：已上线
- 需求：成片可合成出 mp4；可配 BGM。
- 行为与验收：合成走服务端 ffmpeg（`compose-film.ts`）；缺 ffmpeg 时
  **如实提示**「本次仅产出合成清单」，不静默降级；工坊 MCP 的
  `workshop_compose_final(render:true)` 也走同一条 `composeFilm` 管线（`workshop-compose.ts`），
  支持分辨率/帧率并复用已有镜头片段；
  BGM 入口 `/api/film/bgm` 同时提供上传（POST）与曲库列表（GET：内置 `preset:dusk` / `preset:night`
  程序化预设 + 上传曲目，带名字 / 时长 / 标签 / 循环点）；成片持久化 `bgmName` / `bgmVolume` /
  `bgmFadeIn` / `bgmFadeOut` / `bgmLoop`，混音时循环输入（`-stream_loop -1`）、音量、淡入淡出进入滤镜图；
  自主 run 建片未显式指定 BGM 时默认使用程序化配乐 `preset:dusk`；成片视图右栏可选曲、调音量 / 淡入淡出、设循环。
- 字幕轨与样式：字幕文本只来自镜头台词（`dialogue`），没有台词时不出字幕且交付自检只记一条告警，
  绝不回退场景标题或生图提示词；独立字幕轨按「一句台词一条」生成，时间轴优先按 TTS / 配音词轴对齐，
  缺词轴时按句长在镜头时长内分配（源码 `src/lib/film/subtitles.ts`）。成片级统一烧录并写出整片 SRT
  （`film.subtitleSrt` 读 `generated/films/<id>.srt`）；样式预设位于 `src/lib/film/subtitles.ts`
  （白字描边底部安全区 / 黄字黑边 / 竖排），经 `force_style` 下发。字幕烧录失败不再回退无字幕：
  影片记录「字幕未烧录」并把交付自检判失败。成片视图右栏提供「字幕」页签，可改文本 / 起止时间 /
  样式并保存，保存后「重新烧录字幕」只重跑字幕烧录段（读 `<id>.base.mp4` 底片，不重新编码镜头）。
- 成片规格与母版档：缺省交付 16:9 1080p / 24 fps（逐镜视频模型仍按 16 fps / 49 帧生成，成片用 `fps` 滤镜做帧保持；只有显式 `interpolate` 才走 `minterpolate` 插帧）。项目级规格 `{ ratio, clarity, fps }` 存 `ProjectMeta.output` / `production.output`，CLI / MCP 的 `size` / `fps` 可覆盖；9:16 竖屏项目逐镜按竖屏出图与生成，成片不加黑边。重编码显式写 x264 预设：母版档 `-crf 17 -preset slow`、审片档 `-crf 20 -preset medium`（`src/lib/film/film-output.ts`）；镜头画幅与成片比例不一致时合成前写 warn 日志并按黑边兜底，不静默放行。
- 跨镜一致性：成片首帧合成按 `buildShotReferenceInput` 复用角色参考图职责（表演代表帧 / 三视图 / 定妆照回落）与注解，角色定妆照随 `referenceImages` 下发；同角色同场景稳定首帧种子由 `stableShotSeed` 派生（逐镜 `params.seed` 可覆盖），自主 run 逐镜生图与成片首帧同源。视频工作流同时接收角色参考图、接力尾帧与表演参考视频；`reviewShotVideo` 抽首帧 / 25% / 中帧 / 75% / 末帧五帧对照定妆照做多模态评审，先写 ffprobe 实测时长、首帧与定稿图 dHash 汉明距离、帧间差分闪烁分，再把角色漂移写 `videoQC.characterDrift` / `identityScore` / `distortionScore` / `motionAlignment` 与 `reviewPass` 并进入 `IDENTITY_DRIFT` / `REVIEW_FAILED` 返修队列，同时保留 `videoReview` 判定。
- 超时语义：`retry-policy.ts` 只定义「无活动窗口」（缺省 10min，按工作流 `params.timeoutMs` 覆盖）与「绝对上限」（缺省 25min）两个数。WS 执行器按无活动窗口续期，CLI 看门狗读绝对上限；首帧等候每次读到进度变化就续期，连续无活动窗口或达到绝对上限才判超时并补偿撤单。执行器超时落任务终态 `TIMEOUT`，成片监看把镜头标 `TIMEOUT`、原因写超时，run 的逐镜重试摘要与失败文案也如实写「超时」；未知任务状态记一条 warn 后按排队处理，不静默吞掉。
- 选段与时间轴：成片归一化、对白混音、字幕游标、质检期望时长与交付清单时长统一按同一「有效镜头时长」
  （有选段取 `end - start`，否则取整镜时长；源码 `src/lib/film/shot-timing.ts`），选段裁剪后不再逐镜漂移；
  选段镜头的对白音轨按原片 `[start, end]` 区间裁剪并偏移到选段起点，词级字幕同步平移并裁到选段窗口内。
  工坊镜头检查器「生成选段」分区支持片段预览、拖动定位滑杆与「入点取当前 / 出点取当前」回填秒数；
  第一段仍为成片采用段，起止与用途也仍可手填。
- 连续性与五锚：建片时逐镜 `params.characterIds` 写入出场角色 id（与合成前连续性核对共用
  `src/lib/film/shot-params.ts` 的键名常量），核对可取得真实角色数据，相邻两镜出场角色完全不同
  或五锚冲突时给出只读提示。自主 run 拆分镜每镜写入 `anchors` / `dialogue` / `continuityFromShotId`：
  同场景相邻镜五锚逐字继承上一镜、场景切换采用模型新值，缺键由场景标题 / 光线 / 角色服装补齐；
  尾帧接力只在同一场景内 + 同角色 + 前一镜到本镜为硬切时自动把 `continuityFromShotId` 指向上镜
  （首镜留空；run 的 `relay: "off"` 可关闭）；建片只透传 id，生成时 `generateVideoShot` 现场读同片
  前序镜的 `videoPath` 抽尾帧，来源未完成时等待、不回落定稿图，抽帧失败 / 未产出才回落并把
  `continuityNotice` 记在镜头 params 与影片日志（源码 `src/lib/workshop/storyboard-continuity.ts`、
  `src/server/film/tail-frame.ts`、`shot-launch.ts`）。
- 落点：`src/server/film/compose-film.ts`、
  `src/server/film/orchestrator.ts`、`src/app/api/film/bgm/route.ts`

#### FR-OP-05 产物寻址与打开

- 状态：已上线
- 需求：产物落盘规则可预期、可按语义维度整体迁移；打开产物目录有闸门。
- 行为与验收：路径规则唯一出处 `output-paths.ts` / `output-layout.ts`：
  - 任务产物一律 `generated/<mediaType>/<模型名>/<modeCode>/<taskId>/`，
    三级分类由 `artifact-taxonomy.ts` 从库里已有事实派生（媒体类型取产物首项，
    模型名取工作流模型标签、缺则回落工作流名，模式码取工作流默认模式 / 任务类型），
    每段安全化；`TaskImage.localPath` 写对应的 `/api/generated/...` 完整层级地址。
    项目归属只留在 `task.projectId`，不再单独占一层目录。
  - 另有 `generated/materials/`、`assets/`、`character-library/`、
    `films/<id>.mp4`、`films/bgm/` 五个固定子层，形状不变。
  - 删除 / 打开产物目录从库里的 `localPath` 反推，不与写侧各拼一遍；
    打开目录优先 `setting.revealPath`（闸门：存在 + 在检出目录内），
    `comfyapp://` 深链是老路（见 FR-MC-02）；读产物经 `/api/generated/...`。
  - 历史平铺目录的一次性迁移已完成，对应迁移脚本已退役；新库一律直接按三级分类写入。
  - **交付物识别**（`executor-outputs.ts`）：只认**编辑 IO / App Mode 勾选为
    output 的节点**（`workflowTemplate.workflowIO`，子图条目按 `hostNodeId`
    拼成 `host:inner`）；没勾选的节点整格不算产物——images / 视频 / 音频 /
    text / 兜底文件一律不下载落库。IO 配置缺失 / 无勾选时维持旧行为收全部
    输出，避免在没有事实的时候丢产物。日志分别报「有输出的节点 N 个」与
    「可下载产物 M 份」，不用节点数冒充产物数。
- 落点：`src/lib/media/output-paths.ts`、`output-layout.ts`、
  `src/lib/history-detail-actions.ts`
