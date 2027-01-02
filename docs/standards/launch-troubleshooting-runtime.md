# 排障手册 · 服务、ComfyUI 与任务（launch-and-build 分篇 §5）

> 承接 [launch-and-build.md](launch-and-build.md) 的 §5（症状 → 根因 → 对策）；
> 分篇导航见 [launch-logs-and-troubleshooting.md](launch-logs-and-troubleshooting.md)，
> 日志布局见 [launch-log-layout.md](launch-log-layout.md)。

## 5. 排障手册（症状 → 根因 → 对策）

- 症状：关掉应用、马上重新双击桌面壳，再进工作流库看到「未找到匹配的工作流 / 共 0 个工作流」——像是工作流被清空了
  - 根因：**「还没加载出来」与「真的没有」在界面上长得一样**：`workflow.list` 是服务端较慢的一跳，而服务启动期要经过依赖预检（可能触发一次 `pnpm install`）→ next dev 首屏编译 → Drizzle `push` 同步表结构，这段时间里查询一直没 resolve；列表组件只有「有数据 / 无数据」两种呈现，于是空态文案（「未找到匹配的工作流」）被当成结论显示出来。这与「数据库真的空 / 目录里真的没有工作流」逐字相同，用户无从区分
  - 对策：已修：列表三态明确分开——`loading`（正在加载）/ `loadStalled`（超过 8s 未返回 → 可重试 + 引导打开日志面板看原因）/ 真为空（区分「搜索无结果」与「还没有工作流」，给导入或配置本地目录的引导）。判据在 `use-workflow-library.ts` 的 controller，形态在 `workflow-library-config` 与 `WorkflowLibraryList`。**注意**：这类「慢一跳」的界面不能只在快路径上测；新增列表/详情页时默认要有加载态，否则同一症状会在别处再现

- 症状：**同一次失败，执行日志与应用日志给出的原因不一样**：工作流执行日志写着「任务卡在队列超过 32s（dev server 重启后 in-memory 队列清空，无人 re-claim）— 请重新执行」，而应用日志里同一任务的原因是「未找到生成结果」
  - 根因：**同一个 taskId 有两个独立写入者，且没有共享的终态锁**：reaper（孤儿回收）与正常 executor（complete / fail / 看门狗）各自把终态写进 DB 与日志。reaper 先经 `emitter` 把「卡在队列」推给 SSE 订阅者（执行日志弹窗读到的就是这条），随后 executor 又把 DB / 应用日志覆盖成真实原因（「未找到生成结果」）；`claimSettle` 只管 executor 内部，reaper 完全不参与
  - 对策：已修（两层锁）：① reaper 与 executor 共享「终态已认领」集合 `s.settled`（reaper 侧 `claimTerminal()` 语义对齐 `claimSettle()`），谁先认领谁赢，另一方跳过；② 新增「DB 终态一次写入」锁 `s.finalized`（`claimFinalize()`），`finalizeFailure` / `finalizeSuccess` 与两条 reaper 都先抢锁再落库，重复收口只写一行 warn。这样执行日志（SSE）与 DB / 应用日志永远出自同一次收口。回归测试见
    `src/lib/comfyui/reaper-decisions.test.ts`

- 症状：**失败原因只有一句「未找到生成结果」，ComfyUI 到底回了什么完全查不到**
  - 根因：**结论有出口、现场没有**：`completeInner` 在 `fetchHistoryEntry` 返回 null 时只写一句收口原因；而原始证据全在内存里即用即弃——comfy-cli 的 stdout 只在面板显示前 20 行（非 JSON）/ 只展示解析后事件，stderr 只显示前 60 行且过滤 Python 警告，`/history` 与 `/queue` 的 JSON 只在当次函数内，WS 帧解析失败静默 return。于是「CLI 没回传 prompt_id」「history 是空对象」「history 有条目但 outputs 空」「有
    outputs 但收集不到产物」四种完全不同的成因在日志里长得一模一样
  - 对策：已修：新增 ComfyUI 原始回执通道 `src/lib/comfyui/trace.ts`（`trace(channel, taskId, message, meta?)`），原文追加写 `log/current/comfyui/comfyui-trace.log`；接入 `executor-cli`（命令行/每个 stdout chunk 与解析事件/非 JSON 行/stderr chunk/未收到 envelope 退出时的完整 errBuf）、`executor-ws`（全部 WS 帧、非法帧、history 三种终局原文、失败时额外探测 `/queue`）、
    `executor-finalize`（收口结论带成因、execution_error 完整 `status.messages`、有 outputs 未识别产物的原文）。面板侧同步给出摘要（history status/completed/输出节点明细），收口原因从「未找到生成结果」细化为「promptId=? + /history 无有效条目 + 原文路径」。排查路径见 §4.2，纯函数回归测试见 `src/lib/comfyui/trace.test.ts`

- 症状：**失败原因只在弹窗顶部横幅里，日志行/时间线里找不到**（用户按「错误」筛选时一片空白）
  - 根因：面板把失败原因只渲染成横幅（`run.errorMessage` / `error`），而 SSE 的 `state`/`error` 帧可能不带对应的 `log` 帧（reaper 收口、DB 轮询补发终态、连接中断等），于是筛选视图与回放时间线里都看不到失败原因
  - 对策：已修：收口失败时**同时**补一条 error 日志行——工作流库运行记录走 `failWorkflowRun()`（`src/lib/workflow/workflow-run-store.ts`），画布面板走 `appendFailureLogLine()`（`GlobalStepLogPanel.tsx`），并做「末行同因」去重避免与服务端已有的 `✗ 生成失败` 重复。回归测试见 `src/lib/workflow/workflow-run-store.test.ts`

- 症状：打开设置失败，页面只剩一句「配置数据未就绪」（没有原因、没有重试、日志面板里也找不到对应失败）
  - 根因：**判据取错**：设置页有两个查询（`setting.get` / `llm.configGet`），降级视图此前只在「两份数据都没拿到」时才触发。当一份成功、一份失败（如 `llm` 相关表缺失 → `no such table: llmConfig`）时，草稿两份都不齐却又不满足该条件，容器一路落到兜底文案。叠加两个观测缺陷：①补记日志的 `query` 字段写死成 `setting.get`，与实际失败的查询对不上；②只记翻译后的可读文案（`signal is aborted without reason` 被译成「请求被中断，请稍候重试」），服务端原文丢失，
    用户按提示反复等重启永远修不好
  - 对策：已修：`hasError = 任一查询失败 且 草稿未就绪`（一份成功一份失败也落错误视图）；日志按实际失败查询记全名称，并把原始报错（tRPC `code` / 服务端 `message` / `cause` / 堆栈首行）写入 `raw` 字段；`errorMessage` 优先取 `shape.message` 的服务端原文，不让传输层包装文案盖掉根因。见 07 §7.12.1

- 症状：工作流库/项目列表整页空数据，tRPC 查询 500（console 报 no such table / Could not locate bindings）
  - 根因：**Drizzle 迁移三重遗漏**（2026-09-03 定位）：① better-sqlite3@11 无 Node 24 预编译包、本机无 MSVC → 原生绑定缺失，所有 DB 查询崩（升级到 v12，prebuild 下载即可）② `resolveDbPath` 用 `new URL("file:./db.sqlite")` 解析 → Windows 落到盘符根 `F:\db.sqlite` 空库（真实数据在 `prisma/db.sqlite`）③ schema.ts 表名 camelCase 与 Prisma 建的 PascalCase 表不一致
  - 对策：① better-sqlite3 钉在 v12（v13 移除预编译包，本机无编译链不能升）② 路径解析统一走 `path.resolve(process.cwd(), …)`（与 drizzle-kit 同锚点）③ 表名已重命名对齐 schema.ts；**换 Node 版本或重装依赖后先跑一次 `pnpm db:studio` 确认表与数据都在**

- 症状：**ComfyUI 莫名退出**（跑着跑着就没了，日志里只有一句 `code=null`，看不出原因）
  - 根因：旧实现缺三样：① `exit` 事件的 `signal` 参数被丢弃 —— 「被 SIGKILL 强杀」（外部动作：任务管理器 / Job Object 连带杀树 / OOM 杀手）与「自己 exit 1」在日志里长得一模一样，而两者排查方向完全相反；② **保活模式（双击启动的主路径）完全没有退出事件**（进程是 `Start-Process` 的孙进程 / 已 `unref`），「它什么时候没的」根本不知道，只能等下一次状态轮询发现「不在了」；③ 「用户主动关」与「自己挂了」不区分（`stopRequested` 只喂给启动等待循环，不喂给退出回调）
  - 对策：已修：判据收在 `src/lib/comfyui/lifecycle-exit.ts` 的 `describeComfyExit`（**信号优先于退出码**、用户主动关最先判、拿不到就说拿不到而不编一个 `code=0`），会话横幅直接写结论、`[exit]` 行带 `pid` / 存活时长 / `code` / `signal` / 模式 + 可行动作；保活模式加**退出监督**（`startComfyExitWatcher` 轮询进程表，进程消失即报「什么时候没的、活了多久」）；
    再加**跨会话对账**（`log/current/services/comfyui-last-session.json` 有开始没结束 → 下次启动提示「应用或系统在它之前就结束了」—— 覆盖 Job Object 连带杀树 / 强制关机 / 任务管理器结束进程那一档，那些情况下没有任何活着的进程能写日志）。Drizzle Studio 复用同一套原语，一并受益。**但「一并受益」当时只到判据为止，没到主语**：原语里那句进 pino 的话写死了 `ComfyUI 进程退出：…`，非零码的可行动作也只给了 Python 那一套，于是点一下设置页的「关闭 Drizzle
    Studio」会在它自己的日志文件里读出一次 ComfyUI 崩溃 + 一句「显存不足」；而 Studio 的关闭路径从不落 `stopRequested`（全仓唯一置位点在 ComfyUI 侧），主动关闭因此恒被读成「异常退出（exit 1）」—— Windows 上 `taskkill` 杀树给出的正是 `code=1 signal=null`，与它自己崩溃逐字同形。现在 `createChildExitHandler` 由宿主给 `subject`（横幅与 pino 那行同一个来源，不再两处各写一次名字），建议按 `mode` 分，
    `stopDrizzleStudio()` 杀树前置标记、`ensureDrizzleStudioUp()` 起新会话时复位（**只置不复位会把下一次真崩溃读成「用户主动关闭」**，那是抹掉线索而非改掉假红）

- 症状：**启动时提示「上一次 ComfyUI 会话（pid=未知）开始于 …，却没有退出记录」，但没人关过 ComfyUI**（紧接着又按配置路径把它拉起来，用户读成「ComfyUI 莫名退出」）
  - 根因：**单元测试把夹具会话写进了真实 `log/current/services/`**：`src/lib/comfyui/lifecycle.test.ts` 的 mock 说明符写成 `vi.mock("../log-paths", …)`，而真实模块在 `src/lib/log/log-paths.ts` —— 该说明符解析不到任何文件。`vi.mock` 对**解析不到的路径不报错**（工厂被注册在一个无人 import 的路径上），于是 mock 静默失效、真实模块照用：夹具的 `/x/main.py` 会话被写进真实的 `comfyui-runtime.log`
    与 `comfyui-last-session.json`，留下一条「有开始、没结束」的记录。跨会话对账（`describeStaleSession`）据此报出那句告警，而那个会话**根本没被拉起过**（它没有任何 `comfyui-keepalive-*.log` 输出文件）。这类缺陷测试自身全绿，只有下一次真机启动才露出来。**与上面「ComfyUI 莫名退出」那条要分开看**：那条是真被关掉（应用先没了），这条是记录被测试污染的假阳性
  - 对策：已修：mock 说明符改为真实模块 `~/lib/log/log-paths`，落盘目录改指系统临时目录（`%TEMP%/comfyapp-lifecycle-test`），测试不再触碰仓库 `log/`（AGENTS 硬规则 17）。新增机器判据 `tests/test-mock-targets.test.ts`：剥注释后扫描全仓 `vi.mock` / `vi.doMock`，**可解析的说明符必须命中真实文件**（死 mock 直接红，判据自身也断言「扫描到了东西」以防范围写错）

- 症状：**勾了「保活（应用退出后不关闭）」，一关应用 ComfyUI 就跟着没了**（`log/current/services/comfyui-last-session.json` 里那条会话因此「有开始、没结束」）
  - 根因：**被保活的服务仍在壳的 Job Object 里**：壳给编排器挂了 `KILL_ON_JOB_CLOSE` 的 job，而 job 成员身份在**进程创建时继承**。`Start-Process` 中介只解决了「树级 `taskkill /T` 遍历不到」，job 这一层没解决 —— 壳退出一关 job，整棵树（含 ComfyUI）当场终止。逃出去要两半配合：父 job 允许（`JOB_OBJECT_LIMIT_BREAKAWAY_OK`）+ 创建时请求（`CREATE_BREAKAWAY_FROM_JOB`），而后者 `child_process.spawn` 与
    `Start-Process` 都传不了
  - 对策：已修（见 §3.4）：壳侧加 `BREAKAWAY_OK`，并新增壳的 CLI 形态 `app.exe --spawn-detached …` 当脱离 job 的中介（`src-tauri/src/detached_spawn.rs`）；`process-launch.ts` 的 Windows keepAlive 分支优先走它（壳经 `COMFYAPP_SHELL_EXE` 发布自身路径），拿不到时退回 `Start-Process`。**需重编壳**（`cargo build --release --features custom-protocol`）

- 症状：**执行工作流报「工作流校验未通过（comfy-cli 对照服务端校验）」，错误里带 `class_type 'Bookmark (rgthree)' not found in object_info`**（同一条 envelope 的 warnings 里还有一批 `node_not_reachable_from_output`）
  - 根因：**工作流里带了 rgthree 的纯 UI 虚拟节点**（`Bookmark` / `Label` / `Reroute` / `Fast Groups` 三件套）：它们只有前端实现、object_info 里没有。comfy-cli 的 UI→API 转换会保留它们并向 `/prompt` 校验，于是**整单失败**——而服务端本来会按「不可达」把它们剪掉（warnings 里就是这句话）。原先的剔除名单只列了 Fast Groups 三件套，**且只扫顶层 `nodes`**：子图（`definitions.subgraphs`）里的批注节点（现场
    `1512:1675` / `1512:1728`）因此漏网
  - 对策：已修：名单补 `Bookmark` / `Label` / `Reroute`；剔除逻辑抽到 `src/lib/comfyui/raw-ui-only-nodes.ts` 并**同时扫 `definitions.subgraphs[*]`**（对象 / 数组两种定义形态、六元组 / 对象两种 links 形态），原对象就地改、返回删掉的条数。单测 `raw-ui-only-nodes.test.ts` 钉住名单与两种形态。**范围**：本条只解决「服务端不认识的 UI 节点」；同一份 envelope 里的
    `shape_mismatch`（`shift: expected FLOAT, got bool` / `steps_total: expected INT, got str 'euler'` / `clip_name: 5 not in …`）是 comfy-cli 1.20.0 自身 UI→API 的控件值错位，不在本条范围

- 症状：`pnpm build` 报 **`Dynamic filesystem access causes tracing of the whole project`**（若干条，围绕 `db.ts` / `lifecycle.ts` / `api/dev/build-id` / `api/update-check` 等动态路径访问点）
  - 根因：**动态路径访问让 Turbopack 放弃静态追踪、退化为「整个项目全量追踪」**：`fs.*` / `path.resolve` / `path.join` 的参数只要依赖 `process.cwd()`、`process.env`、目录项或 HTTP 入参，它就无法把路径静态收敛到某个子目录，于是把**整个项目**（含 `public/`）都算作 server code 的依赖。判据是**高亮行正好落在那条「算出路径」的表达式上**（`path.join(...)` / `path.resolve(...)` 那一行），而不是消费它的 `fs.statSync`。
    后果是 `.next/standalone` 被撑大（本仓库实测修复前 62MB、`standalone/src` 里 143 个 `*.test.ts` 与 89 份 `changelog.d/*.md` 都在里面；补上 exclude 后产物干净、测试文件归零）
  - 对策：**已纠正口径（实测）**：`/*turbopackIgnore: true*/` 对 `fs.*` **一概无效**——它只作用于动态 `import()` / `require()`（Next 文档里这类注解的语义是 "skip bundling"）。仓库里那些存量注解（`envfile.ts` / `debug/source/route.ts` / `local-workflows.ts` / `db.ts`）**从未真正生效**，告警一直在；把它们换位置、做常量、写进 `path.join` 参数里都试过，5 条告警一条不少。**真正的防线是
    `next.config.js` 的 `outputFileTracingExcludes`**（体积护栏 1.5GB 也靠它）：它按**最终产物路径**排除，不依赖 Turbopack 的静态分析。**不要**用 `turbopack.ignoreIssue` 去「消警」：实测它只关消息、不改行为（配了它，把哨兵目录从 `outputFileTracingExcludes` 里摘掉后，哨兵**照样**回到 `standalone`）——那是把唯一的可见信号关掉而产物照旧被放大（反模式 E9）。详见 §7.2

- 症状：**`pnpm build` 在 master / CI / 干净检出上必失败**（`next build` 挂在 `Collecting page data` 阶段，报错 import trace 指向 `/api/logs/history` 一类与库无关的路由）
  - 根因：**模块级副作用在「表还没建好」时读库**：ComfyUI 孤儿任务回收（`src/lib/comfyui/reaper.ts`）是模块级副作用（当时由 `enqueue.ts` 用裸 `import "./reaper"` 把它挂上启动路径；P3 §5 ADR §14 D3 起该模块加载零副作用、改由宿主显式启动，本条事故记录照旧成立），build 期 worker 加载模块图时同样会执行它；而干净检出只跑 `pnpm install`、没跑 `pnpm db:push`，于是 `no such table: task` / `no such table: user`
    以未捕获异常浮出 worker，被 Next 聚合进 collect-page-data 阶段错误——报错行号落在无关路由上，把人引向错误方向
  - 对策：已修：新增 `src/lib/db-schema-ready.ts`（只读探 `sqlite_master` 的哨兵表，三态 ready / missing / unknown，同进程只探一次；对外导出判据函数 `isSchemaReady()`），reaper 每轮 sweep 先判就绪、未就绪整轮跳过（回收幂等且每 30s 重跑，只推迟一轮）；**不吞真故障**——「表存在但查询失败」仍照原路径暴露。该模块必须保持纯 ASCII，见下一条

- 症状：**CI 的 `Test` 步骤在 master 上一直红**（`pnpm test` 报 `MissingEnvFileError: 缺少 .env 环境配置文件`；本机有 `.env` 的人跑同一个用例是绿的）
  - 根因：**用例的 `process.cwd` 替身泄漏到了别的 `describe`，把 `src/env.js` 的 `.env` 探测带偏**：`src/lib/db-schema-ready.test.ts` 的文件级 `beforeEach` 对文件内**所有** `describe` 都生效，而末尾「reaper 模块级副作用」那组要 `import` 真实的 `~/server/db` → `~/env`，`env.js` 拿 `<cwd>/../.env` 探测配置文件；cwd 被留在临时目录时探测必然落空。**注意只设
    `BETTER_AUTH_GITHUB_CLIENT_ID` 两个变量是不够的**（实测仍然红）——校验有两层：`.env` 文件存在性 + 必填项，两层都要满足。CI 的 `Test` 是裸 `pnpm run test`（不注入 `SKIP_ENV_VALIDATION`），所以每次必挂；而 `test:coverage` 走另一条链路能过，于是呈现成「Coverage 绿、Test 红」这种最容易被忽略的形态
  - 对策：已修：cwd 替身改为**按 `describe` 建立、退出即还原**（`useTempCwd()` + 各自 `afterEach`），不再放进文件级钩子；该组自己 `vi.stubEnv` 补齐 `SKIP_ENV_VALIDATION` 与两处占位密钥，**不去读开发者本机的 `.env`**——用例的可通过性只能取决于用例自己造的东西

- 症状：**`pnpm build` 在 CI 上必挂**，`Collecting page data` 阶段报 `TypeError: Cannot read properties of undefined (reading 'startsWith')`（行号落在 `src/server/db.ts::resolveDbPath`，但触发路由是 `/api/debug/source`、`/api/logs/history` 一类无关路由）
  - 根因：**`SKIP_ENV_VALIDATION=1` 放行了校验，却没给 `DATABASE_URL` 兜底**：CI 的 Build 步骤只设 `SKIP_ENV_VALIDATION`、不注入 `DATABASE_URL`，于是 `env.DATABASE_URL` 是 `undefined`，`db.ts` 里直接 `url.startsWith("file:")` 抛错；`db.ts` 被每条路由的模块图拉到，异常浮出 worker 后聚合进 collect-page-data 阶段。与上一行「模块级副作用读库」**同族但不同档**：那条是「表还没建」，
    这条是「连库路径都没有」
  - 对策：已修：`resolveDbPath` 先兜 `url || "./db.sqlite"`（`src/server/workshop/db.ts` 一直是这么写的，`src/server/db.ts` 漏了），缺值时退到与 drizzle-kit 同一锚点的默认库文件，「表可能还没建」交给运行期的可读出口（`/api/health` 的 503 + `db: empty`）而不是构建期崩溃。**`src/server/db.ts` 顺带转为纯 ASCII**（它在构建期模块图上且实测会被 code frame 渲染，见下一行的 panic 风险）

- 症状：**干净检出上第一次 `pnpm build` 必失败**（`Collecting page data` 阶段报 `Failed to collect page data for /api/trpc/[trpc]` 或 `/api/comfy/queue`，`cause` 是 `SQLITE_BUSY: database is locked`，行号落在 `src/server/db.ts` 的开机 PRAGMA 循环上；**同一条命令再跑一次就好**，CI 于是呈现成「每次都是第一次」）
  - 根因：**多个 build worker 抢同一份新库的 WAL 切换**：「Collecting page data using N workers」会起 N 个**独立进程**，每个都 import `src/server/db.ts`、于是每个都跑一遍 `PRAGMA journal_mode = WAL`。在一份**还没切到 WAL** 的库上，这条 PRAGMA 要**独占锁**，而那一刻别人不是「正在写」、只是「正在开」——同进程内的多条连接会被驱动自己串行化（实测 7 条连接跑同一循环全绿），只有独立进程才复现：**实测几个进程同时打一份刚建的空库会抛
    `SQLITE_BUSY`**（那一轮记的是 3、8；后来为 连跑 5 轮，每轮抛 0 、 1 、 2 、 3 、 4 次 —— **这个窗口是亚毫秒级的概率事件，单轮「一次都没抛」不指示任何回归**，所以判据不能拿单轮当判决，见下面那句）。异常从模块顶层 await 浮出 worker，被 Next 聚合进 collect-page-data 阶段错误，报错行还指向无关路由。与上面两条「读库」事故**同族但不同档**：那两条是「表还没建 / 连库路径都没有」，这条是**库刚建出来、没人建表也会中**——只跑 `pnpm install` 的干净检出（CI）100% 命中
  - 对策：已修：PRAGMA 的应用收成 **`src/lib/sqlite/sqlite-pragmas.ts::applySqlitePragmas()`** 一个出口（三处站点：Next 主库 / 工坊库 / 执行宿主），**撞锁按 `SQLITE_PRAGMA_BOOT`（5 次、指数退避基数 25ms、封顶 200ms）有界重试**；只认锁族错误（复用 `isSqliteBusyError`），「切 WAL 切不掉」这类真故障仍如实抛出（不吞）。修复前会中、修复后同一形状全绿，两半各归其位（`tests、sqlite-pragma-sites.test.ts`，形状在
    重定过）：**因果交给单元层**（注入 `SQLITE_BUSY`，确定性地量「裸循环第一次就抛 / 出口重试到成功 / 非锁族一次都不重试 / 穷尽照样抛 / 只给 message 不给 code 也认锁族」），**现场保真留在进程层**（真起 N 个独立进程互撞，但改成多轮、见一次抛就停，并把「到位数不足」本身判红 —— 上一版单轮判决 + 「没齐也发令」会在什么都没坏的时候红，而红不可归因的判据久了就没人看，见）。**跨进程是这条现场的前提**：同进程量不出这一档；另外「拿 `BEGIN EXCLUSIVE` 造确定性撞锁」这条路**实测不成立**（持锁方在场时攻方那条
    PRAGMA 直接返回 `wal`，不抛也不静默 no-op），别再往那个方向试

- 症状：**`pnpm db:push` 在无 TTY 环境「成功」了，但应用起来只有真实业务页面 500**（`/`、`/api/health`、`/settings` 都 200，`/api/logs/list` 报 `SqliteError: no such table: user`）
  - 根因：**交互提示被静默吞掉**：`drizzle-kit push` 需要交互确认时报 `Interactive prompts require a TTY terminal` 后 **exit 0**，并把 `db.sqlite` 留成 **0 字节**。管道输入、脚本、CI、远程会话、容器都是这个条件；文档 §9.1 的第一步就把它写成了 `pnpm db:push`。「只探首页会误判成 Linux 完全通了」是它最难查的地方——`SELECT 1` 在空库上也成功，所以 `/api/health` 照样回 `db: up`
  - 对策：已修（§9.1「建库」）：`pnpm db:push` 改走 `scripts/db/db-push.mjs`——以 `--force` 运行（无交互、幂等），**复核库里到底有没有表**（不看退出码：无 TTY 上正是「报错但 exit 0」），复核失败即非零退出 + 可行动提示。另加两道出口：`dev.mjs` / `start.mjs` 启动即探哨兵表并警告（只警告不退出），`GET /api/health` 一并探 schema 就绪度（空库 → 503 + `db: "empty"`）

- 症状：**绝对 `DATABASE_URL` 下 `pnpm db:push` / `pnpm db:migrate`「跑成功了」，库里却一张表都没有**（临时库、standalone 运行期装配的地址、任何写绝对路径的 `.env` 都命中；测试侧的表现是 `tests/db-migrate-equivalence.test.ts` 恒红，而 `db-migrate-noninteractive` 那两条「建不出库」的用例一直是**为了错误的原因绿**）
  - 根因：**地址被自家配置剥坏**：`drizzle.config.ts` 原先无条件 `.replace(/^file:/, "")`，注释写着「drizzle-kit 需要纯路径」。实测 drizzle-kit@0.31.11 的 sqlite 驱动就是 `@libsql/client`（`connectToSQLite` 调 `createClient`），而 libsql 把裸字符串也按 URL 解析 —— 绝对 Windows 路径 `C:\…\db.sqlite` 被读成 scheme 等于 "C:"，当场抛 `URL_SCHEME_NOT_SUPPORTED`，
    **并且它报错后仍然 exit 0**（上面那条 §489 的「退出码不是事实来源」在这一档第二次兑现）。日常 `.env` 是 `file:./db.sqlite`，剥完是 `./db.sqlite`、里面没有冒号，所以这个 bug 在相对路径上从不暴露；被暴露的是运行期那一份绝对地址（`scripts/launcher-core/standalone-runtime-env.mjs` 给 `DATABASE_URL` 拼的就是绝对路径，因为 standalone 的 `server.js` 启动即 chdir）
  - 对策：已修：`drizzle.config.ts` **不再剥 `file:`**，改成「没有 scheme 才补 `file:`」，而 scheme 判定要求至少两个字符再加冒号（单字母盘符不许被认成 scheme，否则原样放过又回到被拒那一形）；空串兜底与 `src/server/db.ts::resolveDbPath` 逐字同形（用「或」运算而不是空值合并，并在剥完前缀为空时兜回默认库文件），`scripts/db/db-schema-state.mjs` 的 `resolveSqlitePath` 一并跟上，两侧锚点同源由用例核对。两个入口的失败话术现在把
    drizzle 自己的 stdout 与 stderr 一起打出来（原先只转发 stdout，那句「输出见上」指的是上面**没有**的另一半）。执行者：`tests/db-migrate-noninteractive.test.ts` 的「库地址形态」那一组（五种 `DATABASE_URL` 形态的地址与锚点、绝对临时库真的落表、失败话术里必须带真输出），以及转绿的 `tests/db-migrate-equivalence.test.ts`

- 症状：**双击 `app.exe` 后卡满三分钟、应用自己消失**（splash 只写「服务未在超时内就绪，见 log/current/nextjs/」，而那两份 `nextjs-stdout|stderr-*.log` 看起来是空的；`log/current/services/app-runtime.log` 里每秒一条 `health_check_schema_not_ready`）
  - 根因：**「库在、一张表都没有」这一档过去没有任何自动出口，而就绪判据只认 2xx**（2026-09-22 定位）：`ensureSchemaCurrent` 在「库文件缺失 / 哨兵表不在」时**提前 `return missing`**（自动同步只覆盖「指纹不一致」），于是 `/api/health` 恒返回 503（`db: "empty"` + `hint: 跑 pnpm db:push`），而 `classifyProbe` 把 503 归进「普通未就绪」→ 空等满 `READY_TIMEOUT_MS` 后回收整棵树。§9.1
    那条给用户的提示写在**页面状态栏**上，页面却要等就绪判定通过才打开——提示与用户之间隔着一个「先就绪」的前置条件，绕回原点。取证侧另有一个坑：超时分支只读 `readTail(nextErr, 20)`，而 Next 的横幅与请求日志走 **stdout**（同一现场 `nextjs-stdout-*.log` 事后是 31KB / 485 行 / 157 条 503），且重定向文件在进程仍在写时可能读到 0 字节——「最近输出」于是永远为空
  - 对策：已修（§9.1）：① `ensureSchemaCurrent` 不再对「没表」提前返回，空库 / 缺库文件与「指纹不一致」走同一条「dry-run → 白名单 → 自动应用」（首次建表只有 `CREATE TABLE` / `CREATE INDEX`，全在安全白名单里；建不起来才如实报 `missing`）；② `classifyProbe` 新增 `schema-not-ready` 档（503 + `db ∈ {empty, unknown}`），启动器连中 8 次即**在超时之前**写下「后台正在建表 / 必要时跑 `pnpm db:push`」
    并把状态推到启动页；③ 超时出口改走 `readDiagnosticsTail`（stderr → stdout → 应用服务转录 `nextjs-panel-*.log`，用 `startedAt` 排除上一次运行），并把「最后一次探测是哪一档」写进日志与状态。回归见 `tests/db-schema-current.test.ts` 与 `tests/cross-platform-launcher.test.ts`

- 症状：**启动页刚出现就自己挪一下位置（约 1 秒后位移十几个像素），紧接着整屏闪一下**（之后一切正常，「黑框内开始出现文字」）
  - 根因：两个互不相干的成因叠在同一秒里：① `setup_splash_window` 在声明式窗口已按 `tauri.conf.json` 建好并居中之后，又无条件 `set_size` + `center()` 一次 —— 而配置那条按**客户区**居中、`center()` 按**外框**居中，边框宽度就是位移量（实测 2560x1600/150%：(722,602) → (711,595)）；② 窗口状态插件在「窗口就绪」时还原 `main` 的几何，`maximized: true` 的分支是 `window.maximize()`，而 Windows
    上它**自带显示语义**：一个还该隐藏的主窗被显示出来（实测 t=+2.7s 铺满屏幕、95ms 后被建窗流程重新隐藏）。取证方式：`GetWindowRect` + `IsWindowVisible` 每 20ms 采一次，把「挪一下 / 闪一下」变成一条窗口时间线 —— 这类「瞬间的观感」不落到数字上就只能靠猜
  - 对策：已修（§1.3「窗口几何」）：① 只在显示器上限真的把尺寸收窄了时才动启动页窗口；② `main` 改用 `skip_initial_state("main")`，几何改到**首次显示那一刻**套用。回归判据 `window_startup_tests`（源码形态：位移不许无条件发生、几何不许在窗口还该隐藏时套用、「提前套用再 hide 回去」这条实测更差（可见 379ms）的绕法被显式禁止）

- 症状：**新建工作流报 `NOT NULL constraint failed: workflowTemplate.graph`**（或任何「库里留着一个 schema 里早就没有的列」的报错），而 `pnpm db:push` 与启动自检都说「已就绪」
  - 根因：**库结构与 schema 漂移**：schema 里早已删掉的列（实测 `workflowTemplate.graph` / `apiSource`、`workshopDraft.checkpoint`）仍留在表上，`INSERT` 不提供它就撞 `NOT NULL`。当时两条复核都只看「有没有表」（`pnpm db:push` 数用户表数、启动探针找哨兵表 `task`），**一条都不涉及列**，于是整档消失
  - 对策：已修（§9.1）：`db:push` 复核结构（「再跑一次必须说 `No changes detected`」）并登记 schema 指纹；启动链路改走 `ensureSchemaCurrent` —— 指纹 + dry-run 白名单，一致则毫秒通过、只有安全变更则自动同步、含丢数据语句则交人工。存量库跑一次 `pnpm db:push` 即可自愈（**不会**丢数据：删列会打印语句，`--force` 才执行）

- 症状：**给构建期模块图上的文件加中文注释后，`next build` 报的不是业务错，而是整个构建被一个 Rust panic 带走**：`thread 'tokio-rt-worker' panicked at crates/next-code-frame/src/highlight.rs:1021:45: end byte index N is not a char boundary` + `Build error occurred [Error: Panic in async function]`
  - 根因：**Next 的 code frame 高亮按字节偏移切串，落在多字节字符中间就 panic**（Next 16.3.2 实测）：`next-code-frame` 渲染错误现场时按**字节**取「该行的第 a..b 字节」，而一个中文字符占 3 字节；只要某个高亮区间的 `end` 落在中文字符内部，Rust 侧切片直接 panic 把 build 打死。触发条件是**组合**而非内容：某模块既在构建期被加载、又成为错误现场被渲染成 code frame，且其注释/字符串含多字节字符、偏移恰好落在字符中间——同一文件删掉中文能过、换成不同长度的中文又能复现，
    属偏移敏感的脆弱路径
  - 对策：规避（本仓库口径）：**会被 `next-code-frame` 渲染到的模块一律保持纯 ASCII 源码**。实践上指「new / 改动了构建期模块图上的模块」（被 `next build` worker 加载、且可能成为报错现场的那个）：注释与字符串写英文；其余文档与业务模块不受影响，中文注释照常。**排查手法**：build 报上面这段 panic 时不要去找业务 bug，先把最近新增/改动、且位于构建期模块图上的文件临时改 ASCII 再跑一次，能过即命中本条；用
    `node -e 'const s=require("fs").readFileSync("f.ts","utf8");console.log([...s].filter(c=>c.charCodeAt(0)>127).length)'` 数非 ASCII 字符定位

- 症状：drizzle-kit push 非交互环境报 "Interactive prompts require a TTY"，或重建表时 "index xxx already exists"
  - 根因：push 遇到表重命名/重建差异需要交互确认；其重建路径在多次部分执行后有索引名冲突的已知缺陷
  - 对策：启动器用 `push --force`（非致命，失败仅 WARN）；手动收敛时按「清理 `__new_*` 残留表与同名索引 → 重试 push」循环；索引可安全 DROP 后由 push/schema 重建

- 症状：**应用服务（dev server）没起来 / 起来了但页面拿不到数据，日志面板同时是空的**——用户无从判断是「真的没日志」还是「观测链路断了」
  - 根因：**失败落在面板的轮询通道之外**：面板只读 launcher / dev / app-runtime 三路，而 Next dev server 的首屏编译错误、`FATAL: An unexpected Turbopack error`、未捕获的服务端异常、pino 的 ERROR 行都落在 `log/current/nextjs/nextjs-stdout|stderr-*.log`（不在三路里）；面板拉不到日志时的 `catch` 又是静默的（「静默忽略」在启动阶段成立、运行阶段就是藏问题）；服务端重启前后也没有任何标识能把两个进程的输出分开
  - 对策：已修（规范 07 §7.18）：① 进程启动时把 stdout/stderr **额外**转录到 `log/current/nextjs/nextjs-panel-<boot>.log`，面板新增第 4 路来源「应用服务」（`capture-streams.server.ts` + `source=app`）；② pino 的 ERROR 镜像进 app-runtime（面板可见），INFO 不镜像；③ 面板拉不到日志时给一条**只说一次**的 warn（应用服务不可达 + 常见原因），恢复时补一条 info；④ 每个响应带 `bootId`，
    进程变化即清空时间线并重读（避免重启前后混成一条线），页脚常驻「服务 <标识>」徽标

- 症状：**应用服务莫名断开，前端只会说一句「应用服务已断开」、说不出原因**（用户原话「前端需要能知道原因」）
  - 根因：**探活通道随被探的进程一起没了**：状态栏那一格打的是 `GET /api/dev/server-id`——由应用服务**自己**应答，它一旦不在这条通道必然不通，于是「为什么没了」在事后**根本问不到**；而原因其实一直是可知的（启动编排的 `concludeDownstreamExit` 早就判出了 `downstreamExitKind` 与 dev 的 `exitCode` / `signalCode`），只是只在启动失败弹窗里讲一次、没落盘
  - 对策：已修：原因交给**死的那一刻还活着的旁证人**写下，落 `run/app-service-exit.json`（`scripts/app-service-exit.mjs` 的 `writeAppServiceExit`，**排在回收整棵进程树之前**——顺序是语义的一部分）。读取只能发生在**服务恢复应答之后**，所以这份记录**刻意不在启动时清掉**（清了恰好把恢复后要读的东西清没）；陈旧记录不会误报——它带着结束那一次的 `runId`，与当前进程的 `runId`（`COMFYAPP_RUN_ID` 透传）
    一比即知（`~/lib/shell/app-service-exit` 的 `isPreviousRunExit`）。端点 `GET /api/dev/last-exit` 回「记了什么 + 当前 runId」，读不到 / 坏 JSON 一律 `{ record: null }` 而不是 404（「没有原因可讲」是正常状态）。界面按 §10.3.1 的两问说话：状态栏第 2 区把**一句原因**摆成可见文字，完整三句（为什么 / 这一次具体是什么结束的 / 现在该做什么）在该格 `title` 里；「刚重启」档把「后果」与「为什么」接成一句。退出事实**信号优先于退出码**、
    两者都拿不到就说拿不到（不编「退出码 0」，「用户放弃启动」也不许被说成故障）。**旁证人有两处**：启动编排（dev / prebuilt 链路，`scripts/app-service-exit.mjs` 的 `writeAppServiceExit`）与**桌面壳**（standalone sidecar 档——壳活着、内嵌服务没了，正是「窗口还在、页面全连不上」，写入方 `shell_launch::write_sidecar_exit_record`，落在 `CommandEvent::Terminated` 那一支里，字段名 / 成因取值与 Node 侧逐字同源）。
    回归见 `src/lib/shell/app-service-exit.test.ts`、`tests/app-service-exit-contract.test.ts`（跨侧同源两侧都核：启动编排那条链 + Rust 壳的文件名 / 字段 / 成因取值，含「启动编排里不许出现 clear」）、`tests/app-service-exit-writer.test.ts`、`src/app/api/dev/last-exit/route.test.ts`、
    `src/components/studio/hooks/use-dev-server-liveness.test.ts`；Rust 侧另有 `shell_launch` 的 5 条单测（`cargo test`，由提交门禁的 `shell-gate` 在改了壳输入时执行）

- 症状：**应用服务「断开约 20 秒后自行恢复」，无结束记录（run/app-service-exit.json 不在），服务端日志一个字不留，恢复消息只能说「多半是短暂无响应」**（免安装包现场，跑约一小时后反复出现）
  - 根因：**进程没死（bootId 不变）、无异常、无慢查询——服务端对「事件循环停走了多久」没有任何观测，而任何一段同步重活的共同签名恰恰只有这一个。被坐实的一个：面板「打包诊断」把整棵日志树复制进暂存目录、再逐文件 readFileSync + deflateRawSync + 同步写盘（无大小上限），全部发生在 Next 服务进程的事件循环里——跑一小时后日志几十 MB 起，点一次按钮就是十几秒冻结，探活全部超时
  - 对策：已修（两件同批）：① 打包链路异步化——zipDirectory / zipSources 走 promises IO + zlib 线程池压缩 + zlib.crc32（C 实现），exportDiagnostics 多源直打、不再先复制整棵暂存（解压布局不变）；② 事件循环阻塞观测 src/lib/log/event-loop-watch.server.ts（心跳漂移 ≥3s 记一条 + pino warn，instrumentation 唯一启动点），GET /api/dev/loop-blocks 读回，「应用服务已恢复」消息把「多半是抖动」
    换成事实读数（时长为下界、写「约」）。回归 tests/event-loop-watch.test.ts、src/app/api/dev/loop-blocks/route.test.ts、src/lib/shell/app-service-loop-blocks.test.ts、app-service-message.test.ts（loopBlock 分支）、tests/log-run-layout.test.ts（zip 异步化适配）。**复审（连带）**：观测状态原是模块级变量，dev 下运行期源码写入（如侧栏偏好落盘）触发 Turbopack 重新实例化本模块，而
    `instrumentation.register()` 每进程只跑一次——旧实例的 `timer`/`blocks` 变孤儿，`/api/dev/loop-blocks` 从此永远 `running:false, blocks:[]`，恢复消息读不到阻塞事实（本条在 dev 里静默失效）。已修：状态改挂 `globalThis` 单例，新旧实例共享同一份心跳与记录；回归见 `tests/event-loop-watch.test.ts`「状态跨模块实例存活」一组

- 症状：**设置页「经常出现」打开即整页「加载设置失败」**（用户以为应用服务没启动）
  - 根因：**把「一次读失败」当成了「界面不可用」**：`setting.get`（SQLite）与 `llm.configGet`（还要先跑 remote storage 迁移）是服务端最脆弱的两跳，应用服务刚重启 / 编译中 / 数据库迁移的那几秒里失败是常态；而设置页只有 加载中 / 失败（整页错误视图）/ 就绪 三态，失败即把整个界面换掉
  - 对策：已修：新增「最后一次成功配置」兜底（渲染期 derived state，首值取 sessionStorage 快照），失败且草稿为空时用它播种，界面照常渲染；失败原因走**非阻塞**提示条 `serveState`（含「重新读取」）；`hasError` 收窄为「失败且连兜底都没有」。见规范 07 §7.18.5

- 症状：设置/工坊/模型等 `(main)` 路由组页面整组 404（应用内「页面走丢了」），应用日志面板恒为空（全部 0 条）；同会话根级路由 `/workspace`、`/login` 正常且该坏状态持续整场
  - 根因：Turbopack dev 会话级路由组失效（上游 vercel、next.js 同类，偶发于某次 `next dev` 启动，2026-09-06 定位，Next 16.3.2）：坏会话内 `(main)` 组路由不进编译直接 404；日志面板轮询的 `/api/logs/current` 在同会话同样拿不到数据 → 面板全空。与代码无关（源码与 `.next` 编译产物均完好）。**同一次坏会话还有第二个面孔**：探活端点 `/api/dev/server-id` 也落在没进编译图的那一批里，于是底部状态栏**永久**停在「应用服务连接中」
    ——而页面本身正被同一个进程正常渲染，用户读到的那句话是谎话
  - 对策：关闭桌面窗口重启应用即恢复（dev server 重建路由表）；重启无效再删 `.next` 重启。持续跟进上游修复，修复后可移除本条。**应用内现在会自己说这件事**：探活拿到 404 时状态栏那一格转而显示「应用服务路由异常」（`DevServerState` 的 `stale` 档），tooltip 与消息中心里各写着「重启应用 → 仍不行则删 `.next`」这两步 —— 此前它被并进 `starting`，唯一的出口被藏在一句「连接中」后面

- 症状：`nextjs-stderr-<ts>.log` 被同一条 **Edge 编译噪声刷屏**（同一段文本重复数万行、可到数十 MB，去重后仅几十行唯一内容），真实的运行报错（Failed to fetch / ECONNREFUSED / JSON 解析错等）全被淹没看不见
  - 根因：**Edge instrumentation 包被静态拉进 Node-only 模块**：`src/sentry.edge.config.ts` 顶层 `import { env } from "~/env"` 把整个 `src/env.js` 并进 Edge 包。env.js 虽已用 `NEXT_RUNTIME !== "edge"` 做了**运行期**守卫，但 Turbopack 编译 Edge 包时是静态把整个模块图并进去，`node:fs` / `node:path` / `node:url` 仍被静态分析识别为「Edge 不支持的内置模块」→ 每次编译都报
    `⚠ ./src/env.js … not supported in the Edge Runtime` + `Ecmascript file had an error`，import trace `src/env.js → src/sentry.edge.config.ts → src/instrumentation.ts`，Edge instrumentation 编译卡进无限重试/重编循环把 stderr 刷满（2026-09-08 定位）。只加运行守卫挡不住静态打包追踪
  - 对策：已修：`src/sentry.edge.config.ts` 不再 import `~/env`，Edge 只需要 `SENTRY_DSN` 与 `NODE_ENV`，直接读 `process.env.SENTRY_DSN` / `process.env.NODE_ENV`（沿用该文件「未配置即 no-op」风格），env.js 彻底不进 Edge 包，噪声消失。server 端 config（sentry.server.config.ts）仍可用 `~/env`。** 起本仓没有 Edge runtime**（Next 16 proxy 默认 Node、零
    `runtime = "edge"` 路由）⇒ `sentry.edge.config.ts` 与 instrumentation 的 edge 分支已删除；未来真加 Edge 路由时再重新评估 Sentry edge 配置

- 症状：**`/login` 与 `/workspace` 打开即 500、应用完全打不开**（`pnpm build` 也失败），`next dev` 终端输出 `FATAL: An unexpected Turbopack error occurred: Failed to write app endpoint /login/page`，`Caused by: the chunking context does not support external modules (request: node:fs)`
  - 根因：**纯逻辑模块混进了 Node-only IO**（2026-09-10 定位）：`src/lib/log/log-session-scope.ts` 顶层 `import fs from "node:fs"`，而客户端组件 `LogProvider.tsx`（`"use client"`）只需要它的纯函数 `clampLogTime`。Turbopack 编译**浏览器** chunk 时把该模块整图形入，`node:fs` 被视为「浏览器不支持的 external module」→ 该 endpoint 编译失败、页面 500。与下方
    那条**同源**（Node-only 模块被静态打包进浏览器图），区别是这次走的是「本该纯逻辑的模块里放了 IO」，更隐蔽：模块名和注释都写着「逻辑层」，只有第一行是 IO
  - 对策：已修：按「纯逻辑 / IO」分层——`log-session-scope.ts` 只留纯函数（`resolveSessionStart` / `clampLogTime`，客户端与服务端共用），读文件 mtime 的 `fileMtimeMs` 移入 `.server.ts`（Node-only），仅服务端路由 `GET /api/logs/current` 引用。**新增静态门禁** `tests/client-bundle-node-builtins.test.ts`：从所有 `"use client"` 入口遍历 import 图（`import type`
    编译期擦除，不计），命中「客户端可达且顶层 import Node 内建」即失败并打印完整引用链。同类排查手法：`rg "^import .*from \"node:(fs|path|child_process)\"" src/lib` 后反查谁在客户端 import 它

- 症状：设置页 / 工作区等页面打开即报 **“An unexpected Turbopack error occurred”**（浏览器 overlay），`next dev` 终端输出 `FATAL: An unexpected Turbopack error occurred: Failed to write app endpoint /(main)/settings/page`，`Caused by: the chunking context … does not support external modules (request: node:fs)`，
  且非编译型报错而是整页 500
  - 根因：**客户端组件链顶层 import 了 Node-only 模块**：`app-runtime-log.ts` 顶层 `import fs from "node:fs"` / `node:path`（Node 专用），却被客户端 hook `use-settings-page.ts`（`"use client"`）顶层 `import { createAppRuntimeLogger }` 引用。Turbopack 编译**浏览器** chunk 时把该模块整图形入，`node:fs` 被识别为「浏览器不支持的 external module」→ 编译该
    endpoint 失败，页面 500（2026-09-09 定位， 回归，由提交 29d8b1d 引入——客户端为补记 `app-runtime` 日志直接 import 了 Node 日志模块）。与 §5 上一条 Edge 噪声同源：都是「Node-only 模块被错误打包进非 Node 运行时图形」。`/*turbopackIgnore*/` 只能豁免动态访问点，**挡不住顶层 `import` 的静态打包**
  - 对策：已修：客户端逻辑层不得直接 import `app-runtime-log`（Node-only）。改为经服务端写入通道——新增 `POST /api/logs/app-runtime`（route.ts 用 `createAppRuntimeLogger` 落 `log/current/services/app-runtime.log`，白名单 ns 与 level、截断超长消息），客户端网络层 `src/lib/log/log-file-client.ts` 新增 `postAppRuntimeLog()`，`use-settings-page.ts` 在
    `hasError` 分支 `void postAppRuntimeLog("settings","error",msg,fields)` 取代直接 logger 调用。规范 07 §7.12 新增「客户端补记 app-runtime 必须走服务端通道」的约定

- 症状：在工作流库/画布节点**上传素材**时只报一句「Configured ComfyUI instance is not running」（上传位没有提示、也没自动启动）
  - 根因：**上传链路没接上自动启动**：任务提交路径（`executor-ws`）在 WS 连不上时会 `ensureComfyUiReady` 拉起实例并等就绪，而上传走的是另一条路——`/api/upload` → `uploadImage` → `resolveComfyBase()`，配置了路径且该实例没在跑时这里直接抛错，503 只带一句原始文案，前端上传位也没有错误区（失败只进 console）
  - 对策：已修：新增 `POST /api/comfy/ensure`（短等 + 按配置拉起，202 = 正在启动）、客户端 `src/lib/comfy/comfy-readiness-client.ts`（`waitForComfyReady` 轮询 + 退避 + 可读文案）、`uploadImageFile` 就绪后自动重传一次；`/api/upload` 命中「不可达」时 fire-and-forget 踢一次自动启动；表单新增 `onUploadError/onUploadProgress`，工作流库节点与画布节点把「正在启动…」「启动超时，去设置页手动启动」渲染成提示条

- 症状：任务报「任务卡在队列超过 Ns（…无人 re-claim）」
  - 根因：ComfyUI 未运行：WS 连不上 → `processQueue` 不出队 → reaper 30s 判死
  - 对策：已加自动启动：配置 `comfyuiPath`（设置 → 创作后端）后任务执行前自动拉起 ComfyUI 并等待就绪；reaper 在启动窗口期跳过回收。也可在侧栏「ComfyUI」页手动点「启动 ComfyUI」（起启动 、 关闭 、 日志都在那一页；设置 、 创作后端只管路径）。启动日志：`log/current/services/comfyui-runtime.log`。**现状**：这一格的症状已不会再出现——`processQueue` 随 ADR §14 D1 第二刀删除，且回收器不再按 30s 判本片的排队行；现在的表现是「行一直留在 `QUEUED`、
    状态栏排队数上涨、日志有「⏳ 等待 ComfyUI WebSocket 连接就绪…」」，宿主一起来就自动领走

- 症状：子图（liblib）工作流每次生成的都是同一张图，且与提示词无关；日志里「真实执行 seed」恒等于工作流里存的那个默认值
  - 根因：**覆盖只写到了子图 wrapper，没写进内层节点**：raw 子图 wrapper 的 `widgets_values` 只是**宿主值**；comfy-cli 把子图展开成 `wrapperId:innerId` 后，UI→API 转换读的是**内层节点**的 `widgets_values`。而「把宿主值回写进内层」（promoted-widget overlay）是 comfy-cli **1.20** 才有的逻辑，1.17~1.19 会用内层默认值整段盖掉 → 提示词/种子/步数全部失效。日志特征：`输入参数（workflowInputs，N 项）`
    里值正确，但 `真实执行 seed = <工作流默认值>` 恒定不变；把临时工作流文件直接拖进 ComfyUI 跑也是同一张图
  - 对策：已修：`applyRawOverrides` 对子图 wrapper 的覆盖项按 ComfyUI 前端的映射规则（`sub.inputs[i].linkIds` → 起点为 `-10` 的边界连线 → 内层 `target_id` / `target_slot`）同步写进内层节点，seed 的 `control_after_generate` 哨兵槽与「随机值」兜底生成的随机种子同样同步。回归测试见 `src/lib/comfyui/executor-cli.test.ts`（`applyRawOverrides — 子图 wrapper 覆盖同步到内层节点`）。另注：
    comfy-cli 版本可用 `python-venv/comfy-cli/Scripts/python.exe -m comfy_cli --version` 确认，1.20 起两条路径都生效；版本比对与升级已由启动时后台的 `scripts/devtools/setup-comfy-cli-venv.ps1` 自动完成（见 §1.2），仍停在旧版时查 `log/current/tools/comfy-cli-setup.log`（离线 / PyPI 不可达会跳过升级，需手工 `-Force` 重试）

- 症状：**卡片永远停在「● 生成中…」，刷新才回到真实结论**（任务其实早已终态；`、api、tasks、[id]、stream` 反复连断、日志面板看不到失败原因）
  - 根因：**终态被迟到的事件打回了在跑状态**：执行链是异步的，`claimFinalize` 那把「DB 终态只写一次」的锁是**进程内**记忆 —— reaper 判孤儿、用户取消这类收口之后，在途的异步写入仍会到达，而它们此前是**无条件 UPDATE**：① ComfyUI 的 WS `progress` 帧 → `updateProgress`（SQL 里写死 `set({ progress, status: "RUNNING" })`）；② comfy-cli 回传的 `prompt_id` → `markRunning`（同样写死
    `status: "RUNNING"`）。于是 DB 行从 `SUCCEEDED` / `FAILED` / `CANCELLED` **被打回 RUNNING**，而 `finishedAt` 还在、status 与它自相矛盾。叠加前端一处误判：日志面板把 SSE 的 `done` / `error` 帧**当成结论**，直接 `setStatus("SUCCEEDED")` / `("FAILED")` 并关流 —— 「后端判失败、界面显示完成」就是这么来的。致命组合是关流顺序：SSE 路由的 3s「数据库实情」轮询一旦先看到终态就 `close()`，之后即使再读到
    RUNNING 也不会重开流，前端永远收不到终态，卡片就停在「生成中…」
  - 对策：已修：① `updateProgress` / `markRunning` 改为**只在非终态行生效**的 compare-and-set（`notInArray(status, TERMINAL_STATES)`），并**返回是否真的更新了** —— 执行器拿到 `false` 即丢弃这次回写并落一条「本任务已由其它路径收口」的 warn；② 面板收到 `done` / `error` 帧时不再把帧当结论，帧只作触发器，终态与失败原因一律回 DB 取权威值（帧里没有 `status` 时也不再被误判成 FAILED）；③ 终态判据收口到
    `src/lib/task-state.ts` 一处（执行器 / SSE 关流 / 仓储 SQL 条件 / 面板分支共用），仓储那份 SQL 数组改为该常量的派生值，不再各写一份字面量。回归测试：`src/lib/core/repository-task-finalize-guard.test.ts`（真 SQL，三种终态各自的进度 / prompt_id 回写均被丢弃）、`src/lib/task-state.test.ts`

- 症状：任务报「任务卡在队列超过 Ns（…无人 re-claim）」——但这次 ComfyUI 明明在运行、comfy-cli 进程已启动
  - 根因：**raw UI-format（liblib 子图）路径的误判**：任务经 `executeViaComfyCli` 提交，但直到 comfy-cli 子进程回传 `prompt_id` 前，DB 行保持 `QUEUED / promptId=null`。comfy-cli 的 Python 启动 + 工作流转换 + POST /prompt 可能超过 reaper 的 30s 阈值（STALE_MS），于是 `reapStaleQueuedTasks` 把这个健康在飞的任务误判为孤儿并标记 FAILED。日志特征：`✓ comfy-cli 进程已启动` 之后立刻出现
    `任务卡在队列超过 Ns`
  - 对策：已修：`reapStaleQueuedTasks` 增加 in-memory 认领保护 `isTaskClaimedInProcess`——任务若仍被当前进程认领（还在 `s.queue` / 有 comfy-cli 子进程 `cliProcs` / `executedWorkflow` 已记录），则不回收，交给正常执行路径收口；只有 cold restart 后无任何 in-memory 足迹的才判孤儿。回归测试见 `src/lib/comfyui/reaper.test.ts`。**现状**：这条误判的**前提**已消失——唯一提交实现是 comfy-cli、
    领取是单语句原子翻 `RUNNING`，所以「`QUEUED` 且 `promptId=null`」不再是在飞形状；`isTaskClaimedInProcess` 守卫保留（它现在只作用在无主行上，成本一行判断）

- 症状：同上症状**在该修复之后仍复现**（日志里明明有 `▶ comfy-cli 节点 [N] 开始执行` 在持续刷，任务却仍被判死）
  - 根因：**认领判据全是「进程内记忆」，而 raw 路径的驱动者是独立进程**：`comfy-cli` 是 `spawn` 出来的独立进程，应用服务重启后它仍在往 ComfyUI 提交/推进工作流，但新进程里 `s.queue` 空、`cliProcs` 空、`executedWorkflow` 也随内存丢了——三个信号同时落空，reaper 于是把仍在执行的任务当孤儿。两处具体缺口：① `cliProcs` 是**模块级 `Map`**（不是 globalThis 单例），Turbopack 热重载重新求值 `executor-cli.ts` 时会造出一张空表，
    正在跑的句柄留在旧表上——同族单例（`runner-state` / reaper 定时器 / lifecycle 启动锁）都挂了 globalThis，只有它漏了；② 判死**没有任何外部证据**，失败文案「dev server 重启后…无人 re-claim」是硬编码模板，属猜测而非事实（用户实际没重启也会看到这句）。
  - 对策：已修：① `cliProcs` 改挂 globalThis 进程级单例（`__comfyCliProcs_v1`），与同族单例口径一致，回归测试 `src/lib/comfyui/cli-procs-singleton.test.ts` 在旧实现下会失败；② `reapStaleQueuedTasks` 判死前新增外部证据探针 `comfyHasActiveWorkflow()`（每 tick 只探一次，不按行重复请求）——问 ComfyUI `/queue`，**队列非空或探测失败（不可达）都不回收**，本轮跳过等下一 tick 对账，只有「队列空且无本次执行的
    prompt_id 线索」才判孤儿（注意：`/history` 保留全部历史、无时间过滤，**不能**拿「历史非空」当在飞证据，否则孤儿会永久卡在 QUEUED）；③ 失败文案改为陈述实际判据，不再把「疑似重启」写成结论。判决矩阵回归见 `src/lib/comfyui/reaper-decisions.test.ts`

- 症状：**ComfyUI 崩了要等下一拍才发现**（状态栏红点最多延迟一个轮询间隔才出现）；或**出图高峰期状态被误判成「未运行」**、出图也跟着变慢
  - 根因：**存活判断只有「轮询」一个判据**：此前整条链就是客户端按固定间隔打 `/api/comfy/stats`（4s）——进程死了要等下一拍；而 `/system_stats` 内部会调 `torch.cuda.mem_get_info`，生成高峰期高频打它等于往已经排队的 aiohttp 里再插请求，既拖慢出图又更容易触发超时假阳性（越担心它死了，越可能把它测死）
  - 对策：已修：改成**事件驱动为主、轮询兜底**——① 服务端 `child.on("exit")` 那条退出路径（bound 的退出回调与保活的窗口监督器都汇到 `markComfySessionEnd`）记下事件并经 SSE（`GET /api/comfy/liveness`）**立刻推给浏览器**，客户端收到后**先做一次 HTTP 复核**再切状态（信号只说那个子进程退了，这一拍 HTTP 仍可能通）；② **连续 3 次失败才判 crash**（`createCrashLatch`，与既有 `offline-gate` 各持一台计数机）；③
    **轮询间隔按阶段给**（`src/lib/comfyui/liveness`）：启动等待 400ms（10s 后 1s）/ 空闲 15s / **出图 30s** / 隐藏 60s / 收到崩溃信号后立刻单次复核。回归测试见 `src/lib/comfyui/liveness.test.ts`、`src/lib/comfyui/liveness-signal.test.ts`、`src/lib/comfy/comfy-stats-store.test.ts`、`src/app/api/comfy/liveness/route.test.ts`

- 症状：**侧栏「ComfyUI」页的状态更新慢**：外部（桌面版 / 自己的终端）拉起的实例要等好几秒才被认出来；点了「启动 / 关闭」之后状态行也不立刻动
  - 根因：**状态只靠单一轮询判据**（台账 S13）：`comfyStatus` 每 5s 一拍 —— 事实在两次采样之间变化时，界面最多晚一个间隔才追上（「外部刚起的实例」与「用户刚点的动作」都在这条路上）
  - 对策：已修：改成**事件驱动为主、低频兜底**。服务端一发现运行态变化就经 `GET /api/comfy/state`（长轮询，`?since=` 增量）**推**给那一页，收到立刻重问一次状态；兜底那一拍从 5s 放到 30s，身份从「追事实的主判据」变成「通道自己坏了时的后备」（长轮询断开 / 服务重启 / 事件没送到）。五个变化源：用户点启动 / 拉起流程落定（就绪或等待结束）/ 用户点关闭 / 子进程退出 / ComfyUI 配置写入（路径·端口·启动参数·解释器）。两条口径刻意保留：① **只推「变了」，不推「变成了什么」** —— 四态仍由
    `setting.comfyStatus` 给出，视图契约不变；② 通知挂在「先失效旧结论」之后、单飞锁放开之前（顺序反了会让收到通知的那一问读到关闭前的缓存，或落在「锁没了、还没探到就绪」的空窗上 ——）。回归测试见 `src/lib/comfyui/state-watch.test.ts`、`src/app/api/comfy/state/route.test.ts`、`src/lib/comfy/comfy-state-client.test.ts` 与 `use-settings-page.test.ts`（事件到了必须重问一次）

- 症状：ComfyUI 启动失败（如「保活进程已退出」）后仍被一直自动重试，执行日志与 `comfyui-runtime.log` 里同一条失败被反复刷、进程被无谓地重复拉起
  - 根因：**自动启动没有「失败即停」的出口**：`ensureComfyUiReady` 只把失败返回给这一次调用方，WS 重连循环（退避到 15s）仍每轮重新讨要启动；路径没配好 / 环境缺依赖 / 保活进程拉起来就退这类失败重试并不能自愈
  - 对策：已修：一次自动启动以**明确失败**收尾即落 `autoStartFailed` 闩锁，非手动来源（WS 重连 / 状态轮询）后续直接回报上次失败详情并跳过重试，不再 spawn、不再刷日志；被闩锁抑制时 WS 层也不再安排重连（否则只是每 15s 空转一轮）。清闩锁的出口：手动点「启动 ComfyUI」（`manual:true`）、重新开启自动启动（`clearComfyManualStop`）、或修改「安装路径 / 启动参数」（`setting.save`）

- 症状：侧栏「ComfyUI」页的状态更新不及时 / 误报：外部（Comfy 桌面版、自己的终端）已经启动了 ComfyUI，那一页仍显示「未运行」；或打开它要等几秒才跳到「运行中」；点「打开查看」报未运行
  - 根因：三处判据缺陷叠加（2026-09-10 定位）：① **只看 HTTP 探测**——`comfyStatus` 直接调 `probeComfyUi()`，而它底层 `resolveComfyBase()` 在配置路径下会先要求「命令行含 `main.py` 的进程」存在；Comfy Desktop 的 standalone-env 由 `uv` 启动，命令行里没有 `main.py`，于是外部实例明明在跑也**直接抛错**判未运行。② **无缓存**——每次查询都重新付一遍 PowerShell 进程表查询（冷启动高负载下可到 10s 超时）+ 6 次端口扫描，
    状态行先渲染「未运行」再跳。③ **前端 15s 轮询**——外部刚起来的实例最多要等一个轮询周期才被认出来。另外 `client.ts` 的 `_resolvedBase` 一记住就永不复查
  - 对策：已修：新增 `src/lib/comfyui/status.ts` 运行态快照——进程级判据（bound 子进程 → 配置路径 `main.py` → `comfy-cli` setup 登记的启动器 / `pythonw`/`python` 候选 → 任意解释器起的 ComfyUI），命中即「在跑」不等 HTTP；带 1.5s TTL 缓存 + 在途去重（并发查询只走一次 IO）；探测失败（进程表超时）标 `unverified`，**绝不当成「没在跑」**。`getComfyUiStatus()` 合并快照与 HTTP 探测给出四态：运行中（含端口偏移推导出的
    base）→ 进程在但接口未就绪 =「启动中」→ 事实不可信 =「检测中…」→ 未运行。`comfyStatus` 改走该函数并透出 `probing`/`port`/`via`；状态查询 15s → 5s 且不在后台轮询（之后改成事件驱动 + 30s 兜底，消费方是侧栏「ComfyUI」页），「打开查看」先取一份新鲜状态再打开，按钮只在「明确未运行」时禁用。回归测试见 `src/lib/comfyui/status.test.ts`。**复审（残留延迟）**：误报修掉后仍剩「打开状态页要等一会才显示运行中」，因为判定路径在排队——① 快照候选判据串行 await（每个一次
    PowerShell 枚举 `Win32_Process`，~2.5s，三个就 7s+）；② `probeComfyUi()` 底下的 `resolveComfyBase()` 在配置路径时会**再查一遍进程表**才决定探哪个地址（同一件事问两遍）；③ 定位端口又要一次 `Get-NetTCPConnection`（~2.5s）。已修：候选判据**并发**查（几路同中仍按声明顺序取第一个）；快照已定位「进程 + 端口」时**直连该端口探测**，不再绕经会重查进程表的通用探测；定位端口用「配置端口是否应答」**抢跑**权威查询（没应答才回落，不用猜的端口覆盖查出来的端口）。
    回归测试见 `src/lib/comfyui/status.test.ts` 与 `src/lib/comfyui/lifecycle.test.ts`。**再复审（同 Issue 的第二轮：把「查询本身」变便宜）**：前面几轮都在减少**次数**（并发 / 直连 / 抢跑），两条系统查询单次的**成本**没动过——① 找 `main.py` 的 `Get-CimInstance Win32_Process` 不带 `-Filter`，把系统上每个进程的整份属性（含几 KB 的 `CommandLine`）拉过来再让 `Where-Object` 在 PowerShell
    侧挑（~2.5s）；② 查 PID 监听端口的 `Get-NetTCPConnection -OwningProcess` 同样不是服务端过滤，也要枚举全部 TCP 连接（~2.5s），且要另起一个 PowerShell。已修：① 进程名过滤**下推到 WMI**（`-Filter` 只物化 `Name LIKE 'python%'` 的少数进程）；② 端口改用系统自带的 `netstat -ano -p TCP`（原生程序，毫秒级，不再起第二个 PowerShell），与启动器侧 `scripts/launcher-core/procs.mjs` 同口径；③
    「配置端口是否应答」的结论在快照内部传递，失败路径不再把同一次探测重做一遍（探失败要等满 1.5s 超时）。回归测试见 `src/lib/comfyui/proc-detect.test.ts`（解析器 + 命令口径）与 `src/lib/comfyui/status.test.ts`（不重探）。**未做**：把 `comfyStart` 改成「提交即返回 + 前端轮询」——那会改变动作失败反馈的语义（现在靠返回的 `ok` / `detail` 弹提示），属独立改动，见的讨论

- 症状：应用日志面板「很慢、一直刷屏」：满屏同一条 `[trpc] setting.comfyStatus 10457ms`，警告计数一直涨却看不到新内容；设置页状态行也像冻住
  - 根因：三处独立缺陷叠加（2026-09-11 定位）：① **状态结论无缓存**——`setting.comfyStatus` 每轮轮询都重付一遍「PowerShell 进程表查询（10s 上限）+ HTTP 探测（1.5s）」；② **慢查询 warn 每次原样重写**——同一路径持续慢就每轮写一条内容完全相同的行，把真正新增的日志挤出视野；③ **面板按到达顺序堆叠**——三路轮询并发到达，`app-runtime` 那一路要多等两个 IO 响应，它的**旧时刻行会晚于** dev 的**新时刻行**入库，于是新增行被插进中间（滚动位置之外），看起来就是「只有计数在涨」
  - 对策：已修（见 07 §7.14）：① `getComfyUiStatus()` 对合并结论做 10s TTL + 在途去重（`starting`/`stopping` 瞬时态不缓存，启动/关闭动作显式 `resetComfyUiStatus()`）；② `recordSlowQuery` 按 `(type, path)` + 60s 时间桶聚合，同桶只写首条、桶满写一条带累计次数的汇总；③ `LogEntry.seq` 记录**入库顺序**，`appendSorted` 按它合并批次，面板用它做自动滚动与「有新内容」判定，停在历史页时页脚显示「有新的日志 · 回到最新」；
    顺带把会话横幅里与相邻行只差 1 秒的重复时刻去掉

- 症状：状态行**来回跳**：点「启动 ComfyUI」后先显示「正在启动…」，`comfyui-runtime.log` 里已经打出「ComfyUI 已就绪」，上面那格却**闪回「未运行」**，几秒后才变回「运行中」
  - 根因：**空窗期的瞬时结论没人兜住**（2026-09-12 定位）：拉起动作与「确认到运行中」之间有一段空窗（拉起 → 端口绑定 → `/system_stats` 就绪），而 `comfyStatus` 每 5s 轮询一次。空窗里的那一问恰好会得到「进程表还没命中 + HTTP 也没通」——`st.starting`（进程内单飞锁）在「保存配置 → 拉起 → 探测确认」这段里并不总为真，`startComfy` 的本地 `comfyStarting` 也**没进状态行的判据**；`probing` 只在「查询失败」时为真，一旦某轮查询**成功但没命中**（Comfy
    Desktop 由 uv 起、命令行里没有 `main.py`）就直接落「未运行」。相邻轮次反复给出相反答案，状态行就在三句话之间跳
  - 对策：已修：判定层补两条判据（收在新增纯函数 `deriveComfyUiStatus`，见 `src/lib/comfyui/lifecycle-derive.ts`）——① **「启动中」有计时窗口** `COMFY_STARTING_WINDOW_MS = 12s`：从最近一次得出「正在启动」起算，窗口内不落「未运行」，覆盖单飞锁覆盖不到的空窗；② **「探明没在跑」的结论有黏滞期** `COMFY_NOT_RUNNING_HOLD_MS = 10s`：只有「真的查过进程表且没有任何查询失败、又一条都没命中」才算探明，相邻一轮的探针抖动（查询超时、环境反查没认出 uv
    实例）证据更弱，不许改口。快照层新增 `didQueryProcTable` 字段把「查过没命中」（可信的「不在跑」）与「0 条候选、根本没查」（什么都不代表）分开——后者一律显示「检测中…」而不是「未运行」。启动 / 关闭动作与 `resetComfyUiStatus()` 会显式清掉两把标记（的「已经起来了还压着启动中」正是旧结论挡新事实）。回归测试见 `src/lib/comfyui/lifecycle.test.ts`（「启动等待期不闪回未运行」一组）与 `src/lib/comfyui/lifecycle-derive.test.ts`

- 症状：侧栏「ComfyUI」页的状态**没配路径就说「正在启动…」**：`ComfyUI 路径` 是空的，点一下「启动 ComfyUI」就得到状态行「ComfyUI 正在启动…」+ 锁死的「启动中…」按钮，而同一屏里那句提示正写着「还没配置 ComfyUI 路径 —— 在「设置 → 创作后端」里填源码根或桌面实例根，再回来启动」；没有任何进程被拉起
  - 根因：**启动窗口被点在了判决表之前**（`markComfyStarting()` 的位置是判据本身）：窗口的语义是「有启动在推进」，而它此前落在 `decideEnsureLaunch` **之前**，于是 `skip-no-path` / `skip-autostart-off` / `skip-manual-stop` / 「上次自动启动已失败」这些**根本不打算拉起**的分支也把 `COMFY_STARTING_WINDOW_MS` 点亮了。判决本身是对的（返回值就是「请填写 ComfyUI 路径」），错的是同时还在说「启动中」；且窗口期内没有任何新事件来纠正，
    状态行就一直停在这句错的话上（前端 `comfyStatus` 走事件驱动 + 30s 兜底轮询，窗口 12s 过期时没有人重问）
  - 对策：已修：把 `markComfyStarting()` 从判决表之前挪到**判决之后**——判决表把 `already-up` / 全部 `skip-*` 摘掉、剩下的只有「等已有实例就绪」与「按路径拉起」两条真会推进的路，窗口在那里落位才有意义。同族分支（`skip-autostart-off` / `skip-manual-stop` / 上次失败早退）一并修好。回归测试见 `src/lib/comfyui/lifecycle.test.ts` 的「未配路径点启动 ComfyUI」两条 + 「真会拉起时窗口照旧落位」（后者保证这条改的是位置、不是把 的窗口删掉）。
    **未做**：拉起快速失败（如路径不存在）时窗口仍会亮满 12s —— 那与「拉起后慢慢才就绪」在时间上无法区分， 的闪回正是由这种区分不可靠造成的，不属本改动

- 症状：侧栏「ComfyUI」页的状态**一直停在「正在启动…」**：ComfyUI 早就起来了（`127.0.0.1:8188` 在浏览器里能正常打开），那一页的状态行却永远显示「ComfyUI 正在启动…」，启动日志里明确有「ComfyUI 已就绪（保活）：http://127.0.0.1:8188」
  - 根因：**状态判定被「查不到进程」与「粘性缓存」两头堵死**（2026-09-11 定位）：① `resolveComfyBase()` 在**配置了 `comfyuiPath`** 且进程表里查不到该路径 `main.py` 时会**直接抛错**（`Configured ComfyUI instance is not running`），而 Comfy Desktop 的实例由 `standalone-env` 启动、命令行里没有 `main.py`，于是进程在跑也查不到 —— `probeComfyUi()` 被 catch 成「不可达」，**一次 HTTP
    都没发出去**；② 同函数里「进程在、端口未绑定」的分支会把**配置地址写进 `_resolvedBase` 会话缓存**，ComfyUI 随后就绪（或落在偏移端口）时本进程仍沿用这个连不上的地址；③ 快照层把「进程在、端口未绑定」当成普通结论缓存 1.5s，叠加设置页 5s 轮询，两次采样很容易都命中同一份陈旧快照
  - 对策：已修：①`client.ts` 进程表未命中**不再抛错**，只记日志退回端口探测（「实例在不在」归 `status.ts` 的快照负责，`resolveComfyBase` 只回答「连得上哪个地址」）；②新增 `probeComfyBase()` **按次探测**（探测后还原会话缓存），`probeComfyUi()` 改走它，状态判定不再被粘性结论污染；③新增 `COMFY_UNBOUND_PORT_TTL_MS = 0`，「进程在、端口未绑定」的快照不缓存，端口一出现立刻翻页；④`getComfyUiStatus()` 拿到「启动中」结论时当场 `force`
    复核一次快照再判；⑤判据链补第 5 级**环境反查**——Comfy Desktop 的 `standalone-env` 解释器常由 `uv` 托管（`%LOCALAPPDATA%\uv\python\cpython-*`），不在实例根下，「按实例根解释器路径查进程表」必然落空，现在顺 `<实例根>\standalone-env\pyvenv.cfg` 的 `home`/`executable` 反查真正在跑的解释器，并补一遍 `uv` 托管目录（认 `UV_PYTHON_INSTALL_DIR` 与平台默认位置，兼容 `<env>\python.exe`、
    `<env>\install\python.exe`），命中即判「在跑」；同时「配置路径 `main.py` 查询失败」不再提前终止判据链（只记 `unverified` 继续放宽），避免高负载下进程表超时把 Desktop 实例误报成「未运行」。回归测试见 `src/lib/comfyui/client.test.ts`、`src/lib/comfyui/status.test.ts`、`src/lib/comfyui/env-python.test.ts`、`src/lib/comfyui/lifecycle.test.ts`

- 症状：侧栏「ComfyUI」页的状态**没配路径却一直显示「ComfyUI 状态检测中…」**：`ComfyUI 路径` 从来没填过，那一页的状态行与圆点**永远**停在「状态检测中…」，既不报「未运行」也不报错；同一屏已被「还没配置 ComfyUI 路径」那条提示说着该去哪配
  - 根因：**「没配路径」被当成了「事实不可信」**（快照层把一条**完整事实**错标成「没得查」）：`status.ts` 的 `snapshotOnce()` 在 `comfyuiPath` 为空时提前 `return emptySnapshot()`，而空快照的 `didQueryProcTable` 是 `false`；上层 `deriveComfyUiStatus()` 把 `!didQueryProcTable` 读作「一条进程表查询都没发出 ⇒ 证据不足以报故障」并把 `probing` 置真（那条判据本身是为 的启动空窗写的）。于是「没有路径可查」
    这种**事实齐备**的情形被套上了「什么都还没查」的语义，状态行永远不会落到「未运行」——因为没有任何新事件会来纠正一个本来就该是终态的结论。附带一处漏判：早退落在「配置端口是否应答」探测**之前**，连「用户自己开了桌面版、恰好监听在默认/配置端口」这种本该认出的情形也一并跳过了
  - 对策：已修：`snapshotOnce()` 里路径为空的早退挪到**配置端口探测之后**——路径没配不等于本机没人在跑 ComfyUI，端口先探一次（认得下外部实例）；端口也没人应答才算事实齐备，那时返回 `didQueryProcTable: true`（没有路径 ⇒ 没有 `main.py` / 解释器候选可枚举，这就是「查完了」）。回归测试见 `src/lib/comfyui/status.test.ts`（「未配置路径且无 bound 子进程 → 未运行」补 `didQueryProcTable===true`、「未配路径时仍探一次配置端口」）与
    `src/lib/comfyui/lifecycle-derive.test.ts`（「没配路径 → 未运行，不是『检测中』」）。**未做**：路径存在但连一条解释器候选都组不出来时仍维持「检测中…」——那一格是**真的**没得查（有路径却认不出实例），与「没配路径」是两件事

- 症状：**模型库的「模型目录配置」弹层：没配 ComfyUI 路径却显示「● ComfyUI 已连接 · 共 0 个目录」**，同一屏空列表还写着「ComfyUI 中没有可识别的模型目录。」，而 `127.0.0.1:8188` 上实测无人监听
  - 根因：**客户端把「没拿到答案」显示成了结论**：`use-model-folder-config.ts` 里 `comfyReachable` 的初值是乐观的 `useState(true)`，而它落回真值靠一段「渲染期同步」`if (configQ.data && configQ.data !== prevCfgData)`。弹层随开随卸载（`{c.configOpen && <ModelConfigModal/>}`）、QueryClient 是模块级单例（`src/trpc/query-client.ts`：staleTime 30s、gcTime 默认 5min）⇒
    **第二次挂载的首帧就带着缓存数据**，`prevCfgData` 的初值即那份数据 ⇒ 同步永不发生；随后 `refetch()` 拿回逐字相同的载荷，react-query 的结构共享（`replaceEqualDeep`）连引用都不换 ⇒ 仍然不同步。同一格把 `folders` 也冻在 `[]`，于是「已连接 · 共 0 个目录」两件事同时成立。第二格：`load()` 用 `try { await refetch() } catch` 判成败，而 v5 的 `refetch()` 失败时**不 reject**（它 resolve 一个带 `isError` 的结果）
    ⇒ 那句「网络错误」是死代码，查询失败既不报错也不改状态。服务端另有一处同族：`model.ts` 的 `configList` 手搓 `fetch(comfyBase()).then(res => res.ok)` —— 探的是根路径、把 HTTP 500 判成「没起」，正是 收口掉的形态（显存爆掉的实例会被这里假报「未连接」，与设置页状态行互相矛盾）
  - 对策：已修：客户端不再镜像进 local state，`folders` / `comfyReachable` **直接从查询派生**（没答案时 `comfyReachable` 为假，视图用 `loading` 那一档单说「正在检测 ComfyUI…」，「已连接 / 未连接 / 没测到」三种情形不再同形）；`load()` 改看 `refetch()` 的返回值落 `err`；服务端可达性改走全库唯一口径 `probeBaseOnce(comfyBase())`（**连上即存活**），地址与 `listModelFolders()` 取同一个 ⇒ 两个答案不可能指向不同端口。
    回归测试见 `src/components/studio/models/ModelLibrary.integration.test.tsx`（不可达时不许出现「已连接」）与 `src/server/api/routers/model.test.ts`（500 判活 + 探的是 `/system_stats`）

- 症状：**任务执行日志先报「ComfyUI 已就绪（保活）」、几分钟后又报「保活进程已退出：进程消失」**，且 `comfyui-keepalive-*.err.log` 里有 `Port 8188 is already in use`（应用每次自动拉起都这样）
  - 根因：**上一会话遗留的保活实例还占着配置端口，应用却按「HTTP 没探到 = 没在跑」又拉了一个**（2026-09-28 定位）：入口探测只认一次 `/system_stats` fetch（1.5s），旧实例正忙（出图）时超时 → 走「新拉起」→ 新进程绑端口失败秒退（发生在脱离的孙进程里，中介照样 exit 0，等待循环看不见）→ 就绪判定被旧实例的应答「冒领」→ 退出监督器盯到的其实是「从未活过的新进程」，横幅把「没起来」说成「退出了」。
  - 对策：已修（三处合流到「接管已有实例」）：① `ensureComfyUiReady` 入口探测 null 后先问进程级快照（`status.ts`），进程在跑就转 `waitForExistingInstanceReady` —— 等已有实例就绪并接管（**不 spawn**），判死用快照连续 2 次确认「查过进程表且无进程」；② 保活等待循环逐行识别重定向 stderr 的 `Port <n> is already in use`（`isPortConflictLine`，`lifecycle-derive.ts`），命中立即中止并带 `portConflict` 标记；
    ③ `runEnsureLaunch` 见标记转同一条接管等待。回归测试见 `lifecycle.test.ts`（接管等待三例）、`lifecycle-launch.test.ts`（端口冲突转接管）与 `lifecycle-derive.test.ts`（报错行识别）。

- 症状：**ComfyUI 已经在别的端口跑着（桌面里正开着，设置里的「端口」还是 8188），启动后日志仍报 error**：`[app] [comfyui] Cannot reach ComfyUI on :8188 or any of [8189, 8190, 8191, 8192, 8193]`。症状是「要 8188..8193 全检测一遍才能知道有没有在运行」
  - 根因：**一句「没探到」被写成了「故障」**：`resolveComfyBase()` 把所有候选地址依次探完仍无人应答时记一条 `error`，而这条链路只认识「配置地址 + 就近偏移（+1..+5）」——实例落在别的端口（用户在 ComfyUI 侧自定义端口、另有一套启动方式、或配置里的端口与实例实际监听的不一致）时同样落空，「端口上有实例在应答」这个事实并不会让它提前返回（那是 `comfyui/status.ts` 进程级快照的职责）。叠加两个观测缺陷：① 文案只有一句「连不上」，既没写清**问过哪些地址**、也没说「这不代表实例没在运行」，
    用户无从判断该改端口还是该查进程；② 结果**不缓存**（这是对的——实例随时可能起来）却导致运行期每次提交 / 上传 / 状态轮询都重扫一遍并各写一条**内容完全相同**的日志，把面板刷屏淹没真正的现场
  - 对策：已修：① 该汇总行 `logger.error` → **`logger.warn`**，把「运行判据在状态行、本函数只回答这一批地址哪个能连」写进文案，并给出可行动作（实例落在其它端口就去 设置 → 创作后端 改「端口」）；② 候选清单显式化（`probeTargets` 出 URL）+ **补上 ComfyUI 窗口端口 :8000**（Comfy Desktop 同机常驻，命中时记一条「回落到窗口地址」的 warn），汇总行里逐个列出问过的地址；③ 同一批地址按**地址清单 + 协议**静默 60s（`shouldLogProbeMiss`，globalThis
    单例，dev server 重启即自然重置），单次探测的判定逻辑不变。**复审（同 issue 追加：端口不该靠试）**：探测链路只认识那一批地址，配了实例路径也照样要一路试过去——端口本是「进程监听出来的」事实。已修：`resolveComfyBase()` 配了 `comfyuiPath` 时**先问进程**（新模块 `src/lib/comfyui/instance-port.ts`，判据链与 `status.ts` 同口径：`main.py` → 解释器候选 → setup 登记的启动器 → 环境反查），一次进程表查询 + 一次端口查询即得到「在不在跑」与「在哪个端口」
    ，命中直连；查不到（未配路径 / 查询失败 / 未命中）才退回端口探测，缓存语义不变。设置页「ComfyUI 端口」文案改口径为「默认端口（启动时按它传 --port），实例已由别的方式跑起来时按进程实际端口连」。回归测试见 `src/lib/comfyui/instance-port.test.ts` 与 `src/lib/comfyui/client.test.ts`「先问进程事实」一组

- 症状：保活（keepAlive）模式下 ComfyUI 启动日志面板空白（只有 spawn 行）；或启动中报「保活进程已退出」但 ComfyUI 后来其实起来了
  - 根因：四个因素叠加（2026-09-06 定位）：① Start-Process 拉起的进程没有 stdio 管道，日志无处可去；② 进程存在性查询（Get-CimInstance 全量枚举 ~3.4s，贴近 4s 超时）在冷启动高负载下超时被当「进程不在」；③ 查询里内嵌双引号（-Filter "Name LIKE…"）经 execFile argv → PS -Command 的引号转义链路变形，恒空匹配（进程活着也查不到）；④ 字面反斜杠 Replace 在同一链路里被吞，路径分隔符归一失效
  - 对策：已修：Start-Process 把 stdout/stderr 重定向到按次命名的 `log/current/services/comfyui-keepalive-<时间>.out/.err.log`，等待循环增量跟随进 runtime.log；进程查询改纯单引号 + `[char]92` 运行时构造反斜杠 + Where 内 Name 过滤 + 10s 超时；判死需**连续 2 次**查询都找不到进程；重启应用生效；完整启动输出在重定向文件里可整段查看

- 症状：启动时 `dev-launcher.legacy.ps1` 报 `ParserError: Unexpected token '-Level'`（定位到 corepack prepare 分支的 Write-Log 行），启动中断
  - 根因：Write-Log 调用里把命名参数 `-Level WARN` 误写进了字符串括号内：`Write-Log ("…" -Level WARN)`，PowerShell 把它解析成对字符串的无效操作符而报语法错（2026-09-07 定位，仅当 pnpm 版本不一致且 corepack prepare 失败触发）
  - 对策：已修：右括号移到字符串后：`Write-Log ("…") -Level WARN`，让 `-Level` 成为命名参数。排查同类错误：`grep -nE '\("[^"]*" -Level' *.ps1`

- 症状：壳内打开 ComfyUI 报「Command open_comfyui_window not allowed by ACL」（壳已重编、命令已注册、`remote.json` 已加 `core:default` 仍如此）
  - 根因：根因在 Tauri 2.11 起的安全变更（tauri fix，随 2.11.0 合入）：远程源调用**应用自建命令**一律强制走 ACL，**必须先在 build.rs 用 `AppManifest::commands` 声明命令**（生成 `allow-<command>` 权限条目），否则即便 `remote.json` 的 permissions 有 `core:default` 也无法命中应用命令 → 无授权被拒。`core:default` 只放行 core 插件命令，不含应用自建命令。附带影响：一旦启用 AppManifest，本地 splash
    的自建命令（get_launch_status/get_app_url/get_launch_log/navigate_to_app）也随之受 ACL 管控，需补 splash 的本地授权能力
  - 对策：三处配合：①`build.rs` 改 `tauri_build::try_build(Attributes::new().app_manifest(AppManifest::new().commands(&[...全部命令])))`；②`capabilities/remote.json` permissions 追加应用命令授权 `allow-open-comfyui-window` / `allow-activate-main-window` / `allow-should-activate-on-launch`（main 远程窗）；③新增
    `capabilities/splash.json` 给 splash 窗授 `allow-get-launch-status`/`allow-get-app-url`/`allow-get-launch-log`/`allow-navigate-to-app`（本地命令，防 AppManifest 打开后 splash 也被拦）。**新增应用命令要三处同步**：`build.rs` 的 AppManifest 列表、`capabilities/default.json`（main 本地源）、`capabilities/remote.json`（main 远程源）
    ——少一处就是运行期「not allowed by ACL」。改壳层配置/构建脚本，须重编：`cd src-tauri; cargo build --release --features custom-protocol`

- 症状：**ComfyUI 页签打开了，里面却是一片空白**（地址栏/CSP 都正常、日志无报错、看不出任何失败原因）
  - 根因：**未开 CORS 的 ComfyUI 对跨源请求返回 403，而宿主页判不出来**（成因在 2026-09-12 更正）：ComfyUI 未开 CORS 时挂 `create_origin_only_middleware()`，对 `Sec-Fetch-Site: cross-site` 或「回环地址下 Host 域名 ≠ Origin 域名」的请求**直接 403**（反 CSRF）——iframe 内嵌正是跨源请求，403 响应体为空所以一片白。**注意：成因不是 `X-Frame-Options: DENY`**（ComfyUI 与 aiohttp 都不发这个头，
    上一轮记错方向，导致绕道去另开窗口）。宿主页跨源读不到响应头、iframe 事件也不带原因，所以必须由服务端探
  - 对策：已修（判据见 12 §12.8.2）：① **开关握在自己手里** —— ComfyUI 由本应用 spawn，`buildSpawnArgs` 统一注入 `--enable-cors-header`（`withEmbedClearanceFlag`，幂等），跨源不再 403 并回 `Access-Control-Allow-Origin`，正常路径下必然可嵌；② 探测模拟 iframe 视角（**带 `Origin`**），按 `403` / `Access-Control-Allow-Origin` / CSP / XFO 判读，拿不到放行证据时按不可嵌处理；③
    **打开方式只剩两档且都在同一窗口**：可嵌 → 内嵌页签；不可嵌 → 仍在页签里渲染可读说明（`ShellTab.blockedReason` + `TabBlockedNotice`），**不再另开独立窗口、也不跳系统浏览器**（用户要求「只要多页签」）。回归：`src/lib/comfy/comfy-embed.test.ts`、`src/lib/comfyui/lifecycle-derive.test.ts`、`src/app/(main)/settings/hooks/use-settings-page.test.ts`、
    `e2e/critical-flows.spec.ts`（两条都断言不弹窗）

- 症状：ComfyUI 页签打开了，但里面是 Edge 的 **「已阻止此内容。请与网站所有者联系以解决此问题。」**（探测判「可嵌」、地址也对、日志无报错；同一地址在浏览器里能正常打开）
  - 根因：**拦下它的是嵌入方页面自己的 CSP**：应用级页签把 ComfyUI 内嵌进主窗页面，而 `next.config.js` 的 CSP **没有 `frame-src`**——回退到 `default-src 'self'` 后，跨端口（127.0.0.1:3100 → :8188）即跨源被拒。与上一行（403/XFO/CSP frame-ancestors）的区别：那些由**被嵌方**响应头执行、服务端探得到；这一条由**嵌入方页面**执行，探测侧永远「一切正常」
  - 对策：已修（见 12 §12.8.4）：`next.config.js` 的 CSP 加 `frame-src 'self' http://127.0.0.1:* http://localhost:*`（应用页放行内嵌本地 ComfyUI；`frame-ancestors 'none'` 反点击劫持不变）。**两条死路勿再走**：①exe 同级 `app.exe.manifest` 的 `per_app_arguments`——非 WebView2 官方机制，参数实测到不了浏览器进程，且 `build-launcher` 清空重建 `start-tauri/` 还会抹掉该文件，
    已移除；②`--disable-web-security`——只关同源策略、豁免不了嵌入方 CSP，实证无效，已放弃。改 CSP 后 dev server 需重启才生效（改 `next.config.js` 属「改了配置」，双击启动链路会自动重启 dev server）。门禁见 `tests/comfyui-embed-csp.test.ts`；不可嵌时页签说明里带地址供用户自查（`ShellTab.blockedUrl`）

- 症状：**应用内的 ComfyUI 拖不进图片 / 工作流**（拖进去毫无反应；同一个 ComfyUI 在浏览器里整窗打开却可以；页签本身显示正常、日志无报错）
  - 根因：**宿主窗口的原生拖放处理器把 DOM 拖放事件吃掉了**：宿主窗口默认挂 WebView2 的原生拖放处理器（wry 的 `drag_drop_handler_enabled` 默认 true）——Tauri 的 `disable_drag_drop_handler` 文档原文就是「This is required to use HTML5 drag and drop APIs on the frontend on Windows」。处理器一接手，Chromium 不再走自己的拖放路径，`dragover` / `drop` 不派发到 DOM，文件被换成 wry 的
    `on_drag_drop` 回调，而本应用没有注册它。页签里的 ComfyUI 完全靠 `drop` 的 `dataTransfer.files`，所以「一点反应都没有」；**同一地址在浏览器里没有这层壳，所以拖放照常**——这条对照就是最快的判据
  - 对策：已修（见 12 §12.8.5）：主窗 builder 显式 `.disable_drag_drop_handler()`，把拖放交回 DOM。本应用**不消费**原生文件拖放（项目画布 / 工作流库的拖放都是页内拖元素的自定义 dataTransfer，壳侧也没有注册 `on_drag_drop`、没人监听 `tauri://drag-drop`），关掉是纯收益。**需重编 Rust 壳**（`cargo build --release --features custom-protocol`），只改前端跑旧二进制等于没改。门禁：
    `tests/comfyui-embed-csp.test.ts`。
