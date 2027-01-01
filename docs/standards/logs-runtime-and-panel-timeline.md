# 日志系统规范（分篇：应用运行日志与面板时间线）

> 本分篇承接 [07-日志系统.md](07-日志系统.md) 的 §7.11–§7.17；主章保留前面几节与分篇导航。

### 7.11 应用运行操作日志（app-runtime）

`log/current/launcher` 与 `log/current/nextjs` 里的启动/编排日志只能看到**应用启动**过程；用户在应用内
做的**业务操作**（tRPC 调用、生成、任务、工作流增删改）此前几乎不可见——它们要么在
服务端 pino 输出里（落在 `nextjs-*.log`，面板不读），要么根本没打日志。为解决这个
「中间操作看不到」问题，引入**应用运行操作日志通道**：

- 写入端：`src/lib/log/app-runtime-log.ts` 的 `createAppRuntimeLogger(ns)`，以
  `[YYYY-MM-DD HH:mm:ss.mmm] [LEVEL] [ns] msg` 行格式落到
  `log/current/services/app-runtime-<YYYYMMDD>-<HHmmss>.log`（与
  comfyui/drizzle/ollama runtime 同一套「**一次启动一份文件** + 面板轮询」模式，
  命名与保留见 launch-and-build §4.1）。写入失败绝不阻塞业务主流程。
- 覆盖来源：
  - **tRPC 中间件**（`src/server/api/trpc.ts` 的 `timingMiddleware`）：**只在出问题
    时**才写面板可见日志——调用抛错记一条 error、耗时超过阈值（`SLOW_QUERY_THRESHOLD_MS`）
    记一条 warn；正常成功的调用只走 pino `logger.debug`（落在 nextjs 文件日志），
    不进面板，避免每条 query/mutation 都在面板累积成几千条噪音。
  - **业务里程碑**：生成任务入队（`generate.generate`）、任务完成/失败
    （`comfyui/executor-finalize`）等关键节点补记结构化字段。
- 读取端：`LogProvider` 轮询 `GET /api/logs/current?source=app-runtime`（字节偏移
  增量），面板 `parseFileLogs` 已能识别该行格式并保留级别/命名空间。
- 规范：面板是**本机运行情况视图**，app-runtime 行用**本地时区**时间戳（UTC 会差
  8 小时，用户看不懂）；字段只记事件/耗时/类型，不把 prompt/PII 落盘（对齐 §11.5
  埋点纪律与 pino redact 契约）。
- **不再有会话边界横幅**：本文件曾经**追加不轮转**，同一个文件里
  混着多次运行的行，只能靠横幅 + 会话起点裁剪（§7.15）分辨边界。现在
  **一次启动一份文件**（`app-runtime-<YYYYMMDD>-<HHmmss>.log`）—— 「本次从哪一行
  开始」就是文件的第一行，横幅与那套裁剪同时失去消费方，写侧
  `session-banner.server.ts` 与色板 `BANNER_ANSI` 一并删除。

```ts
// 写入端（服务端，src/lib/log/app-runtime-log.ts 提供）
import { createAppRuntimeLogger } from "~/lib/log/app-runtime-log";
const log = createAppRuntimeLogger("task");
log.info(`任务完成 ${taskId}`, { outputs: saved.length });
// 行：[2026-09-15 10:20:30.123] [INFO] [task] 任务完成 abc {"outputs":2}
```

### 7.11.1 ComfyUI 原始回执通道（trace）——「结论有出口」不等于「现场可查」

用户报「生成失败只说未找到生成结果，没有任何 ComfyUI 返回的内容可看」。这是
§7.12「失败但面板空白」的**同族问题换了一层**：面板里其实**有**一行结论
（这是 §7.12 修好的部分），但失败现场（ComfyUI 到底回了什么）没有任何落盘出口。

**为什么不再往面板里塞**：面板是给人读的时间线，规范 §7.13/§7.14 已经定死了
「高频/大块输出先聚合再上屏」。comfy-cli 的 stdout 原始 chunk、`/history` 的完整
JSON、每一个 WS 帧如果逐条进面板，就会把真正有用的行挤出视野——这正是 §7.14.1
修的毛病。所以这里的取舍是**两条通道分工**：

| 通道                                                                          | 内容                                                                                                                               | 读者   |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 面板（`runner-state` 的 `log()`）                                             | 解析后的**事件摘要**：history 的就绪结论、`status/completed/输出节点数`、输出节点明细、执行错误一句话                              | 用户   |
| trace（`src/lib/comfyui/trace.ts` → `log/current/comfyui/comfyui-trace.log`） | **完整原文**：命令行与参数、每个 stdout chunk 与解析后事件、stderr chunk、全部 WS 帧、`/history` 与 `/queue` JSON、收口时的 errBuf | 排查者 |

契约（与 runtime 家族同一套「行首本地时间戳」，但**不**参与一次启动一份文件的
轮转 —— trace 是单一诊断通道，见 launch-and-build §4.2）：

- 行格式 `[YYYY-MM-DD HH:mm:ss.mmm] [INFO] [trace] <channel> [<taskId>] <内容>`，
  channel ∈ `cli` / `ws` / `http` / `history` / `session`（同文件内按通道区分来源）；
- **写入失败静默跳过**：trace 是诊断通道，磁盘/权限问题不得把生成带崩；
- **单行上限 8000 字符**（超出标注 `…(truncated)`）：一个巨大 payload 不能把文件
  写成 MB 级；路径取自 `log-paths.ts`（禁止手拼 `log/`）；
- **不参与面板轮询**：不进 `GET /api/logs/current` 的来源列表，检查现场直接看文件
  （定位路径见 [launch-and-build §4.2](launch-logs-and-troubleshooting.md#42-comfyui-原始回执通道trace与未找到生成结果的定位路径)）；
- **失败收口的结论必须带成因**：`finalizeFailure` 的原因从「未找到生成结果」细化为
  「未找到生成结果：promptId=… ，但 ComfyUI /history 中无该条目的有效结果」/
  「ComfyUI 全程未回传 prompt_id（…）」，并在日志里直接指出 trace 文件位置。

> 判据：**「结论 + 原文」两样缺一不可**。只有结论 = 用户知道失败了但无从排查；
> 只有原文 = 用户拿到几十 KB 也不知道在看什么。新增任何「会失败但没人看得见
> 原始回执」的路径时，必须在 trace 里补一行、在面板里补一句摘要。

### 7.12 「失败但面板空白」的三条补录规则

用户反馈「遇到问题，日志里什么也没有」时，按下面三类逐一排查——它们的共同点是
**失败不经过任何既有采集通道**：

| 场景                                        | 为什么面板收不到                                                                            | 处理                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| React Query `isError`（如设置页 tRPC 失败） | 失败只体现在组件降级 UI；查询错误不抛到 console，也没有 unhandled rejection                 | 逻辑层在 `hasError` 分支**主动补记** app-runtime 错误日志（同一错误只记一次，用 ref 去重） |
| 同一降级 UI 有多个入口                      | 各写各的兜底，有的只显示一行截断文案                                                        | 复用同一个错误降级组件（如 `SettingsLoadError`），保证「可展开/复制 + 面板指引」一致       |
| 文件转录行沾染错误级别标记                  | `[Fast Refresh] rebuilding [ERROR] …`（热更新行携带上一次编译错误的标记）被整行解析成 error | `parseFileLogs` 对已知框架行做级别矫正（info），与 `isNextDevNoise`（console 侧）互补      |

> **客户端补记 app-runtime 必须走服务端写入通道**：`app-runtime-log.ts`
> 是 Node-only 模块（顶层 `import node:fs`），**禁止**被客户端组件/逻辑层直接 import——
> Turbopack 会把 `node:fs` 静态打进浏览器 chunk，编译报
> `does not support external modules (request: node:fs)`，整页 500。客户端要补记
> `app-runtime` 日志，一律经 `POST /api/logs/app-runtime`（`src/lib/log/log-file-client.ts`
> 的 `postAppRuntimeLog()`）转交服务端写入；`/*turbopackIgnore*/` 只能豁免动态访问点，
> 挡不住顶层 `import` 的静态打包。

> **同一坑的第二次踩中（2026-09-10）**：当时还在 `src/lib/` 根目录的
> `log-session-scope.ts`（**现居 `src/lib/log/log-session-scope.ts`**，随域化搬进
> `log/` 子域）顶层 `import fs from "node:fs"`，而客户端组件 `LogProvider.tsx` 只需要它的纯函数
> `clampLogTime` → 浏览器 chunk 被塞进 `node:fs`，`/login` 与 `/workspace` 整页 500、
> `pnpm build` 失败。这次修法做**分层**：纯函数留在 `log-session-scope.ts`（客户端与
> 服务端共用），IO（`fileMtimeMs`）移入 `.server.ts` 后缀的 Node-only 模块，只有服务端
> 路由引用它。
>
> **排查与防线的固定动作**：`rg '^import .*from "node:(fs|path|child_process)"' src/lib`
> 找出所有 Node-only 模块，再反查谁在 `"use client"` 图里 import 它们。
> 静态门禁见 `tests/client-bundle-node-builtins.test.ts`（命中即失败并打印引用链）；
> 该测试把「客户端 bundle 不得含 Node 内建」从约定升级为 CI 硬门禁。

#### 7.12.1 补记的三条硬约束（复盘）

补记本身不够，记错/记漏等于没记。以下三条由 （「打开设置失败，但日志里
什么也没有」）复盘固化：

1. **「任一查询失败」≠「两份数据都没拿到」**：降级视图的判据是「失败 **且** 需要
   降级」，不是「失败」。多查询页面里只让「两份都空」触发降级，会漏掉「一份成功、
   一份失败」的边界——失败为真、草稿却仍为空，既不满足降级也不满足加载中，一路
   落到兜底文案（如「配置数据未就绪」）：没有原因、没有重试、没有日志指引。
   > 判据写法：`queryFailed = 任一查询 isError`；`hasError = queryFailed && !drafts`。
   > 兜底分支（未加载、未失败、草稿仍空）也必须给**可操作出口**，禁止只渲染一句
   > 没有下文的说明文案。
2. **日志字段要记「实际失败的那个查询」**：多查询页面的补记若把查询名写死成某一个
   （`setting.get`），另一个查询失败时字段就是错的，面板里对不上号。按 `isError`
   逐个收集并拼全（如 `"setting.get,llm.configGet"`）。
3. **可读文案与原始报错两条都要落盘**：`errorMessage` 产出**给人看**的人话（会把
   `Unexpected token '<'` 换掉），`rawErrorDetail` 产出**给排查用**的原文（tRPC
   `code` / 服务端 `message` / `cause` / 堆栈首行）。只记前者，服务端真实报错
   （如 `no such table: xxx`）在面板里彻底丢失，用户拿着翻译后的话无从排查。
   > 取值顺序同理：tRPC 批量流式链路的顶层 `message` 可能只是传输层包装
   > （`signal is aborted without reason`），**真正的原因在 `shape.message`**；
   > 包装文案不得盖掉服务端原文。

原则：**新增「静默失败」路径时必须同步给出面板可见出口**（补记 app-runtime 或
console.error），否则用户遇到问题时面板一片空白、无从排查。

### 7.13 常规调用计时不进面板、面板分页与启动页提醒常驻

- **常规 tRPC 调用计时行不进面板**：形如 `[rpc] <path> 155ms {"type":"query"}`
  的正常调用计时高频产生会刷屏。面板双通道过滤（`log-store.ts` 的
  `isRoutineRpcTimingLog` / `isRoutineRpcTimingLine`）：
  - 文件侧：`parseFileLogs` 丢弃 INFO 独行计时（ns 前缀 `[rpc]`/`[trpc]` 或无前缀均可识别）；
  - console 侧：`LogProvider` 拦截同形态输出。
  - **WARN/ERROR 级别的调用日志永不过滤**——失败（`x 失败 Nms`）与慢查询
    （超过 `SLOW_QUERY_THRESHOLD_MS`）必须保留，这是「有问题的 query」唯一的面板出口。
    但「保留」不等于「每次都原样重写一行」：同一路径持续慢时按时间桶聚合并
    写累计次数，见 §7.14.1。
- **面板自轮询的访问日志行不进面板**（七审）：面板每 2s 轮询 4 路来源
  （`GET /api/logs/current?source=…`）与 `GET /api/dev/server-id`，Next dev
  server 把每个请求打到 stdout、被转录进 nextjs-panel 文件，下一轮轮询又读
  回来——一条自我反馈回路。`parseFileLogs` 的 `isPanelSelfPollingLine` 按端点
  丢弃这两类行（业务请求照常显示）。不滤掉会以每轮数行的速度无限累积，且这些
  行没有行内时刻、只能钳到解析当时，成批挤在同一毫秒里；时间线封顶 2000 条的
  时代，它们正是把「启动 / 启动器」的行全部挤出面板的推手。
- **面板分页**：日志按时间**倒序分页**渲染（`page` 从 1 起，第 1 页最新，
  默认每页 2000 条，store 的 `pageSize`）。页脚提供上一页/下一页/回到最新；
  总页数随过滤结果变化，页码超界自动钳到最后一页。翻到历史页时不自动滚动
  （阅读位置不被新日志冲走），回到第 1 页恢复自动滚动。
- **启动页过期提醒常驻**：`stale_shell` 横幅（旧版桌面壳 / pnpm 版本不匹配）
  一旦出现就锁存显示（splash 的 `window.staleShown`），不随后续 250ms 轮询
  反复显隐——状态文件字段瞬时缺失也不闪没。改 splash 提醒逻辑须同步三份副本：
  `src-tauri/splash-assets/splash.html`、`src-tauri/splash-assets/index.html`、
  `public/splash.html`（编译期内嵌，改完壳必须重编，见硬规则 5）。
- **副本名清单只定义一处**：该目录下要放**两个名字**——`splash.html`
  （窗口配置显式引用的那个）与 `index.html`（直接访问根路径时的兜底），内容同源于
  `public/splash.html`。两个名字与同步动作收在
  `scripts/launcher-core/splash-assets.mjs`，`scripts/dev-launcher.mjs` 与
  `scripts/build-desktop.mjs` 都调它（`src-tauri/build.rs` 在编译期做同一件事）。
  少写一个名字是**静默**的：`dev-launcher.mjs` 曾只同步 `splash.html`，
  入库的 `index.html` 于是长期停在旧版——任何一次 `cargo build` 之后工作区里就多
  一个「被修改」的入库文件，「三份副本一致」那条例用当场变红。同步按内容比对、
  **内容没变不写盘**：没有内容指纹戳记的壳上，mtime 是壳时效判据
  （`shellStaleWarning`）的降级输入，每次启动都刷一遍会让「正在运行旧版桌面壳」
  每次都报。
- **启动期警告补录 app-runtime**：dev-launcher 预检（壳过期 / pnpm 不匹配）
  发生在 dev server 就绪前，无法走 `POST /api/logs/app-runtime`；由
  `scripts/dev-launcher.mjs` 的 `appendRuntimeWarning()` 直接按
  `[YYYY-MM-DD HH:mm:ss.mmm] [LEVEL] [launcher] msg` 行格式追加写，面板照常轮询解析。
  - **落点是「本次启动那一份」**（`app-runtime-<YYYYMMDD-HHmmss>.log`），
    **不是固定名**。名字戳由 launcher 产出（它先于 dev server 存在）、经
    `COMFYAPP_LAUNCH_STAMP` 透传给 dev server 的写方（`app-runtime-log.ts` 的
    `writerFor()` 走 `reuse` 续写同一份）—— 两个形态的名字同源，见
    `scripts/launcher-core/log.mjs` 的 `runtimeStamp()` / `appRuntimeLogFileName()`
    与 `src/lib/log/runtime-log-file.ts` 的 `stamp()`，两侧一致性由
    `tests/runtime-log-cross-language.test.ts` 对拍。
  - **固定名为什么必须废弃**：读侧把固定名（`<来源>.log`）认作 `startedAt: null`
    = 「迁移前的全部历史」（§7.29.1）、排序恒最前，而保留策略删的是**最旧的那几份**
    —— 于是 launcher 每轮写下的提醒会被当成最旧的一份先删掉、再由下一次写重建：
    「删除 → 重建」交替，**正在写的那一份被轮转逻辑当垃圾清掉**（静默丢日志），
    而同一个来源不足保留份数时它又一直追加、**没有上限**。
  - **写方不在 `.ps1` 里**：`scripts/dev-launcher.ps1` 按硬规则 12 只剩「定位项目根 →
    调用 `.mjs` → 透传退出码」，它没有任何 `Write-ShellStaleRuntimeLog` 之类的函数；
    照本节旧描述去改 `.ps1` 会改错文件（该函数在代码里根本不存在）。

### 7.14 面板「慢 + 刷屏 + 看不出新增」的修法

用户反馈「设置页状态这么慢、日志还一直刷屏，警告条数在涨却看不到新内容」。
三个现象分别对应一条独立缺陷，都要修——只修其中一条，另外两条会继续制造
「日志不可信」的观感。

#### 7.14.1 慢查询 warn 按「路径 + 时间桶」聚合，不重复写行

慢查询 warn 是必要的出口（§7.13），**不能删**。问题是同一路径在每轮轮询里都慢时，
每轮都写一条**内容完全相同**的行：面板只剩满屏 `setting.comfyStatus 10457ms`，
不仅刷屏，还把真正新增的业务日志挤出视野——用户读到的信息量是零。

`src/server/api/trpc.ts` 的 `recordSlowQuery`：同 `(type, path)` 在同一
`SLOW_LOG_COALESCE_MS`（60s）窗口内只写**首条**，其余累计条数；窗口过期后写一条
带累计次数的汇总行：

```
[2026-09-10 10:36:01.513] [WARN] [trpc] setting.comfyStatus 10457ms {"type":"query"}
[2026-09-10 10:37:01.900] [WARN] [trpc] setting.comfyStatus 12396ms（近 60s 内共 9 次）{"type":"query"}
```

- 失败（`x 失败 Nms`，error 级）**永不聚合**：每次失败都是独立事件，要留全。
- 计数桶挂在 `globalThis`（HMR 单例），键含 `type`，query/mutation 互不干扰。
- 同一时间桶内的汇总计数**有意不写盘**：为了它每次都写一行就回到了刷屏的老路。
  这里牺牲「面板里能看到精确次数」，换「面板里能看到别的东西」。

#### 7.14.2 状态查询结论带 TTL 缓存，慢探测不再被每轮轮询重付

`setting.comfyStatus` 每次都要重付一遍「PowerShell 进程表查询（10s 上限）+
HTTP 探测（1.5s）」，本机实测单次 10~12s——既让状态行刷新慢到看不出变化，
又给上面的慢查询 warn 源源不断地供货。

`src/lib/comfyui/lifecycle.ts` 的 `getComfyUiStatus()` 对**合并后的结论**做
`COMFY_STATUS_TTL_MS`（10s）缓存 + 在途去重（并发查询共享同一次判定）。
两条硬约束：

- **`starting` / `stopping` 不跟着结论缓存**，每次返回都换成此刻的值。
  它们是进程内计时器（启动单飞锁 / 关闭窗口）驱动的**瞬时**态，与探测结果
  无关；把「启动中」缓存十几秒，设置页会在 ComfyUI 已经起来之后仍显示
  「启动中…」。
- **事实变化时必须显式失效**：`ensureComfyUiReady({ manual: true })`（用户点
  「启动」）与 `stopComfyUiProcess()`（关闭）都先 `resetComfyUiStatus()`，
  下一问必须重新探，不得读到旧结论。

> **缓存只减少次数，减少单次成本要改查询本身**：TTL 让
> 「5s 轮询 + 10s 结论缓存」下的重复探测减半，但每**一次**未命中的判定仍要付
> 「进程表 + 监听端口」两条系统查询的成本。它们此前都是「先全量枚举、再在
> PowerShell 侧挑」——找 `main.py` 用不带 `-Filter` 的 `Get-CimInstance
> Win32_Process`（每个进程的 `CommandLine` 都被物化，~2.5s），查端口用
> `Get-NetTCPConnection -OwningProcess`（不是服务端过滤，同样枚举全部 TCP
> 连接，~2.5s 且要另起一个 PowerShell）。现在进程名过滤下推到 WMI、端口改用
> 系统自带的 `netstat -ano -p TCP`（原生程序，毫秒级），见
> `src/lib/comfyui/proc-detect.ts`；同一次判定里已经探过的「配置端口是否应答」
> 也不再重探。**结论：慢查询告警的根因若在「单次成本」，先看那次查询有没有
> 把过滤/投影做在数据源一侧，再考虑加缓存。**

#### 7.14.3 面板按「入库顺序」排列，并显式提示「历史页有新增」

转录行带的是**文件写入时刻**，而三路轮询（launcher / dev / app-runtime）是并发
到达的——`app-runtime` 那一路要多等两个 IO 响应，于是它的**旧时刻行会晚于** dev
的**新时刻行**入库。面板此前按到达顺序 `[...logs, ...fresh]` 堆叠，数组顺序与
时间戳顺序就可能不一致：新增的行被插进中间（滚动位置之外），用户看到的是
「日志停在原地、只有警告计数在涨」——这正是的现象。

- `LogEntry.seq` 是**入库顺序**（模块级单调计数器），`time` 仍是**展示**时刻。
  合并批次的是 `log-timeline.ts` 的 `mergeTimeline` / `mergeTimelineIndexed`：按
  `entryKey` 去重、同一 arrival 秒内同一段正文**并进已有行的 `origin`**，排序键是
  `time` 升序、`seq` **只作同毫秒的次键**（与 `LogEntry.seq` 那条注释同一个口径）。
  它省的不是「跳过排序」——只要这一批有新增就一定排；省的是**跨轮复用那份索引**
  （`rememberTimelineIndex` / `indexOfTimeline`，一批里没有新东西时连数组都不换）。
- 面板的自动滚动与「有无新内容」判定一律看 `seq`，不看 `filteredLogs.length`
  （长度变了不等于末条变了，反之亦然）。
- **停在历史页（非第 1 页）时新增日志不自动滚动**（避免打断阅读位置），但页脚
  显示「有新的日志 · 回到最新」——否则用户完全看不到「刚才其实有新增」。
- `clear()` 不清零 `seq` 计数器：清空后新日志必须仍然排在历史行之后。

#### 7.14.4 行的时刻只写在一处（会话横幅已撤掉）

时刻只保留在**每条行首**（`appendRuntimeLog` 的统一口径）。这条当年是为了修
「横幅标题里的时刻与紧随其后的行首时刻只差 1 秒，用户把两条读成一个，于是
『ComfyUI 明明起来了、也写了新行，看着却像没新增』」—— 横幅本身已随
**一次启动一份文件**撤掉（§7.11 / launch-and-build §4.1），但**时刻只写一处**
这条口径没有变：行内正文里不要再抄一遍时间戳。

> 新增「周期性写日志」的通道时，先问一句：**这条内容会不会每轮都一样？**
> 会，就先聚合再写（或在状态变化时才写）——面板的价值是「信息量」，不是「行数」。

#### 7.14.5 面板的派生开销：先量再定

上游清单里有一条「执行器通过 ws 推日志 → 高频消息直接 `setState` 会打满主线程 →
用 rAF 批量 flush」。**方向对，但前提在本仓不成立**：浏览器端没有任何 WebSocket，
唯一的日志入口是 `LogProvider` 的 **2s 轮询**，一轮 `Promise.all` 拉六路文件切片、
每路各调一次 `appendFileLogs` —— 也就是说**写入本来就是批量的**（一次几百行）。
照那个前提改，等于把已经攒好的批再延后一帧，收益接近零，却要动一个被多处判据
守着的 store。

读数（`pnpm perf:log-store`，中位数，Node 24，时间线取上限 `LOG_STORE_MAX = 5000`）：

| 阶段                                    | 成本         |
| --------------------------------------- | ------------ |
| `appendFileLogs`（单次写入 + 全部派生） | **约 12 ms** |
| 一轮轮询（六路各写一次，六路 × 300 行） | **约 65 ms** |
| `mergeTimeline`                         | 约 5.2 ms    |
| `computeOriginCounts`                   | 约 3.1 ms    |
| `computeFiltered`（×1）                 | 约 2.6 ms    |
| `computeCounts`                         | 约 0.3 ms    |
| `parseFileLogs`（300 行转录）           | 约 1.7 ms    |

**结论：瓶颈在派生，不在写入频率。**

- 单次成本对**批次大小几乎不敏感**：批次 1 → 1000 行，在时间线 5000 条时只差
  约 1 ms（成本由「时间线大小」主导，不是「这一批多少行」）；
- 一轮 65 ms ≈ **连丢四帧**，而且它每 2s 就发生一次；
- 于是「rAF 批量 flush」在这里**不是**修法：批次已经够大，延后一帧只是把同一份
  O(时间线) 的账推后付。真正的账在**「O(时间线) 的层数 × 调用次数」**上。

据此的改法（按收益 / 风险排序，都不是 rAF）：

1. **去掉重复的全量派生**（已修）：`computeFiltered` 此前在 `derive()` 与
   `applyView()` 各算一遍、两份入参逐字相同而后者逐字覆盖前者 —— 每次写入白付
   一层 O(时间线)（上限时 2.6 ms）。现在它是 `applyView` 的**唯一**计算点，
   实测单次 13.5 ms → 9.4 ms、一轮 72 ms → 59 ms。
2. **让计数与过滤走增量**（未做，下一步）：`computeOriginCounts` / `computeFiltered`
   目前每次都从整条时间线重算。`appendFileLogs` 的语义是「只有新增批可能改变
   计数与命中集合」，把它们做成「上一份结果 + 新增批」的增量即可省掉大头。
3. **`mergeTimeline` 的整表重排**（未做）：两侧本就各自有序，却每次 `sort` 整个
   5000 条数组。改成归并插入是经典做法，但排序键 `(time, seq)` 的语义被多条用例
   锁着，动它要先补判据。

**为什么它是探针而不是门禁**：墙钟读数随机器负载漂移，做成断言只会造出 flaky 红
（规范 11 §11.7 的同款理由）。探针只**报数**：`pnpm perf:log-store`，
取舍由改动前后的两个数决定（规范 02 §2.8「先量再定」）。

### 7.15 面板只显示「本次运行」

轮询的各来源里，`dev`（`log/current/launcher/dev-launcher.log`）每次启动都被覆盖重建，
天然只有本次内容；`app-runtime` 与常驻服务 runtime（comfyui / drizzle-studio /
ollama）都是**追加不轮转**的，历史运行的行会一直累积。此前面板把整文件当成本次
运行来读，用户打开面板看到的一屏里混着上一次、上上次启动的日志，分不清哪条是
刚刚发生的。

会话边界（判据、起点下发与行级截断的完整分工见
[launch-and-build §4.1](launch-logs-and-troubleshooting.md#41-四份常驻服务日志一次启动一份文件)）：
`dev-launcher.log` 的 mtime = 本次启动时刻；`GET /api/logs/current` 的追加写
分支在响应里带 `sessionStart`，面板按行时刻丢弃早于它的条目
（`src/lib/log/log-session-scope.ts` + `log-store.ts` 的 `dropStaleEntries`）。

规则：

- **不做字节级跳过**：时间戳只能回答「文件有没有在本次运行期间被写过」，
  回答不了「本次内容从第几个字节开始」。线的格式自带毫秒时间戳，按行比较即可
  精确切分，不需要在字节维度猜边界。
- **读不到起点就不截断**：非双击链路启动（`dev-launcher.log` 不存在）时
  `sessionStart` 为 null，面板退化为不做行级过滤——多显示几条历史行，好过因为
  锚点缺失把本次日志也丢掉。新增轮询来源时同样不得「拿不到起点就整段丢弃」。
- **`setSessionStart` 幂等**：起点来自服务端且写入后不回退，页面重载 / 面板重复
  打开不会把起点往后推；`dropStaleEntries` 对同一批条目重复执行结果不变。
- **每行标注来源**：`LogEntry.origin` 写在行右侧，便于用户对照 `log/` 下的具体文件。
  取值清单**以 `src/components/studio/logs/log-types.ts` 为准，本文不抄** —— 它已随壳侧
  两路（`shell` / `shell-launch`）从四支长成六支，把枚举抄进文档就是一处会烂的副本
  （§7.25 那句「六个来源各自数自己那一份」是同一件事的另一端）。
- **裁剪逐来源判定，不是整条时间线一刀切**（四审，见 §7.23）：只有**跨运行
  累积**的来源参与行时刻比较，每次运行覆盖重建的来源不参与。`origin` 因此**参与**
  会话边界判定（此前它「只用于展示」的说法已被推翻）。
- **当前没有任何来源在集合里**：`app-runtime` 改成一次启动一份文件
  之后，参与行时刻裁剪的那几路天生只含本次。机制**保留**（它是「某个来源将来变成跨运行
  累积」时的唯一出口），集合为空时函数恒真、零开销；口径与理由见
  launch-and-build §4.1.2。
- **服务页的启动日志不套用本机制**：comfyui / drizzle-studio / ollama 的启动日志
  是「单个服务的运行视图」——它要回答的是「切到哪一次启动」，而不是「本次运行从
  哪一行开始」，因此按**一次启动一份文件**列、由用户在下拉里选（见 §7.29），
  不参与行时刻裁剪。

### 7.16 系统资源展示与降级

资源读数（CPU / 显存 / 内存）不再占底部状态栏：状态栏只保留运行目录、地址、
服务状态与 FPS；资源迁到右下角「执行总控」悬浮入口：

- 悬浮按钮常驻显示队列状态与 `CPU xx%`；CPU 首拍没有基线时显示 `CPU —`，
  不伪造 0%。
- 展开面板显示「系统资源」：CPU、显存（nvidia-smi 物理口径，有则显示）、
  显存·ComfyUI、内存；缺项按既有口径隐藏，不渲染 `—/—` 空项。
- CPU 由 `/api/comfy/stats` 用 `os.cpus()` 相邻采样差分计算（跨平台；Windows 的
  `os.loadavg()` 恒为 0，不能用）。CPU 是主机指标，ComfyUI 离线时仍更新。
- 显存/内存仍由 ComfyUI `/system_stats` 提供；ComfyUI 未运行时对应项隐藏，
  面板保留可见降级说明（「ComfyUI 未运行，显存/内存暂不可用」）。

分层（规范 17 §17.2）：纯派生在 `use-comfy-readiness.ts` 的 `toBar` / `toPct`
折叠函数，轮询与降级在 `comfy-stats-store`，悬浮面板只渲染结果。行为测试：
`src/components/studio/hooks/use-comfy-readiness.test.ts`（显隐/降级/CPU 独立）、
`src/components/studio/queue/QueueFloatingPanel.test.tsx`（按钮与面板资源）、
`src/components/studio/panels/BrowserStatusBar.test.tsx`（状态栏不再承载资源）。

**FPS 归属**：画布内的 `FpsMeter` 悬浮层已移除，全应用仅状态栏一处显示实时帧率
（由 `useFps` 提供，`≥50` 流畅 / `30~49` 轻微掉帧 / `<30` 明显卡顿）。

### 7.17 面板时间线重构：按时刻合并、跨来源去重、显示与内存解耦

用户连续三轮反馈同一件事：「日志看不到中间操作」→「query 刷满了」
→ **「连最基本的按时间顺序显示都做不到，锁死 2000 条、不能翻页、
query 刷满了其他内容基本看不到」**。前两轮都在改**采集**（加一条通道、
过滤一类噪音）， 暴露的是**面板本身的数据结构与读取口径**不对——所以这一节
不是再加过滤规则，而是把时间线的定义固定下来。

#### 7.17.1 时间线的定义：按时刻合并，跨来源去重

面板的日志来自五路（console 拦截、Tauri 事件、全局错误、文件轮询 ×3），旧
实现按**到达顺序** `[...logs, ...fresh]` 堆叠。三路文件轮询并发到达，而每行带的
是**文件写入时刻**：后到的批次里可能有更早时刻的行。结果是面板里日期会往回跳、
新增的行被插进列表中间（滚动位置之外），用户读到的就是「时间顺序都做不到」
「日志不再刷新了」。

契约（`log-store.ts` 的 `mergeTimeline`）：

- **排序键是 `(time, seq)`**：`time` 是行内时刻（毫秒）；`seq` 是入库序号，
  只在**同一毫秒内**决定先后，保证同一批并发到达的行顺序稳定。
- **跨来源去重**：键为 `time + level + message`。launcher 转写会包含 dev 输出、
  文件被整段重读也会重复送达同一批行——没有这一步，面板条数与真实事件数对不上，
  翻页会翻出重复内容。
- **裸文本行**（读不到时刻，如子进程的普通 stdout）在解析时钳到**当时本地时刻**，
  不会因为缺时间戳被排到时间线开头（用 `00:00:00` 会）。
- **写入侧不变**：五路来源各自保持原有过滤规则（框架噪音、常规 rpc 计时、会话
  边界），排序与去重只发生在合并这一步，不改变「谁该进面板」的判据。

#### 7.17.2 读取口径：尾部窗口按行对齐且够大

`GET /api/logs/current` 在文件超过首屏窗口时只回**尾部一段**。旧实现是
128KB，而 app-runtime 的单行（时间戳 + 级别 + 命名空间 + 消息 + 字段）约
85~150 字节——128KB 只装得下约 **900~1500 行**，用户在一次会话里很容易超过它，
于是**越读越旧**、时间线从中间开始。现在：

- 窗口 `TAIL_BYTES` 提升到 1MB（约 7000~12000 行），且只读请求区间，不把整文件
  读进内存；
- 窗口起点**按行对齐**（跳过被截断的头半行），不会解析出乱码；
- 游标（客户端回传的 `size`）无效时（首帧 / 文件被新运行覆盖重建）回退到尾部窗口，
  `size` 始终是文件总长，客户端据此继续增量。

> `src/app/api/logs/current/route.test.ts` 把这三条钉成断言：改窄窗口、去掉
> 行对齐、或让游标失效时不回退，都会红。

#### 7.17.3 显示与内存解耦：分页不再只有一个「2000 条封顶页」

旧实现把 `pageSize` 直接设成内存上限（2000），于是「翻页」实际上只有一页——
用户看到的就是「锁死 2000 条、不能翻页」。

| 概念                 | 取值    | 谁在管                                                 |
| -------------------- | ------- | ------------------------------------------------------ |
| 时间线总数           | 无上限  | 用户要求能翻完整段历史（七审）；完整历史在 log/ 文件里 |
| 每页 `LOG_PAGE_SIZE` | 2000 条 | 「同时显示数」的唯一上限（规范 07 §7.13 的分页）       |

- 时间线**不裁剪**：本面板生命周期内的全部条目都保留，往前翻可达（七审
  起不再设 2000 条环形缓冲——有上限时高频来源会把启动早期「启动 / 启动器」
  的行整批挤出去，用户看到的就是那两个来源恒为空）；
- 分页在**过滤后的时间线**上做，第 1 页永远是最新一段，往前翻看更早的；
- 页脚给出「第 N / M 页 · 每页最多 2000 条 · 匹配 X 条 · 面板共保留 Y 条」——
  用户能分清「面板保了多少」和「这页在哪儿」；
- 来源筛选（应用运行 / 启动 / 启动器）+ 级别 + 搜索三者叠加，切条件时回到第 1 页。

#### 7.17.4 显示层的两道降噪

采集侧已经过滤了框架噪音与常规 rpc 计时（§7.13 / §7.14），显示层再兜两道：

- **连续重复行折叠**（`dedupeRepeats`）：同一页里连续 N 条**级别 + 内容**相同的
  行，保留前 5 条 + 一条「…（以上内容连续重复 N 次）」。只折叠**连续**重复——
  跨距离的相同行之间隔着别的事件，合并会让人把它读成「同一个事件发生了 N 次」。
  折叠只影响显示，时间线本身不动（折叠后仍需能翻页/导出全文）。
- **搜索命中高亮**：命中片段用 `mark` 标出，配合筛选让「找问题」这一步可以肉眼完成。

#### 7.17.5 「有没有新日志」的判据

历史页的内容不会因新日志而改变，用户此前只能看到「警告计数在涨、面板不动」。

判据换过三代，最终定在**窗口几何量**（复审，见 §7.22）：

| 代                | 口径                          | 为什么被换掉                                                |
| ----------------- | ----------------------------- | ----------------------------------------------------------- |
|                   | 末条 `seq` 变没变             | 按时刻排序后，迟到的旧时刻行会插进中间、末条不动 → 漏报     |
| 一轮              | `revision` + 过滤后**长度差** | 时间线**封顶**（环形缓冲 2000 条）时长度差恒为 0 → 永远报 0 |
| ** 复审（现行）** | **窗口之后还有多少条**        | 几何量，与「谁什么时候读了什么」无关                        |

现行契约：

- 第 1 页的窗口**锚定**在「用户看过的那一段」上（`anchorId`，见 §7.22.3）：
  窗口之后的条数就是「还没看的那批」；
- 历史页则由页码算：第 `page` 页之后（更新的）整段；
- 计数要减去「翻页那一刻窗口之后本来就有多少条」（`viewBaselineAfter`）——
  否则停在第 2 页会一开口就报「有 200 条新的日志」，而那 200 条是用户自己
  翻过去的（现场实测过这个错法）；
- 页脚据此显示「有 N 条新的日志 · 回到最新」；面板不在第 1 页、或用户手动上滚
  离开底部时都显示（`selectShouldPinToLatest`），点击后回到第 1 页并贴底；
- 第 1 页且贴底时不显示（内容就在眼前，多一个按钮只是噪音）。

> `revision` 仍在（时间线真的变过没有的记录），但**环形缓冲截断不推进它**：
> 截断只是把最旧的一批挤出去，没有任何新行真正落板 (§7.22.3)。

#### 7.17.6 分层与测试

| 层       | 文件                                                                                                | 约束                         |
| -------- | --------------------------------------------------------------------------------------------------- | ---------------------------- |
| ① 纯逻辑 | `log-store.ts`（合并/排序/去重/分页/锚定窗口/水位）、`log-row-style.ts`（行切片、配色表、选区判定） | 可单测，不依赖 DOM           |
| ② 网络   | `src/lib/log/log-file-client.ts`                                                                    | 视图层零 IO（规范 17 棘轮）  |
| ③ 视图   | `LogPanel.tsx`（渲染 + 交互）、`LogProvider.tsx`（轮询/拦截）                                       | 只做渲染与交互，不写业务规则 |

测试：`log-store.test.ts`（时间线契约、去重、分页、锚定窗口、折叠、bootId 重置）、
`LogPanel.test.tsx`（可见行为：翻页、跳最新、来源筛选、高亮、空状态、下拉对齐）、
`log-row-style.test.ts`（选区判定的五种形态）、
`src/app/api/logs/current/route.test.ts`（读取口径 + bootId/mismatch）；
应用服务输出转录见 `src/lib/log/capture-streams.server.test.ts`，
服务端 ERROR 镜像见 `src/lib/core/pino-contract.test.ts`（§7.18）。
