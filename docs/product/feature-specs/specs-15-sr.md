# 15. 系列与剧集结构（FR-SR）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.15 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

> 北极星「多剧集影视动漫」的结构承载（[overview §1.2 / §5.2](../overview.md)）。
> **容器层已实现（#2477）**：`series` / `season` / `episode` 三表 + `episode.projectId`
> 外链 + tRPC `series` router + 项目主页「系列/季/集」面板。
> **系列角色库已实现（#2508）**：`character` / `episode_character` 两表 + 系列角色库 router
> （角色 CRUD / 本集关联）+ 项目主页「系列角色库」面板 + 与 `production.characters` 的
> 双向同步（提升 / 注入，按 `name` 幂等合并）。
> 项目内场景与镜头已拆入独立表（`scene` / `shot`，外键 + 双写 + 存量回填），
> 系列级风格锚 / 场景 / 镜头模板见 FR-SR-03 的 `seriesAsset` 实体表。

---

#### FR-SR-01 系列（Series）实体与层级

- 状态：已上线（容器层，#2477）
- 需求：一部作品 = 一个系列；层级为 **系列 → 季 → 集 → 创作链路**（剧本 / 角色 /
  分镜 / 镜头）。系列持有跨集共享的东西（角色库、风格锚、场景设定）。
- 行为与验收：① schema 里有 `series` 表，且 `episode` 经外键链到它（不是靠名字匹配）；
  ② 新建一集时可直接**引用**所属系列的角色与风格，不需要重新生成（角色引用已随 #2508 系列角色库
  落地：集经 `episode_character` 引用系列角色，不是拷贝）；
  ③ 删除系列时，其它系列的资产不受影响（`onDelete: "cascade"` 仅清本系列子树，不波及他系列）；
  ④ 现有数据可迁移：既有的 `project` / `production` 归入一个默认系列，迁移后**不丢**（未做自动回填，
  由用户在新面板手动归属，零数据风险）。
- 落点（现状）：`src/server/db/schema.ts`（`series` / `season` / `episode` / `character` /
  `episode_character` 表）、`src/server/api/routers/series.ts`、
  `src/components/studio/project-home/SeriesOrganizer.tsx`（系列 / 季 / 集面板）、
  `src/components/studio/project-home/SeriesCharacterLibrary.tsx`（系列角色库面板）

#### FR-SR-02 季（Season）与集（Episode）

- 状态：已上线（容器层）；季号 / 集号唯一约束已上线，单集目标时长已接入分镜与逐镜生图质量校验及界面偏差读数
- 需求：集有**季号 / 集号 / 排序 / 单集目标时长**；一集 = 一次完整创作链路 + 一部成片。
- 行为与验收：① 列表按 (季号, 集号) 排序（`seasons`/`episodes` 查询已 `orderBy`）；
  **季号与集号的唯一约束**已加（`season_series_number_uniq` / `episode_season_number_uniq`
  两个唯一索引，服务端按「现有最大号 +1」发号，唯一索引兜住并发与显式传号撞号）；
  ② 单集目标时长（`targetDurationSec`）已落并接入分镜与逐镜生图阶段：分镜提示词、质量检查
  与逐镜生图前校验读取项目归属集的目标时长，run 摘要给出「分镜总时长 / 目标时长 / 偏差」
  读数；系列面板可编辑或清空目标时长，镜头检查器「判据提示」显示总时长偏差；量级阈值沿用
  既有口径、不按「正好等于」阻断，目标时长不进入成片合成或 shots 表；
  ③ 集号可调整且调整后顺序与成片导出顺序一致（字段已支持）。
- 落点（现状）：`src/server/db/schema.ts` 的 `episode`（`seasonId`/`episodeNumber`/
  `targetDurationSec`/`status`）、`src/server/api/routers/series.ts`、
  `src/server/agent/review-script-target.ts`、`src/server/agent/run-engine-execs-script.ts`、
  `src/server/agent/run-images.ts`、`src/lib/workshop/storyboard-quality.ts`、
  `src/components/studio/project-home/SeriesOrganizerSections.tsx`、
  `src/components/workshop/ShotJudgementSection.tsx`

#### FR-SR-03 跨集资产复用（角色库 / 风格锚 / 场景库）

- 状态：已上线（角色库实体化 + 引用提示 / 反向查询；风格锚 / 场景 /
  镜头模板实体表与集引用已上线；项目内场景与镜头已迁移为 `scene` / `shot`
  独立表（双写期 + 存量回填脚本 + 镜头模板直接引用 `shot` 行）
- 需求：角色、风格、场景成为**可被多集引用**的实体（引用，不是拷贝）。
- 行为与验收：① 在 B 集引用 A 集的角色后，改 A 集角色卡时给出「该角色被 N 集引用」的提示，
  **不静默改**（改了别的集会跟着变，这件事必须让操作者看见）；**已达标**：角色库面板聚焦
  某角色即显示「该角色被 N 集引用（改动会影响这些集）：S1E1 …」，N 取自 `characterEpisodes`；
  ② 引用关系可查（能列出「这个角色被哪些集用了」）；**已达标**：`series.characterEpisodes`
  反向查询返回该角色被引用的集（含季号 / 集号 / 标题 / 在本集的定位），与正向的
  `episodeCharacters`（某集关联了哪些角色）互为反向；
  ③ **拷贝即失去一致性**：以「复制一份到本集」实现的复用不算本条达标。**已达标**：集经
  `episode_character` 引用系列角色实体，不复制 JSON；
  ④ 风格锚 / 场景 / 镜头模板的同等「可被多集引用」：**已上线**（ISSUE #5215）——
  `seriesAsset` 实体表（kind=style/scene/shot，带 `version` 与 `refCount`）+ `episode_asset`
  引用表；按 ①~③ 同口径验收：引用而非拷贝、反向查询 `seriesAssetEpisodes` 列出受影响集、
  正文变更版本递增且被引用时禁止删除。旧 `series.styleSlug` / `production.scenes` /
  `production.shots` JSON 列保留，逐项录入即可迁移，不自动改写存量。
  ⑤ 视觉圣经作为 `kind=style` 资产的 `data` 录入后，可通过 `film.create` 的 `visualBible` /
  `negativeExtra` 并入每镜正向 / 负向提示词（ISSUE #5283）——不新增 DB 列，与 `styleSlug` 风格锚可同时生效。
  ⑥ **MCP·CLI 可达（ISSUE 7038）**：系列 / 季·集 / 系列资产 / 资产库均有 MCP 最小集
  （列出 / 新建 / 引用 / 解除引用 / 角色提升 / 加入资产库）；会话 `visualBible` / `negativeExtra`
  经 `workshop_set_meta` 写入后并进提示词与成片；`create_session` / `run.start` / CLI `--episode`
  支持把项目挂到 `episodeId`，成片经 `episode.projectId` 归到集；`list_series_assets` 回的资产与界面资产库同源。
  ⑦ **项目内 JSON 列逐项迁移**：`production.scenes` / `production.shots` 的条目拆入
  `scene` / `shot` 独立表，带 `projectId` / `episodeId` / `sceneId` 外键，`shot` 的
  `index` / `approved` / `status` 等关键字段独立成列；写路径双写 JSON 与实体行，新读面从
  实体表还原并在尚未回填的项目回落旧 JSON；`pnpm db:backfill-entities` 回填存量项目并校验
  数量与字段逐项一致；`seriesAsset.kind = "shot"` 可直接保存 `shotId` 引用 `shot` 表同一行
  （引用而非拷贝，`task.shotId` / `filmShot.shotId` 同样是指向 `shot.id` 的外键）。
- 落点（现状）：`character` 实体表与 `episode_character` 关联表（`series` 级角色库，字段对齐
  `Character`）；系列角色库 tRPC router（`characters` / `createCharacter` / `updateCharacter` /
  `deleteCharacter` / `episodeCharacters` / `characterEpisodes` / `linkCharacter` /
  `unlinkCharacter` / `promoteFromProduction` / `injectToProduction`，
  见 `src/server/api/routers/series.ts`）、
  UI 面板 `src/components/studio/project-home/SeriesCharacterLibrary.tsx`；与 `production.characters`
  双向同步：提升 = 项目角色按 `name` 幂等并入系列库并关联本集，注入 = 本集关联角色按 `name`
  合并回项目（同名覆盖字段、不同名追加）。项目场景 / 镜头独立表见
  `src/server/db/schema-series.ts` 的 `scene` / `shot`、映射与同步
  `src/lib/core/production-entities*.ts`、回填 CLI `scripts/db/backfill-production-entities.ts`；
  系列资产镜头模板引用落 `seriesAsset.shotId`。

#### FR-SR-04 剧集级排期与批量（整季调度 / 断点续跑）

- 状态：已上线（#2836 落地，#4009/#4043/#4088 演进）
- 需求：能一次提交**整季 / 跨集**的生成任务，并能从断点继续。
- 行为与验收：
  - 一次提交 N 集 × M 镜：`seriesGeneration.batchGenerateSeason({ seasonId, workflowId })`
    沿季 → 集 → `production.shots` 遍历，按 `(projectId, shotId)` 的 task 存在性
    **幂等去重**——已 SUCCEEDED 的镜跳过、活跃（QUEUED/RUNNING）镜经
    `createQueuedForShotIfNoActive` 原子防重（与单镜生成共用同一事务守卫，
    跨入口不竞态重复入队），只入队失败 / 未生成的镜；返回
    `{ enqueued, skippedSucceeded, skippedActive, invalid }`（坏镜头计 invalid，
    不静默）。断点续跑不靠记忆：中断后重跑，已完成镜数量不变，只补未完成项。
  - 进度按集粒度：`seriesGeneration.seasonGenerationProgress({ seasonId })`
    返回每集 `{ episodeNumber, title, total, done, failed, running, pending }`，
    可读到「第几集 第几镜」。
  - 归属：两口都过 `assertSeasonOwner`（series-shared 共享版）。
  - 前端：`SeriesOrganizer` 剧集面板「整季生成」按钮（选工作流后批量提交），
    进度读 `seasonGenerationProgress`（`use-series-organizer.ts` 收口）。
  - 已知边界：项目内的逐镜批量循环（ShotStudio / VideoStudio /
    useStoryboardPlanner，并发上限 2）保留不动——它们是单项目模式；整季入口
    不改它们的语义。
- 落点：`src/server/api/routers/series-generation.ts`（两个 procedure）、
  `src/server/api/root.ts`（挂载）、
  `src/components/studio/project-home/SeriesOrganizer.tsx`（入口 UI）、
  `src/components/studio/project-home/hooks/use-series-organizer.ts`（取数收口）、
  `src/server/api/routers/series.test.ts`（行为用例）

#### FR-SR-05 剧集元数据与导出（交付清单）

- 状态：已上线（集级 `delivery` 列 + 只读 JSON/SRT 导出；同源 SRT 的多语派生与语版清单；剧集级交付清单 `series.exportDeliveryManifest` + 界面导出按钮 + 集级简介 / 封面编辑）。
- 需求：每集有标题 / 简介 / 封面 / 字幕，并能导出一份**交付清单**。
- 行为与验收：① 导出清单逐集列出：成片路径、镜头版本、字幕 stem、封面与简介；
  `series.exportDeliveryManifest({ seasonId })` 逐集（`episodeNumber` 升序，取 `projectId` → `filmRepository.findByProjectId` 成片）聚合 `{ title, synopsis, coverUrl, filmPath, resolution(film.size), durationSec(best-effort：sum shot.duration / framesPerShot÷fps), fileSizeBytes(fs.stat，不需 ffprobe), subtitleFile(同源 SRT) }`，**缺的字段 null 不臆造**，`seasonId` 归属校验；界面「导出交付清单」下载 JSON；
  ② 封面可指定（`episode.coverUrl`，`series.updateEpisode` 可写），缺省回落集行 coverUrl（空串也有确定行为）；`series.exportDeliveryManifest` 在 `delivery.coverUrl` 与集行 coverUrl 皆空时回落第一镜关键帧（`filmShot.params.firstFrame` / `inputImage`），不指定时确定有默认；
  ③ 字幕来自 `Shot.dialogue` 真对白（没有台词就不出字幕，不回退标题或提示词），与成片同源：`film.subtitleOn` 时按独立字幕轨烧录并导出同份整片 SRT（一句台词一条、毫秒时间轴，词轴优先），清单只记 stem、`generated/films/<stem>.srt` 现读；校对页可编辑并单独重烧字幕段，字幕烧录失败会标记「字幕未烧录」并令交付自检失败。
- 落点（现状）：`episode.delivery` 列 + `series.updateEpisode` 写入（含 `coverUrl` / `synopsis`）+
  `series.exportDeliveryManifest`（`src/server/film/episode-delivery.ts` + `src/lib/production/delivery-manifest.ts`）+
  `GET /api/episodes/[id]/delivery` 只读导出，
  成片落 `generated/films/<id>.mp4`（`src/server/film/compose-film.ts`）
