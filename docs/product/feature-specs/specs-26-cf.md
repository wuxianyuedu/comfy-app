# 26. 代码成片（FR-CF）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.26 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

> 「合同即代码」的确定性成片层（工作台「代码成片」入口）：与工坊 FR-WP 的提示词
> 驱动生成并列，同一份合同经静态 QA → 编译渲染计划 → 逐镜渲染 → 成片合成。
> 优先级与取舍见 [使用与排期](../../guides/codefilm-usage.md)；成品验收清单见
> [质量评审清单](../../guides/codefilm-quality-review.md)；API 层的能力不默认等于
> 工作台已可操作，状态逐条如实写在下面（词表见 catalog §1）。

---

#### FR-CF-01 制片合同 schema 与内置注册表

- 状态：已上线
- 需求：一份结构化合同是 LLM 与渲染器之间的唯一契约；所有可选词汇集中登记、按 id 引用。
- 行为与验收：① `codeFilmContractSchema` 是唯一 schema，类型从 `z.output` 派生；
  ② 合同字段覆盖 `meta` / `layout` / `shots` / `sets` / `props` / `characters` /
  `render` / `timeline`（含 `cuts`）/ `qaRules`；③ 内置注册表按形状收口——切点 / 构图 /
  运镜 / 线稿档位 / 角色 / 配色 / 天穹 / 场景预设各有唯一登记处，正式叫法见
  [术语表 §9](../../glossary.md)；④ 引用了未登记 id 的合同在 QA 阶段报出 `path`，不在渲染期静默；
  ⑤ 角色支持两种形态：参数化角色（体型 / 头 / 眼 / 发 / 服装）与内置 VRM 角色
  （`characters[].modelRef` 指向 `seed_san` / `vrm1_constraint_twist`；VRM 外观参数仅作元数据保留；
  未登记 `modelRef` 在合同解析期带字段路径拒绝），
  外观签名按 `modelRef` 或参数派生供跨镜一致性 QA 使用；⑥ 字段语义与渲染计划编译口径以
  `src/lib/codefilm/` 的实现为准，本目录不复制实现细节。
- 落点：`src/lib/codefilm/contract-schema.ts`、`builtins.ts`、`builtin-*.ts`、`render-plan.ts`。

#### FR-CF-02 代码成片工作台

- 状态：已上线
- 需求：不写 JSON 也能管理成片并提供最小编辑面；合同 JSON 文本域仍保留为兜底入口。
- 行为与验收：① 侧栏成片列表（标题 / 版本 / 更新时间）与「新建」（内置两镜模板）；
  ② 标题可改、合同草稿可编辑、保存产生新版本且不覆盖历史；③ 资产目录点选把内置 id
  写进草稿；④ 静态校验结果除顶部 issues 列表外，还按字段路径归属到切点行与镜头卡，
  命中的控件给出 warning 边框并就地显示原因；⑤ 剪辑节奏支持切点增删与编辑（边界帧
  下拉、kind 下拉，软切时可编辑 `transitionDurationFrames`，硬切隐藏该字段）；⑥ 镜头
  字段支持逐镜与批量设置 `lineQuality` / `cameraSpec.composition` / `cameraSpec.move`，
  默认值按合同默认回显（不写入即保持默认）。
- 落点：`src/components/studio/codefilm/CodeFilmWorkspace.tsx`、`AssetPalette.tsx`、
  `CodeFilmShotCard.tsx`、`code-film-cut-editor.tsx`、`hooks/use-codefilm-workspace.ts`、
  `src/lib/codefilm/draft-edit.ts`。

#### FR-CF-03 静态 QA 与编译预览

- 状态：已上线
- 需求：渲染前用同一套判据回答「合同合不合法、编译成什么样」，不靠真渲染去试错。
- 行为与验收：① `validate` 返回逐条字段路径与原因，不通过不抛错，由调用方决定重试；
  ② `compile` 回吐补齐默认值的规范化合同；③ `toShots` 给出合同→工坊镜头预览，不写
  production；④ 剧本→合同生成（`generate`）只存在于 API 层，工作台没有对应按钮，
  因此该子块按「已上线（API）」读，不冒充用户可见能力。
- 落点：`src/lib/codefilm/qa-rules.ts`、`qa-cuts.ts`、`geometry-qa.ts`、
  `contract-compiler.server.ts`、`contract-to-shots.ts`、`src/server/codefilm/mcp-compile.ts`。

#### FR-CF-04 逐镜渲染与历史

- 状态：已上线
- 需求：用户显式触发某一镜的渲染，能看进度、取消、从多版里挑一版采用。
- 行为与验收：① `renderShot` 建一行历史后交进程内串行运行器，立即返回 PENDING 行；
  ② 进度经 SSE 推送（`use-codefilm-render-streams`），不新增第二套状态体系；
  ③ `cancelRender` 对排队中与进行中都生效，进行中的进程树按宿主既有的回收出口整树收；
  ④ `adoptRender` 只挪采用指针、不删历史；⑤ 工作台镜头卡展示逐镜历史与采用态；
  ⑥ 机器面同批可达：MCP 提供 `codefilm_start_render` / `codefilm_get_status` /
  `codefilm_cancel` / `codefilm_get_film` 四个薄工具，CLI 提供 `pnpm agent:codefilm start`
  与 `status` 两个子命令；合同可直接启动逐镜渲染、有界轮询进度（等待到上限回 `pending`，
  与真实失败分开）、取消、取回成片地址 / 磁盘路径与各镜采用版本，不重建执行栈；
  三个既有合同工具（生成 / 校验 / 预览）失败统一 `{ ok:false, error, issues }`。
- 落点：`src/server/api/routers/code-film.ts`、`src/server/codefilm/render-runner.ts`、
  `src/server/codefilm/machine-surface.ts`、`src/server/mcp/codefilm-tools.ts`、
  `scripts/platform/agent-codefilm.mjs`、
  `src/components/studio/codefilm/hooks/use-codefilm-render-streams.ts`。

#### FR-CF-05 渲染后端

- 状态：已上线
- 需求：同一份合同按 `render.backend` 走不同后端；无 Blender 的机器也要有可读的预览出口。
- 行为与验收：① `blender` 为主链（逐帧 PNG → ffmpeg 合成 mp4，含线稿 / 运镜 / 切点）；
  ② `three` 为快速预览（headless Chromium 渲首帧采样 → ffmpeg 合成），不需要 Blender；
  ③ `ffmpeg` 后端按 `RenderPlan` 的滤镜图合成；④ 缺渲染器时返回 `PRECONDITION_FAILED`
  并给可读提示（含补装命令），工作台显示提示、不白屏；⑤ CI 每日档在 E2E 之前安装
  ffmpeg 与 headless shell 作为前置，E2E 判据本身不变；⑥ 线稿样式 `render.lineStyle`
  （`clean_anime` / `manga_ink` / `sketch` + 覆盖 `width` / `taper` / `jitter` / `opacity` /
  `paperGrain` / `paperMode`）：不写 `lineStyle` 的旧合同编码与描线不变；`paperMode` 提供
  `dots`（网点）与 `watercolor`（水彩边缘）两档确定性纸面颗粒，颗粒在编码一步叠加；
  ⑦ `blender` 主链支持 VRM 角色：`characters[].modelRef` 经仓库固定载荷
  `scripts/renderer/blender/addons/VRM_Addon_for_Blender-4_10_5.zip`（MIT）导入内置 VRM 资产
  （`scripts/renderer/blender/assets/vrm/`，VRM Public License 1.0，来源与许可见该目录 README），
  MToon 材质自动补 `facet` AOV 以继续走 Sobel 墨线；humanoid 骨骼映射合同动作
  （walk / idle / wave / sit / turn / jump / look_down），shape key 驱动口型 / 表情
  （动作 `viseme` / `emotion`）；`three` 快速预览经 `@pixiv/three-vrm` 加载 VRM；
  缺插件 / 资产 / 骨骼时报可读错误，不静默降级为参数化角色。
- 落点：`src/server/codefilm/render-blender.ts`、`render-three.ts`、`render-video.ts`、
  `scripts/renderer/blender/`、`scripts/renderer/blender/engine/vrm_character.py`、
  `src/server/codefilm/three-page-script.ts`、`src/lib/codefilm/render-filtergraph.ts`、
  `src/lib/codefilm/builtin-line-styles.ts`。

#### FR-CF-06 成片合成与播放

- 状态：已上线
- 需求：把选中的逐镜片段拼成一部成片，并在工作台直接观看。
- 行为与验收：① `compose` 按每镜采用版（无采用时取最近成功）拼接，ffprobe 自检时长；
  ② 工作台「成片」区展示当前成片、本次合成结果与快速预览，视频走统一媒体基元；
  ③ 产物地址与磁盘根只有一处定义，写入与读取同一映射；④ 无可合成素材时给出空态说明，
  不静默生成空文件。
- 落点：`src/server/codefilm/compose-codefilm.ts`、`src/lib/media/output-paths.ts`、
  `src/components/ui/media-thumbnail.tsx`、`CodeFilmWorkspace.tsx`。

#### FR-CF-07 渲染成本估算与排期

- 状态：已上线
- 需求：排片前看得见代价——按每镜固定开销 + 帧单价给出粗估，并给出整片求和与
  队列读数，而不是承诺耗时。
- 行为与验收：① 单价按 1080p 实测标定（2026-12-26 120 帧 1080p 复测：干净档约
  0.87 秒/帧、Freestyle 增强约 1.06 秒/帧），按线稿档位分档；
  ② 短样片会被固定启动成本摊成高单价，估算法明确以 ≥100 帧样片重测为准；
  ③ 估算是工作台读数，不是闸门，不影响是否允许渲染；④ 工作台顶部显示
  「本片预计 X 分钟」= 各镜估算之和，并显示队列读数（已完成 / 进行中 / 排队中的
  帧数与预计剩余时间，随渲染流进度更新）；⑤ 独立使用与排期文档见
  [guides/codefilm-usage.md](../../guides/codefilm-usage.md)，其中的数值与实现同源。
- 落点：`src/lib/codefilm/render-budget.ts`、`src/components/studio/codefilm/CodeFilmBudgetSummary.tsx`、
  `src/components/studio/codefilm/CodeFilmFilmTab.tsx`、`tests/codefilm-render-budget.test.ts`、
  `docs/guides/codefilm-usage.md`。

#### FR-CF-08 季合同拆集与逐集入队

- 状态：已上线
- 需求：一份季合同拆成多集，复用既有批量入队链路，不另起一套队列。
- 行为与验收：① `seasonPreview` 校验跨集帧时钟与引用，只预览不落库，并逐集返回集号 / 标题 /
  帧区间 / 校验问题，供工作台拆集表直接展示；② `renderSeason` 落 production.shots 并复用
  `seriesGeneration.batchGenerateSeason`（支持可选 `episodeNumber` 只入队指定集）；
  ③ 代码成片工作台「季」页签可选季、粘贴季合同 JSON、查看拆集预览表与逐集进度，提供每集
  「入队」按钮与「整季一键入队」；校验不通过或未绑定项目的集禁用入队；④ 视图层不新增 IO，
  预览 / 落库走 `codefilm-client`，选季 / 进度查询 / 入队动作都在 hooks 中消费。
- 落点：`src/lib/codefilm/season-contract.ts`、`src/lib/codefilm/codefilm-client.ts`、
  `src/server/codefilm/season-orchestrator.ts`、`src/server/api/routers/code-film.ts`、
  `src/server/api/routers/series-generation.ts`、`src/components/studio/codefilm/CodeFilmWorkspace.tsx`、
  `src/components/studio/codefilm/CodeFilmSeasonPanel.tsx`、
  `src/components/studio/codefilm/hooks/use-codefilm-season.ts`。

#### FR-CF-09 程序化配乐（L3 声音）

- 状态：已上线
- 需求：成片可选内置程序化配乐，不依赖外部素材或服务。
- 行为与验收：① `render.musicRef` 可选 `dusk` / `night`（省略 = 无声）；
  ② `composeCodeFilm` 在 `musicRef` 存在时按成片时长（已扣软转场）起 Blender 无头跑
  `scripts/renderer/blender/score.py` 生成 48kHz 立体声 WAV，再以 `-c:v copy -c:a aac -shortest`
  mux；生成或混流失败抛错、不写 `finalVideo`；③ 同一时长与预设两次生成 WAV 逐字节一致；
  ④ 草稿补丁 `DraftPatch.musicRef` 支持写入 / 删除；⑤ 工作台资产面板可选 `dusk` / `night` / 无声并回显当前值，
  当前成片与本次合成成片的 `<video>` 不默认静音，带 aac 音轨时直接出声。
- 落点：`scripts/renderer/blender/engine/music.py`、`engine/score.py`、
  `scripts/renderer/blender/score.py`、`src/lib/codefilm/contract-schema.ts`、
  `src/lib/codefilm/draft-edit.ts`、`src/server/codefilm/compose-codefilm.ts`、
  `src/components/studio/codefilm/AssetPalette.tsx`、`CodeFilmWorkspace.tsx`；
  工坊成片复用同一组 `dusk` / `night` 预设名，由 `src/server/film/bgm-procedural.ts` 以确定性
  48kHz 立体声 WAV 合成并提供 `preset:` 曲库条目（无 Blender 也可用）。
