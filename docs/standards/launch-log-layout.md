# 日志布局（launch-and-build 分篇 §4）

> 承接 [launch-and-build.md](launch-and-build.md) 的对应章节；工具链钉死项与章节索引见主文档。
> 分篇导航见 [launch-logs-and-troubleshooting.md](launch-logs-and-troubleshooting.md)，
> 排障手册见 [launch-troubleshooting-startup.md](launch-troubleshooting-startup.md) 等三篇。

## 4. 日志布局（排障从上往下看）

**一次运行一包**：进程**始终**写 `log/current/`（路径固定，见下），退出时由启动
编排把整个 `current/` 复制进 `log/runs/<日期>_<时分秒>-<runId>/` 再清空内容。
`schema-sync.*` 这类**跨运行、按运行对账**的工具状态归 `current/tools/` —— 它跟着
本次运行走（`db-sync.mjs` 写、Next 服务端读），归档时一并收走。

路径常量的唯一事实来源：**应用服务侧**是 `src/lib/log/log-paths.ts`，**启动编排侧**
是 `scripts/launcher-core/run.mjs`（`LOG_LAYOUT` / `currentDir` / `runsDir` /
`exportsDir`）与 `scripts/launcher-core/log.mjs`（`LOG_DIRS` / `currentDirOf`），
**Rust 壳侧**是 `src-tauri/src/shell_launch.rs` 的 `current_dir` / `launcher_dir` /
`shell_log_dir` / `shell_log_path`。四份各自是自己那一侧的唯一定义（编排器刻意不引
`log-paths.ts`：它是纯 Node 宿主，见 §18.4 第三类），**彼此同形由判据钉住**
（`tests/log-run-layout.test.ts` 与 `src-tauri` 的 `launch_paths_match_node_side`）。
别在别处拼 `log/…` 字面量。

```text
log/
├─ current/                     进程始终写这里，路径固定不变（退出时归档）
│  ├─ run.json                  本次运行元信息：runId / 启动时刻 / 应用版本 /
│  │                            branch / commit / 启动参数 / 各进程 pid /
│  │                            结束时刻 / 耗时 / 退出码 / crashed
│  ├─ launcher/                 双击启动链路：dev-launcher 编排与预检输出、壳日志重定向
│  ├─ nextjs/                   Next dev server 原始输出（按次命名，保留 5 份）
│  │                            + 应用服务输出转录 nextjs-panel-<boot>.log（面板「应用服务」那一路）
│  ├─ shell/                    Tauri 壳自持日志（release）
│  ├─ services/                 常驻服务运行时日志（comfyui / drizzle-studio / ollama /
│  │                            app-runtime）。**一次启动一份文件**：
│  │                            <来源>-<YYYYMMDD>-<HHmmss>.log（同秒内多次启动再加 -2/-3），
│  │                            每个来源留最近 20 份（见 §4.1）
│  ├─ comfyui/                  ComfyUI 通信层原始回执（trace：comfy-cli stdout/stderr、
│  │                            WS 帧、/history 与 /queue 原文，追加写，见 §4.2）
│  ├─ tools/                    构建与工具脚本日志、schema-sync.json / schema-sync.log
│  └─ workshop/                 工坊生成执行日志（角色提取 / AI 拆镜 / 定妆照，按天分文件）
├─ runs/                        一次运行一个包（退出时整个 current/ 复制过来，再清空 current/ 的内容）
│  └─ 2026-09-30_193612-a1b2c3/ 日期_时分秒-runId；**不含冒号**（Windows 非法字符），
│                               字典序 = 时间序（理由见 §4.0）
├─ exports/                     诊断包与「保存到本地」的落点
│  └─ diagnostics-<日期>_<时分秒>-<runId>.zip
└─ latest.txt                   最近一次**正常完成**的运行目录名（崩溃补做不覆盖它）
```

> **根目录只许这四样**（`current/` `runs/` `exports/` `latest.txt`）。新增任何东西
> 之前先问「它归 `current/` 下哪个分区」—— 根目录一旦开始长文件，时间一长必然变成
> 杂物堆（`schema-sync.*` 就是这么当了一阵子孤儿）。

### 4.0 为什么是「固定写点 + 一次一包」

- `current/` 的路径**写死**，不在代码里拼时间戳目录
  - 理由：进程只持有一个文件句柄，日志库一旦初始化就不好重配；而退出时把目录改名/搬走，正在写的句柄（老进程、被缓存的 fd）会指向一个不存在的路径 —— 早期日志**静默丢失**。归档因此是「**复制**出去、再清空内容」，`current/` 这个目录本身永远在

- 目录名 `2026-09-30_193612-a1b2c3`（不含冒号）
  - 理由：Windows 下 `:` 是非法文件名字符，带上它就是归档直接失败，而失败是静默的（用户只看到 `runs/` 空着）。这个格式同时保证字典序 = 时间序，`ls runs/` 直接就是时间线

- 崩溃由**下次启动**补做
  - 理由：正常退出时归档；进程崩了来不及，就在下次启动时把残留的 `current/` 收进 `runs/`，`run.json` 标 `crashed: true` / `exitCode: null`。顺序上 `recoverStaleCurrent()` 必须在 `startRun()` **之前** —— 反了本次的 `run.json` 会被当成「残留」一起收走

- 每行带 runId 前缀（`[INFO][a1b2c3][nextjs] …`）
  - 理由：**跨运行分析靠这个字段**，别把查询能力绑死在目录结构上：`grep a1b2c3` 一把梭能拉出这一次运行在所有通道里写下的全部行，比按目录翻快得多。目录怎么分只影响人翻文件的手感。runId 由编排器经 `COMFYAPP_RUN_ID` 透传给被 spawn 的子进程

- `runs/` 留最近 20 次**或** 7 天内
  - 理由：两条通道各管一头：只看次数时高频调试的机器能一天攒 20 包、把一周前的现场挤掉；只看天数时低频用户的开机日志会一直堆着。启动时**异步**清理（失败静默 —— 它是启动路径上的清理，绝不该把启动拖慢或弄挂），超 32MB 的单包先压 zip 再删

- `run.json`
  - 理由：**这套布局最大的增值点**：用户反馈 bug 时一眼看到环境（版本 / 分支 / commit / 参数 / 各 pid / 退出码 / 耗时）。其中 branch 与 commit **直接读 `.git/HEAD`，不 spawn git** —— 崩在 git 起不来 / 慢的时候，这条元信息恰恰最该有，而为它起子进程会把「写启动日志」变成可能挂住的路径

- 诊断包落在 `exports/` 而**不在** `current/` 下
  - 理由：否则下一次归档会把它一趟趟搬进 `runs/`，包越滚越大

**诊断包**（日志面板的「打包诊断」按钮 → `POST /api/logs/diagnostics`）把
`current/` + 最近 3 次 `runs/` 打成一个 zip。用户报问题时直接把这个文件发过来，
比让他截图强太多 —— 截图**带不出 `run.json`**，而那一栏（版本 / 分支 / commit /
退出码）正是第一个要问的东西。打包逻辑只实现在 `scripts/launcher-core/run.mjs`
的 `exportDiagnostics()`（端点直接复用，不在路由里再写一遍压缩）。

- `log/current/launcher/dev-launcher.log`
  - 写者：dev-launcher.mjs
  - 内容：本次启动全量：预检/启动步骤/清理
  - 轮转：每次运行覆盖；退出时整目录进 `runs/`

- `log/current/launcher/dev-launcher-current.txt`
  - 写者：dev-launcher.mjs
  - 内容：指向本次真实日志的 sentinel（log 被锁回退改名时靠它定位）
  - 轮转：同上（sentinel 也随包归档）

- `log/current/nextjs/nextjs-stdout-<ts>.log` `log/current/nextjs/nextjs-stderr-<ts>.log`
  - 写者：dev-launcher.mjs 重定向
  - 内容：Next dev server 原始输出；**启动失败先看 stderr**。这两份是**服务自己说的话**（`▲ Next.js` 横幅、编译与路由日志、首次编译的报错），重定向走的是文件描述符（`spawnInGroup` 给 fd，**没有 pipe、没有 tee**），因此它们既不进编排器 stdout、也不进 `[orchestrator] …` 那一路 —— 启动页靠单独一段读它们才看得到（见 §4.5）
  - 轮转：按次命名，保留 5 份

- `log/current/nextjs/nextjs-panel-<boot>.log`
  - 写者：Next server（`src/lib/log/capture-streams.server.ts`，进程启动时经 `src/instrumentation.ts` 安装）
  - 内容：**应用服务输出转录**：本进程 stdout/stderr 的完整副本（首屏编译错误 / Turbopack FATAL / 未捕获的服务端异常 / pino 行）。「应用日志」面板经 `GET /api/logs/current?source=app` 轮询（规范 07 §7.18.2）——此前这些输出不在任何被轮询的文件里，应用服务起不来时面板一片空白
  - 轮转：按次命名（进程启动标识），保留 5 份；单段超 64MiB 即轮转出新段 `<boot>.<n>.log`（EPIPE 自激循环曾把单份刷到 4.5GB），单份不再可能无界增长

- `log/current/launcher/dev-launcher-stderr.log`
  - 写者：壳（dev 下经 log:: → Stderr）
  - 内容：壳自己的 `[ComfyAPP]` 诊断行 + `[orchestrator] …`（壳转发的编排器 stdout/stderr，见 §1.5）。**双击链路的第一现场就是它**：`log/current/launcher/` 下按次命名，保留 5 份
  - 轮转：按次命名，保留 5 份

- `log/current/shell/shell.log`
  - 写者：Tauri 壳（tauri-plugin-log，release 构建）
  - 内容：壳自持日志：导航/看门狗/侧车/窗口交换等 `[ComfyAPP]` 诊断（standalone 双击无 launcher 重定向时的兜底落盘）；get_launch_log 启动面板尾部追加展示；**壳级 panic hook 直接把 panic 摘要按同一路径追加到这里，并把 `run/launch-status.json` 写成带 `panic: true` 的失败态**（不经过 logger，B7）。**按次开合写入**（历史单 3574）：`current/` 会被编排器归档清空，插件 Folder target
    那种攥到进程退出的文件句柄会在清空后把所有写入静默丢进已解除链接的文件——改为每行按路径重开追加，目录被清了下一行自己重建
  - 轮转：超过 40MB 整份重建（丢旧保新）

- `log/current/launcher/pnpm-install-stdout/stderr.log`
  - 写者：dev-launcher.mjs（依赖预检）
  - 内容：自动补装依赖的原始输出
  - 轮转：每次触发覆盖

- `log/current/launcher/drizzle-push-stdout/stderr.log`
  - 写者：dev-launcher.mjs（schema 同步）
  - 内容：drizzle-kit push / heal-db 的原始输出
  - 轮转：每次启动覆盖

- `log/current/launcher/tauri-shell.pid`
  - 写者：dev-launcher.mjs 写
  - 内容：本次拉起的壳 PID（**仅供排查与外部工具参考**：编排器就是壳的子进程，回收走父子链，不再有人靠这个 PID 补刀）
  - 轮转：每次启动覆盖

- `log/current/launcher/foreground-watch.log`
  - 写者：交接复核进程（`scripts/devtools/win32-window-focus.py`，**当前无调用方**，见 §1.3）
  - 内容：窗口交接时刻的前台归属裁定与执行结果（`give` / `restore` / `leave` + 句柄），排查「启动仍然抢前台」先看这里
  - 轮转：追加写

- `log/current/launcher/shell-launch.log`
  - 写者：壳（`src-tauri/src/shell_launch.rs` 的 `log_launch_line`；首行会话标记由 `log_session_start` 直接写，因为三份要共用一个时刻，见 §1.5.1.1）
  - 内容：**壳侧编排链路**：拉起编排器的完整命令与 cwd、启动报告（项目根 / 编排脚本 / 依赖门禁 / 端口 / 各日志路径）、编排器输出 `[orchestrator] …`、退出码。**启动期最先有内容的一份**（不依赖编排器起来），见 §1.5.1。开头那行**会话标记自带说明**（本次启动的会话边界 / 壳已接手 / 即将拉起编排器），且与另两份的副本逐字同形，见 §1.5.1.1
  - 轮转：追加不轮转

- `run/launch-status.json`
  - 写者：dev-launcher.mjs（进度）+ 壳（常驻快照与失败出口，`write_idle_status` / `mark_launch_failed`）
  - 内容：结构化启动进度，splash 页展示。壳写两种：**常驻快照**（`fallback: true`，编排器写第一份之前的那 1~2 秒，见 §1.5.1）与**失败**（`phase=error` + 可行动作 + `diagnostics` 路径）；编排器写则权威，`ready === true` 才是就绪判据。编排器写的快照另带 `timings`（逐阶段耗时，启动页据此画逐行耗时分解， 立项、 改逐行可读）；壳侧两种不带该字段，启动页按「字段缺席」跳过渲染
  - 轮转：—

- 启动页「查看日志」面板
  - 写者：splash 前端轮询 `get_launch_log`
  - 内容：五段尾部（去 ANSI、限长）：dev-launcher.log（经 sentinel 定位）+ dev-launcher-stderr.log（含 `[orchestrator] …`）+ log/current/shell/shell.log（release）+ **服务自己那两份**（`log/current/nextjs/` 里 mtime 最新的 stdout/stderr，见 §4.5）+ log/current/launcher/shell-launch.log。启动页实时看执行到哪一步，以及**服务说了什么**
  - 轮转：—

- `.next/dev/logs/next-development.log`
  - 写者：Next dev server
  - 内容：dev server 内部日志（含锁冲突提示）
  - 轮转：Next 自管

- `log/current/services/comfyui-runtime-<YYYYMMDD>-<HHmmss>.log`
  - 写者：Next server（src/lib/comfyui/lifecycle.ts）
  - 内容：ComfyUI 拉起/spawn 参数/等待与就绪结论 + 子进程 stdout/stderr（`[out]`/`[err]` 前缀），时间戳为本地时间。**一次启动一份文件**：`beginRuntimeSession()` 在拉起前换一份新的，因此「这个文件属于哪一次启动」由文件本身回答 —— 不再有会话横幅，也不再需要「跨运行累积」那套判据；侧栏「ComfyUI」页的「启动日志」面板经 `GET /api/logs/sessions?source=comfyui-runtime` 列出各份（**跨包**：本次运行在前、各历史包在后）并跟随最新那份。
    手动启动不设硬超时（冷加载慢不误报，可在侧栏「ComfyUI」页手动关闭中止）；任务自动启动保留 420s 上限（防止 reaper 启动窗口被无限拉长）
  - 轮转：每个来源留最近 20 份（`pruneRuntimeLogFiles`，启动时静默清）；接口回正文时取尾部窗口（40 万字符，按行对齐，见 §4.1）

- `log/current/services/comfyui-keepalive-<ts>.out/.err.log`
  - 写者：dev-launcher 保活中介（Start-Process 重定向）
  - 内容：保活模式下 ComfyUI 的完整原始输出，等待循环增量跟随进本次启动那一份 runtime 日志
  - 轮转：按次命名，不自动清理

- `log/current/services/drizzle-studio-runtime-<YYYYMMDD>-<HHmmss>.log` `log/current/services/ollama-runtime-<YYYYMMDD>-<HHmmss>.log`
  - 写者：Next server（对应 lifecycle / api 路由）
  - 内容：Drizzle Studio / Ollama 拉起与子进程输出，设置页日志面板跟随（同 comfyui-runtime 模式，一次启动一份文件）。**关闭动作写进最近一次启动那一份**（`[action] 关闭 Ollama`）—— 它是另一个请求，没有「本次启动」的句柄，新开一份会产出一份只有两行的空文件
  - 轮转：每个来源留最近 20 份

- `log/current/services/app-runtime-<YYYYMMDD>-<HHmmss>.log`
  - 写者：Next server（src/lib/log/app-runtime-log.ts）
  - 内容：**应用运行期业务操作日志**：tRPC 中间件每次调用（path+duration+type）+ 生成任务入队/完成/失败等里程碑，`[日期时间] [LEVEL] [ns] msg` 本地时区行格式；仅记事件/耗时/类型，不外泄 prompt/PII；应用内「应用日志」面板经 `GET /api/logs/current?source=app-runtime` 实时轮询（规范 07 §7.11）。**一次应用运行一份文件**：句柄在首次写入时按时刻定下来（应用运行日志的「一次运行」就是本进程的生命周期），**不再需要会话起点裁剪** —— 面板侧
    `isSessionScopedOrigin` 的集合因此空了（机制保留，见 §4.1）
  - 轮转：每个来源留最近 20 份

- `log/current/comfyui/comfyui-trace.log`
  - 写者：Next server（`src/lib/comfyui/trace.ts`）
  - 内容：**ComfyUI 通信层原始回执**（诊断通道）：comfy-cli 全部 stdout 原始 chunk 与解析后的 JSON 事件、stderr 原始 chunk 与退出时的完整 errBuf、本任务的全部 WS 帧、`/history` 与 `/queue` 的原始 JSON、以及各终局结论（「未找到生成结果」时附带 promptId 与 /queue 快照）。行格式 `[本地时间] [INFO] [trace] <channel> [<taskId>] <内容>`，channel ∈ `cli`/`ws`/`http`/`history`/`session`；
    单行上限 8000 字符（超出标注 `…(truncated)`），写入失败静默跳过（诊断通道不得把生成带崩）。**只在应用内「创作后端 → 启动日志」之外单独查看**，不参与日志面板轮询（避免大体量原文刷屏，见 §4.2）
  - 轮转：追加不轮转

- `log/current/tools/*.log`
  - 写者：tools/scripts（Log-Common.ps1）与 setup 脚本
  - 内容：构建/打包/工具运行日志（build-tauri-release、build-standalone、build-launcher、rebuild-static、comfy-cli-setup 等）
  - 轮转：每次运行覆盖

- `log/current/workshop/generation-<yyyy-mm-dd>.log`
  - 写者：Next server（`/api/workshop/logs`，工坊前端在日志追加时异步上报）
  - 内容：**工坊生成执行日志**（JSONL，按天分文件）：角色卡提取 / 分镜提取与 AI 拆镜 / 定妆照生成的发起、模型输入输出、结果与错误。界面上各环节的「执行日志」面板即时展示本次会话，「历史」入口按需拉取落盘记录（跨刷新 / 重启可回看）；写入失败静默，绝不影响生成流程
  - 轮转：按天分文件（自然轮转）

- `log/runs/<日期>_<时分秒>-<runId>/`
  - 写者：dev-launcher.mjs 收尾（`archiveCurrent`）
  - 内容：**一次运行一个包**：退出时把整个 `current/` 复制过来，再清空 `current/` 的内容（目录本身留着 —— 进程手里的路径不能消失）。包内 `run.json` 是完整的（收尾补上 `endedAt` / `durationMs` / `exitCode` / `crashed`）。**包内结构与 `current/` 逐字同构** —— 「启动日志」的下拉据此跨包列各份（§4.1.1）
  - 轮转：留最近 20 次**或** 7 天内；超 32MB 的单包先压 zip 再删（启动时异步清）

- `log/latest.txt`
  - 写者：dev-launcher.mjs 收尾
  - 内容：最近一次**正常完成**的运行目录名。崩溃补做**不覆盖**它 —— 这一栏的语义是「上一次好好结束的是哪一包」，改成崩溃那次的目录名反而让排障的人走错方向
  - 轮转：每次正常退出覆盖

- `log/current/run.json`
  - 写者：dev-launcher.mjs 启动写、各进程补字段
  - 内容：本次运行的环境快照：runId / 启动时刻 / 应用版本 / branch / commit（读 `.git/HEAD`，不 spawn git）/ 启动参数 / 各进程 pid / 结束时刻 / 耗时 / 退出码 / `crashed` / `timings`（逐阶段耗时，跨运行对比基线）。**用户反馈 bug 时第一个要看的文件**（§4.0）
  - 轮转：每次运行覆盖

**开发侧两个统一入口**：`pnpm dev:log` 启动 dev server 并把
stdout/stderr 按次命名落到 `log/current/dev/dev-<时刻>-<pid>.log`（不固定名，
避免残留句柄锁死，见硬规则 4），退出时由 dev.mjs → dev-launcher 收整棵进程树；
`pnpm logs [分区] [-n N] [-f]` 从 `log/current/<分区>` 取最新一份日志的尾部，
分区就是上表的布局（缺省列出各分区）。**排查时不再手敲 `Tee-Object` /
`Get-Content -Tail`** —— 固定操作收成工具（硬规则 27）。

### 4.1 四份常驻服务日志：一次启动一份文件

`log/current/services/` 下的四份日志（`comfyui-runtime` / `drizzle-studio-runtime` /
`ollama-runtime` / `app-runtime`）**一次启动一份文件**：

```text
comfyui-runtime-20261005-093612.log        一次启动一份
comfyui-runtime-20261005-093612-2.log      同一秒内的第二次启动（-2 / -3 …）
comfyui-runtime.log                        迁移前的旧固定名（读侧认，排在最旧）
```

用户原话：「这四份也要改成每个文件只存储单次运行的历史，单次里如果执行多次也
存放多个文件，这样看起来清晰。」

| 决定                                                | 理由                                                                                                                                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 名字 `<来源>-<YYYYMMDD>-<HHmmss>.log`，**不带冒号** | Windows 下 `:` 非法 —— 按时间戳原样写会让 `appendFileSync` 静默失败（用户只看到文件一直没出现）。字典序 = 时间序，`ls` 一眼就是时间线（与 `runs/` 目录名同一条判据）                                                           |
| 同一秒内第二次启动分叉 `-2` / `-3`                  | 「启动 → 秒退 → 再启动」在这四份日志上都很常见（端口被占、依赖缺失、用户连点两下）。覆盖会让第一次的失败现场直接消失，而那次恰恰最该看                                                                                         |
| 每个来源留最近 **20** 份                            | 数据来源从 `runs/` 的保留策略换到了这一条：文件不再随运行包归档（一个运行包里同一个来源可能几十份 —— ComfyUI 被重启多次），跟着 `runs/` 走会让包体量随「服务重启次数」线性膨胀。启动时**异步静默**清（`pruneRuntimeLogFiles`） |
| 旧固定名 `<来源>.log` 读侧照认                      | 用户盘上已经有它。改名迁移把它丢掉比留着一条「更早的日志」糟得多                                                                                                                                                               |
| **会话横幅（`▶` / `■`）整条撤掉**                   | 横幅当初解决的是「一份文件里多次启动的行要能分清边界」。边界现在由**文件名**承担，写它等于往没人读的地方写字（§12.15 第二条）。写侧 `session-banner.server.ts` 与色板 `BANNER_ANSI` 一并删除 —— 它们已零消费方                 |

**唯一实现**：命名与解析在 `src/lib/log/runtime-log-file.ts`（纯函数），
「本次该写哪一份」在 `src/lib/log/runtime-log-pack.server.ts`（`openRuntimeLogWriter`
/ `listRuntimeLogFiles` / `pruneRuntimeLogFiles`）。四个写方
（`comfyui/lifecycle`、`drizzle-studio/lifecycle`、两条 ollama 路由、
`app-runtime-log`）**都经这一层**，不自己拼名字 —— 各自拼必然漂（有人写日期、
有人写时分秒、有人忘掉同秒分叉），而漂开的表现是「日志列表里少了一次启动」。
`tests/log-run-layout.test.ts` 有一条形态判据扫这四个写方。

**`app-runtime` 的「一次运行」= 本进程的生命周期**：它没有「用户点了启动」这个
动作，句柄在首次写入时按时刻定下来即可（与 comfyui 那种「同一个应用进程里
ComfyUI 被反复启动」不同）。

**关停动作写进最近一次启动那一份**：ollama 的停止路由是另一个请求、可能还是另一个
进程，它没有「本次启动」的句柄 —— 新开一份会产出一份只有两行 `[action] 关闭` 的
空文件，而用户要看的「为什么关得掉 / 关不掉」本该和那次启动的输出连在一起。

#### 4.1.1 面板读取：列表 = 文件（**跨包**），正文 = 整份

`GET /api/logs/sessions?source=…` 列出该来源的各份（新→旧，上限 30 份并如实回报
`total`），正文是**选中那一份整份**（超长时取尾部窗口并按行对齐）。
「启动日志」面板的下拉切的就是这些份（侧栏「ComfyUI」/ 设置 → 数据库 / 本地模型）。

**列表跨两处**：

```text
<最新>  comfyui-runtime-20261005-093612.log                         ← current/（本次运行）
        comfyui-runtime-20261005-090000.log                         ← current/（本次第 1 次启动）
        2026-10-04_140000-bbbbbb/comfyui-runtime-20261004-140000.log ← runs/（历史包）
        2026-10-03_100000-aaaaaa/comfyui-runtime-20261003-100000.log
<最旧>
```

| 口径                                             | 判据 / 理由                                                                                                                                                                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **只列本来源的文件**                             | 一个目录里四个来源并存，按名字过滤。不按「目录里有什么」                                                                                                                                                                                    |
| **本次运行恒在最前**（即使某个历史包的时刻更晚） | 这一栏的语义是「**正在写的这一次**」，位置固定比时刻准确更重要 —— 用户按「最上面那一项」找到当下，是这条下拉最高频的用法                                                                                                                    |
| **其后按次运行分组，包名倒序**                   | 不是把两边混成一条扁平的时刻序：那会让「本次运行的第 1 次启动」夹在「上一包的第 3 次」与「上一包的第 2 次」之间。用户是拿这个下拉**定位一次运行**的（runId 是 `grep` 的入口、退出形态是「该不该看」的第一判据），分组语义比全局时刻序更有用 |
| **归档份的 id 带包名**（`<包名>/<文件名>`）      | 两个包里同名文件（同一秒内两次启动的 `-2`、迁移前的旧固定名）不带包名会撞成一个 id                                                                                                                                                          |
| **没有该来源份的包不列**                         | 一台机器上 ComfyUI 可能一直没装（那几次运行根本没有它的份），列进下拉、点开每一项都是空窗口 —— 那不是历史，是噪声                                                                                                                           |
| **上限 30 份 + 如实回报 `total`**                | 同一天可能攒几十份（服务被反复重启），跨包之后只会更多。不说 `total` 的话用户会以为「只启动过这些次」—— 界面上看不出任何异常（硬规则 4）                                                                                                    |
| **旧固定名给「更早的日志」文案**                 | 退回文件名会让 `comfyui-runtime.log` 读起来像是「现在那一份」，而它实际是所有新份之前的全部历史                                                                                                                                             |
| **文案三段：时刻 · 退出形态 · runId**            | 同一次运行里多次启动的份只有**时刻**能区分；崩溃那次的日志形态与正常退出完全不同（末尾是断的），先标出来用户才知道在看什么；runId 是 `grep <runId> log/current log/runs/` 的**唯一入口**（§4.0 第三条使用姿势），界面上不给就说不清是哪一次 |
| **`.zip` 形态的包不列**                          | 保留策略对超 32MB 的包先压再删，读它要解压，而解压的入口在诊断包那一侧。列进来只会让下拉出现一堆点开就报错的项 —— 因此**明确不列**                                                                                                          |

**这一层只有一处判据：文件是谁。** 上一版按**应用运行包**列表、正文用
「当前包 − 前一包」的长度减法去切（依赖「包 N ⊇ 包 N-1」这条来自归档复制语义的
性质）。改成一次启动一份文件之后，「文件是谁」不依赖任何假设 —— 跨包这一层
**复用的正是这条**，一条减法都没加回来。

**端点接线**（—— 只落了这一层的纯判据与 IO，**端点当时还在只列
`current/`**，于是「归档了但界面看不到」正是用户随后报的那一条）：判据在
`lib/log/log-run-packs.ts`（分组 / 顺序 / 文案 / id 形态）、IO 在
`lib/log/log-run-packs.server.ts`（列 `runs/`、读 `run.json`），端点是
`src/app/api/logs/sessions/route.ts` —— 它只做四件事：判来源白名单、取两处路径、
定位选中那一份、读正文（尾部窗口）。**归档份要按包名进包找**（`<包名>/<文件名>`
→ `runs/<包名>/services/<文件名>`），裸文件名找不到它 —— 那是另一个目录里的同名文件。

**路径不在端点里拼**：`current/` 那边取 `log-paths` 的 `SERVICES_LOG_DIR` 与
`listRuntimeLogFiles()`；`runs/` 那边取 `scripts/launcher-core/run.mjs` 的
`runsDir()`（归档写方的唯一定义），包内相对目录与 `run.json` 名字分别取
`log.mjs` 的 `LOG_DIRS.services` 与 `run.mjs` 的 `LOG_LAYOUT.runJson`。读方自己
拼一遍，两边一旦漂开表现是「归档了但界面看不到」——而两边各自都「看起来是对的」
（§12.14）。

**顺序判据收在一处**（`runtime-log-file.ts` 的 `compareRuntimeLogFiles`）：
`current/` 下的份与包里的份**必须**同序，两边各写一遍必然漂。它顺带管住一条真错序：
同一秒的第二份叫 `…-093612-2.log`，而 `.`（46）比 `-`（45）大一位，**按名字比会把
它排到第一份前面** ——「启动 → 秒退 → 再启动」在本仓库很常见，那两份的顺序正好被
读反（用户看到的「第一次的失败现场」实际是第二次的）。

#### 4.1.2 应用日志面板的会话起点：集合空了，机制保留

「应用日志」面板（`/api/logs/current` 那一路）此前靠「行时刻 ≥ 会话起点」把
`app-runtime` 的历史行挡在面板外。一次启动一份文件之后：

- `app-runtime` 的文件天生只含本次运行；
- `app`（`nextjs-panel-<pid>-<ts>.log` 转录）一直是每进程一份；
- 本次进程还没落盘时读到上一个进程文件的情形，由 `bootId` 的**重启判据**
  （`/api/logs/current` 的 `mismatch`）处理，比行时刻更准。

因此 `isSessionScopedOrigin` 的集合为空，`sessionStart` 对本族恒为 `null`。
**机制本身保留**（`dropStaleEntries` / `setSessionStart` / 契约字段）：它是「某个
来源将来变成跨运行累积」时的唯一出口，删掉它会诱使下一个人在面板里再写一遍时间线
比较。集合为空时函数恒真、零开销，回归用例锁的是**口径**（null/0/undefined 的边界、
不重排、幂等），而不是「哪个来源现在需要裁」。

覆盖重建的来源（`launcher` / `dev`）与壳侧两路（`shell` / `shell-launch`）**从来就不
参与裁剪**：会话起点取自 `dev-launcher.log` 的 mtime，而壳与启动脚本写在它被创建
**之前**的行（python / exe / cwd / 探测 Node）同样属于本次运行 —— 整条时间线一刀切
会把这些行当成历史丢掉，用户读到的就是「启动和启动器日志丢失」（复审）。

**行形态仍是契约**（六审）：面板把 `dev` / `launcher` 的行按
`[时刻] [级别] 正文` 解析，**解析不出来时整行会以原文落板**（级别标记变成正文，
用户读到的就是「启动 / 启动器两项还是没有日志内容」）。两个来源的行形态因此各自
写死如下，改 `dev-launcher.mjs` 的 `log()` 时必须同步 `LOG_LINE_RE` / `LAUNCHER_LOG_RE`：

| 来源       | 产出者                              | 行样例                                               | 解析方                                           |
| ---------- | ----------------------------------- | ---------------------------------------------------- | ------------------------------------------------ |
| `dev`      | `Write-Log`（级别 `PadRight(5)`）   | `[10:22:24] [INFO ] 预检通过`                        | `LOG_LINE_RE`（级别标记容错、行首允许缩进）      |
| `dev`      | 同一函数写出的缩进续行              | `  [10:22:27] [ERROR] 找不到预编译 Tauri 壳`         | 同上                                             |
| `dev`      | Transcript + ANSI（颜色码可能残缺） | `[10:22:30] [[OK] 服务器已就绪`                      | 同上（剥 SGR 后可能多一个 `[`）                  |
| `launcher` | 启动脚本 / 壳写下的裸文本           | `[2026-09-13 10:22:24.723] === launcher started ===` | `LAUNCHER_LOG_RE`（时刻即写入时刻，级别恒 info） |

**读取窗口**（`GET /api/logs/current` 的尾部窗口）：追加写文件积累数月后可能是
几十 MB，首帧只回尾部一段。窗口 1MB（约 7000~12000 行）且**按行对齐** —— 起点被
截断时跳过第一个半行。窗口太窄会让面板「越读越旧、时间线从中间开始」，这条踩过一
次，回归用例见 `src/app/api/logs/current/route.test.ts`。
合并后的时间线口径（按时刻排序、跨来源去重）见规范 07 §7.17。

### 4.2 ComfyUI 原始回执通道（trace）与「未找到生成结果」的定位路径

生成失败时用户此前只能看到一句收口结论（典型是「✗ 生成失败：未找到生成结果」），
而**ComfyUI 到底回了什么**没有任何落盘：comfy-cli 的 stdout/stderr 只在面板显示
前 20/60 行且会过滤 Python 警告、`/history` 与 `/queue` 的原始 JSON 只存在于内存、
WS 帧解析不了就静默 return。没有现场就无法区分下面四种完全不同的成因：

| 现场                                 | 可能成因                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------ |
| ComfyUI 全程没回 `prompt_id`         | 工作流在 comfy-cli 的 UI→API 转换阶段就失败 / CLI 的 `queued` 事件没走到 |
| `/history/{prompt_id}` 是空的 `{}`   | ComfyUI 重启过、prompt 被丢弃，或 12 轮（约 3s）轮询窗口不够             |
| `/history` 有条目但 `outputs` 为空   | 工作流跑完但输出节点没产出（`SaveImage` 未执行 / 被 bypass）             |
| `/history` 有 outputs 但收集不到产物 | 输出结构是未知键（未被 `collectOutputs` 识别）                           |

`src/lib/comfyui/trace.ts` 提供 `trace(channel, taskId, message, meta?)`，把上述
原始回执按行追加写 `log/current/comfyui/comfyui-trace.log`（路径常量在 `log-paths.ts`，
禁止手拼）。接入点（全部是**追加**观测，不改判定逻辑）：

- `executor-cli.ts`：启动命令行与参数、stdout 原始 chunk 与每个解析后事件、
  非 JSON 行、`error` 事件、stderr 原始 chunk、未收到 envelope 退出时的完整
  errBuf + 未消费 stdout、进程启动失败；
- `executor-ws.ts`：每一条有归属任务的 WS 帧原文、无归属任务的帧、
  非法 JSON 帧、WS 报错信号；`fetchHistoryEntry` 在**命中 / 条目为空 / 12 轮
  全失败**三种终局都落原文，并在失败时额外探测 `/queue`；
- `executor-finalize.ts`：收口结论（含 promptId 与成因描述）、`execution_error`
  的完整 `status.messages`、以及「有 outputs 但没识别出产物」的 outputs 原文。

面板侧（规范 07 §7.14：大块/周期性输出先聚合再上屏）只给摘要，例如：

```
✓ history 就绪（2 节点输出）
ComfyUI history 摘要：status=success completed=true 输出节点=2
输出节点明细：
  · 节点 9 → images
  · 节点 12 → text
```

排查顺序（「未找到生成结果」）：`log/current/comfyui/comfyui-trace.log` 里按 taskId 过滤
→ 先看有没有 `cli [...] stdout 事件 {"type":"queued"...}`（没有 = CLI 阶段就失败）
→ 再看 `history [...] history 拉取失败` 的 `lastRaw` / `lastError`（有没有条目、
ComfyUI 是否可达）→ 最后看同一行的 `/queue 快照`（`running`/`pending` 里还有没有
这个 prompt：有 = 其实还在跑，12 轮窗口太短；没有 = ComfyUI 侧已无此任务）。

判据：**新增一条「会失败但没人看得见原始回执」的路径时，必须在 trace 里补一行**，
否则又回到「结论清晰、现场为零」。

**端口不靠「逐个试」反推，靠进程事实**：`resolveComfyBase()` 的
解析顺序是「先问进程、再谈探测」——

1. 配了 `comfyuiPath` → 按路径查实例进程（`instance-port.ts`：`main.py` →
   解释器候选 → setup 登记的启动器 → 环境反查），**一次进程表查询 + 一次端口
   查询**同时得到「在不在跑」与「在哪个端口」，命中即直连。`resolveComfyBase`
   只负责把结论翻成地址，「实例在不在」归 `status.ts` 的进程级快照；
   `instance-port.ts` 与它同判据口径、但不做「任意解释器进程」那一级兜底
   （连错实例比连不上更糟）。
2. 拿不到进程事实（没配路径 / 查询失败 / 没命中）→ 才退回端口探测：配置端口 →
   就近偏移（ComfyUI 端口被占时会自增）→ 窗口端口，取第一个应答的。

**判据：任何「实例在哪个端口」的问题都必须先问进程，再考虑探测**——探测只能覆盖
「配置地址 + 就近偏移 + 窗口地址」这一批，实例落在别处就会整轮空扫，日志里只剩一
句「连不上」。回归测试见 `src/lib/comfyui/instance-port.test.ts` 与
`src/lib/comfyui/client.test.ts`「先问进程事实」一组。

**端口探测落空的汇总行（不走 trace 通道）**：探测路径在「配置地址 + 就近偏移 +
窗口端口」全都没人应答时写一条 **warn**（进应用日志面板），文案里逐个列出问过的
地址，并按地址清单静默 60s 只保留第一条——这条链路回答的只是「这一批地址里哪个
能连」，**不是**「ComfyUI 没在运行」（运行判据见 `comfyui/status.ts` 的进程级
快照）。排查时先看状态行结论，再用这条汇总行判断「是不是实例落在别的端口」，
两者不要互相当证据。

### 4.3 「陈旧实例」：运行图落后于源码时的可观测性

**这一类故障不属于「谁写错了」，而是「运行中的模块图停在改动之前」。**
桌面壳 / dev server 长开时，`src/` 的前端源码由 HMR 自动生效——但**已经挂载的
组件不会因此重建**。store 实例在挂载时创建一次，它身上的「动作集合」是那一刻
从模块取到的函数；而动作本身是模块成员，会随热更新整体替换。于是出现稳定窗口：

```
拉了新提交（或改了 store 源码）+ 窗口一直开着、页面没重载
  → 旧实例的动作集合里没有新声明的动作
  → 直接调用抛 `xxx is not a function`
  → 被 <WorkflowCanvasEditor> 的 ErrorBoundary 接住 → 编辑器整块降级成错误页（白屏）
```

历史形态：报的 `ioApi.getState().purgeMachineNames is not a function`
（`purgeMachineNames` 是后加进 store 的动作，报错窗口里运行图正好停在它之前）。

**三层处理，缺一层都不算修完：**

| 层                           | 做什么                                                                                                                | 实现                                                                                                            |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 不让它白屏                   | 动作不在当前实例上时**跳过本次调用**并按 L1 功能降级（规范 10 §10.1），只打一条可诊断告警                             | `WorkflowStores.callStoreAction`                                                                                |
| 判定「页面是否还跑着旧代码」 | 构建标识 = 进程启动标识 + 被观测源码模块的 mtime 指纹；加载时与当前不一致、或加载后发生变化，都算「跑过一段代码更新」 | `GET /api/dev/build-id`、`src/lib/shell/code-update-since-load.ts`                                              |
| 告诉用户怎么办               | 真的观测到陈旧实例时，应用内通知把「重载一次即恢复」讲清楚（toast + 消息中心留底）                                    | `src/lib/shell/stale-store-instance.ts`、`src/lib/shell/stale-store-notify.ts`、`src/components/code-update/**` |

**为什么判据用 mtime + 进程标识，而不是 Git 提交号**：本项目最常见的用法是
「桌面壳长开、边改边看」，改动往往**还没提交**——提交号根本不会变，等于没有
信号。也正因为如此，这件事**不能**塞进 `/api/update-check`：那条通道回答的是
「哪些改动需要重启才生效」，并明确把 `src/` 排除在外（HMR 会处理）；而这里要
回答的是「HMR 生效了，但已挂载的旧实例没跟上」。两件事、两套判据。

**判据的两条组成部分**（都由 `/api/dev/build-id` 给出，缺一不可）：

- **进程启动标识**（`src/lib/shell/dev-server-id.ts` 的 bootId）：变了 = 应用服务重启
  过，页面手里的还是旧进程送来的代码；
- **被观测源码模块的 mtime 指纹**：变了 = 本机源码改过，页面还没重载到改动后
  的模块。新增「会被旧实例调用到的模块」时，把它加进 `WATCHED_MODULES`。

**「通知」这条线为什么必须与降级同时存在**：只降级不告知，用户看到的是某个
增强动作**悄无声息地失效**——比白屏更难排查。而「为什么跳过、该怎么办」在运行时
是可知的（正是「跑过一段代码更新」这个事实），所以它不该等用户来问。

**跨层送达的约定**（唯一一处，别照抄）：触发点在**最底层的 store 调用处**
（`callStoreAction`），提示要出在**应用级通道**上（toast + 消息中心）。两者之间
不能直接连线（底层模块不得反向依赖 React 组件目录），因此用模块级注册 + 订阅在
`src/lib/shell/stale-store-notify.ts` 收口；去重（同一次会话只提示一次）也在那一层，
而不是指望每个调用点自己记得「只报一次」。若将来出现第二种同类事件，应改为
zustand 队列，而不是再加一个模块级单例。

**新增 store 动作时的两条硬约定：**

1. 新动作**必须**经 `callStoreAction` 调用（或在调用点自行判存在性）——
   直接 `getState().newAction(...)` 就是把白屏重新放回去；
2. 「陈旧实例」的下游表现（跳过调用）要有可见出口，别让它静默——降级路径
   同样是失败路径，规范 07 §7.12 与规范 10 §10.3.1 的「失败必须有出口」
   对它一样成立。

回归测试：`src/lib/shell/stale-store-instance.test.ts`（判据与文案）、
`src/lib/shell/code-update-since-load.test.ts`（构建标识的边界）、
`src/lib/shell/stale-store-notify.test.ts`（送达与去重）、
`src/app/api/dev/build-id/route.test.ts`（构建标识稳定性与敏感度）、
`src/components/code-update/**`（观测器接线 + 用户可见结果）、
`src/components/studio/workflow-editor/workflow-stores.test.ts`（降级 → 通知的接线）。

### 4.4 命令行回显（`>>> `）：脚本执行了什么，一眼可查

脚本只打印步骤名（「1/4 执行 pnpm build」/「步骤 1/2：pnpm install」）时，**真正被执行的
命令行**只在失败分支里出现 —— 顺利时看不到、出问题时才补一句。而 Windows 上 `pnpm`
到底被解析成哪一种形态（无扩展名 shim / `.ps1` / `.cmd`，判据见 §2.1.1）只能从命令行
看出来，不回显就只能靠猜（的四轮现场都是这么收敛的）。

**约定：每条会执行外部命令的出口，执行前先回显一行 `>>> <命令行>`。**

- Node（`.mjs`/`.cjs`）
  - 回显出口：`scripts/launcher-core/command-echo.mjs` 的 `echoCommandLine()` —— **唯一出口**；`shell.mjs`（`spawnInGroup` / `runSync` / `runPnpmSync`）、`procs.mjs`（`runCapture` 探测）、`corepack.mjs`（工具链探测与重建）在出口处调用；其余入口里直连 spawn 的地方（`dev.mjs` / `start.mjs` / `build-desktop.mjs` / `db-schema-state.mjs` /
    `quality-gate.mjs` / `dev-launcher.mjs`）显式调用同一个出口
  - 覆盖面：起服务 / 装依赖 / 跑门禁 / 构建 / 端口与进程探测 / 工具链探测

- Windows 入口（`.ps1`）
  - 回显出口：同一 `>>> ` 前缀**手工回显**（`.ps1` 无法 import 上面的模块）：`dev-launcher.ps1`、`entry-common.ps1`、`sync-lint.ps1`、`generate-docs.ps1`、`prepare-local-run.ps1`；`quality-gate.ps1` / `run-tests.ps1` 原本就有
  - 覆盖面：双击入口转交、`.ps1` 侧直接跑的 pnpm 子命令

三条口径：

1. **回显的是形态判据选出来的那条命令行**（宿主 + `-File <shim>` 一起带上），不是源码里
   写的字面量 —— 后者在 Windows 上常常不是真正被执行的那条；
2. **只回显动作命令**：起服务 / 装依赖 / 跑门禁 / 构建 / 探测（端口·进程·工具链）都算；
   模块内部为取证而发的查询（读 HEAD、比对基线的 `git rev-parse`）不回显 —— 它们是被动
   查询、次数多且没有操作意义，回显只会把真正的动作淹掉；
3. `COMFYAPP_ECHO_COMMANDS=0` 整体静默（需要机器解析 stdout 的场景）。

回显行写在**当前终端**（双击/编排链路同时进 `log/current/launcher/dev-launcher.log`），
`grep '>>>'` 即可拿到一次运行执行过的全部命令行。

回归护栏：`tests/command-echo.test.ts`（格式化规则、开关、以及「执行出口真的接了回显」）——
把任一出入口里的 `echoCommandLine(` 删掉即失败；反向验证锚点是 `shell.mjs` 的三个出口
（`spawnInGroup` / `runSync` / `runPnpmSync`）逐个核对。

### 4.5 应用服务这一格：面板要能看到服务，日志要能回答「为什么断了」

「启动本地服务」那一屏与底部状态栏那一格回答的是同一个问题的两半：**服务现在到哪一步
了**、**它为什么没了**。这两半各自踩过一次「只答一半」的坑，判据收在这里。

#### 4.5.1 启动页面板必须包含**服务自己**的输出（不只是编排器的）

编排器把 dev server 的 stdout/stderr **直接重定向成文件描述符**
（`spawnInGroup` 给 fd，没有 pipe、没有 tee），所以它既不进编排器 stdout，也就不在
`shell-launch.log` 的 `[orchestrator] …` 那一路里。手验反馈的原话是「启动日志里看不到
服务在干什么」——`▲ Next.js` 横幅、编译与路由日志、首次编译的报错全在那两份文件里，
而面板只拼编排器的四段（`get_launch_log`）。

| 环节                 | 判据                                                                                                                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 读哪些               | `log/current/nextjs/` 下**前缀匹配 + mtime 最新**的 `nextjs-stdout-*` 与 `nextjs-stderr-*` 两份，限长限行后各成一段                                                                                                    |
| 为什么按 mtime       | 戳的历史形态（下划线）与现行形态（连字符）字典序与时间序**相反**，按名字取「最新」会拿到上一次运行的那份。限定在 `log/current/nextjs/` 之内也是前提：`current/` 每次运行结束整目录归档清空（§4.0），里面都属于本次运行 |
| 路径的唯一出处       | Rust 侧 `shell_launch::nextjs_log_dir()` / `latest_prefixed_log()`；**不在别处拼 `log/nextjs` 字面量**（§4 路径来源那条）                                                                                              |
| 回归判据             | Rust 侧 `launch_paths_match_node_side`（路径同形）+ `latest_prefixed_log_prefers_mtime_over_name_order`（回归）                                                                                                        |
| 编排期读它的既有出口 | 就绪超时与路由表异常的诊断尾（`readDiagnosticsTail`，`panelDir` 即 `log/nextjs`）——那条是**失败之后**才读的，本节是**启动中就在滚**                                                                                    |

> 与应用内「日志面板 → 应用服务」那一路不是同一份东西：那一路读的是
> `nextjs-panel-<boot>.log`（Next **服务端进程内**的 stdout/stderr 转录，
> `src/lib/log/capture-streams.server.ts`），进程起来之后才有内容；而 CLI 横幅与
> 编译日志属于 Next 的**启动进程**，只有 `nextjs-stdout-*` 里有。

#### 4.5.1.1 启动页紧凑档也要看到「服务端在做什么」

日志面板（`get_launch_log`）要**展开**才看得到服务输出，而「等待服务就绪」是启动里
最长的一段——紧凑档画面上只剩进度条与「进行中」。启动页因此常驻轮询壳命令
`get_server_activity`：取**本次运行**最新一份 Next stdout/stderr 日志尾（与
`get_launch_log` 的「服务输出」两段同一套 mtime 判据，`latest_prefixed_log`），
从后往前挑**最近一条有信息量的行**摆到进度文案下面——`▲ Next.js` 横幅、
`✓ Ready in …`、`[comfyui-lifecycle] ComfyUI 正在启动中，等待就绪…`、编译与报错行。

两类**高频重复行**是噪声，判据（`shell_launch::is_server_noise_line`）把它们滤掉，
答案轮不到它们：健康探活的访问日志（`GET /api/health …`，编排器每秒一拍）与
ComfyUI 拉起期的逐拍轮询（`[comfyui] Configured instance … starting, port not
bound yet`，约 1.5s 一条）。挑不出（全是噪声 / 服务还没输出 / 项目根推不出）回
**空串**，启动页把这一行收起——不摆一句空话；壳过旧（命令未注册）该行整体退场，
不逐轮重试。命令只读一份 8KB 日志尾，启动页按 1s 一拍轮询（状态轮询仍是 250ms）。

窗口紧凑档高度随这一行 **264 → 288**：`SPLASH_WINDOW_SIZE`（lib.rs）、
`tauri.conf.json` 的 splash `height`、启动页的 `COMPACT_SIZE` 兜底值三处同批，
由壳内用例 `splash_config_size_matches_the_shell_constant` 钉住两两同值。

#### 4.5.2 「断开」要抗抖动：连续失败到门槛才算数

探活打的是应用服务自己的 HTTP（`/api/dev/server-id`）。它在**冷编译、按需编译某条
路由、Turbopack 抢锁**时都可能超过探活超时——那一拍没应答，服务却好好地在跑。判据
原先是「单拍失败即断开」，于是界面在服务好好的情况下翻成「应用服务已断开」，消息中心
写下「已断开 + 已恢复」两条（手验现场：断开 15:00:28、恢复 15:00:31，持续 2 秒）。

- 单拍超时
  - 判据：`PROBE_TIMEOUT_MS = 5000`（`use-dev-server-liveness`）——进程**真死**是 TCP 立即拒连（ECONNREFUSED），探测瞬间失败、不走这条超时；会走满超时的只有「进程活着但一时答不上」的重载窗口（ComfyUI 同进程启动 / 冷编译 / Turbopack 抢锁）。此前取 2.5s，连续两拍超时（≈4.5s）就把好好的服务翻成「已断开」（现场：ComfyUI 启动的 70s 窗口内「莫名」断开）

- 门槛
  - 判据：`OFFLINE_CONFIRM_FAILURES = 2`（`use-dev-server-liveness`）——真死（立即拒连）两拍 ≈ 2~4 秒判出；纯超时（活着、无应答）配合 5s 单拍超时要连续约 7 秒。真实断开晚几秒出现可接受，抖动一次就写两条消息不可接受

- 落点
  - 判据：过滤在**取事实那一层**（`reachable`），判据层（`deriveDevServerStatus`）只收这个事实。恢复侧不需要门槛：抖动期间离线边沿根本没成立

- 回归判据
  - 判据：`use-dev-server-liveness.test.ts`「单拍抖动不算断开」一组（含归零）与「单拍探活超时」一组（钉 `PROBE_TIMEOUT_MS`）

#### 4.5.2.1 双信号：「断开」的判定以进程外事实为准

抗抖动只滤掉了**单拍**抖动；连续约 7 秒的无应答仍会翻「已断开」，而那一刻进程可能
还活着（同步重活把单事件循环停走十几秒的现场实测存在，见）。根因是结构性的：
**「还能不能应答」只能问服务本身，这条信号永远带着被测进程的忙闲**。所以离线判定
补了第二个信号——**进程外**的「进程还在吗」：

- 进程外信号
  - 判据：壳命令 `get_app_service_liveness`，**两档按序作答**，三态语义一致（`None` = 不知道，不是错误）。**第一档**（prebuilt）：读编排器落下的 `run/launcher-session.json`（`launcher_pid` + `child_pids`），逐个查 PID 存活（`shell_launch::read_app_service_liveness`）。**第二档**（standalone 分发形态）：没有编排器与会话文件，壳用它**直接持有**的内嵌 server `CommandChild`
    句柄直答（`shell_launch::liveness_from_sidecar`）——句柄在 → 查 PID 存活；壳在事件通道里亲眼看到 `Terminated` → 直接判死（句柄在壳的整个生命周期里指向同一 PID，判死从此不受 PID 复用影响；句柄仍留在槽位里，退出时 `kill_sidecar` 还要靠它回收作业内残留）。两档都答不上（手工 `pnpm dev` / 浏览器 / 旧壳）→ `None`。**不经过被测进程的任何线程**，不受它忙闲影响

- 前端判据
  - 判据：探活失败的每一拍问一次壳（`readAppServiceProcessAlive`，2.5s 超时防壳自身卡死）。`deriveDevServerStatus` 收 `processAlive`：不可达 + 进程在 → **`unresponsive` 软状态**（琥珀色「应用服务无响应」，不写消息中心的断开消息）；不可达 + 进程没了 / 没有信号（`null`，浏览器 / 旧壳）→ `offline`（原行为，**不编一个答案出来**）

- 边沿
  - 判据：进 / 出 `unresponsive` 消息中心**都静默**（状态栏自己显示；每次重载窗口写一条「无响应/恢复」是噪声）；`unresponsive → offline`（停走期间进程真没了）仍记断开

- 语义
  - 判据：「已断开」从「一时答不上」收紧为「**进程没了**」；CPU 阻塞最多产生一个软提示，翻不了红。standalone 形态（的原始现场就是桌包）同样吃这一语义：第二档判据只回答「进程在不在」，判不了假死，与第一档一致

- 回归判据
  - 判据：`dev-server-status.test.ts`（unresponsive / processAlive=false / null 退回 / stale 优先）、`use-dev-server-liveness.test.ts`「双信号」一组、`app-service-message.test.ts`「unresponsive 的边沿」一组、壳侧 `shell_launch` 的会话解析与三态归并用例（含 `liveness_from_sidecar`：句柄不在 → None、句柄在 → PID 探测、`Terminated` 已见 → 判死压过探测）

#### 4.5.3 结束记录要**两个写点**，读不到时也不许编成因

「应用服务为什么断了」只能由**活下来的那一方**在它死的那一刻写下
（`run/app-service-exit.json`，字段口径见 `scripts/app-service-exit.mjs` 与
`src/lib/shell/app-service-exit.ts`，由 `tests/app-service-exit-contract.test.ts` 钉住）。

| 写点                         | 覆盖哪一档                                 | 判据                                        |
| ---------------------------- | ------------------------------------------ | ------------------------------------------- |
| 启动期（就绪等待循环内）     | 起不来 / 起来就退                          | `concludeDownstreamExit`                    |
| **运行期**（服务已就绪之后） | 用户在界面上真正会看到的「应用服务已断开」 | `runtimeExitRecord`（纯函数）+ 常驻段调用它 |
| 壳（standalone 内嵌 server） | 壳活着、内嵌 server 没了                   | `shell_launch::write_sidecar_exit_record`   |

**只有 dev 先退出才写运行期那条**：`shell` 先走是用户关窗 / 壳被收走，服务是**被带走**
而不是自己崩的——补一条只会把设计内行为说成故障（`abandoned` / `shell-*` 那几档正是为了
这个才存在）。编排器自己收到 SIGINT/SIGTERM 同理，那是有序收尾。

**读不到记录时不得断言成因**：读不到有三条互斥成因（文件从未写过 / 写侧只覆盖启动期 /
记录与当前 runId 相同被判掉），从「读不到」这一个事实里分辨不出是哪一条。把其中一条
（此前写死的是「纯手工 `pnpm dev` 起的服务」）当成事实，对走启动编排的正式入口（双击
exe）就是错的，而那次现场里服务根本没退出过。文案只说**这一次是什么形态**：冷启动
（本次运行还没有服务结束过）还是恢复（断开期间没有旁证人写下结束事实），再给通用出路
——这正是规范 10 §10.3.1「降级不得静默 / 不靠猜」在应用服务这一格上的落法。

#### 4.5.4 消息中心按「每一次启动」分组（runId 是分组键）

手验反馈：消息中心里**多次启动的记录混成一列平铺**，用户分不清哪几条属于同一次启动
——而这个面板记的恰恰是故障，分不清批次等于分不清故障次数（18:41 那次与 18:14 那次
之间没有任何分隔）。

| 环节     | 判据                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------- |
| 分组键   | launcher 的 **runId**（6 位十六进制，一次启动一个值），不是 bootId、不是时间邻近                                |
| 归组规则 | **连续**相同 runId 归一组（store 已按时间倒序，同一次启动的消息天然相邻）                                       |
| 不并组   | 写不出 runId 的消息单独成组标「未标记启动」，不并进相邻组——并进去等于断言「它属于那一次启动」，而这是不知道的事 |
| 呈现     | 每一组都有组头（**含第一组**，它同时是图例）：本次 / 上一次 / 更早 / 未标记 + 组内最新时刻 + 条数 + runId       |
| 高亮     | `runId` 命中的那一组标「本次启动」（主色 + 实心点），其余退弱色                                                 |

**为什么不是 bootId**：整页刷新不换 dev server 进程，却会让 bootId 的对比基准失效；
拿它分组会把「用户按了一次 Ctrl+R」也记成一次启动。**为什么不是时间邻近**：同一次启动里
可能隔很久才出第二条消息（断开后用户半天才重启），而相邻两次启动可能只差几秒（起来就崩）。

判据是纯函数 `~/lib/shell/message-run-groups`（`groupMessagesByRun`，**lib 不得 import
components** 的分层约束下它对消息只要求 `id` / `runId` / `time` 三个字段），视图
`MessageCenterPanel` 只把它摊平成交错的「组头 + 消息行」。

**runId 的来源与时序**：`GET /api/dev/server-id` 在**同一次应答**里回 `bootId` 与
`runId`（两者都只在服务应答时才拿得到，分成两次请求就会在「服务刚恢复」那一刻还拿着旧
值，把恢复那条消息盖到上一组）。读它的地方只有 `getServerRunId()`（`~/lib/shell/dev-server-id`），
两个端点都经它，不各读一次 `process.env`。

**盖戳的时序**：断开那条盖**旧**一次启动（服务已死、端点问不到，用探活链路留住的
那个 runId——`use-dev-server-liveness` 只在探测成功时更新它）；恢复那条盖**新**一次启动。
`push` 的 runId **没给**时用 store 的 `currentRunId` 补上，于是代码更新 / 版本更新这些
生产方不必各自接一次探活；显式给的 `null`（「明确不知道」）必须留 null，不许被补成当前
启动。

**持久化**：runId 随消息落盘（面板记的故障观察窗口覆盖一次整页刷新，戳没了就等于每次
刷新退回「混在一起」）。`runId` 是**追加的可选字段**，老数据没有它时按 null 处理、**不换
存储键**——换键等于让用户丢掉全部历史消息，而那是这个面板唯一的留底。
`currentRunId` 是运行时事实、**不落盘**（刷新后由探活链路重新学到）。

#### 4.5.5 结束原因的**两条读取通道**：按「此刻谁还活着」选

手验反馈：断开那条消息写着「原因由启动编排在进程结束那一刻写入
`run/app-service-exit.json`，只能在服务恢复后读回——恢复时会作为『应用服务已恢复』记进本
中心」，而紧随其后的恢复那条却说「这次断开没有留下结束记录」。用户手里明明有原因（文件就在
那儿），界面上却一个字都没有。

**根因不是「记录没写」，而是读它用的通道选错了。** `GET /api/dev/last-exit` 由**应用服务
自己**应答，而它正是「断开」这件事里没了的那一方——服务不在，端点必然不通。于是原先只有一条
读法：等它恢复应答之后再问。可记录早就在断开那一刻落在盘上了（`run/app-service-exit.json`
的写入排在回收整棵进程树之前），读不到它纯粹是因为走了那条会一起没掉的通道。

| 时机                       | 通道                                                                     | 判据                                                                                       |
| -------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| **断开那一刻**（服务没了） | 壳的 IPC：`get_app_service_exit` → `shell_launch::read_app_service_exit` | 壳进程活得好好的（用户看到的就是「窗口还在、页面连不上」），读同一个文件不经过任何应用服务 |
| 服务恢复应答之后           | `GET /api/dev/last-exit`（HTTP）                                         | 服务能应答，两条通道都在；用它读「上一次为什么结束」                                       |

**两条通道的「算不算这一次」判据是反的**（这是本节的要点，写混就会把旧结论说成这一次的原因）：

| 场景       | 判据入口                                           | 语义                                                                                                              |
| ---------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 恢复后读回 | `isPreviousRunExit(record, 当前 runId)`            | 记录说的**不是**当前这份进程才显示；两边 runId 相同 ⇒ 不显示                                                      |
| 断开时读回 | `isCurrentDisconnectExit(record, 当前 runId, now)` | 记录说的**正是**刚刚没了的这一份才显示；任一方 runId 缺失时退回**新鲜度**窗口（`RECENT_EXIT_WINDOW_MS`，10 分钟） |

为什么要新鲜度那一档：这份文件是**单槽**的（每次结束覆盖写），「盘上有一份记录」既可能是刚
写的、也可能是几天前留下的。只判「文件存在」会把旧结论当成这一次的原因——归因猜错比不归因更坏
（同 §4.5.3 的取向）。非壳环境（浏览器 / dev server）没有这条存活通道，界面维持原样，
**不编一个「未知原因」出来**。

**回归**：`src/lib/shell/app-service-exit.test.ts`（`isCurrentDisconnectExit` 逐分支 +
`parseAppServiceExitRaw` 坏字面）、`use-app-service-message-log.test.ts`（壳内断开当场带原因 /
盘上是更早那一次则不带）、`shell_launch` 的单测（`read_app_service_exit_returns_raw_text_and_none_when_absent`，
由 `shell-gate` 在改了壳输入时经 `cargo test` 执行）。

#### 4.5.6 运行期内嵌服务崩溃：带退避重拉 + 终端态可见出口

**场景**：standalone 分发形态里，壳直接拉起内嵌 sidecar（`node scripts/standalone-runtime.mjs` → `server.js`）。它在运行期崩溃时，原先只有「`CommandEvent::Terminated` 置位 `SIDECAR_TERMINATED`、落盘 `run/app-service-exit.json`」，没有「怎么办」——窗口还在、页面全连不上，且永远不会恢复。现在分两段：

- 启动期（不变）
  - 判据 / 动作：`spawn_sidecar` 的 `SIDECAR_PORT_ATTEMPTS`（3 次换端口）只覆盖「拉起后 grace 窗口内就退」的端口抢占重试；它**不**与运行期重拉并行：启动成功（挺过 grace）后才 `arm_sidecar_supervisor`，监督线程挂上之前 `SIDECAR_EXIT_TX` 为空，启动期的退出不会进运行期通道。三连早退也改成 `mark_launch_failed`（启动页可见失败态，指向结束记录与 shell 日志），不再只写一行日志。

- 运行期崩溃（新）
  - 判据 / 动作：第一次启动成功后挂上监督线程（`supervise_sidecar`）。`Terminated` 在落盘的同时把 `(代次, 退出码)` 发到 `SIDECAR_EXIT_TX`；监督线程只认当前代次，旧代次迟到的通知不会误伤刚起来的新实例。

- 重拉编排
  - 判据 / 动作：退避与上限收在纯函数 `sidecar_restart_step`：最多 4 次，退避 1 / 2 / 4 / 8 秒（封顶 8 秒）。每次先 `release_dead_sidecar`（终止旧 job、经既有统一回收通道 `reap_process_tree` → `reap-process.mjs` 补刀、清掉槽位里的死句柄），再 `pick_free_port()` 换一个新端口并经**既有**单次拉起入口 `spawn_sidecar_attempt` 拉起 —— 不复用旧端口，因为 leader 崩溃后其 next-server /
    执行宿主可能仍占着旧端口（旧 job 被终止后也会释放）。健康存活满 `SIDECAR_RESTART_STABLE_MS`（60 秒）才清零失败计数，避免「起来就崩」的无限重拉。拉起成功为止后更新 `AppState.app_url`，已显示的窗口走 `spawn_renavigate`、尚在启动页时走 `navigate_when_ready`，把主窗带到新地址（崩溃时在飞的页面状态随重载丢失，不做任务接管）。

- 重试耗尽（终端态 + 出口）
  - 判据 / 动作：`report_sidecar_restart_exhausted`：① 把 `reason` 写进 `run/app-service-exit.json`（含退出码、尝试次数、累计退避，点名 `run/app-service-exit.json` 与 `log/current/shell/shell.log`）；② `mark_launch_failed` 写启动页失败态（启动页仍在时可见）；③ 向主窗发 `shell:sidecar-restart-exhausted`（`attempts` / `lastExitCode` /
    `totalBackoffMs` / `reason` / `exitRecord` / `shellLog`），前端 `app-service-exit` 的 `describeSidecarRestartExhausted` 写进消息中心「应用服务已断开（自动重启失败）」，状态栏同时经 `get_app_service_liveness` 答死翻「应用服务已断开」。日志每拍带 `[ComfyAPP] sidecar 自动重启第 N/4 次`、等待毫秒与最终原因读数。

- 退出不误重拉
  - 判据 / 动作：`kill_sidecar`（壳退出 `RunEvent::Exit` 时调用）先置位 `SIDECAR_SHUTTING_DOWN`：关窗引发的正常 `Terminated` 不会触发重启；退避等待每 50ms 看该标记，关窗不必等满一个退避周期。

**边界（如实写）**：standalone 安装目录里没有检出 ⇒ `project_root` 为空，`run/app-service-exit.json` / 启动页状态文件本来就写不出去（既有边界，不是本次新增）。那种环境下终端态的可见通道仍是主窗 `shell:sidecar-restart-exhausted` 事件（消息中心可读原因与排障入口）与 `log/current/shell/shell.log` 的 `[sidecar]`/`[ComfyAPP]` 行。

**判据**：Rust `src-tauri/src/lib.rs` 的 `sidecar_restart_tests`（退避序列 / 上限 / 稳定期清零 / 终端文案 / 监督接线 / 终端态三写点 / 关窗防误拉）；TS `src/lib/shell/app-service-exit.test.ts`（耗尽事件载荷解析与文案）；继续沿用 `shell_launch::terminate_sidecar_job`（只收既有 job，不新增进程回收入口）。

### 4.6 「分块已被换掉」：懒加载撞上 dev server 重建时的两道口子

dev server 一侧的固有事实：懒加载的 `import()` **不是**在页面首帧发出的，而是等用户
点开那一屏时才发；而首帧拿到的只是「该去哪个分块」的哈希。dev server 按需编译 / 整页
重建 / HMR 落盘之后，已渲染页面手里的哈希可能已指向**被换掉的旧分块** —— 请求到达时
文件已不在（404 / 内容不是 JS），`import()` 只能 reject。

**这一类故障一律按「分块加载失败」处理，且必须在两个位置都接上出口**（缺任何一处，
症状就是「点开某一屏 / 某一段，整屏变成『页面出错了』、刷新一下才好」）：

- `next/dynamic` 的 async loader
  - 判据 + 自愈：`~/components/studio/WorkspaceViewStack.tsx` 的 `lazyView` —— 每一屏都经它，命中后 `reloadOnceForChunkError()` 整页刷一次（冷却窗口内不刷第二次，防刷新死循环）
  - 用户可见出口：刷新的那一跳悬着（页面正在被换掉）；没刷则照常抛给边界

- `React.lazy`（工坊六段、工作流库画布预览等）
  - 判据 + 自愈：边界内 `~/components/ui/use-lazy-chunk-fallback` 复判 `isChunkLoadFailure`（**不另写一套判据**），命中时给出降级 UI
  - 用户可见出口：**每段各自一条** `ErrorBoundary`：说清哪一块没加载上 + 「重新加载页面」（「重试」没用，见下）

**为什么 `React.lazy` 那一路不能只靠自愈、也不能只靠上层边界：**

- 自愈有闸（同一轮故障不刷第二次）。没触及刷新时错误会照常抛，而上层边界若在**路由层**，
  一段失败就把工坊另外五段、标题与阶段轨道一起打成错误页；
- 边界自己的「重试」在这类故障上**必然无效**：`reset()` 重新渲染的是同一棵树，它手里的
  分块哈希还是旧的那份 —— 用户点了没用，比不给按钮更糟。所以降级 UI 给的是「重新加载页面」。

**接线现状（新增懒加载点时照抄）**：工坊 `WorkshopStageBody` 的 `StageBoundary`（外壳里
只留一处裸 `React.Suspense`）、工作流库 `DetailBody` 的画布预览。判据
`src/components/workshop/workshop-stage-chunk-recovery.test.ts` 钉住穷尽性 —— 漏一段在
正常构建下**完全看不出来**，只在 dev 重建后偶发崩那一屏。

生产构建里撞上这条意味着**产物缺件**（硬规则 18）：自愈不生效（`NODE_ENV=production`
直接返回 false），降级 UI 的「重新加载页面」仍是唯一正确的用户出口。
