# P3 §5 第 2 期：ComfyUI 执行器迁出 Next 进程（executor-host.mjs）

- 日期：2026-09-26 · 状态：**已实施**（Phase 2–5 全部落地；`COMFY_EXECUTOR=host` 灰度为可选形态，
  dev 默认 inline、**桌包默认 host**，显式 `COMFY_EXECUTOR=inline` 回退）
- 前置：P3 §5 第 1 期（ComfyUI 执行链 + lib 层地基，各 seam 可注入）
- 范围：把「驱动 ComfyUI 跑生成任务」的执行链从 Next 进程里搬进一个独立 Node 进程
  （`scripts/executor-host.mjs`），由启动编排器 / 桌包入口管理，退出即重启
- 本文是这条线的**口径与结论的唯一出处**：代码注释按 §号引用它（`P3 §5 ADR §14 D1` 等），
  因此章节号与结论稳定；逐轮实测流水与 PR 号归 git history 与各批 changelog 碎片，本文不重抄

---

## 1. 目标与非目标

**目标**

1. 状态所有权唯一化：queue / 进度只活在 host 里；Next 不再持有 `comfyRunner`。
2. 事实源仍是 SQLite（`task` 表）：Next 读、host 写。host 是 DB 执行字段的唯一写者。
3. 崩溃隔离：Next 重启（dev 热编译、设置页操作）不再打断在跑的 ComfyUI 任务；
   host 崩溃后扫表恢复。

**非目标**：不引入外部消息中间件（单机桌面应用，SQLite 是天然 sink）；不改 `/api/tasks/[id]/stream`
的对外形状；不改 ComfyUI 侧（comfy-cli / WS 协议）。

## 2. 进程拓扑

```
Tauri shell (app.exe)
├─ launcher (scripts/dev-launcher.mjs)
│  ├─ Next dev/start server     ← 请求服务、UI、SSE
│  ├─ executor-host.mjs         ← ComfyUI 编排
│  └─ ComfyUI（由 host 拉起）
```

- **launcher 是唯一的父**：host 与 Next 都是它的直接子进程。
- **host 与 Next 之间不建直连**：通信走 DB（唯一 sink）+ Next 侧 SSE 短轮询（§5）。
- **host 与 ComfyUI 的关系**：与 `lifecycle.ts` 一致（`keepAlive` 语义不变、`killProcessTree()` 收）。

## 3. 三个未决问题的定案

### Q1：host ↔ Next 的实时通道

**答案：方案 A —— Next SSE 短轮询 DB。** `/api/tasks/[id]/stream` 每 3s 轮询
`SELECT status, progress, logs, updatedAt WHERE id=?` 拼 `TaskEvent`（契约不变）。
**否掉方案 B（回环 WS/SSE）**：新增一条独立通道与「DB 是唯一 sink」冲突。
⇒ `events` 的进程内通道整条退役（见 §14 D1）。

### Q2：孤儿 / host 崩溃恢复

**答案：回收器按 owner 分片 + 两轮观察。** `listStaleQueued` / `listStaleRunning` 带 `owner`
（缺省 `inline`）；不给「已被领取、`promptId` 还没回传」的 `RUNNING` 行留盲区（两轮观察才判死，
`reaperState.noPromptSeen`）。**前提：同一 shard 只允许一个宿主进程**（launcher 负责）。

### Q3：launcher 集成 + 灰度

**答案：`spawnInGroup` 子进程 + `COMFY_EXECUTOR=inline|host` 开关。**

- 回收：host 与 Next 同为 launcher 子进程，退出走 `killProcessTree()` 整树收（含 ComfyUI 与 cli）。
- 开关归一化**同层一份**（见 §14 D5），进程 env 给了值（含空串）就不再回读 `.env`。
- 灰度形态：`inline`（Next 起执行，host 不起）/ `host`（只写 QUEUED 行，host 领）—— `both` 过渡态已由
  `claimedBy` 分片取代（见 §6）。

## 4. host 侧 boot 顺序

1. 装运行通道（开发检出走 tsx，桌包走 `scripts/executor-host.runtime.mjs` 预编译件）与环境变量；
2. 按序 `configureXxx` 注入八条 seam（runner / cli / finalize / ws / enqueue / reaper / dispatch / trace）；
3. 首次扫表恢复（Q2 首扫 = 第一次 sweep）；
4. 主循环：pull 领 QUEUED → 走 enqueue → 交给 executor-cli 驱动。

## 5. 数据流

**提交**（Next）：写 `task` 行（`status=QUEUED`、`claimedBy` 按 `COMFY_EXECUTOR` 写、`promptId=null`）→
立即返回 taskId → 前端开 SSE。
**执行**（host）：原子 `UPDATE … WHERE id IN (SELECT … LIMIT ?) RETURNING id` 领行 → `RUNNING` →
执行 → 收口写终态。
**进度**：host 写 `progress` / `progressNode`，Next 的 SSE 每 3s 轮询拼 `TaskEvent`。
**取消**：Next 写 `status=CANCELLED`；owner 自己负责 kill 在飞子进程（见 §14 D2）。

## 6. Phase 3 期间的互斥

**`task.claimedBy` 列**：Next inline 领 `claimedBy IS NULL OR claimedBy='inline'`；host 领 `claimedBy='host'`；
提交侧按 `COMFY_EXECUTOR` 决定写哪个值。灰度期并行靠这一列分片，不靠 env 开关互斥。

## 7. 分阶段 PR 切法（历史）

Phase 2（2-A 抽 impl / 2-B host 骨架 / 2-C launcher 集成 / 2-D 白名单登记）→ Phase 3（3-A claimedBy /
3-B 接流量 / 3-C SSE 单源化 / 3-D 文档）→ Phase 4（4-A 拆进程内依赖 / 4-B 收一条 pull / 4-C 删旧分支）→
Phase 5（5-A 见 §19，**「挪到 host」判为不搬**，见 §23）。逐期 PR 号在 git 与 changelog 里。

## 8. 风险与回退

| 风险                       | 缓解                                                               |
| -------------------------- | ------------------------------------------------------------------ |
| 切流量后 host 崩、任务停摆 | Q2 恢复扫描；`COMFY_EXECUTOR=inline` 一键回退                      |
| SSE 改轮询后浏览器压力     | 每 3s 一次、只拉增量、日志列尾窗口截断                             |
| 与 launcher 现有编排冲突   | host 只是 `spawnInGroup` 子进程，沿用 `kill-process-tree` 唯一收口 |
| standalone 产物缺 host 件  | 白名单登记 + `check-standalone-contents.cjs` 真数产物              |

## 9. 验证计划（已执行）

单测用内存 SQLite 真库夹具；契约测核 Next/host 两侧对 `task` 状态机口径一致；手工端到端覆盖
「中途重启 Next（任务继续跑）→ 取消 → 杀 host 整树（宿主重启 + 扫表恢复）」。

## 10. 【已收口】

原「留给评审」的五个问题都已定案：轮询 3s（§13-3C D2）、host 日志按 boot 分文件（§14 D3）、
`claimedBy` nullable + NULL 归 inline（§6）、灰度按 `COMFY_EXECUTOR`（§14 D5）、
健康判据 = host 心跳文件 + reaper 按心跳判活（`tests/reaper-dead-host.test.ts`）。

## 11. 数据层双宿主（独立议题）

**决策：`../core/repository` 的 `server-only` 不摘。** host 通过 `configureXxx` 注入自己的 impl，
不 load 那个 barrel（摘它要背浏览器图引入 Node 依赖的风险，收益不成比例）。
本条那句「Phase 5 之后再评估（把成片编排迁进宿主）」**已在 §23 收口：不搬**。
`../core/repository-film.ts` / `repository-production.ts` 至今仍是 `server-only` 单例，
宿主只有 task 一张片（`host-runtime.ts` 的 `createHostRepo()`）。

### 11.1 Phase 2-A 详细设计（结论）

- **exec 链只有 12 个方法**，全部是 `.select()/.update()/.insert()` 普通 drizzle 语句，
  **没有一个用 relational query**（`db.query.*.findMany({ with })` 只在 UI 列表卡路径）。
- **host 用 `@libsql/client` 本地文件模式**（与 Next 侧同包、零新依赖、WAL 并行）；
  **不用** `better-sqlite3`（已被 db.ts 弃用）、**不用** `node:sqlite`（那是只读探针专用，
  且 drizzle 适配器不同、schema 集成会漂）。
- **抽法**：`repository-task-impl.ts` 承载 12 个方法的唯一实现（`createTaskRepoImpl(db, { owner })`），
  `repository-task.ts` 的 class 逐方法 delegate —— 不孪生（§12.12）。
- **破坏性面 0**：方法签名与返回类型不变，Next 侧调用点一行不动。

## 12. 评审记录（已并入正文）

v1 起草 → v2 增 §11.1（db 客户端与 relational 映射两个开放点）→ v3 §13（3-A / 3-B0 的已签修正）→
§14（Phase 4 四个已签决定）。**评审结论已全部并进对应章节**，此处不再留逐次记录。

## 13. 实施增补（3-A / 3-B0 / 3-B1 / 3-C 的已签决定）

**3-A**：`claimedBy` 索引独立（`task_claimed_by_idx(status, claimedBy)`）；原子领取用**单语句**
`UPDATE … RETURNING`（drizzle libsql 事务回调在这两个驱动上有实测失效）；`claimedBy` 在建行时按
`COMFY_EXECUTOR` 写（NULL 天然归 inline，历史行免 backfill）。

**3-B0**：host 运行时地基（tsx / libsql / `createTaskRepoImpl` / boot 注入 / Q2 首扫）与
「接流量」（3-B1）**拆两半**；**reaper 归属分片提前到 3-B0**（不分片会把 inline 的在飞任务误判成孤儿）；
`configureReaper({ taskRepo, owner: "host" })`。

**3-B1**：host 执行载荷来源 = **建行时持久化**（`createExecPayload` 列落提交时刻的 `tpl.rawJson`）；
灰度期日志空窗接受（3-C 收口）；host 侧取消收尾 = tick 检查自己 RUNNING 行的取消 → 本地 kill；
claim 节奏每 tick `take=1` + 2s tick。

**3-C（SSE 单源化）**：

- **D1 节点级进度持久化**：`task.progressNode`（json）由 `updateProgress` 可选第三参写入；
  帧无节点信息时不覆写。两条执行路径都要接（WS progress 帧 + comfy-cli stdout 的 `progress` 事件）。
- **D2 轮询节奏 5s → 3s**。
- **D3 stream 路由退役 `subscribe`**：路由变成纯 DB 单源（log 增量按游标 diff、state 帧带 node/终态带
  images）；`subscribe` 本体保留（`firstframe.ts` 用它），emitter 彻底删除在 4-A。

**3-D**：用户/运维文档 `docs/guide-executor-host.md`；`launch-and-build.md` §5 排障表 +2 行。
桌包口径（3-D 拍板：要支持）→ 拆独立立项 3-E（见 §15）。

## 14. Phase 4（删旧）——四个已签决定

**D1 先拆进程内依赖、再收敛派发循环（两刀，不许并一刀）**。四个进程内依赖：首帧（emitter 的 done 事件）、
`queue-status.server`（读 Next 内存）、`raw-cli/route`（读内存）、ComfyUI 懒拉起触发点（在 `enqueue()` 里）。

- **4-B1（emitter 整条退役）**：`RunnerState.emitter`、`TaskEvent` 类型、`enqueue.subscribe`、
  客户端解析器里 `done`/`error`/`progress` 三种帧分支一并删除；首帧改读 `findExecutionProgress`
  （窄投影补 `error` 列，否则失败原因退化），等待节拍收进具名策略 `FIRST_FRAME_WAIT`。
  回归：`tests/in-process-event-channel-retired.test.ts`。
- **4-B2（给库补列，不降级）**：① `claimedAt` 列（「已运行 mm:ss」的基准；领取时无条件覆写、
  `markRunning` 与首条进度帧用 `COALESCE` 定格）；② `progressNode` 增存 `classType`（状态栏读类名、
  画布读 label）；③ `rawCli` 列 + 收口时整包写一次（「查看完整输出」不再碰 Next 内存）。
  副产物：`tests/test-db-schema-drift.test.ts`（schema 每列都在测试库 DDL 里）。
- **4-B3（两条派发循环收成一条 pull）**：签「领之前先确认本进程跑得动」⇒ `RUNNING` 只剩「真的在跑」
  一个意思。**在飞记账用 `pendingDispatch: Set<string>` 不用计数**（reaper 要问「这条是不是我的」）；
  懒拉起的触发点搬进领取循环；提交方只写库 + kick；`finalizeFailure` 自己抛时不立刻再领；
  `executor-scheduler.ts` 与其用例整体删除。启动点判据：`tests/dispatch-startup-points.test.ts`
  （Next 侧 `instrumentation.ts` 一处 + host 一处，全仓调用点数恰为一）。
- **4-B4（回收器的 QUEUED 判据对齐 pull 模型）**：`reapStaleQueuedTasks` 的候选集换成
  `ownedBy()` 的**补集**（`claimedBy` 既不是 inline 也不是 host），方法改名 `listStaleUnownedQueued`
  并**去掉 owner 参数**；判死原因改成「没有任何执行宿主会领它（`claimedBy=X`）— 请核对 `COMFY_EXECUTOR`」。
  接受的取舍：**没有活宿主时排队行不再有失败判决**（可解释性由排队数 + 行上那句「⏳ 等待…」承担）。
- **4-B5（排队期写下的行在领取之后还在）**：`RunnerState.queuedEntries` 存排队期条目
  （`logWhileQueued` 写、`takeQueuedEntries` 取走即清、有界淘汰），领取处以它为起点重开缓冲。
  残留限制：跨宿主时上一个宿主写的行仍会被整包替换覆盖。

**D2 取消 = 统一出口 + 条件性 interrupt**。取消的收尾抽成共享内核（传输层注入）；
**interrupt 只在「被取消的行正是 ComfyUI 当前在跑的那个 prompt」时发**——`POST /api/interrupt` 是全局停，
无条件发会打断另一片正在跑的任务。判据改成**构造性的归属判据**（谁握着该任务的在飞子进程谁发中断）：
inline 用 `cliProcs.has(taskId)`、host 在 `reconcileCancelled` kill 之后发。tRPC `task.cancel` 统一走
`enqueue.cancelTask`（此前只写 `status+finishedAt`）。

**D3 reaper = 摘顶层自启 + 双宿主显式启动**。`reaper.ts` 的顶层裸调删除；Next 侧启动点 =
`src/instrumentation.ts` 的 `NEXT_RUNTIME === "nodejs"` 分支；host 侧在注入链之后显式 start。
`tests/reaper-side-effect.test.ts` 的断言翻转成「`instrumentation.ts` 的 nodejs 分支里存在且仅存在
一处 reaper 启动」。`stopReaper` 不落（没有停表需求，不造无人消费的口）。

**D4 终态 CAS = 终态守卫全落 + 按 id 写路径带归属**。impl 的写方法统一收口成两条 WHERE
（`status NOT IN (TERMINAL)` 与 `ownedBy(owner)`）；owner 是**构造期声明**
（`createTaskRepoImpl(db, { owner })`，必填形参）；四个终态写返回四态 `TaskWriteOutcome`
（`written` / `skipped-terminal` / `skipped-not-owned` / `skipped-missing`）；
`replaceLogs` 只带归属守卫不带终态守卫（收口后的尾随日志正是失败原因）；
**`cancel` 不带 owner 条件**（取消是用户对「本机这次任务」的动作，UI 与取消 RPC 只活在 Next 进程里）。

**D5 `COMFY_EXECUTOR` 判据：同层收成一份 + 跨层加一致性门禁**。
同层（launcher 与 host 脚本）收成 `scripts/launcher-core/executor-mode.mjs`
（`normalizeExecutorMode` / `readExecutorEnvRaw` / `resolveExecutorMode`，复用 `parseEnvFile`），
并登记进 `RUNTIME_SCRIPTS` 与 `ALLOWED_SCRIPTS`；跨层**不**合成一份（会撞 §18.4 分层与 tiers）。
漂移由 `tests/executor-mode-consistency.test.ts` 用共享向量（Node 与 TS 两侧真跑同一组输入逐值比对）守。

**副产物**：`RUNNING` 且无 `promptId` 的行两条 sweeper 都看不见 ⇒ 宿主崩溃时永久卡
「生成中」。处置：spawn 注入 `PYTHONUNBUFFERED=1`（窗口从整轮缩到亚秒）+ 回收侧放开 `promptId` 条件
并用**两轮观察**替代单轮判定。

## 15. 3-E（桌面包支持 host）——3-E1

**签名：三-E 拆两半**（3-E1 = 产物里那份执行图能不能 boot；3-E2 = 谁在 standalone 形态下起它）。

- **宿主运行时形态 = 构建期预编译**（esbuild）：`tsx` 是 devDependency、还带平台专属二进制，
  为一个灰度开关把 devDependency 装进分发件是拿下载体积换开发方便。预编译只多一份约 1.4 MB 的 ESM。
- **图从哪儿来**：`src/lib/comfyui/host-runtime.ts` 作为宿主图的**静态**汇出点
  （esbuild 要静态入口才能算全图；`executor-host.mjs` 原本的七段 `await import()` 打包器看不见）。
- **入口按内容选加载通道**：预编译件在 → 用它；不在 → 装 tsx 钩子加载 TS 源。
  判据是「文件在不在」，不是「是不是桌包」。
- **两处非显然的取舍**：`server-only` 做成 bundle 内的内存桩（external 会被 ESM hoisting 提到顶部、
  加载即抛）；bundle 顶部注入 `createRequire` banner（被包进来的 CJS 运行期要 `require`）。
  后者只有真起进程的冒烟抓得到 ⇒ 冒烟放构建收尾、排在私有输入剥离之后。
- **external 名单的判据不是「哪些是外部包」**：只有 `@libsql/client` / `ws` / `pino` 保持 external，
  `drizzle-orm` / `zod` / `@paralleldrive/cuid2` 必须打进来（裁剪版 `node_modules` 顶层没有它们）。
  谁 external 由 `executor-host.build.json` 记账，冒烟按清单逐条 resolve。
- **门禁**：`tests/executor-host-artifact.test.ts`；`check-standalone-contents.cjs` 的
  `REQUIRED_HOST_FILES`；`build-desktop.mjs` 剥离后的缺件断言；`pnpm build` 收尾冒烟。

## 16. 3-E2（桌包 standalone）

**立项前提被实测否掉**：当时判断「宿主件已随包也能起来，缺的只是没有进程去起它」，真跑一次
`pnpm tauri build` 之后实情是 **standalone 形态从未接通**，断点至少五层（`bundle.resources` 缺席 ⇒
`src-tauri/static` 没有装配者；壳拼 `resource_dir()/binaries/node.exe` 而打包器落 `resource_dir()/node.exe`；
载荷不自包含（`node_modules` 顶层是绝对软链）；首启建不了表（`drizzle-kit` 不在载荷里）；
运行期没有 `.env` 而 `src/env.js` 判「文件在不在」）。另有两层真跑壳才暴露（`\\?\` verbatim 路径被当参数
传给 node ⇒ `EISDIR`；`COMFYAPP_LAUNCH_MODE` 只在某个函数里写 ⇒ 真安装目录里模式从未被写）。

- **签名**：① 范围走「先把 standalone 接通，再补宿主拉起者」；② 运行期数据落**每用户目录**；
  ③ 切口 = 新增一个 standalone 运行入口（`scripts/standalone-runtime.mjs`），
  否掉「由 Rust 壳直接装配 env」与「由 Next 进程 fork 宿主」（判据分叉 / 把 4-B3 卸掉的耦合装回去）。

## 17. 3-E2b（standalone 入口的宿主半边）

**四个签定的问题**：① 桌包里开关**只认壳进程继承的环境变量**（不新增 `data/executor.json`）；
② 宿主起不来 / 中途退出 ⇒ **大声报，不降级不重启**（降级会让已写成 host 归属的行变成没人领的孤儿，
重启会把「起不来的宿主」掩盖成「慢」）；③ 桌包灰度口径「可用但仍标灰度」；④ 验收强度要**真出图**。

**落法**：宿主与 server 是**同父兄弟**而不是 Next 的 fork；env 复用同一份装配结果，只覆盖
`COMFY_EXECUTOR`（归一化值）与 `COMFYAPP_HOST_BOOT_ID`（与两份日志同一 stamp）；`NODE_ENV=production`
由装配步显式给。

**真桌面上又数到两条**：`NODE_ENV` 不给 production 时 pino 会去找 devDependency `pino-pretty`
（宿主在模块加载阶段退出 1）；comfy-cli 的 Python 解释器由用户自备 + 设置页指路径（§18）。

## 18. 桌包真出图：comfy-cli 解释器由设置项指路径

**签名**：**用户自备 + 设置页指路径**（与 `comfyuiPath` 同形）。不随包 Python、不做首启引导。

- 值：设置项 `comfyCliPython`，默认值取 `COMFY_CLI_PYTHON`（环境变量是设置项的默认值，与
  `comfyuiPath ← COMFYUI_PATH` 同形）；
- 推导：纯叶子 `src/lib/comfyui/comfy-cli-python.ts`（优先级与「找不到」的提示是纯解析）；
- 出口：`error-advice.ts` 新增一条且排最前；设置页字段 + tRPC schema。

**端到端又数到两条**：① **宿主读的设置必须按文件指纹失效**（桌包里 `data/app-settings.json`
由 server 写、由宿主读，两进程各一份模块级缓存 ⇒ 旧实现「有缓存就永远用缓存」把空值钉死）；
修法是缓存失效判据改成 `mtimeMs` + `size`，且**先取指纹后读内容**。
② 提示里指的分区名必须是界面上真有的那个（钉成 `tests/settings-hint-label-matches-page.test.ts`）。

**一条硬约束**：**cwd 必须是安装目录**（cwd 是壳推导项目根的候选之一；给成开发检出根，
壳会走 prebuilt 分支 ⇒ 「桌包设了 host 却没宿主」）。

## 19. 5-A（成片监看的 boot 续跑扫描）

**签定**：① 走 **Next 侧 boot 恢复扫描续跑**（不是搬进宿主）；② `GENERATING` 续跑、
`COMPOSING` **不续跑、大声判 FAILED 并给出口**（判成可重跑的状态才把「重新合成」那个出口接回来）；
③ 续跑的超时预算沿用原预算、**从续跑那一刻起算**（不新增列、不动 schema）；④ 验收要 dev 与桌包两条端到端。

- 启动点 = `src/instrumentation.ts` 的 nodejs 分支里**唯一一处** `resumeStalledFilms()`，
  排在 `startReaper` / `startDispatchLoop` **之后**；判据 `tests/film-resume-startup-point.test.ts`。
- 门槛 = `isSchemaReady()`；扫描自己失败只 warn，**不许把启动打死**。
- 去重 = 在飞表（`watchFilm` 入口判 + `finally` 释放）；查询 = `listByStatus` 按 `createdAt` 升序。
- **两处同批修**：① 监看的计数顺序把影片钉死（已终态但没有 taskId 的镜头被数成「还在等」）；
  ② 预算文案与判据各写一份 ⇒ 收成同一组常量并插值。
- **为什么不是「搬进宿主」**：宿主的运行时图不含 film 侧依赖（`repository-film.ts` 是
  `server-only` 单例）、`composeFilm` 还拖着 server 侧编排、且桌包里 server 与宿主同父兄弟
  （搬过去在装机形态多不了一次关闭）。前置清单与结论见 §23。

## 20. 终态库写失败不许被咽掉

**签定**：收口写失败要**有限次退避重试 + 归还槽位交给回收器接管**；给库连接设 `busy_timeout`；
验收要「单测 + 桌包双进程写复演」。两处前提被复演推翻：

**被推翻的前提一：「归还槽位」不等于「回收器接管」**。`releaseDispatchSlot()` 让
`isDispatchedHere()` 变 false，但 `isTaskClaimedInProcess` 读的是**四样**（`pendingDispatch` /
comfy-cli 子进程 / `executedWorkflow` / `settled`）—— 只归还槽位，另外三样还替这一行主张「还在执行」。
**修法**：`runner-state.ts` 新增 `forgetTaskFootprint(taskId, promptId?)` 与
`forgetTaskClaimEntirely(taskId)`（再加 `settled` / `finalized` 两把一次性锁），
`complete()` / `fail()` 末尾那两处手工 `delete` 都走同一出口。

**被推翻的前提二：`PRAGMA busy_timeout` 在 `@libsql/client` 上覆盖不到执行写的那条连接**。
`file:` 客户端是**连接池**（`concurrency` 未配 ⇒ `NaN` ⇒ 池随时新开一条没见过开机 PRAGMA 的连接）；
`timeout` 走 `new Database(path, { timeout })` 由驱动在**建立每条连接**时设好。代价：libsql 的语句执行是
同步的，等锁多少毫秒事件循环就停摆多少毫秒。**于是两族分开**：

- `src/lib/sqlite-pragmas.ts` 的共用清单只留**库级**两条（`journal_mode` / `foreign_keys`）；
  `busy_timeout` 从清单移除（判据钉住）；
- 等待预算改由 `createClient({ timeout: SQLITE_BUSY_TIMEOUT_MS })` 给，**只给执行宿主**、值 **250ms**；
  不给 Next（它还要响应界面，秒抛 + 退避是为「对手几十毫秒就散」设计的）；
- 启动器那侧（`node:sqlite` **单连接**）保留自己那条 `PRAGMA busy_timeout = 2000`（首启建表）。
- 关系写成用例：`250 < 一次真锁` ⇒ 「设了预算」不能被当成「不必重试」。

**落法（五处）**：`src/lib/sqlite-error.ts`（纯叶子：`describeSqliteWriteError` / `isSqliteBusyError`，
只认 `SQLITE_BUSY` / `SQLITE_LOCKED` / `SQLITE_PROTOCOL` 与 `database is locked`，认不出判不可重试）；
`retry-policy.ts` 的 `TERMINAL_DB_WRITE`（4 次 / 指数 40ms / 封顶 300ms）；`executor-write-retry.ts` 的
`writeTerminal`（只包状态那一次写）；`executor-finalize.ts` 接 `writeTerminal` + 改走
`forgetTaskFootprint`；`runner-state.ts` / 三处连接站点 + 启动器。

**验收**：桌包双进程写复演（外部进程按住写位）读到「原因可见 + 4 次退避 + 穷尽留痕」三条同场成立；
穷尽后队列不被卡住（13 秒后见证行被领走）；回收器之后接管判 FAILED。dev（inline）同样跑通。
顺带修：`describeSqliteWriteError` 的预算顺序改成「先原因后 head」（长 head 下原因会被挤成省略号）。

## 21. 把「谁扣的锁」变成可归因的现场（第一步）

**为什么先做可见性而不是先修扣锁**：分不清「别人扣着写锁 / 没这张表 / 连接坏了」三种成因，
处置完全相反。**落法**（一处出口 + 逐位同形的换用）：`src/lib/sqlite-error.ts` 加 `isSqliteFailure` 与
`sqliteAwareErrorText(error, action, fallback)`（是库失败 ⇒ 带上 `(SQLite: CODE / cause)`；
链上一个码都没有 ⇒ 额外**明说**「原因未取到」；不是库失败 ⇒ 原样交 `errorText`）。
换用面 = 15 处**库写失败**捕获点（dispatch 4 / reaper 2 / continuation 2 / executor-cli 7）；
**没换**的是子进程 spawn、生命周期、网络、HTTP 那几处（它们不是库写）。

## 22. `orchestrator.ts` 越线之后的下沉

不是新决策，是 §19 末尾那笔记账的兑现（5-A 的 +136 行把 `orchestrator.ts` 顶过 900 行，
当时没塞进基线而是记 issue「谁推过线谁拆」）。切法：`film-log.ts`（编排与合成两侧都要用）/
`compose-film.ts`（`composeFilm` + `syncFilmToProject` + ffmpeg 那几件 —— 只搬一半会成环）/
`src/lib/film/film-status.ts`（`FilmStatus` / `ShotStatus` 一份定义，原本两处各抄一份）。
编排文件 1034 → 707 行，方向变成单向一条链。**搬法是脚本搬的**（按行范围取段 + 校验锚点文本），
手抄一次就可能把某个哨兵值或注释改味。连带改到 film router 的 `await import` 与用例导入；
覆盖率门槛不升不降。顺手订正指南里「成片合成是纯客户端」那句（改成明写两条路）。

## 23. 把成片编排迁进执行宿主——**判为不搬**

**两条实测否掉它**：

1. **桌包里 server 退 ⇒ 宿主被整树收走**（入口把 server 与宿主作为同父兄弟各起一棵树，
   `server.on("exit")` → `close()` → `reapTree(host.pid)`）⇒「编排在宿主里 ⇒ Next 死了还能出片」是假的。
2. **反向不对称**：同一份入口里宿主退出只打一行 `host exited`，**不降级、不重启**（§17 的签定理由），
   把影片推进交给宿主之后，宿主自己退出的那类故障会让界面照常活着、影片停在原地且**没有任何进程推它**。

dev 侧那一格由 §19 的 `resumeStalledFilms` 负责（Turbopack 改服务端模块是热重载、不是进程死亡）。

**没做的事（别下一个人重算）**：`repository-film.ts` / `repository-production.ts` 仍是 `server-only` 单例
（宿主只有 task 一张片）；`tests/lib-server-imports.test.ts` 的 `REGISTERED` 仍是空清单；
`db-schema-ready` 的哨兵只判 `task` 一张表；ffmpeg 子进程由 Next 起、随 Next 那棵树收；
**跨进程触发契约没动**（§14 D1 刚把派发收敛成一条 pull，影片若搬过去就得再造一条通道，明确违 D1）。

**什么条件下重开这条**（三条里任一条成立才重估）：① 出现「Next 必须能退出而影片继续」的真需求；
② 桌包拓扑改成宿主有独立生命周期（要连带推翻 §17 的「不降级不重启」）；③ 数据层双宿主因别的原因必须先做。

## 24. 认节点类名

**现场**：`RunnerState.promptByTask` 的写方随 4-B3 一起消失 ⇒ 那格恒空 ⇒ 日志里「未知节点（?）」、
`task.progressNode` 不带 `classType` / `label`（状态栏在 host 执行时永远没有节点名）。

**改法（两条执行路径都要接，只接一条等于没修）**：新增 `graph-node-class.ts`
（`classTypeForNode` 认 API 形状 `class_type` 与 RAW 形状 `nodes[].type`，`nodeLabel` 两条路共用一份
中文名表）；`raw-overrides.ts` 新出口 `rawUiNodeType()`（与「画布覆盖注入找那个节点」共用
`resolveRawNode` 那条下钻，含子图链）；`executor-ws.ts` 两个读者改读 `executedWorkflow`；
**`executor-cli-stream.ts` 才是 raw 任务的实际来源**（`progress` 事件把类名一起透出）；
删掉 `promptByTask`（单例键随之升版号）。

**被实测否掉的一条「正解」**：`Job.prompt` **不删** —— 它是 `executor-cli.ts` 非 RAW 那条分支的入参。

**被实测推翻的一条旧口径**：「comfy-cli 那条事件源拿不到 `class_type`」**只对 `progress` 成立**：
`executing` 事件自带 `class_type` 与 `title`（ComfyUI 展开子图之后的权威值）⇒ 实现是「事件优先、图兜底」。
且 `progress` 也不真「拿不到」，只是那张图就在手上。

**判据**：`graph-node-class.test.ts` / `executor-ws.test.ts` / `executor-cli-stream.test.ts`；
反向验过真的会红（把取值改回「恒空」两条正向断言立刻红）。
**顺带留下的账**：`execution_cached` / `executed` 两种事件不解析（见 §27）。

## 25. comfy-cli 回传的中文乱码

**根因在 Python 那侧的默认编码**（中文 Windows 的 ANSI 代码页是 GBK/CP936，`sys.stdout` 与
`open()` 都跟着 locale 走），不在 Node 的解码。

**被实测否掉的那一手**：只给 `PYTHONIOENCODING=utf-8` 是**半个修复** —— 显示好了，`open()` 读我们写的
UTF-8 工作流文件照样 `UnicodeDecodeError`。**落地给两个键**：`PYTHONUTF8=1`（管全局，含 `open()`）

- `PYTHONIOENCODING=utf-8`（显式钉死 stdio）。同一条口径仓里早就有（ComfyUI 本体的 env 两个键都设了，
  理由更硬：自定义节点 print 一个 emoji 会抛 `UnicodeEncodeError` 把进程打崩）。

**判据**：`tests/comfy-cli-python-utf8.test.ts` 三条（两个键都在 + 两条管道都显式 `setEncoding("utf-8")`

- `lifecycle-launch.ts` 同口径）；变异验证过（只删 `PYTHONUTF8` 留 `PYTHONIOENCODING` ⇒ 第 1 条红）。
  **为什么不做「Node 侧按代码页解」**：那是又造一处平台分叉（硬规则 3），且救不了 `open()` 那条崩路径。

## 26. 组 A 报错落在生成物上时当场点破（方案 3）

**这不是本线的缺陷，是门槛层的一条误导**：同目录起了第二个 `next dev`，收进程整树 SIGKILL 之后
`git commit` 被组 A 拦下 —— 报的是 `.next/dev/types/validator.ts` 的语法错，而那次改动里没有半个
`.next` 文件。**落的是三条候选的第 3 条**：只在「**所有 `error TS` 行都落在 `.next/` 那一个目录段**」时
打印成因 + 处置命令（`scripts/gates/check-tsc-artifact-hint.cjs`，带 `|| true` 且自身恒退 0 ——
判决仍属于 tsc，这条不许变成第二种失败形态）。

**误报口径（这条判据的全部价值所在）**：掺进任何一个非 `.next` 文件 ⇒ 完全沉默；
一条 `error TS` 都没有 ⇒ 沉默；`.nextify/` 这类同前缀目录不算生成物（认目录段不认前缀）。
**反向用例比正向更要紧**：这条提示一旦在「真类型错」上出现一次，之后就没人信它了。

**方案 1 / 方案 2 的实测读数（都否掉了）**：

1. **Next 把当前 distDir 写进受版本控制的 `tsconfig.json`** ⇒ 换目录没有让生成物脱离类型检查树，
   还把工作区弄脏；
2. **Next 同时改写全检出共享的 `next-env.d.ts`**（被 `.gitignore` 忽略、不进 diff），
   指针悬空时全量 tsc 退 0 ⇒ 路由类型校验**静默失效**（比原 bug 更坏）；
3. ⇒「从根上消除共写」这个前提**不成立**，共写只是搬到另外两个文件上；
4. `include` 里的 `**/*.ts` **不进点开头目录** ⇒ 生成物今天被检查纯因为那两条显式 include；
5. **方案 2（收法改温和）在 Windows 上没有对应原语**（`windowsKillArgs()` 恒发 `/T /F`；
   去掉 `/F` 只对有窗口的进程有效）。

**剩下的可执行项只有纪律 + 可见性**：别在同一目录双开 `next dev`；要并行验证走 `git worktree`。
提示话术里的「给它独立的 `.next`」那句被自己的探针否掉（判据钉了一条「这句话不许再出现」）。

## 27. 整轮命中执行缓存时没有按节点可见性

**问题**：同一份工作流第二次提交若整轮命中 ComfyUI 执行缓存，comfy-cli 一个 `executing` / `progress`
都不发 ⇒ 那 ~20s 界面只有「已提交」和收口两行，而任务其实已经跑完了。

**签定口径**：(a) 按节点补日志行（`execution_cached` 一行「≡ … 命中缓存，跳过」）；
(c) 全命中时给一句汇总（「≡ 本轮 N 个节点全部命中 ComfyUI 执行缓存」）；
**(b) 被否**（让 `progressNode` 承载「最后一个被跳过的节点」—— 那一格的契约是「**当前**节点 + 步数」，
缓存轮没有「当前」，宁缺不假）。

**实现**：`execution_cached` 与 `executing` 一样自带 `class_type` 与 `title`（不必回查图）；
`converted` 带 `node_count` ⇒「全部命中」有权威总数可用；三行的 `[id] 中文名（ClassType）` 收成
一个 `nodeTag()`（避免各写一遍给出不一致的名字）；汇总行挂在 `envelope` 分支收口之前，
且要求 `cachedNodes === nodeCountTotal`（混合轮写「全部命中」就是假话）。

**复演坑**：要造「部分命中」的现场，**动 override（`params.workflowInputs`）不动 UI 图内层 widgets**
（提交的是「`execPayload` + `applyApiOverrides(...)`」现场合成的结果）。

**判据**：`executor-cli-stream.test.ts` 新增 4 条（缓存行文案与「**不写** `progressNode`」、
同名节点跨动词一致、全命中才给汇总且 `finish` 照旧、混合轮与缺 `converted` 都不给汇总）；
变异验证过（放宽汇总判据并换占位文案 ⇒ 3 条红）。

**没做的事（一处自我订正）**：本刀提交时写过「WS 那半也必须补」—— **那句被本机读数否掉**：
kind 计数 `cli`=80 / `history`=1 / **`ws`=0** ⇒ 带 `prompt_id` 的执行帧根本没落到 `handleMessage`
（ComfyUI 把执行事件只发给排队那个 client，而排队的是 comfy-cli）。⇒ WS 侧**没有可修的对象**。
顺带问出「`executor-ws` 那套按节点分支是否已零消费」（§28）。

## 28. `executor-ws` 的按节点分支是否已零消费

**取证分两步，缺第二步就得不到结论**：① 两种形态各数一轮 trace 的 kind 分布（host 与 inline 都是
`cli`=80 / `history`=1 / `ws`=0）；② 把 `if (!promptId) return;` 那一跳变成可观测的再数一次：
`kind=ws` 35 条，全是不带 `prompt_id` 的 `status` 与第三方自定义节点的遥测广播
（`kaytool.resources` / `dasiwa.system_monitor`），**一条执行帧都没有**。

**结论与处置**：① `executor-ws` 的 `node-started` / `node-finished` / `progress` 三段与
`protocol-adapter` 的对应分类**今天是零消费的**；② **不删**（那是给「直连 `/prompt`」形态留的正确实现，
删掉等于把「回到那形态时静默丢现场」埋回去）；③ 「面板里的按节点现场只可能来自
`executor-cli-stream.ts`」写进两个模块的头；④ 那一跳的留证**按类型只落第一帧**并设类型数上限（32）。

**为什么不给「按节点行只来自 cli」加机器判据**：它要断言的是「某类事件在运行期不会从某个来源到达」，
属外部服务行为，不是仓库里的源码形状（同类先例见 AGENTS 硬规则 24 末句）。所以走**文档 + 可观测点**：
将来若执行帧真的开始到达，`kind=ws` 的帧型分布会立刻暴露它。

**复演手法（下次要测 inline 形态照这个，别碰用户的实时链路）**：副本库用 `vacuum into`（直接 `cp`
会拷到未合并的 WAL 页）；`DATABASE_URL` 与 `COMFY_EXECUTOR` 走**子进程 env**（进程 env 优先于 `.env`）；
`next dev` 用 `process.execPath` + `createRequire().resolve(...)` 起（不经 pnpm 的 `.cmd` 壳）；
端口另起一个避免与用户实例共写 `.next`；跑完整树回收并清临时产物；尺寸压到 512² 省显存与时间。
