# 04. 工坊（FR-WP）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.4 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

> 链路流程（阶段图 / 分叉 / 失败出口）以
> `docs/guides/feature-workshop-flow.md` 为功能方向口径；本节只钉需求与验收。

---

#### FR-WP-01 六阶段流水线

- 状态：已上线
- 需求：工坊以六阶段组织创作：① 剧本 → ② 角色卡（含定妆照）→
  ③ 场景分镜 → ④ 镜头生图 → ⑤ 视频生成 → ⑥ 成片合成。
- 行为与验收：阶段定义只有一份（`STAGE_DEFS`），阶段标题与导航同源；
  每阶段有独立编辑面与完成度记账（`computeStageRatios`）。
- 落点：`src/components/workshop/stage-config.ts`、
  `src/components/workshop/WorkshopPipeline.tsx`

#### FR-WP-02 阶段导航与缺失素材提示

- 状态：已上线
- 需求：阶段顺序是**推荐流不是闸门**；右栏提示下游阶段缺失的素材。
- 行为与验收：缺前置素材时给温和提示（如「先在剧本阶段编写」），
  **不静默阻断也不放行造假**：确需前置的操作（如剧本为空就提取角色）
  按钮禁用 + 原因文案。
- 落点：`src/components/workshop/WorkshopStageRail.tsx`、
  `WorkshopAside.tsx`、`stagePrereq`

#### FR-WP-03 本地生成通道（ComfyUI 工作流）

- 状态：已上线
- 需求：镜头生图 / 视频生成可走本机 ComfyUI：入口
  `generate.generate`（tRPC）→ 写 task 行 → 入队 → SSE 回写。
- 行为与验收：本地通道**无内置模板**，唯一可执行来源是工作流库
  （没选工作流时给阻断文案）；进度与执行日志经 SSE
  `/api/tasks/:id/stream`；未落到端口的输入在发起前提示（哪些设置本次未生效）。
- 落点：`src/lib/workshop/generation-client.ts`（`startLocalGenerate`）、
  `src/server/api/routers/generate.ts`

#### FR-WP-04 API 直连通道（远端模型 relay）

- 状态：已上线
- 需求：同一两阶段可走远端模型：`POST /api/workshop-api/generate` relay，
  异步任务靠轮询推进。
- 行为与验收：分叉只发生在镜头生图 / 视频生成两阶段；密钥只在服务端
  （浏览器只见脱敏视图）；远端 API 未配置时通道按钮标注「未配置」并给引导。
- 落点：`src/app/api/workshop-api/generate/route.ts`、
  `src/lib/workshop/generation-client.ts`（`apiGenerateImage` 等）

#### FR-WP-05 草稿持久化（本地 + 服务端镜像 + 项目索引）

- 状态：已上线
- 需求：任何阶段编辑都持久化；清缓存 / 隐私模式 / 存储重置都不丢内容；
  人 / AI 共写同一份生产数据时，谁也不整片盖掉对方写的内容。
- 行为与验收：600ms 防抖写 localStorage（`comfyapp.workshop.draft.<项目id>.v1`）
  与服务端镜像（`workshopDraft` 表）；卸载时立即落盘；切项目先落盘当前再读目标；
  服务端真值优先但只覆盖「本地为空」的项目；**服务端镜像不含**工坊选定的
  `workflowId` / `videoWorkflowId`（本机设备选择，只落本地）。
  写穿到 `production` 表（画布物化的那一份）时**只发相对挂载基线真改过的字段**：
  缺键的列不动，于是界面里没有的角色卡 / 场景 / 分镜不会把 AI 侧写入的清空
  （#5147）。整份快照写入带 `baseUpdatedAt`，库里更新时跳过并回 `stale`
  （界面提示「服务端内容已更新」）；挂载时若服务端严格更新则采纳其内容
  （本机设备选择保留）。stale 提示条附**可读差异摘要**：采纳前列出哪些区块不同
  （剧本字数、角色卡 / 场景分镜 / 镜头条数或内容不同、已出图镜头数），
  采纳 / 忽略仍是显式动作，不自动覆盖（#5530）。
- 落点：`src/lib/workshop/draft-store.ts`、
  `src/app/api/workshop/draft/route.ts`、`src/server/workshop/draft-repository.ts`、
  `src/lib/production/payload.ts`（窄写入与采纳判据）、
  `src/app/api/production/route.ts`

#### FR-WP-06 定妆照与镜头参考图上传到 ComfyUI 输入目录

- 状态：已上线
- 需求：角色卡的定妆照可上传并供本机生图引用；镜头生图支持多张参考图
  （首张为主图，1~16 张，#4355）。
- 行为与验收：上传把本机图放进 ComfyUI 输入目录再引用
  （`prepareShotReferences`：镜头级多选优先，留空回落出场角色的定妆照）；
  失败有错误条，不静默丢图。多参考图按契约槽位逐张下发，张量图片入口由
  执行期图增强自动补 LoadImage，不针对单个工作流做特殊处理。界面手动生图与自主 run
  共用 `buildShotReferenceInput`（`src/lib/workshop/reference-roles.ts`）：参考图来源顺序、
  逐槽职责注解与默认禁带项、角色 LoRA 同源；远端通道上限 8 张，截断时在生成面板列出
  被忽略的参考图，超过本地 16 张槽位上限同样给出提示。
- 落点：`src/app/api/workshop-local/prepare/route.ts`、
  `src/lib/workshop/`（shot references）、
  `src/lib/comfyui/reference-loader-augment.ts`

#### FR-WP-07 服务端编排（5 阶段 orchestrator）

- 状态：已上线（MCP 驱动，与 run 引擎同一条链路）
- 需求：服务侧有一条 5 阶段编排（脚本 / 角色 / 分镜 / 生图 / 生视频）+ 成片合成，
  由 MCP 工具调用；媒体阶段与界面、自主 run 共用同一套服务端函数。
- 行为与验收：编排是纯函数流水线（`src/server/workshop/orchestrator.ts`）；
  会话落 `workshopSession` 表。媒体阶段是薄封装：
  ① 生图与界面 / run 共用 `planShotImage` 提示词、参考图、LoRA、负向词与种子口径，
  经 `workflow-run.server` 入队应用任务系统（不再直连 ComfyUI 或外部 API 通道自轮询）；
  ② 生视频走应用成片管线（`createFilmFromProject` + `startFilm`），镜头记 `film:<id>`，
  查询 / 取消读同一张任务表与影片表；
  ③ 同一张分镜经 MCP、界面、run 生成的提示词、参考图、负向词与种子一致。
  成片入口 `workshop_compose_final` 复用应用内成片管线
  （`src/server/film/workshop-compose.ts` → `composeFilm`）：默认只写合成清单，
  `render:true` 时可指定 `resolution`（`1k`/`2k`/`4k`，别名 `720p`/`1080p`/`1440p`/`2160p`/`4K`，缺省 16:9 1080p）
  与 `fps`（1–120，缺省沿用项目规格 / 24 fps），并可显式指定 `encodeProfile`（`master` / `review`）与
  `interpolate`；统一转码、保留并混入音轨/字幕/BGM、走 ffprobe 质量闸与交付自检；
  缺镜默认 `strict:true` 不建片不产出并列出缺镜镜号与原因；提交前同步预检零镜头与结构缺镜，
  失败直接回可行动错误且不建后台任务；会话 `stage` 只由内容推导（有分镜才可能进 `final_edit`），
  零镜头会话不会因调用 `compose_final` 被推进到 `final_edit`。
- 落点：`src/server/workshop/orchestrator.ts`、`src/server/workshop/orchestrator-media.ts`、
  `src/server/workshop-media/shot-media.server.ts`、`src/server/workshop-media/shot-media-status.server.ts`、`src/lib/workshop/shot-media-plan.ts`、
  `src/server/mcp/workshop-mcp.ts`、`src/server/film/workshop-compose.ts`

#### FR-WP-08 AI 自主执行 run（项目主页操纵台）

- 状态：已上线（自主 run 全链路；分镜致命项阻断、花费记账与超限停点、片段级审批与合成前停点）
- 需求：项目主页提供 AI 自主成片操纵台：启动 / 暂停 / 恢复 / 审批 /
  取消，以及文本评审与单镜重生成。
- 行为与验收：① run 生命周期有服务端真值（`production.run` 列）；
  控制面齐全（`run` router：status / start / pause / resume / approve /
  cancel / reviewShot / reviewCharacter / regenerateShot）；界面只投影不私存；
  ② 分镜致命项（无分镜 / 全部镜头无角色 / 时长之和为 0 / 角色引用不可达）在逐镜生图前阻断并落可读错误；
  ③ 片段级审批：成片镜头决定默认 pending，可逐镜批准 / 驳回并写理由，被驳回镜头只重出该镜，
  全部批准后停在合成前独立停点；`approvalMode=auto` 可自动跳过人工停点但保留人工驳回；
  ④ run 记账 `spend`（任务耗时归集、单价折算或本机 GPU 秒），付费动作前超上限落
  `awaiting_approval` 并说明原因，操纵台可追加预算继续或停止；花费条与机器面状态同形。
- 落点：`src/server/api/routers/run.ts`、`src/server/agent/run-engine.ts`、
  `src/server/agent/run-engine-tick.ts`、`src/server/agent/run-spend.ts`、
  `src/lib/film/clip-approval.ts`、`src/lib/production/run-spend.ts`、
  `src/server/api/routers/film.ts`、`src/components/agent-run/RunControlBar.tsx`、
  `src/components/studio/film/FilmStudioShotFields.tsx`、`src/components/studio/project-home/`

#### FR-WP-09 剧本导入双入口

- 状态：已上线
- 需求：剧本阶段支持把本机 `.md` / `.txt` 剧本文件导进来：点「导入剧本」选文件，
  或直接把文件拖到剧本页 —— 两个入口走同一个漏斗，失败一律保留现有剧本。
- 行为与验收：① 两个入口共用 `useScriptImport` 的 `handleScriptFile`
  （`src/components/workshop/hooks/use-script-import.ts`）；「导入剧本」按钮打开
  `scriptPicker`，拖拽区由 `useDropZone` 提供（与工作流库导入同一份）；
  ② 扩展名守卫：非 `.md` / `.txt` 不覆盖当前剧本并给提示；
  ③ 空文件（trim 后为空）与读取失败都提示原因并**保留现有剧本**，不静默清空；
  ④ 拖拽高亮沿投放区既有形状（`outline` + 文档流内提示条），不造绝对定位覆盖层。
- 落点：`src/components/workshop/hooks/use-script-import.ts`、
  `src/components/workshop/WorkshopStageBody.tsx`；
  回归：`src/components/workshop/script-drag-import.test.ts`

#### FR-WP-10 生成模型选择统一

- 状态：已上线
- 需求：工坊所有用模型的入口统一用同一个级联选择器（先选模式、再选模型），
  候选与「测试模型」页同一份；本地 ComfyUI 工作流以「本地模型」候选出现。
- 行为与验收：① 提取 / 定妆照 / 镜头生图 / 视频等入口共用 `ModelCascadeSelect`
  （`src/components/workshop/ModelCascadeSelect.tsx`），不另立第二套选择器；
  ② 候选经 `useModelCatalog` 装配，本地工作流取 `wf::<id>`、远端取模型名，
  文本（`chat`）无模式维度只显示模型下拉；
  ③ 无候选时给可行动提示（窄栏用 short 版文案）；
  ④ 选中值随工坊草稿持久化。
- 落点：`src/components/workshop/ModelCascadeSelect.tsx`、
  `src/components/workshop/hooks/use-model-catalog.ts`；
  回归：`src/components/workshop/model-cascade-wiring.test.ts`

#### FR-WP-11 角色卡组成

- 状态：已上线
- 需求：角色卡由两块组成 —— 「角色描述」与「角色定妆照」，卡内各自成节；
  角色提取或新建后引导去生成定妆照。
- 行为与验收：① 角色卡编辑面有「角色描述」与「定妆照」两个小节标题
  （`CharacterDesigner` 一族拆件后仍各在其位）；② 定妆照区挂
  `CharacterPortraitStudio`，可生成 / 导入 / 从候选中挑选；
  ③ 提取或新建角色后给出生成定妆照的引导；
  ④ 界面提取与自主 run 共用同一角色提取 schema 与提示词（字段含年龄 / 性别、外貌、服装、性格、气质、风格标签），
  动画项目的 `appearance` 要求逐项写明发色 / 发型 / 瞳色 / 体型 / 标志性服饰，且可被角色特征标签提取器解析出发色与瞳色；
  ⑤ 定妆照提示词带固定立绘约束（角色设定图、单人、全身站姿正面、纯色背景、无文字水印），
  不把性格 / 气质写成 `mood:` 词；界面、自主 run、MCP 服务端角色生图统一默认竖版 `2:3`（可显式覆盖），
  不跟成片画幅，与 `characterPortrait-v1` 的「单人主体 / 全身立绘构图」评审维度对齐。
- 落点：`src/components/workshop/CharacterDesigner.tsx`、
  `src/components/workshop/CharacterCardEditor.tsx`、
  `src/components/workshop/CharacterPortraitStudio.tsx`、
  `src/lib/workshop/character-extract-prompt.ts`、`src/lib/workshop/portrait-prompt.ts`；
  回归：`src/components/workshop/model-cascade-wiring.test.ts`、
  `src/lib/workshop/character-extract-prompt.test.ts`、`src/lib/workshop/portrait-prompt.test.ts`、
  `src/lib/workshop/shot-media-plan.test.ts`

#### FR-WP-12 剧本阶段聚焦视图（ISSUE #5395）

- 状态：已上线（ISSUE #5395）。
- 需求：剧本阶段界面信息过载——AI 自主成片横条、右侧「缺失素材 / 生成模型 / 资源库」与剧本写作无关。参考
  Arc Studio / Final Draft 的 Focus Mode：当前阶段只留所需面板，其余默认隐藏。
- 行为与验收：① 剧本阶段默认只保留顶栏（项目身份 + 进度）、阶段轨道与中间剧本内容；
  ② `RunControlBar` 与 `WorkshopAside` 在该阶段隐藏，网格同步退掉 308px 空列；
  ③ 提供「显示完整视图 / 聚焦剧本」开关，纯视觉、不写草稿，隐藏的能力随时可取回；
  ④ 其它五个阶段恒为全量视图，切换阶段自动恢复；⑤ 按硬规则 31 附真实运行截图（明暗两态）回帖。
- 落点：`src/components/workshop/WorkshopPipeline.tsx`（`focused` 派生 + 两处条件渲染 +
  网格列数分支），`src/components/workshop/script-stage-focus.test.ts`（源码契约）。

#### FR-WP-13 共享阶段页框架 + 镜头生图商业化样板（ISSUE #5398）

- 状态：已上线（ISSUE #5398）。
- 需求：工坊 UX 参照 Arc Studio / Final Draft / Runway / Adobe 这类专业创作工具——强信息层级、
  单一主 CTA、克制留白、上下文引导；先把镜头生图阶段做成样板，其余阶段按同一框架后续推广。
- 行为与验收：① 新增纯展示外壳 `StageFrame`，统一标题 / 说明 / 段位胶囊 / 提示区 / 内容的层
  级与 DOM 层数，六段共用且段级标题档位全工坊唯一；② 镜头生图工具栏收成「配置（模式 + 模型 +
  模型适配）→ 参数（尺寸 + 折叠的高级）→ 唯一主 CTA（批量生图）」三层，主操作放在镜头列表之前；
  ③「下一阶段」降为 ghost 并移到收尾行，与状态说明同级但不同权重；④ 空态保持引导文案与前置阶段
  提示，不新增第二主操作；⑤ 六段生成逻辑、阶段名、提示文案、可访问名与现有测试契约不变。
- 落点：`src/components/workshop/StageFrame.tsx`（纯展示）、`WorkshopStageBody.tsx`（套壳）、
  `ShotStudioToolbar.tsx`（三层排布）、`ShotStudio.tsx`（收尾行与根布局）、
  `workshop-heading-structure.test.ts`（段级档唯一位置改指外壳）。

#### FR-WP-14 长剧本按场景分批提取与评审

- 状态：已上线
- 需求：长剧本不再按 8000 / 4000 字符静默硬切，角色提取、分镜提取、镜头评审都按场景取上下文，
  超长时向用户与 run 日志明确交代处理范围。
- 行为与验收：① `src/lib/workshop/script-parser.ts` 提供 `splitScriptScenes` /
  `planScriptExtraction` / `runScriptExtraction`，按场景标题切块并按 8000 字预算装批（不拆场景）；
  ② 界面提取、服务端 orchestrator、自主 run 的 `execCharacters` / `execStoryboard` 都逐批调用并合并，
  每批带上一场两句前情摘要；③ 单场超预算时只送该场前 8000 字并停止后续场景，
  回包（`notice` / 状态）、`logger.warn` 与 run 步骤摘要点名「第 N 场之后未处理」「只处理了前 N 个场景」；
  ④ 镜头评审与重写按镜头 `sceneHeading`（或 `sceneId` 反查）取所在场景块，角色评审按角色名筛选出现场景，
  整本剧本评审与改写不再切 8000 字；⑤ 20000 字符 6 场剧本两条提取通道都能拿到第 6 场角色与镜头。
- 落点：`src/lib/workshop/script-parser.ts`、`src/lib/workshop/character-extract-prompt.ts`、
  `src/lib/workshop/storyboard-prompt.ts`、`src/components/workshop/hooks/use-character-flows.ts`、
  `src/components/workshop/use-storyboard-extract-flow.ts`、`src/server/workshop/orchestrator.ts`、
  `src/server/agent/run-engine-execs-script.ts`、`src/server/agent/review-parts.ts`、
  `src/server/agent/review.ts`；回归：`src/lib/workshop/script-batches.test.ts`、
  `src/server/agent/review-script-context.test.ts`。
