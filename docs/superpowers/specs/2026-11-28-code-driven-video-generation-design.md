# 代码驱动视频生成（CodeFilm）：设计规格

> 本文定义「先生成代码、再由代码生成视频」能力在本项目中的**边界、数据流与分期**，不含逐步实现脚本。
> 参考范式：ONE SWEEP · 一掃（https://github.com/anstapnever/one-sweep）——78 秒日漫打斗，
> 全片由 Claude Code 写 Three.js 逐帧渲染，无 AI 生图 / 生视频。
> 代码落点为可读性索引；门禁与口径一律以 `docs/standards/` 与 `AGENTS.md` 为准。

## 1. 背景与判据

用户口径：**先生成代码、再由代码生成视频**，并要求后续能产出「含打斗场景的动漫剧集视频」，
即需支持复杂分镜、动作编排、多镜头连续生成。

现状核对（2026-11-28）：

| 事实                                                                                                 | 出处                                                   |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 工坊六阶段：剧本→角色→分镜→生图→视频→成片；生图 / 生视频共用一条链路                                 | `docs/guides/feature-workshop-flow.md`                 |
| 本地生成唯一入口 `createWorkflowRunTask()`；执行载荷恒为工作流库 `rawJson`，无内置模板               | `src/lib/workshop/workflow-run.server.ts`              |
| 唯一队列是 `task` 表 + `executor-dispatch.ts`（`MAX_CONCURRENCY=1`），kick 只省节拍                  | `src/lib/comfyui/executor-dispatch.ts`                 |
| 逐镜批处理与成片已有：`startFilm()` / `film-watch.ts` / `compose-film.ts`                            | `src/server/film/`                                     |
| 分镜真值是 `production.shots`（JSON 列，形状由 Zod 派生），已有 `duration/motion/transition/clipUrl` | `src/lib/workshop/types.ts`、`src/server/db/schema.ts` |
| 外部 AI 已有端到端边界：MCP 15 工具 + `production-bridge.ts`                                         | `docs/workshop-mcp.md`                                 |
| Agent 的 `generate_shot_images` 是 stub，返回「需手动触发」                                          | `src/lib/agent/executor.ts`                            |
| 仓库**没有**任何「代码/脚本生成 → 驱动渲染」的实现；视频节点靠自定义节点包解析（只读 AST）           | `src/app/api/custom-nodes/route.ts`                    |

**判据**：缺的不是渲染引擎，而是 ONE SWEEP 那套「制片合同 + 单一真相源 + 自动 QA + 文件所有权」的
**生产范式**。本能力的第一形态应是「代码作为编排程序」，而非引入第二套渲染栈。

## 2. 两种范式与选择

| 读法                   | 「代码」是什么                                                                      | 渲染者                                                     | 与现有架构                         | 风险                         |
| ---------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------- | ---------------------------- |
| A · 编排程序（主干）   | 受 Schema 约束的声明式**制片合同**：共享地图 + 镜头表 + 时间轴 + 动作节拍 + QA 规则 | 合同编译成 `RunWorkflowInput`，驱动 ComfyUI / API 逐镜生成 | 完全复用 task 表、执行器、成片链路 | 低                           |
| B · 渲染器（可选后端） | 真正的 Three.js / WebGL 场景代码                                                    | headless Chrome 逐帧渲染 → ffmpeg                          | 新增渲染运行时，不经过 ComfyUI     | 高（新依赖、沙箱、GPU 竞争） |

**决定**：以 A 为主干；把渲染后端抽象成可插拔接口，Phase 3 挂 B 作为「代码渲染后端」，
两者共用同一份合同与 QA 门禁。这样打斗场景既能用模型生成，也能用纯代码渲染。

## 3. 总体架构

```
导演 LLM / 用户
      │  生成（受 Schema 约束）
      ▼
制片合同 Contract ── 唯一真相源 ── 共享地图 · 镜头表 · 时间轴 · 动作节拍 · QA 规则
      │
      ├──────────────┬──────────────┐
      ▼              ▼              ▼
本地 ComfyUI      API 直连       代码渲染（P3）
（已有）          （已有）        （新增后端）
      └──────────────┴──────────────┘
                     ▼
              逐镜片段 clipUrl
                     ▼
              自动 QA 门禁
                     ▼
              ffmpeg 成片合成
```

**核心红线**：LLM 只产出**声明式合同（数据）**，绝不拼 `rawJson`、绝不直接操作 task 表。
合同到执行载荷的翻译全部经受控的 `contract-to-*` 模块，保持「工作流唯一来源是库里的 rawJson、
落点只认作者连的线」这一既有口径不被绕过。

## 4. 制片合同（Contract）数据模型

合同是 LLM 与渲染器之间的**唯一契约**，必须是结构化、可验证、可 diff 的数据，不是自由代码。

| 字段            | 形状                                                         | 用途                                                                                           |
| --------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `meta`          | `{ title, type, tone, logline, fps, size }`                  | 项目元信息，对齐 `ProjectMeta`                                                                 |
| `layout`        | `Array<{ id, kind, position, bounds?, props? }>`             | 共享地图：场景 / 道具 / 角色的世界坐标，切镜不丢连续性                                         |
| `shots`         | `Array<ShotSpec>`                                            | 镜头表：`id, index, sceneId, shotType, description, duration, transition, camera, actionBeats` |
| `timeline`      | `{ totalFrames, shots: [{ shotId, startFrame, endFrame }] }` | 全局时间轴：每个镜头的帧偏移，保证多镜连续                                                     |
| `qaRules`       | `{ checkContinuity, checkDurationSum, maxShots, maxFrames }` | 静态 QA 阈值与开关                                                                             |
| `renderBackend` | `"comfy" \| "code"`                                          | 渲染后端选择（P0 只接受 `comfy`）                                                              |

`ShotSpec.actionBeats` 是**动作编排**的核心：

```
{ t, actorId, action, targetId?, easing?, fxRef? }
```

- `t`：镜内相对时间（秒），用于排序与插值；
- `action`：动作标识（挥扫 / 闪避 / 冲击 / 蓄力…），P2 做成可复用动作库；
- `actorId` / `targetId`：引用 `layout` 中的实体 ID，不允许裸字符串（QA 校验引用可解析）；
- `easing` / `fxRef`：运动曲线与特效引用。

## 5. 核心模块清单

> **落地态注记**：本表是 2026-11-28 的设计稿，落地名与工具名**以代码为准** ——
> 代码成片的三个 MCP 工具落在 `src/server/mcp/codefilm-tools.ts`，名为
> `codefilm_generate_contract` / `codefilm_validate_contract` / `codefilm_preview_shots`；
> 渲染入队走应用内 `codeFilm.render`（MCP 侧没有渲染入队工具）。

| 类型 | 模块（路径）                                                                | 职责                                                                                          |
| ---- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 新增 | `src/lib/codefilm/contract-schema.ts`                                       | 合同唯一 Zod schema（含 `ShotSpec` / `actionBeats`）；schema 是事实源，类型由 `z.output` 派生 |
| 新增 | `src/lib/codefilm/qa-rules.ts`                                              | **纯函数**静态 QA：时间轴连续性、时长求和、实体引用可解析、镜头/帧数上限                      |
| 新增 | `src/lib/codefilm/contract-to-shots.ts`                                     | 合同镜头 → 现有 `Shot[]`（写 `production.shots` 的入参），保留 `editedRef` 手改语义           |
| 新增 | `src/lib/codefilm/contract-to-runs.ts`                                      | 合同镜头 → `RunWorkflowInput[]`（经 `createWorkflowRunTask` 入队）                            |
| 新增 | `src/lib/codefilm/contract-compiler.server.ts`                              | LLM 从剧本 / 灵感生成合同：`completeLLMStructured` + 校验修复回路（Node-only）                |
| 新增 | `src/server/codefilm/orchestrator.ts`                                       | 编译 → QA → 逐镜入队 → 监看 → 合成，复用 `watchFilm` / `composeFilm`                          |
| 新增 | `src/server/codefilm/render-backend.ts`                                     | 渲染后端接口 `compile(contract) → RenderPlan`；P3 接 Three.js 实现                            |
| 新增 | `src/server/api/routers/code-film.ts`                                       | `compile` / `validate` / `start` / `status` / `cancel` / `log`                                |
| 新增 | `src/server/mcp/workshop-mcp.ts`（扩展）                                    | `workshop_compile_contract` / `workshop_validate_contract` / `workshop_render_codefilm`       |
| 修改 | `src/server/api/root.ts`                                                    | 挂载 router，并配执行者测试（E3）                                                             |
| 修改 | `src/lib/workshop/types.ts`                                                 | `Shot` 增可选 `actionBeats` / `contractRef`（走 Zod schema 单源）                             |
| 修改 | `src/lib/agent/tools.ts` + `src/lib/agent/executor.ts`                      | 补 `generate_shot_images` stub、加 `compile_contract` / `render_codefilm` 工具                |
| 修改 | `docs/product/*`、`feature-workshop-flow.md`、`glossary.md`、`changelog.d/` | 需求编号、流程与术语同步；**不直接改 `CHANGELOG.md`**                                         |

## 6. 数据流

1. 用户 / 导演 LLM 给创意 → `contract-compiler.server` 产出合同草案（JSON DSL，**非自由代码**）。
2. `qa-rules` 静态门禁：不通过则带字段路径回流 LLM 重生成（有界重试）。
3. 通过后 `contract-to-shots` 写入 `production.shots`（含 `actionBeats`、全局帧偏移、layout 锚点）。
4. `contract-to-runs` 逐镜调 `createWorkflowRunTask()` → `task` 行（`claimedBy` 按宿主）→ `kickQueue()`。
5. `executor-dispatch` → comfy-cli（`--wait`，禁用 `--client-id`）→ 进度走 **CLI stdout NDJSON**。
6. 产物落 `generated/<mediaType>/<model>/<mode>/<taskId>/` → 回写 `clipUrl` / `clipStatus`。
7. 全部镜头 SUCCEEDED → `composeFilm` ffmpeg 合成 `generated/films/<id>.mp4`。
8. 渲染后端为 `code` 时：第 4–6 步替换为「合同 → 场景代码 → headless 帧渲染 → PNG 序列 → ffmpeg」，
   其余（QA、成片、回写）不变。

## 7. 接口边界

| 边界         | 规则                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| 合同 ↔ 执行  | LLM **只产出声明式合同**；翻译全部经 `contract-to-*`，不拼 `rawJson`、不碰 task 表                    |
| 工作流来源   | 唯一来源是 `workflowTemplate.rawJson`，保留 `hasExecutableWorkflow` 判空与作者连线口径                |
| 队列         | 复用 `task` 表单一派发循环，不建第二队列；不做并行 GPU 抢占                                           |
| 路径         | 只经 `artifactDiskPath()` / `taskOutputDir()`，不自行拼 `path.join("public",…)`                       |
| 错误         | tRPC 一律 `TRPCError` 带正确 code；REST 一律 `errorResponse()`；不手写错误信封                        |
| 产物归属     | 视频阶段只写 `clipUrl` / `clipStatus`，**不得改写 `imageUrl`**                                        |
| 用户代码执行 | P3 白名单渲染 worker + 回环 + 会话 + 无 shell argv + 整树回收 + 看门狗 + 输出上限；禁任意 Node import |

## 8. 关键约束与风险控制

### 8.1 执行层既有坑（不可重踩）

1. 应用自己的 WS **收不到执行帧**（ISSUE #1315），进度必须走 `executor-cli-stream.ts`。
2. `execution_success` 在 CLI 流里是**每节点**完成、在 WS 适配器里是**整任务**完成——靠 `claimSettle` + `/history` 轮询兜住。
3. 成功信号早于产物落盘，保留 `fetchHistoryEntry()`（12×250ms）。
4. `--client-id` 与 `--wait` 自 comfy-cli 1.26 互斥，不重新引入。
5. 单 GPU 串行：首帧合成 + 视频生成是两次任务，失败补偿取消必须可靠。

### 8.2 工程约束

- 新增 `src/lib/codefilm` 子域须**同批**：`DOMAINS` 登记 + `vitest.config.ts` 实测覆盖率门槛 + §18.4 Node-only 声明。
- 文件 ≤900 行、函数 ≤400 行；禁 `any`；注释中文；工具名 / 路径不写历史流水。
- 每个 procedure 配执行者测试（`tests/trpc-surface-executors.test.ts`）。
- 改行为同批补测试（ISSUE #4059）；闸门类判据「拒绝 + 副作用未发生」两句同时断言（§11.2.1）。

### 8.3 风险登记

| 风险               | 控制措施                                                                |
| ------------------ | ----------------------------------------------------------------------- |
| LLM 幻觉镜头不连续 | 共享 `layout` + 全局时钟；`qa-rules` 校验帧偏移、场景锚点、角色引用     |
| 自由代码执行逃逸   | P0/P1 只出声明式数据；P3 白名单渲染 worker + 进程树回收 + 输出上限      |
| 成本 / 时长失控    | 合同层硬上限（镜头数、每镜帧数、总帧数）+ `generationControl.paused` 闸 |
| 不可复现           | 每镜固定 seed 写入合同；合同版本入库，产物 manifest 记录哈希            |
| 提示词注入         | Zod `.strict()` + 字段枚举；合同文本不进入 shell / 代码执行路径         |
| 长视频被看门狗误杀 | 借 progress 续期；长镜拆段                                              |

## 9. 分期

| 阶段                        | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 验收重心                                                                                                                                                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0（已落地，PR #5294）**  | 合同 schema + 静态 QA + 合同→Shot / RunWorkflowInput 纯映射 + `code-film` API 的 compile/validate/toShots + 测试 + 文档同步                                                                                                                                                                                                                                                                                                                                                             | 纯函数与 API 可测，不依赖 ComfyUI 是否运行                                                                                                                                                                                                     |
| **P1（已落地，待提交）**    | 编译器接 LLM（有界 QA 修复重试）、落库 `production.shots` + 逐镜 `createWorkflowRunTask` 入队 + 失败补偿取消、`generate`/`render`/`status` 三口、MCP 三工具、Agent stub 可行动提示                                                                                                                                                                                                                                                                                                      | 逐镜入队可测；真出图需用户配好视频工作流                                                                                                                                                                                                       |
| **P2（已落地，待提交）**    | 动作库（6 个内置打斗招式）、关键帧展开成全局帧、跨镜连续性 QA、关键帧进 Shot.params 与提示词                                                                                                                                                                                                                                                                                                                                                                                            | 打斗分镜动作编排可验收                                                                                                                                                                                                                         |
| **P2′（已落地，待提交）**   | 季合同 schema（共享 layout + 多集合同）、跨集帧时钟 / 引用 QA、集首镜接上一集末镜、逐集落库并交回 seasonId 复用 `seriesGeneration.batchGenerateSeason`；Shot 补 prompt 供批量消费                                                                                                                                                                                                                                                                                                       | 多集连续（入队复用现成幂等入口）                                                                                                                                                                                                               |
| **P3-A（已落地，待提交）**  | 几何 QA 四类检测（穿模 / 脚滑 / 抖动 / 突现，数据层纯函数）、`RenderPlan` 声明式渲染计划编译、`render-backend.ts` 后端接口；仅在 `renderBackend==="code"` 时接入几何 QA                                                                                                                                                                                                                                                                                                                 | 四类问题渲染前带路径拒绝，计划可离线验证                                                                                                                                                                                                       |
| **P3-B①（已落地，待提交）** | ffmpeg 声明式渲染：`RenderPlan` → drawbox/drawtext 滤镜图 → mp4（走 `filmsRoot()` / `artifactUrl()`）；真 ffmpeg 冒烟已出 320×180 / 0.52s mp4                                                                                                                                                                                                                                                                                                                                           | code 后端真出片，不引入 three / 浏览器、不执行用户代码                                                                                                                                                                                         |
| **P3-B②（已落地，待提交）** | Three.js headless 渲染：`three-page-script.ts`（浏览器端固定脚本只读 RenderPlan JSON）+ esbuild 内联 bundle + playwright-core headless shell 逐帧 readPixels 导出 PNG + ffmpeg 合成；CSP 禁外链 / 无 shell argv / 超时收尾 / 帧上限；与 ffmpeg 后端可切换（`backend: "ffmpeg"                                                                                                                                                                                                           | "three"`）                                                                                                                                                                                                                                     | 真 Three.js 出片：9 帧 → 1280×720 / 3.0s mp4（ffprobe 核验） |
| **P4-A（已落地）**          | **Blender 生产后端**：合同 v2（`render` / `sets` / `props` / `shots[].cameraSpec` / `shots[].actions`，全部带默认值、旧合同零变化）+ 内置注册表（程序化动作 / 配色 / 天穹 / 场景预设，合同只准引用 id）+ 合同→`BlenderJob` 纯映射 + 仓库固定载荷 `scripts/renderer/blender/**`（引擎 + `driver.py`）+ `render-blender` 执行器（headless、版本探测、超时整树回收、产物落 `generated/films/`、帧数核对）+ 设置项 `blenderPath`（`COMFYAPP_BLENDER` 为默认值）+ 真机冒烟脚本               | 合同 v2 向后兼容；无 Blender / 无载荷 / 帧数不符逐条 `PRECONDITION_FAILED` / `INTERNAL_SERVER_ERROR` 且副作用未发生；真渲染冒烟 1280×720 / 144 帧 / ffprobe 核验（不进 CI）                                                                    |
| **P4-B（已落地）**          | **持久化 + 渲染历史 + 成片**：`codeFilm`（合同 + version）与 `codeFilmRender`（逐镜渲染历史 + adoptedAt 指针）两表 + 迁移；仓储（归属 / 版本 / 终态条件写）；tRPC 八个口（saveFilm / listFilms / getFilm / renders / renderShot / cancelRender / adoptRender / compose）+ `codefilm-client` 封装；进程内串行运行器（并发 1、同镜查重、进度写行、取消整树回收）；`GET /api/codefilm/renders/[id]/stream`（DB 轮询 SSE）；合成复用 `compose-ffmpeg`（concat + ffprobe 时长 = 各切片之和） | 3 镜合同逐镜渲 → 合成，时长=各镜之和；只重渲一镜不动其余；取消后行 `CANCELLED` 且无半成品；拒绝路径逐条「报错 + 无副作用」；仓储 / 运行器 / 合成 / SSE 各有单测                                                                                |
| **P4-C（第一批）**          | **工作台 + 设置**：「代码成片」视图（列表 / 新建内置两镜模板 / 校验与保存 / 逐镜渲染 / 取消 / 采用 / 历史 / 合同 JSON / 程序化资产目录 / 合成与播放）；渲染进度 SSE 客户端封装 `watchCodeFilmRender`；设置页「创作后端」新增 Blender 路径子节。载荷进安装包与 e2e 仍在同单跟进（`.py` 载荷不走 RUNTIME_SCRIPTS 的 `.mjs` 复制面，需 build-desktop 显式拷贝 + 两份白名单 + 产物断言同批）                                                                                                | 真实运行截图（明暗两态）回帖 #6668；`design:audit --screen codefilm` 0 候选；lint / typecheck / ui-primitives / passive-view-io / ui-logic-separation 全绿；纯逻辑用例（草稿编辑 / SSE 帧 / 起始合同）与 nav、页签、截图视图表、设置页用例全绿 |

> P4-A 的**安全边界**与 P3 同一句：合同是 Zod `.strict()` 校验的声明式数据，动作/配色/天穹/场景
> 都是仓库内置注册表里的 id 与数值，渲染器是仓库固定载荷 —— 仍然**不执行任何用户代码**。
> Blender 本身是**用户自备**的可执行文件（照 `comfyCliPython` 先例），不随包分发。
>
> P4-A **刻意不做**（各自的落地条件写在这里，避免被读成遗漏）：
>
> - **不接 tRPC 口与界面**：`tests/trpc-surface-executors.test.ts` 要求每个 procedure 有真实消费者，
>   新口与消费者同批落在 P4-C 的工作台；
> - **不打进安装包**：`scripts/standalone-private-inputs.mjs` 的 `RUNTIME_SCRIPTS` 是逐文件白名单，
>   载荷进包要同改剔除侧 / 判定侧 / 同源用例三处 —— 与 P4-C 的界面同批，避免在包里躺着死重量；
> - **不做后台渲染队列与渲染历史**：那是 P4-B（`codeFilm` / `codeFilmRender` 两张表 + SSE），
>   当前 `render-blender` 是「调用即等结论」的执行器，长片要靠 P4-B 的任务化。
>   （P4-B 已落地：逐镜渲染行 + 进度 SSE + 成片合成；仍然**不是**第二套任务队列 ——
>   渲染由用户显式触发，运行器只做进程内串行执行。）

> P0 刻意不落库、不接渲染：这样门禁可全绿、行为可验证，避免「依赖本机 ComfyUI 恰好在跑」的不确定性。
>
> P1 的边界：`render` 只做「落库 + 入队」，不等待生成完成；逐镜状态复用 `task` 表查询
> （`codeFilm.status`），进度仍走既有 SSE。真出图依赖用户在工作流库配好视频工作流。

## 10. 验收标准

| 项          | 可测判据                                                                                     |
| ----------- | -------------------------------------------------------------------------------------------- |
| 合同 schema | 合法合同 → `parse` 通过；字段缺失 / 非法枚举 → 抛 `ZodError` 且带字段路径                    |
| 静态 QA     | 构造悬空实体引用 / 时长不符 / 超镜头上限的合同 → `validate` 返回**逐条错误路径**且不进入编译 |
| 合同→Shot   | 3 镜合同 → 3 个 `Shot`，`index` 连续、`duration` 原样透传、`actionBeats` 保留                |
| 合同→Run    | 合同镜头 → `RunWorkflowInput`，`prompt` 非空、`values` 形状符合 `WorkshopExposedValues`      |
| API         | `compile` / `validate` / `toShots` 三个 procedure 均有执行者测试真调用；错误出口 code 正确   |
| 失败出口    | 非法合同 → `BAD_REQUEST` + 用户可读路径；无静默吞错、无无落点 500                            |
| 门禁        | `typecheck` / `lint` / `vitest` / 文件结构 / Node-only 声明 / 覆盖率门槛全绿                 |

### 10.1 目标场景（P2/P3 终极验收）

≥8 镜打斗剧集：`actionBeats` 完整、连续性 QA 通过、成片时长 ≥ 目标秒数、
穿模 / 脚滑抽检无失败、逐镜 `clipUrl` 非空。

## 11. 明确不做

- 登录 / 账号 / 权限改造；产物按用户鉴权。
- 新建分镜表、新建产物目录体系、新建任务队列。
- P0 阶段：真实 LLM 调用、真实入队、真实渲染、UI 编辑器、产品编号（用户可见行为未变）。
- P3 之前：任意用户代码在服务端直接执行。
- P4-A：tRPC 口与工作台界面、载荷进安装包、后台渲染队列与渲染历史（都在 P4-B / P4-C 的范围内，理由见 §9 的 P4-A 注）。
