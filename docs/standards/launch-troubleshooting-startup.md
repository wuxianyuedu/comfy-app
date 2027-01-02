# 排障手册 · 启动、构建与壳（launch-and-build 分篇 §5）

> 承接 [launch-and-build.md](launch-and-build.md) 的 §5（症状 → 根因 → 对策）；
> 分篇导航见 [launch-logs-and-troubleshooting.md](launch-logs-and-troubleshooting.md)，
> 日志布局见 [launch-log-layout.md](launch-log-layout.md)。

## 5. 排障手册（症状 → 根因 → 对策）

- 症状：**点开工坊某一段（现场是剧本工具）整屏变成「页面出错了」，控制台一条 `ChunkLoadError: Failed to load chunk /_next/static/chunks/src_xxxx._.js from module [project]/src/components/workshop/ScriptGenerator.tsx [app-client] (ecmascript, async loader)`**
  - 根因：**懒加载撞上 dev server 重建，且这一类错误没有局部出口**：工坊六段是 `React.lazy` 懒加载的，首帧只拿到分块哈希，dev server 重建后哈希指向被换掉的旧文件 → `import()` reject（§4.6 的固有事实）。分块失败的自愈只有 `~/lib/shell/lazy-chunk-recovery` 一处实现，而它此前只接在 `WorkspaceViewStack` 的 `next/dynamic` 出口上 —— 工坊、工作流库那几条 `React.lazy` 一个都没接，错误只能一路冒到**路由级**边界，整屏崩
  - 对策：已修（§4.6）：每段各自一条 `ErrorBoundary` + `~/components/ui/use-lazy-chunk-fallback`（降级 UI 给「重新加载页面」，因为边界自己的「重试」必然再撞同一堵墙）；`ErrorBoundary` 的 `fallback` 函数形态补「返回 `null` = 不接管」契约（此前会渲染成整块空白）。回归 `workshop-stage-chunk-recovery.test.ts` + `use-lazy-chunk-fallback.test.tsx`

- 症状：**状态栏闪一下「应用服务已断开」，两秒后变回运行中，消息中心多了「已断开 + 已恢复」两条**（`run/app-service-exit.json` 不存在，恢复那条还说「没读到上一次结束的原因——纯手工 `pnpm dev` 起的服务」）
  - 根因：探活打的是应用服务自己的 HTTP（`/api/dev/server-id`），**冷编译 / 按需编译 / Turbopack 抢锁**时那一拍会超过探活超时，而判据是「单拍失败即断开」。服务一直在应答，被当成没了；「原因」读不到是因为**根本没有进程退出过**，而那条兜底文案把成因猜成了「手工 pnpm dev」——用户恰恰是双击 exe 启动的（走启动编排，§1.5）。它还揭出第二个缺口：写侧原先只挂在**就绪等待期**，运行期退出（用户在界面上真正会看到的「断开」）一条记录都不写
  - 对策：已修（§4.5）：① 断开要**连续失败 `OFFLINE_CONFIRM_FAILURES`(2) 拍**才算，过滤落在取事实那一层；② 运行期退出也走写侧（`runtimeExitRecord`，只判「dev 先退出」，壳先走不算故障）；③ 读不到记录时文案只说**这一次是什么形态**（冷启动 / 恢复），不再断言成因，并指明服务自己的输出在 `log/current/nextjs/`。回归 `use-dev-server-liveness.test.ts` 与 `tests/app-service-exit-contract.test.ts`

- 症状：**「应用服务已断开」那条只说「原因等恢复再给」，而恢复那条又说「这次断开没有留下结束记录」——原因明明已经写在 `run/app-service-exit.json` 里，界面上却一个字都没有**
  - 根因：**读记录用的通道选错了**：`GET /api/dev/last-exit` 由**应用服务自己**应答，而它正是断开这件事里没了的那一方——服务不在，端点必然不通，于是只有「等恢复再问」这一条读法（而恢复那条又常因各种原因拿不到）。记录其实早在断开那一刻就落盘了（写入排在回收整棵树之前）；壳进程一直活着（用户看到的就是「窗口还在、页面连不上」），读同一个文件根本不经过应用服务——这条存活通道此前只写在设计说明里，**代码从没实现过**
  - 对策：已修（§4.5.5）：壳新增 `get_app_service_exit` → `shell_launch::read_app_service_exit`（回文件原文，形状只在 TS 一侧解析）；断开那条消息当场上原因（`fetchCurrentDisconnectExit`），判据换成 `isCurrentDisconnectExit`（runId 相等才算，拿不到 runId 时退回 10 分钟新鲜度窗口）；非壳环境没有这条通道，界面维持原样并说清「这一刻读不到」，**不编「未知原因」**。回归 `app-service-exit.test.ts` +
    `use-app-service-message-log.test.ts` + `shell_launch` 单测

- 症状：**启动日志里看不到服务在干什么**（面板只有 `[launcher]` / `[orchestrator]` 两段，没有 `▲ Next.js`、编译与路由日志）
  - 根因：dev server 的 stdout/stderr 被 `spawnInGroup` **直接重定向成文件描述符**（没有 pipe、没有 tee），因此既不进编排器 stdout、也不在 `shell-launch.log` 的 `[orchestrator] …` 那一路；而 `get_launch_log` 只拼编排器的四段
  - 对策：已修（§4.5.1）：面板加两段服务自己的输出（`log、current、nextjs、` 下前缀匹配 + **mtime 最新**的 stdout 、 stderr；按 mtime 而非名字序是 的回归点）。路径收在 Rust 侧 `nextjs_log_dir()` / `latest_prefixed_log()`，不在别处拼字面量

- 症状：**启动日志里有一段没解释的 2~3 秒空档**（用户框出「端口检查」到「pnpm 版本匹配」之间）
  - 根因：**同一次启动里 `pnpm -v` 被问了两遍**：§2.1 工具链门禁（`orchestratePnpm`）问过 pnpm 的版本，两秒后 §9.2 第 4 步的版本一致性对齐（`reconcilePnpmVersion`）又原样问一遍。两次都是 `spawnSync` 冷启 pnpm shim，Windows 上 corepack shim 要经 node 中转到 pnpm，单次 1~3s ⇒ 白付一遍
  - 对策：已修：`probePnpm()` 带进程内记忆化（`probeMemo`，键 = 平台 + root + PATH，见 §9.2 第 4 步）。唯一能让结论作废的 `preparePnpm()` 在 spawn 之前 `clearPnpmProbeCache()`。**新增任何「问 pnpm 版本」的步骤都走 `probePnpm()`，不要自己 `spawnSync`**。回归 `tests/dev-launcher-toolchain-gate.test.ts` 的「pnpm 探测的记忆化」一组

- 症状：**「配置了 ComfyUI 端口却像没配」**：设置里 `comfyuiPort` 留空 / 填了一个值，应用却连到了**另一个** ComfyUI 实例上——现象是上传素材失败、任务「未找到生成结果」、端口在日志里漂移，而地址栏/探测看起来一切正常（P1）
  - 根因：**同一个事实（默认端口）有多份实现**：连接侧 `resolveComfyBase()` 把 `comfyuiPort: 0` 判为「未配置」并用**硬编码**的 8188 作为探测起点；拉起侧 `resolveEffectiveLaunch()` → `buildSpawnArgs()` 同样把 `0` 当「未配置」，**不传 `--port`**，于是 ComfyUI 以它自己的默认端口启动；`lib/core/config.ts` 的 schema 默认值与错误文案里又各写了一遍 8188。四处都写 8188 看着一致，但**没有任何断言把它们绑在一起** ——
    单独改一处不会有测试变红。「连错实例」比「连不上」难查得多：8188 上往往真有个别的实例在应答（Comfy Desktop 常驻），`client.ts` 的兜底探测链最后一项正是窗口地址 :8000
  - 对策：已修（门禁 + 收口）：① 默认端口单点定义在 `src/lib/app-settings/index.ts` 的 `COMFYUI_DEFAULT_PORT`，连接侧与拉起侧一律 import；② `lib/core/config.ts` 的 ComfyUI 兜底地址改由 `endpoints.ts` 的 `comfyUiBaseUrl(COMFYUI_DEFAULT_PORT)` 拼出，不再写裸地址；③ 设置页 placeholder / 说明文案与错误建议里的端口改为运行时取值（不再各写一遍数字）；④ 新增可失败断言
    `scripts/gates/check-comfyui-port-contract.cjs`（挂在 `.githooks/pre-commit`）+ `tests/comfyui-port-contract.test.ts`、`tests/check-comfyui-port-contract.test.ts`。口径见 §9.2 第 5 条

- 症状：**Linux / macOS 上 `cargo build --release --features custom-protocol` 报 `error[E0425]: cannot find type IMarshal in module windows_core::imp`（×12）**
  - 根因：`Cargo.toml` 的 `windows` crate 是**无条件依赖**，`mod single_instance` 也没 `#[cfg(windows)]` 门控 —— 非 Windows 上整棵 windows 树都会参与编译，而 `windows-future` 子 crate 在那边没有该 COM 接口实现。跨平台构建立刻死在编译期，看不出与「壳的单实例保护」有关
  - 对策：已修：`windows` 挪进 `[target.'cfg(windows)'.dependencies]`；`single_instance.rs` 拆 `#[cfg(windows)]` / `#[cfg(not(windows))]` 双实现（POSIX 用 `flock` 原子锁文件 + Unix socket 唤起），模块声明不做 cfg、调用点因此不分叉。见 §9.3

- 症状：**Linux（含容器版 CI）上改 `src-tauri/src/*.rs` 提交被 `shell-gate` 拦下，提示写「找不到 cargo —— 装了 rustup」**
  - 根因：门禁的探针是 `whichCommand("cargo")`，**只问 PATH**；而 CI / 容器镜像的 PATH 是**精修过**的，`~/.cargo/bin` 常常不在 —— 实测本仓开发容器里 `which cargo` 为空，同一台机器上 `~/.cargo/bin/cargo` 与 `~/.rustup/toolchains/<版本>/bin/cargo` 都在。表现是「编不了」，真因是「探针比 cargo 装得更苛刻」
  - 对策：已修（后续 补齐候选来源）：`scripts/gates/shell-gate-cargo.mjs` 的 `findCargo()`（`shell-gate.mjs` re-export）**PATH 优先、工具链默认安装位兜底**（`CARGO_HOME/bin` → rustup `settings.toml` 记着的 `cargo_home/bin` → `~/.cargo/bin` → `~/.rustup/toolchains/`，多工具链取版本号最大的）；回退面刻意只收这几处、不许退化成递归磁盘，且「装在哪」不许只从环境变量推（`CARGO_HOME`
    是用户级变量，服务账号会话里通常是空的）。文案补上「已装却探不到」的指路（PATH 里加上 `$CARGO_HOME/bin`）。见 11 §11.10.4 第 3 项，回归 `tests/shell-gate.test.ts` 的「cargo 寻址」一组

- 症状：**`cargo build` 报 ``resource path `binaries/node-x86_64-unknown-linux-gnu` doesn't exist``**
  - 根因：`bundle.externalBin` 声明的是「无后缀 basename」，打包器按目标三元组找 `node-<triple>[.exe]`，而 `build-desktop.mjs` 只产出 `.exe`（历史实现按 Windows 单一平台写的）
  - 对策：已修：`scripts/build-desktop.mjs` 的 `sidecarFileName()` 与 Rust 侧 `sidecar_binary_name()` 同一平台判据（非 Windows 无后缀 + 补可执行位）。见 §9.3

- 症状：**双击 `target\release\app.exe`：启动页写着「项目根未推导出来（`COMFYAPP_PROJECT_ROOT` 为空）」、进度停在 0% 不动**（第二轮手验反馈）
  - 根因：项目根推导只查 `exe.parent()`（= `target\release`）一层，而唯一入口的落位让 `package.json` 在**上溯三级**的地方 → 「按文档落位双击」这条路径**永远**推不出项目根。它是壳内所有编排决策的锚点（编排器路径 / 状态文件 / `log/` / 端口推导），一处失败全部落空
  - 对策：已修（§1.5.2）：`find_project_root_from()` 从起点**逐级上溯**找检出根（认 `package.json` + `scripts/dev-launcher.mjs`），并在 `run()` 里把结果回填进 `COMFYAPP_PROJECT_ROOT`，让单实例与端口推导锚在同一份检出上。提示也改成可行动（附 exe 位置 / 当前目录 / 检出标志）

- 症状：**启动页一直转圈、`log/current/shell/` 为空**
  - 根因：`resolve_project_root()` 的判据绑在 Windows 专属文件（历史上的 `scripts/dev-launcher.ps1`）上 → POSIX 上恒返回空串。表现完全不像「路径判据错了」，像「启动页坏了」或「日志没写」
  - 对策：已修：改判 `package.json` + **编排器的唯一实现** `scripts/dev-launcher.mjs`（`looks_like_project_root`）。见 §9.3

- 症状：**POSIX 上编排器退出后 `pnpm` / `next-server` 仍在跑、端口不释放**
  - 根因：回收是 `taskkill /T /F`（POSIX 上等于不执行）；或虽有 POSIX 分支但 `spawn` 未 `detached`，子进程与编排器**同组** → 命中 §3.1 的防自杀判据，退化成单杀 leader，其下三层（`pnpm` / `next` / `turbopack worker`）全部残留
  - 对策：已修：`scripts/dev-launcher.mjs` 用 `spawnInGroup`（`detached: true` 自建进程组）+ 整组回收；编排器被 SIGKILL 时留下的孤儿由 `run/launcher-session.json` + 心跳在下次启动回收。见 §3.3

- 症状：**双击 `tools\start\run-local.ps1` 初始化时 `pnpm install` 必失败**：`Packages: +1` 之后紧跟 `postinstall: 'sh' is not recognized as an internal or external command` 与 `'true' is not recognized…`，最后 `Error: ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED`；提示却是「请检查网络后重新双击本脚本」
  - 根因：**`postinstall` 写了一句只有 POSIX 能跑的 shell**：`sh scripts/install-git-hooks.sh \|\| true` 在 Windows 上由 **cmd.exe 语义**执行（npm / pnpm 的脚本都不是 POSIX shell），`sh` 与 `\|\| true` 两处都报「不是内部或外部命令」，postinstall 非零退出 → pnpm 以 `ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED` 收尾。CI 在 Linux 上跑（那里有 `sh`），
    所以这条**在流水线上永远不红**；而唯一会撞上它的正是面向非开发人员的一键入口。脚本里那句「任何一步失败都不阻断安装」也救不了自己 —— `\|\| true` 就是最先失败的那一步
  - 对策：已修：接钩子的实现换成 `scripts/install-git-hooks.mjs`（纯 Node，两端同一入口；不在 git 检出 / 设置失败都只提示并 `exit 0`），`postinstall` 逐字改成 `node scripts/install-git-hooks.mjs`。判据机器化在 `launcher-core/node-runner.mjs::checkPostinstall()`（postinstall 必须逐字指向该入口，且不得出现 `sh x` / `bash` / `\|\|` / `&&` / `source` / `npm`），
    契约测试 `tests/postinstall-cross-platform.test.ts`（含真跑入口的宿主模拟）。见 §9.5 对照表

- 症状：**双击 exe：启动即报「pnpm 工具链不可用（exit=?）：未知错误」，`dev-launcher-stderr` 空、stdout 里也没有 pnpm 自己的报错**（用户现场 `F:\AI\Other\Comfy-APP-T3`）
  - 根因：**PATH 上选中了一个「存在但跑不起来」的 pnpm 形态**：corepack 的 shim 在 Windows 上看起来是三个文件（无扩展名的 `pnpm`、`pnpm.cmd`、`pnpm.ps1`），其中**只有 `.ps1`（经 PowerShell 宿主）与「已关联 node 的无扩展名 shim」能跑**，`.cmd` 只有 cmd.exe；而 `whichCommand` 只按 `PATH × PATHEXT` 找**存在的文件**、PATHEXT 又把 `.CMD` 排在最前 → 选中必然 EACCES 的那个。三个观测点彼此吻合却被误读：①
    `spawnSync` 起不来 ⇒ `probe.error.code = EACCES`、`probe.status = null`、**stdout+stderr 都是空串** ⇒ `detail` 落到 `未知错误`；② `exit=?` 与「stderr 空」看着像「corepack 缓存损坏」（那条真故障会在 stderr 打印 `Failed to switch pnpm to ...`），于是提示把人引向「删缓存 / 重装 Node」；③ 修复文案里的版本号是 `<项目版本>` 占位符，没人会去翻 `package.json`
  - 对策：已修（§2.1.1 / §2.1.2 / §2.1.3）：① `whichCommand` 改为**选第一个真的能跑的候选**（`executableExts()` 定顺序：无扩展名 / `.EXE` → `.PS1` → `.CMD`/`.BAT` 垫底；`usableCommand()` 用 `accessSync(X_OK)` + 对 shebang 形态**真起一次**确认，起不来则回退同目录 `<name>.ps1`）；② 探测结果结构化（`not-found` / `spawn-error` / `exit-nonzero` / `no-version`），
    把 `error.code` 与输出头几行一起带出来，**不再把「疑似缓存损坏」写成结论**；③ 提示中的版本号取自 `package.json` 的 `packageManager`，多行提示经 `stale_shell` 横幅进启动页（`white-space: pre-wrap`）；④ `spawn-error` 一类**自动 `corepack prepare` 重建并用同一条探测复核**，复核仍失败才落回提示；⑤ `spawnDevServer()` 复用同一个命令形态（`commandInvocation`），避免「探测过了、起服务又失败一次」。自查入口
    `pnpm check:toolchain`。回归测试 `tests/dev-launcher-toolchain-gate.test.ts`

- 症状：**`pnpm check:toolchain` 只报 `[WARN] 版本与 package.json 要求不一致（本机 10.34.5，要求 12.4.1）` 就结束，而真启动时启动器自己会对齐**（第三轮，同一用户同一现场）
  - 根因：**自检与启动器两套口径**：版本对齐动作只写在启动器（`reconcilePnpmVersion()` → `preparePnpm()` + 复核）与 `prepare-local-run.ps1` 第 3 步里，自查入口当时只打印一行 WARN、什么也不做，还以 0 退出 —— 用户于是以为「只能手动跑 corepack」，或者以为已经可以启动了（其实下一关还有 node_modules 门禁）
  - 对策：已修（§2.1.4）：自查入口**复用同一条对齐动作**（`preparePnpm()` + 同一条探测复核），复核通过报 `[OK] 已对齐（旧版本 → 新版本）`，仍不一致才 WARN + 手动命令；并补上 `node_modules` 检查（点出下一道门禁与 `pnpm install`）。判定「一致」的判据与启动器共用 `sameVersion` 语义。回归 3 例见 `tests/dev-launcher-toolchain-gate.test.ts`

- 症状：**同一窗口里 `pnpm --version` 是 12.4.1，`pnpm check:toolchain` 却报「pnpm 可用：10.34.5（…\pwsh.EXE）」，像是检测到了别的机器的版本**（第四轮，同一用户同一现场）
  - 根因：**探测身份没打印出来，两句话各自为真却看着矛盾**：① 终端敲的 `pnpm` 由 shell 的 PATHEXT 解析（走 `.cmd` 交 cmd.exe），而 Node 侧 `whichCommand()` 只看「真的起得来」的形态，`.ps1` 经宿主执行 ⇒ 命令名变成 `pwsh.EXE`；② PATH 上并存多个 pnpm（独立安装 / 另一份 corepack 副本 / 另一个检出）时，被选中的那个就是另一个版本 —— 旧文案只给「版本号 + 命令名」，用户无从知道它指的是哪个文件，于是「本机版本为什么是 10.34.5」无解
  - 对策：已修（§2.1.5）：自检另打印**探测身份** —— `[INFO] 选中的 pnpm：<文件>`（PATH 上真正命中的那个）与经宿主时的 `[INFO] 经宿主执行：<宿主> … → <文件>`；版本漂移提示改为把方向指向「选中的 pnpm」（PATH 顺序问题），不再让人去翻项目文件。判据仍只在 `shell.mjs::commandInvocation()` 一处。回归 2 例见 `tests/dev-launcher-toolchain-gate.test.ts`

- 症状：**`pnpm check:toolchain` 报「命令起不来（可执行形态/权限不对） —— EINVAL（未发现可回退形态）」，命令是 `...\.tools\pnpm\<ver>\bin\pnpm.CMD`**（第二轮，同一用户同一现场）
  - 根因：**选中了批处理，而 Node 起不了批处理**：corepack 装到 `.tools\pnpm\<ver>\bin` 的 pnpm 是 `.CMD` + `.ps1` 并排（旁边并没有可用的无扩展名 shim）。此时两个缺陷叠加：① `executableKind()` 把 `.cmd` / `.bat` 与 `.ps1` **同判为通用 `script`**，`usableCommand()` 又对「非 shebang」直接 `ok: true`（没真起一次）—— 于是 `.CMD` 一路通过候选确认被选中；② 真跑起来是 `EINVAL`（批处理既不是 PE
    镜像、也没有 Node 认的 shebang），而 `shebangFallback()` **只服务 shebang**，`.CMD` 走到这里没有回退，提示于是说「未发现可回退形态」—— 而 `pnpm.ps1` 就摆在同一个目录里。表现是探测失败、命令完全不可用
  - 对策：已修（§2.1.1）：① `executableKind()` 把**批处理单列一类 `batch`**（`@echo` / `@setlocal` 起头判形态，不看扩展名），不再与 `.ps1` 混；② `usableCommand()` 对 **Windows 上的 `batch` 直接走回退、不真起**（真起必 `EINVAL`，白搭一次进程创建），`shebangFallback()` 改名 `siblingFallback()` 并为**所有**「Node 起不来」的形态服务；③ 回退同胞名按**「去掉自身扩展名再拼 `.ps1`」**求（`pnpm.CMD`
    → `pnpm.ps1`，不是 `pnpm.CMD.ps1`）；④ `commandInvocation()` / `usableCommand()` / `probeCommand()` / `preparePnpm()` 统一接受可注入的 `{ env, platform }`，让「模拟另一平台」的被测路径与真实路径同一条。shebang **不按形态一刀切**（机器上真配好文件关联时仍可用），POSIX 不受批处理短路影响。回归 5 例见 `tests/dev-launcher-toolchain-gate.test.ts`（还原修复后 4 例立即失败）

- 症状：双击 exe：启动即报「pnpm 工具链不可用 / 无法获取 pnpm 版本」并弹窗
  - 根因：corepack 管理的 pnpm 在切换版本时本地缓存损坏：`.tools\pnpm\<ver>\bin` 缺失 → `pnpm -v` 报 `Failed to switch pnpm to pnpm@<ver> ... ENOENT`，命令完全不可用（install/dev 全依赖 pnpm）
  - 对策：已由 `launcher-core/preflight.mjs` 的 `runToolchainGate`（弹壳之前）拦下：探测走 `corepack.mjs` 的 `probePnpm`，判到可修就 `preparePnpm` 重建缓存（`corepack prepare pnpm@<项目版本> --activate`，需联网一次）**并复核**（`shouldRepair` / 复核不过不算修好），修不动才把修复话术给出去；人要自己问同一份判据走
    `pnpm check:toolchain`（`scripts/gates/check-pnpm-available.mjs`，与启动器同一个实现）。旧的「弹 MessageBox」形态已随硬规则 12（`.ps1` 只做入口）撤掉，别照那句话去找代码

- 症状：启动后 splash 停在依赖预检报「关键依赖目录 typescript / @typescript/native / next 为空或缺失」
  - 根因：pnpm 中断安装/拒装留下「目录在但内容空」的残缺（如 typescript 与 @typescript/native 空目录 → tsc 垫片找不到入口），旧版只查 `.modules.yaml` / `.bin/next` 查不出
  - 对策：由**同一份**判据覆盖：`launcher-core/worktree.mjs` 的 `verifyInstall()`（`.modules.yaml` + `.bin/next` + 关键依赖目录非空），人不经过编排器那条路走 `pnpm check:toolchain`（`scripts/gates/check-pnpm-available.mjs`，它明写「不再在本文件里维护一份弱化副本」，与启动器同一个实现）。残缺时编排器自动补装（`launcher-core/downstream.mjs` 的 `syncDependencies`），**复核看的是
    `verifyInstall()` 的结果而不是 `pnpm install` 的退出码**（§9.2 第 4 条）；仍残缺就明确报错，报错与 install 的输出尾部都由 `ctx.log` 落进编排日志 `log/current/launcher/dev-launcher.log`（双击那档另有一路 `dev-launcher-stderr.log`；**没有** `pnpm-install-stderr.log` 这个文件，别去找）。旁路入口：`pnpm deps:guard`（`scripts/devtools/deps-install-guard.mjs`，
    本检出有在跑的应用服务时它先停下来，避免 `.node` 被锁导致的 EPERM 连锁）

- 症状：`pnpm install` 已成功（exit 0）但仍报「node_modules/…为空或缺失」启动失败；同机跑 `sync-lint.ps1`/`run-local.ps1` 却正常
  - 根因：假阳性：`Get-BrokenKeyDeps` 用 `Get-ChildItem -LiteralPath` 枚举顶层 junction/symlink 判空，pwsh（7.6.5 实测）对这类 reparse point 的枚举可能返回 0 项 → 健康安装被误判残缺，触发 install 后因 `.modules.yaml`/lockfile 已一致而“Already up to date”无法自愈，二次复查仍误报
  - 对策：已修：先 `Resolve-Path` 解析到链接目标真实绝对路径，再用 .NET `Directory.EnumerateFileSystemEntries` 对真实目录判非空（见 §2.2 step 5）。同步/自检脚本（sync-lint/run-local）本就只查 `.modules.yaml`+`.bin`+lockfile，故不受影响

- 症状：junction 枚举已修（见上）后仍报「node_modules/ 仍为空或缺失」且 `pnpm install` 显示 “Already up to date”；报错串中目录名后为空
  - 根因：第二处假阳性：`Get-BrokenKeyDeps` 结尾 `return ,$broken`（unary comma 防外层展开）。当依赖健康、`$broken` 为空数组 `@()` 时，`,@()` 向外输出「一个空数组」单对象，调用方 `@(Get-BrokenKeyDeps)` 收集成 `@(@())`——`.Count` 恒为 1 而非 0 → 健康环境永远被判有坏依赖，install 因依赖本就完好返回 exit 0 无法自愈，二次复查 `foreach ($d in …)` 取出空数组元素（`"$d"` 为空）再误报抛错
  - 对策：已修：函数改 `return $broken`——空数组不产生输出，`@(...)` 得 0 项；非空正常展开，`foreach`/`.Count` 语义正确（见 §2.2 step 5）。勿再加 unary comma

- 症状：**双击 `target\release\app.exe`：窗口出来了，但主窗一直不显示、启动页永远停在「正在等待本地服务就绪」**（更早的现场是内嵌 Edge 错误页）
  - 根因：壳自编排的编排器起不来，而主窗又等不到就绪信号。常见成因：`node_modules` 被删/残缺（`can_self_launch` 直接放弃自编排，退回静态 `devUrl`）、PATH 上没有 `node`、`pnpm` 形态不可用（工具链门禁 fail）。**关键差别**：旧行为会把主窗导航到一个必然连不上的地址（用户看到「坏了」），现在主窗停在 `about:blank`，用户看到的是「还在启动」
  - 对策：先点启动页「查看日志」：壳把编排器的 stdout/stderr 原样转发成 `[orchestrator] …`。日志里会直接写「本检出还不能自编排（缺 scripts/dev-launcher.mjs 或 node_modules）」「壳自编排未能启动（…）」或编排器的工具链门禁结论（`pnpm check:toolchain` 是它的自查入口）。修完依赖重新双击即可

- 症状：**双击 `target\release\app.exe`：什么都没发生，也没有第二个窗口**
  - 根因：壳的单实例保护在 setup 之前就把本次启动退掉了（同一检出的壳已在跑）——这是**设计内**行为：二次启动只把已有窗口唤到前台，不新开窗口。日志里是 `another instance of this checkout is running, focus requested and exiting`
  - 对策：找已经开着的那个窗口（任务栏 / 托盘「打开主界面」）。要同时跑两份（比如对比两个分支）就用两份**检出**，不要复制 exe：身份锚点是检出路径，复制出去的 exe 仍认同一个检出（§1.4）

- 症状：**双击 exe 后任务栏没有图标；从托盘「打开主界面」得到的是白屏**（`log/current/nextjs/` 里能看到 `✓ Ready`，但**没有任何页面请求**）
  - 根因：**启动页（splash）的 WebView2 建窗失败**：现场日志是 `tauri_runtime_wry … failed to create webview: WebView2 error: WindowsError(HRESULT(0x80070057)「参数错误」)`，紧接着 `splash.html embedded: true` 与 `splash watchdog: base url not seen in 5s`。窗口对象与内嵌资源都在，但启动页的页面 JS 从不执行 → 没人调 `navigate_to_app` → 隐藏的主窗一直停在
    `about:blank`（主窗建窗即 `visible(false)`，从未显示过就没有任务栏图标；托盘唤起显示的就是这个空白页）。**兜底判据当时只看「`splash.html` 有没有嵌进二进制」（`has_splash`）**，因此「资源在、WebView 没起来」这一形态没有出口，看门狗也只是 `giving up` 返回
  - 对策：已修（§1.4）：把「启动页不可用」的判据从「资源是否存在」扩到「**启动页能不能真的跑起来**」——新增唯一兜底 `fallback_without_splash()`，`spawn_splash_watchdog` 拿不到启动页基准 URL 时不再干等，改走与「资源缺失」同一条路（等应用端口就绪 → 导航主窗 → 显示主窗 → 关掉启动页）。判据 `window_startup_tests::unavailable_splash_falls_back_to_navigate_when_ready`；改 `src-tauri/src/**`
    后必须重编壳（`cd src-tauri && cargo build --release --features custom-protocol`）。快速重启（上一次实例刚退出几秒内又启动）是 WebView2 建窗失败的高发窗口，遇到时按 §1.5 的唯一入口重来一次

- 症状：双击 exe 完全无窗口、无报错
  - 根因：① dev-launcher 静默失败（旧版无弹窗）② 日志文件被残留进程锁死
  - 对策：已修复：失败出口（启动页面板 + `run/launch-status.json`）+ 日志按次命名。若复现，看 `log/current/launcher/dev-launcher-stderr.log` 与 `log/current/shell/shell.log`

- 症状：窗口黑屏，左上角 `asset not found: splash.html`
  - 根因：splash 窗口 URL 用了 macOS/Linux 形式的 `tauri://localhost`，Windows 资源源是 `http(s)://tauri.localhost`；或改了 splash-assets 但没重编壳
  - 对策：tauri.conf.json 用相对路径 `splash.html`；重编壳

- 症状：**启动页的最小化 / 关闭点了没反应**（二次回报；按钮画在右上角、能悬停高亮，就是点下去什么都不发生）
  - 根因：按钮「画出来」与「调得动窗口」是两件事：①`decorations: false` 之后窗口唯一的出口就是这两个按钮，而它们此前只挂在**一条** `addEventListener` 上——脚本没跑到绑定、监听被顶掉，点击就没人接；②兜底要靠新壳命令，而改了 `src-tauri/**` / `public/splash.html` 不重编壳时跑的是旧壳（新命令不存在），症状同样是「点了没反应」；③`--splash` 那张启动器自绘画面用的是 `ShowWindow(SW_MINIMIZE)`——`WS_EX_TOPMOST`
    的无主弹窗**不会被它最小化**（系统去找可最小化的父窗口组，找不到就什么都不做）
  - 对策：已修：启动页的窗口按钮改为「三条互补路径 + 失败可见」（事件监听 / 按钮内联 `onclick` → `window.__splashWinAction` / 应用自建命令 `win_minimize`·`win_close`，三条都失败时消息区写「当前壳缺少窗口命令，请更新」）；新命令按规范三处同步（`build.rs` AppManifest / `capabilities/splash.json`），壳侧直接操作 splash 窗口、不额外授权 `core:window` 命令面；启动器自绘画面的最小化改为「隐藏 + 撤置顶 + 交还前台」并由 40ms
    定时器维持，尺寸同步到 744×216（与启动页一致）；另启动器启动前比一次壳文件时间戳，过期时在画面/日志里钉一条「请重编壳」。判据见 `tests/check-file-structure.test.ts`，规范 07 §7.18.7

- 症状：**启动页窗口一大块没用的空白**，只有中间一张小卡片有内容；右上角只有一个 ✕、没有最小化
  - 根因：**窗口尺寸与内容尺寸脱钩**：splash 窗口按「窗口越大、日志一行越能放全」给了 1680×1000 并带原生标题栏，而内容卡片只有 720（收起日志）/1400（展开）宽——2K/4K 屏上于是大半块是空白，观感像「弹了个空窗口」。同时原生标题栏只为三个系统按钮多占一条，且窗口本身没有「跟内容一起长」的能力
  - 对策：已改为**窗口即内容 + 无边框**：①`decorations: false`（无原生标题栏），最小化/关闭由启动页右上角自绘（`-webkit-app-region: drag` 铺满标题行、按钮 `no-drag` 排除，否则点击被拖拽吞掉）；②开窗 = 紧凑档 `SPLASH_WINDOW_SIZE`（744×264，`tauri.conf.json` 同值，高度贴着收起日志时的内容——逐行耗时分解铺开后约 247px），展开日志时页面调应用命令 `set_splash_compact(false)` 由壳调到
    `SPLASH_WINDOW_SIZE_EXPANDED`（1424×788）并居中——**两档常量只在壳里一份**，页面不自己拼尺寸；③两档都过 `clamp_to_monitor` 收敛（小屏不越界）；④面板不再写死 320px 高度，改 `flex: 1` 吃掉窗口剩余高度，展开后既不是窄缝、下方也不留空白。新增命令已三处同步（`build.rs` AppManifest / `capabilities/splash.json`），改动 splash-assets 与 tauri.conf.json 后**必须重编壳**：
    `cd src-tauri; cargo build --release --features custom-protocol`

- 症状：**双击启动弹红色「启动失败：Next.js dev server 提前退出（exit=0）」，但两个 nextjs 日志都只有一行、完全看不出原因**（stderr 里那句 `$ node scripts/dev.mjs "-p" … "-H" …` 只是 pnpm 回显的启动命令行，不是报错）
  - 根因：**把设计内的收尾路径报成了失败**：Prebuilt 链路的生命周期是「壳在，dev server 才在」——壳一退出，dev-launcher 就 `taskkill /PID <dev> /T /F` 回收整棵树（见 §3.2），而 `/F` 走的 TerminateProcess 不给进程收尾机会，dev server 于是表现成「exit=0 且几乎无输出」（启动 17s，连 `Ready in xxs` 都没来得及 flush）。触发这条路径的常见成因是**用户关掉启动页 = 放弃本次启动**（壳按约定 `exit(0)`，见 §1 链路图的 splash
    分支），也可能是壳被另一次启动顶掉 / 任务管理器结束 / 壳崩溃——三种成因的退出码一样，旧文案只写 exit=0，用户只能照「dev server 编译失败」的方向查，而现场根本不在 dev server 侧
  - 对策：已修：dev-launcher 判定 dev server 退出时带上壳侧证据再定性——壳 stderr 含 `launch abandoned` 标记（`Test-ShellLaunchAbandoned`）+ 壳是否已退出 → `Get-DownstreamExitKind` 给出三种分支：① 用户放弃 → 写 info、按**正常退出码**收尾，不再弹失败框（与 python 启动器的 `cancelled` 语义一致）；② 壳被外部终止 → 提示明确指向 `log/current/shell/shell.log` 与
    `log/current/launcher/dev-launcher-stderr.log`，不再让人去查 dev server 编译错；③ 壳仍在 → 保持原有「dev server 自身退出」提示与 stderr/stdout 现场（编译失败 / 端口占用 / pnpm 异常）。回归测试 `tests/dev-launcher-downstream-exit.test.ts` ；**后续（同 ISSUE）**：① 壳侧补「异常退出码」出口——`RunEvent::ExitRequested` 收到非 0 码时写
    `exiting with non-zero code <N>`（`log/current/shell/shell.log` 与 launcher 重定向的 stderr 都有），单实例早退（`another instance of this checkout is running`）补一句「本次没有开窗口」；dev-launcher 据此新增第四分支 `shell-self-exited`（壳主动以异常码结束，文案不带结论但点明「若日志里还有 another instance… 说明这次双击只是把已在运行的窗口唤到前台」）；② `comfyui/status.ts`
    在进程表判据链**之前**先探配置端口：有人应答即判「在跑」（`source=port`、`didQueryProcTable=true`）并跳过三次 `Win32_Process` 枚举，没人应答才照跑完整条链（端口偏移的实例不受影响），把设置页「打开就等十几秒」里最不该付的那一段去掉。回归测试见 `tests/dev-launcher-downstream-exit.test.ts` 与 `src/lib/comfyui/status.test.ts`

- 症状：**只报「依赖与 lockfile 不一致」，却看不出哪里不一致**
  - 根因：漂移判定只用 SHA256 比对两份 lockfile，答案只有布尔值：「拉取更新后未重装」成了唯一解释，用户既不知道是新增依赖、版本变更还是配置项变动，也没法判断该不该删 `node_modules` 重来
  - 对策：已修：差异定位收口在 `scripts/lockfile/lock-diff.mjs`（解析 + 比对，纯函数可单测），`diff-cli.mjs` 负责输出；`prepare-local-run.ps1`（双击入口）与 `quality-gate.ps1`（依赖预检）都调用它逐项打印差异，见 §2.2 第 6 条。回归测试 `tests/lockfile-diff.test.ts`（含「拿真仓库 lockfile 比对」的真实形态用例）

- 症状：dev server「提前退出 exit=1」且无输出
  - 根因：cmd 重定向目标文件被残留进程锁定，打开即失败
  - 对策：已修复：nextjs 日志按次命名。残留进程见 §3

- 症状：`pnpm install` 被拒：`minimumReleaseAge` / `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`
  - 根因：pnpm 默认拒绝发布不足 24h 的包
  - 对策：已在 pnpm-workspace.yaml 关闭；新包确认可信后可按需放开

- 症状：`pnpm install` exit 1：`ERR_PNPM_IGNORED_BUILDS`
  - 根因：pnpm 默认不批准第三方 postinstall
  - 对策：已在 pnpm-workspace.yaml `allowBuilds` 逐条登记（`true` 批准 / `false` 显式拒绝；条数以该文件为准）；新增含构建脚本的依赖需补充

- 症状：任何 pnpm 命令连锁失败：`EPERM rename …\index.node`（**锁着的是运行时驱动那份** `@libsql/win32-x64-msvc/index.node`；旧版这一格举例写 `better-sqlite3`，它早已退成 dev-only 测试基建、只有跑测试的 worker 会锁它 —— 见 §6.1）
  - 根因：dev server 运行中锁着原生模块 + pnpm 隐式依赖检查触发 install
  - 对策：已关闭 `verifyDepsBeforeRun`；关 dev server 再装依赖

- 症状：`next dev` 报 `Invalid project directory ... \-p`
  - 根因：pnpm 11 起不再剥离 `--`，字面量传给了 next
  - 对策：已修复：`pnpm dev -p 3100 -H 127.0.0.1`

- 症状：所有请求挂死、`tsc` 报 typescript 缺失
  - 根因：Next 16.3.2 默认 `useTypeScriptCli: true`，且当时 CLI 入口只认 `bin/tsc`，与 typescript6 别名（bin 只有 `tsc6`）不兼容
  - 对策：16.4.x 起上游按 bin 元数据解析 CLI 入口并对 `tsc<N>` 兜底，本仓已回到默认 `true` 并实测 dev server 正常；若降回 Next 16.3.x 需重新钉 `false`

- 症状：提交时钩子报 `Class extends value undefined`
  - 根因：npm 11.19 在本机解析 .bin 别名链崩溃
  - 对策：钩子已改 `pnpm exec`；勿把钩子改回 npx

- 症状：构建 release 壳在编译收尾报 `error: failed to remove file ...\target\release\app.exe` / `Caused by: 拒绝访问。 (os error 5)`
  - 根因：上一次启动的桌面壳（app.exe）还开着：cargo 覆盖产物前会先删除旧 exe，Windows 不允许替换运行中进程的可执行文件。等待整个 Rust 编译（可能十几分钟）走完才失败，报错本身也看不出「壳还在跑」（2026-09-06 定位）
  - 对策：不要用任务管理器单杀壳（其 Next dev server 子进程会残留占端口，见 §3）：正常关闭桌面窗口即可（壳退出时会自行 `taskkill /T` 回收 sidecar 进程树），无响应时用 `taskkill /IM app.exe /T /F`。已由 `tools/scripts/Build-Guard.ps1` 把这类占用提到编译**之前**拦截，并在失败时追加提示（见 §7）

- 症状：双击 `tools\build\build-all.ps1`，一上来就在前置检查里报「目标文件被占用，无法覆盖：src-tauri\target\release\`app.exe`」，构建连编译都没开始
  - 根因：**前置守卫把「陈旧壳」也当成了「用户正在用应用」**：用户的实际动作是「启动应用 → 关掉窗口 → 重新构建」，而关窗后壳常常已无人使用（只剩命令行残留 / 取不到 exe 路径），守卫却一律中止构建，要求用户「先去关桌面窗口」——用户照做也关不掉（窗口早就没了），卡成死循环。而且 `Assert-ShellNotRunning` 的 `-AutoCloseShell` 开关**从来没有调用方传过**，双击构建又没人能按任意键确认，等于自动回收这条路谁都没走
  - 对策：已修（`tools/scripts/Build-Guard.ps1`）：① 命中占用先分类，**陈旧壳**（exe 路径指不到本仓库的老式残留）直接 `taskkill /PID <pid> /T /F` 回收后**继续构建**；② 双击构建（父进程是 `explorer.exe`）**非交互**，同样自动回收，不留「按任意键」死胡同；③ 判据是进程可执行文件的**真实路径**，别处的同名进程不算。见 §7.1

- 症状：构建 release 壳在编译**开局**（依赖全部编完、轮到 `app v0.1.0` 的 build script 时）报 `failed to run custom build command for app v0.1.0` + `resource path binaries\node-x86_64-pc-windows-msvc.exe doesn't exist`（2026-09-13 定位）
  - 根因：`tauri.conf.json` 声明 `bundle.externalBin = ["binaries/node"]`，tauri-build 在**每次 cargo build 的编译期**都校验 `src-tauri\binaries\node-<target-triple>.exe` 存在——即便 prebuilt 壳运行时用不到 sidecar 也绕不开。而 `binaries/` 被 `src-tauri/.gitignore` 忽略不入库，`build-tauri-release.ps1` 又刻意不跑 `build-desktop.mjs`（防 8GB
    static 污染，只增量同步 splash），于是全新克隆 / 清理过 `binaries/` 的机器必然开局即败；此前只有 `build-standalone.ps1`（经 build-desktop.mjs 第 3/4 步）这条路会顺带生成 sidecar
  - 对策：已修（`tools/scripts/build-tauri-release.ps1` 第 3/4 步）：编译前检测 sidecar 缺失即从当前 Node 运行时复制补齐（与 build-desktop.mjs 同源逻辑，仅缺失时复制；PATH 无 node 时给明确报错并退出）。手动救急：把当前 Node 运行时（`node.exe`）复制为报错所指路径后重跑

- 症状：构建 release 壳在编译**开局**（`app v0.1.0` 的 build script）报 `failed to run custom build command for app v0.1.0` + ``tauri build failed: resource path `static` doesn't exist``（定位）
  - 根因：**与上一条同一条判据、只是晚一步暴露**：`tauri.conf.json` 还声明了 `bundle.resources = ["static/"]`（为桌包 standalone 载荷加的），tauri-build 同样在每次编译校验它存在；而 `src-tauri/static` 是**构建产物**（`src-tauri/.gitignore` 忽略，只手工入库 `static/scripts/dev-launcher.ps1` 一份源脚本），`build-tauri-release.ps1` 刻意不跑 `build-desktop.mjs` ⇒ 全新克隆 /
    清理过 static 的机器上 sidecar 那关过了、这一关必挂。用户看到的形态就是「一键发布构建」跑 34 秒后死在 build script 里
  - 对策：已修（`tools/scripts/build-tauri-release.ps1` 第 3/4 步，与 sidecar 补齐相邻）：`static/` 不存在时建一个**空占位目录**过闸，并明确提示「这不是可运行载荷，要桌包请跑 `tools\build\build-standalone.ps1`」；已存在则原样不动（不覆盖真装配的载荷）。**为什么不入库一份 `static/.gitkeep`**：`.gitignore` 里 `/static/*` 是「默认拒绝」的白名单口径（§7.6），`static/` 顶层一旦有入库条目，
    `pruneStaticToAllowList` 的判据与「顶层全是构建产物」的假设就要重写一遍，而收益只是省一次 `mkdir`。回归测试见 `tests/standalone-runtime.test.ts` 的「只编壳的那条路也补齐 static 占位」

- 症状：桌面窗口已经关了，`app.exe` 进程还在（只能手工 `taskkill /IM app.exe /T /F`）
  - 根因：**壳脱离了它的编排器**（历史成因是「启动器先于壳退出，壳成了无主进程」；那条链已随 Python 启动器一起删除）。现在编排器是壳的**子进程**，「壳退出 → 回收编排器 → 编排器回收它那棵树」是一条没有中断的链，正常关窗不会再留下壳。残留壳的判据是 **exe 真实路径**落在本仓库 `src-tauri/target/{release,debug}`（**不要**按 `CommandLine -like` 判断：编排器用 `spawnInGroup` 起壳，命令行里不含项目根路径），清除即可：`taskkill /IM app.exe /T /F`。
  - 对策：先按上面一条命令清理；若反复出现，看 `log/current/launcher/dev-launcher-stderr.log`（壳层报错 + `[orchestrator] …`）与 `log/current/shell/shell.log`。清理时别用任务管理器单杀壳：它的 Next dev server 子进程会残留占端口，`/T` 就是连带整棵子树。见 §3

- 症状：**构建 release 壳时报「产物目录被占用」**（历史形态：`无法清理 start-tauri，可能被其他程序占用（如 start-tauri.exe 仍在运行）`）
  - 根因：**旧形态里「产物」是一个 onedir 目录**（`start-tauri\`），运行中的启动器把 `_internal\*.dll` 映射在内存里 → 整个目录删不掉；而启动器是独立 exe，**关掉它的启动画面 / 桌面窗口并不会让它自己退出**，旧提示只把根因写成一句猜出来的话、也没查任何进程表
  - 对策：**该形态随 Python 启动器一起消失**：现在产物是单个 `target\release\app.exe`，由 `Assert-ShellNotRunning` 在编译前拦住（陈旧壳自动回收、启动器在跑才中止），不需要「打包前查谁锁着目录」。排查产物目录占用的通用出口仍保留：`Get-ProductDirHolder` + `Write-ProductDirLockHint`（按「哪些进程把这些文件映射进了地址空间」点名占用者 + 给 `taskkill /PID <pid> /T /F`，查不到人才是「杀毒 / 索引 / 权限」分流）。见 §7.1，回归测试见
    `tests/check-file-structure.test.ts` 的 Build-Guard 用例组

- 症状：启动时先看到 Edge「无法访问此页面 / ERR_CONNECTION_REFUSED」（localhost 拒绝连接），之后才出现启动进度或直接黑等
  - 根因：**壳编译时没带 `custom-protocol` feature**（裸 `cargo build --release`）：tauri 的 `cfg(dev)` 由该 feature 决定，不带它 = dev 模式行为——①启动页相对 URL 解析到 `build.devUrl`（http://localhost:3100/splash.html），dev server 未就绪时 WebView2 渲染错误页且永不重试（2026-09-02 定位，冷启动必现；官方 `pnpm tauri build` 会自动带该 feature，所以生产包没这问题）
    ②资源根本没内嵌进二进制（启动页由 dev server 提供）。叠加因素：壳二进制过期（改了 src-tauri 后未重编，旧版 splash 的 `window.location.replace` 兜底把错误页顶上来）；WebView2 对导航失败也触发 on_page_load Finished，交换窗口前不校验可达性会把错误页当应用显示
  - 对策：重编壳必须带 feature：`cd src-tauri; cargo build --release --features custom-protocol`。现版壳已四重防护：splash 不再自导航、交换前 TCP 可达性校验、main 加载失败重导航循环、启动页看门狗（URL 被带走 1s 内恢复进度页）

- 症状：**应用启动后有一段「未连接」状态**：窗口先显示 Edge「无法访问此页面 / **127.0.0.1 拒绝连接**」（或纯白空白），几秒后才变成 workspace；这段时间主窗**看不到关闭按钮**
  - 根因：**「端口可连」与「首帧画出来」之间那段等待没人接管**：启动页探测到应用端口可响应就调 `navigate_to_app`，而 navigate 一发起主窗画面就离开启动页；dev 模式下要等 next dev 首次编译（冷启动十几秒），这段等待里 WebView2 先给空白、连接被拒时给内嵌 Edge 错误页。**已有的 TCP 可达性校验防不住它**——连接被接受而首编译未完成时 `on_page_load(Finished)` 照样触发，交接就把错误页/空白顶出来；而主窗 `decorations: false`（标题行前端接管），
    页面没画出来时连右上角的关闭按钮都不存在，用户看到的是「窗口没有关闭按钮」。**别把它读成「壳没带 custom-protocol」**（那条起始画面就是错误页、且错误页永不消失）
  - 对策：已修：新增**主窗首帧看护** `watch_main_first_paint()`（壳侧每 250ms 探测主窗 URL/DOM，应用文档还没渲染出来就 `eval` 注入加载占位 `MAIN_LOADING_STUB_JS`），启动页（进度 / 日志 / 关闭按钮）在首帧之前保持可见；占位自带重贴定时器（对抗错误页换 DOM），由应用根布局挂载时经 `clearLaunchLoadingStub()` 收尾，交接时壳再清一次。`standalone` 模式不注入（内嵌 server 随壳就绪）。见 §1.4，回归测试见
    `tests/check-file-structure.test.ts` 的用例

- 症状：**启动完成之后**（启动页早已关闭）本地服务中途死掉，用户刷新（F5）后主窗停在 Edge「无法访问此页面 / ERR_CONNECTION_REFUSED」错误页上，**右上角连关闭按钮都没有**，只能去任务栏杀进程
  - 根因：**关闭按钮长在前端标题行里**：主窗 `decorations: false`，最小化 / 关闭由 `TitleBar` → `window-controls-client` 调 Tauri API 提供；错误页把前端内容整个换掉，按钮就没了。 的首帧看护只管**启动期**（启动页还在场的那段），交接完成后的再次加载没有任何出口
  - 对策：已修：`on_main_page_finished` 对**交接后**的再次加载按 TCP 可达性二选一——不可达（眼前即错误页）临时 `set_decorations(true)` 把原生标题栏借给主窗（原生条自带最小化 / 关闭，关窗仍走 `CloseRequested` → `closeKeepTray` 同一出口）；可达（应用恢复）`set_decorations(false)` 交还前端标题行，原生条不常驻。`navigate_to_app` 的 150s 安全网强制交换（主窗可能停在错误页）显示前同样先借。回归测试：
    `src-tauri/src/lib.rs` `window_startup_tests::error_page_always_leaves_a_visible_close_button`

- 症状：**release 壳编译失败**：`cargo build --release --features custom-protocol` 报 `error: proc macro panicked` → `failed to parse plugin global API script paths: Error("trailing comma", line: 8, column: 1)`，报错位置指向 `src-tauri/src/lib.rs` 的 `generate_context!()`
  - 根因：**报错位置指向的那一行是无关的**——真正被改坏的是 `tauri-build` 生成在 `src-tauri/target/` 下的 `out/__global-api-script.js`：插件全局 API 脚本清单由 `serde_json::to_string` 写成**紧凑单行** JSON（自身不可能带换行/尾逗号），而它后缀是 `.js`，于是 `pnpm format:write` 或编辑器保存时被 prettier 按 print-width **折成多行并补上尾逗号**，`generate_context!` 再用 serde_json 读就炸。6
    个插件 → 6 项 + 首尾两行 = 8 行，「line: 8」正是折行后的最后一项。`ls -l` 看该文件 mtime 与形状（多行 = 被格式化过）即可确认
  - 对策：已修：根级 `.oxfmtrc.json` 的 `ignorePatterns` 忽略 `src-tauri/target/`（oxfmt 不给 `--ignore-path` 时**只读 cwd 的** `.gitignore` 、 `.prettierignore`，同样看不到 `src-tauri、.gitignore` 里的 `、target、`，必须由根级配置兜。prettier 时代那份是根级 `.prettierignore`，它随 一起被删 ⇒ 忽略面迁到 `.oxfmtrc.json`，而引用它的那条用例当时没同批改、在主干上 ENOENT 崩了两天
    ——）。已经踩中的检出：`rm -rf src-tauri/target` 重编，或把该 JSON 还原成单行。回归测试见 `tests/check-file-structure.test.ts` 的用例：它现在**两侧同批跑** —— 仓库内那份未格式化的探针必须**不被点名**，同一份内容放在**仓库外**的对照组必须被点名且退 1；少了对照那一侧，「没点名」与「工具根本没跑起来」是同一个读数

- 症状：**release 壳编译失败**：`error[E0308]: expected u32, found u64` + `cannot multiply u32 by u64`（指向首帧看护的超时日志 `(PROBE_ATTEMPTS * PROBE_INTERVAL_MS) / 1000`）
  - 根因：**两个常量类型不同档**：`PROBE_INTERVAL_MS: u64` 而 `PROBE_ATTEMPTS: u32`，相乘时 Rust 没有 `Mul<u64> for u32` 实现。同族还有一条：`setup` 闭包要求 `'static`，按值引用局部变量时借用检查报 E0373（`closure may outlive the current function`），闭包需 `move`
  - 对策：已修：两常量统一为 `u64`；`setup` 闭包改 `move`。**这两条与 lint / tsc / 单测全绿并不矛盾**——它们只在真编 Rust 时暴露，所以另有门禁把「类型同档」钉住（同上回归测试）

- 症状：应用启动完成瞬间把窗口弹到最前面，打断用户正在看的别的内容（启动期间切出去干别的了）
  - 根因：**窗口交换只做 `show()` + `set_focus()`**：启动耗时期间用户可能已切走，加载完成照样抢前台。判据缺失——「用户刚点的启动」与「用户早就切走了」在旧实现里没被区分
  - 对策：已修：启动完成默认只 `show()`（窗口进任务栏）并 `request_user_attention` 请求任务栏闪烁提醒；是否给前台由启动器 `decide_foreground()` 判决并经 `COMFYAPP_FOREGROUND` 注入（见 §1.3），只有「前台本来就是本应用 / 显式冷启动 / 唤起已有实例」才给（双击启动同样不给，见下一行）。改的是 `src-tauri/src/**`、`Cargo.toml`（`tray-icon`）与 capabilities，**必须重编壳**：
    `cd src-tauri; cargo build --release --features custom-protocol`

- 症状：**`.env` 里写了 `COMFYAPP_PORT`，双击 `app.exe` 后启动页永远停在「正在等待本地服务就绪」，但 dev server 其实已经在另一个端口上跑着**
  - 根因：**壳没读 `.env`**：壳只看 OS 环境变量，于是按检出路径推导出另一个端口（如 3809）并**死等**，而编排器读 `.env` 在 3100 起 dev server —— 两边永远对不上。若 3100 又被另一份检出占着，还会叠一个 `EADDRINUSE`（两份现象混在一起更难归因）
  - 对策：已修：取值优先级四侧对齐（环境变量 → 检出 `.env` → 路径推导），壳侧收口到唯一出口 `single_instance::resolve_app_port_for_root()`，注入给编排器的 `COMFYAPP_PORT` 与壳自己导航用的端口同源；且**端口来源**（环境变量 / `.env` / 路径推导）落进编排日志与启动报告 —— 两侧对不上时能一眼看出该改哪一处。排查：看 `log/current/launcher/shell-launch.log` 的「拉起编排器…（端口 N，来源：…）」一行与启动报告的「应用端口」行；
    两侧来源不一致就是口径分家。见 §1.1.1，回归测试 `tests/shell-self-launch.test.ts` 的「端口解析：.env 必须对壳可见」用例组

- 症状：**启动/构建卡在「端口被别的进程占用」上，改端口只能绕开、查不到是谁占着**；`.env` 里把 `COMFYAPP_PORT` 写成了用户固定的端口，而该端口上前一次的 dev server 并未干净退出
  - 根因：**兜底回收一条都没跑**：会话锚点（`run/launcher-session.json`）在正常收尾时已清掉，而 `pidBelongsToRoot` 按「命令行里有没有出现过检出根路径」判定——`pnpm dev -p N`（缺省端口链路）与 `pnpm exec next dev --turbopack` 两条命令行里都没有检出根路径，于是本检出自己的残留被判成「别的检出 / 别的程序」，按 §1.4 只提示不回收
  - 对策：已修：端口归属补第 ② 层**应用服务自证**（`portOwnershipVerdict`，`launcher-core/orchestrator.mjs`）——命令行跑的是本仓库的 `scripts/dev.mjs` / `scripts/start.mjs` 或 `next dev` / `next start` CLI 即认定为本检出残留；并由 `usesExplicitPort()` 收窄到**显式端口**（缺省解析链无法与别的检出区分，一律不碰）。见 §3.3，回归测试 `tests/dev-launcher-port-reclaim.test.ts`

- 症状：上面这条修完、重编壳后**启动仍然抢前台**（回归）
  - 根因：**交接瞬间 Windows 自己把前台放行给了主窗**，壳里那条「不抢前台」根本管不到：①启动页窗口是 `WS_EX_TOOLWINDOW`，不产生任务栏按钮；主窗 `show()` 时任务栏按钮首次创建，Windows 按「新窗口 + 用户刚启动」放行前台（实测日志就是 `show_main_window_without_focus` 里 `is_focused()` 一开始就为 true）；②旧实现「无条件调一次 `set_focus()` 再看结果」——窗口已被系统放行，这次调用必然「成功」，反而把「不抢前台」演成了「一定给前台」；③启动期的
    `decide_foreground()` 只判一次，用户切去干别的几分钟后「双击入口还在前台」这条早已失真
  - 对策：已修（两段）：①壳侧只在 `request_focus` / `COMFYAPP_FOREGROUND=1` 时才调 `set_focus()`，不再无条件试探；②新增交接复核进程（`scripts/devtools/win32-window-focus.py`，由 `spawn_foreground_watch()` 在主窗口可见时拉起）：不该给就给前台**还回去**（`SendInput` 无副作用 Alt + `SetForegroundWindow`），该给就拿到手（含键盘焦点）。判决表与结论见 §1.3，回归测试见
    `tests/check-file-structure.test.ts`。诊断入口：`log/current/launcher/foreground-watch.log`

- 症状：**双击启动完成后主窗弹到最前；点回别处遮盖它，马上又被强拉到最前（同一此启动被打断两次）**
  - 根因：**启动期判决把「前台是双击入口」放行了**：`decide_foreground()` 曾把「前台是 explorer / 启动器自身」判为允许（理由是「用户刚点过启动」），双击启动因此恒得 `COMFYAPP_FOREGROUND=1`——壳在交换窗口时 `set_focus()` 弹到最前（第一次）；用户点回别处后，交接复核进程按「启动期判决允许 = 用户就在等」执行 `give` 又把前台强拉回来（第二次）。而「双击之后切去干别的」正是常态：等几十秒后正式窗口冒出来时，「双击入口还在前台」这条判据早已失真
  - 对策：已修：①判决表删去「双击入口」分支——双击启动一律 `COMFYAPP_FOREGROUND=0`，窗口进任务栏 + 闪烁提醒；显式给前台只剩 `--foreground` / `--cold-start` / 唤起已有实例；②主窗 builder 加 `focused(false)`：tao 据此把首次 `show()` 走 `SW_SHOWNOACTIVATE`，从源头掐掉「`show()` 自带激活语义被 Windows 当新窗口放行前台」的路径（无激活就无需复核进程去「还」）。改了壳（`src-tauri/src/**`）必须重编壳才对双击 exe
    生效（当时另有一层 Python 启动器要单独打包，那条链连同 `build-launcher*.ps1` 已全部移除）；回归测试见 `tests/check-file-structure.test.ts` 的「启动链路『不抢前台』判据」用例组（**该「双击启动一律不抢」已被现行判据反转**：用户没让出前台就给前台，见本表末行与 §1.3）

- 症状：**双击后启动页被文件资源管理器等窗口压在后面**（用户看得到启动页露出的一个角，但不在最前面）；用户反馈「这不正常，应该显示在前面才对」
  - 根因：**把「应用窗口」的「不抢前台」策略套在了启动页上**：启动期判决为防打断用户，双击启动一律不给前台，壳侧 `show_main_window_without_focus()` 于是只 `show()` + 任务栏闪烁。这条对**几十秒后才冒出来**的应用窗口是对的（用户可能早已切走），但启动页是用户**刚刚双击下去**的直接反馈——不给前台的结果就是启动页出现在 Explorer 后面
  - 对策：已修（启动页单独一套判据，与主窗那套**不合并**）：① 判定收在纯函数 `should_front_splash()`（`scripts/devtools/win32-window-focus.py`）——只抢**首次可见**那一下，one-shot，复用已验证可靠的 `focus_window()`（Alt + `AttachThreadInput`）；② 壳侧 `bring_splash_to_front()` 在 `setup_splash_window` 里做一次本地 `set_focus()`（启动页建出来时壳本就是前台进程，无须等其它进程）。改的是
    `src-tauri/src/**` 与判据脚本：**必须重编壳**（`cargo build --release --features custom-protocol`）；回归测试见 `tests/check-file-structure.test.ts` 的「启动页首次可见时被带到前台」用例

- 症状：**启动失败但「看不出哪有问题」**：启动页弹「启动进程 dev-launcher.mjs 提前退出（exit=1）」，`dev-launcher.log` 里 `dev server 已启动（PID …）` 后**两秒**就是 `dev server 自身退出（exit=0）`，`最近 stdout` 只有一行 `[dev.mjs] COMFYAPP_PORT=…`、stderr 全空（第五轮）
  - 根因：**两个缺陷叠加**：① `scripts/dev.mjs` 写死 `spawnSync("pnpm.cmd", …)`，Windows 上批处理只有 cmd.exe 会解释、Node 起它必失败（`EINVAL`），于是 `result.status === null`，旧代码 `process.exit(result.status ?? 0)` 把它读成**成功退出 0** —— dev server 静默消失，Next 一行输出都没有（判据见 §2.1.1，只是「起服务那一层」没复用）；② 收尾函数还按文件名字典序重找「最近一份」nextjs 日志（历史 `_`
    命名排在现 `T` 命名之后），弹窗给的路径恒定指向**上一次运行**的文件，用户照过去看自然是别的现场
  - 对策：已修：① 内层 spawn 一律经 `shell.mjs` 的 `pnpmInvocation()`（形态判据唯一出口），并把「命令没起来」（`result.error`）与「跑完非零退出」分开报、打印真实命令；② 本次运行的 `nextOut` / `nextErr` **直接传入**收尾函数（`lastNextLog` 删除），失败弹窗再补一段 **dev server 自己的输出尾部**（取 `log/current/nextjs/nextjs-stderr-*.log` 里 **mtime 最新**的一份）与自查入口 `pnpm check:toolchain`。
    见 §2.1.6；回归测试见 `tests/dev-launcher-toolchain-gate.test.ts` 与 `tests/dev-launcher-downstream-exit.test.ts`

- 症状：**Windows 上 `format:ratchet`（历史命令）/ `pnpm check:all` 直接崩：`[format] 无法执行 prettier:spawnSync pnpm.cmd EINVAL`**
  - 根因：**门禁脚本自己拼了 pnpm 可执行名**：`scripts/gates/check-format.cjs` 写着 `process.platform === "win32" ? "pnpm.cmd" : "pnpm"`，而那正是 §2.1.1 早已判定「Node 起不来」的批处理形态（只有 cmd.exe 解释批处理，实测 `EINVAL`）。第五轮只修了「起**服务**」那一层（`dev.mjs` / `start.mjs` / `analyze-bundle.mjs`），门禁与工具脚本没进那份清单，于是同一个坑换了地方复发 ——
    且同族脚本（`check-reformat-only.cjs`）的失败形态是**静默**的（每个文件都退回「无法判定」，门禁一声不吭地失效）
  - 对策：已修（§2.1.7）：`shell.mjs` 新增 `runPnpmSync()`，与 `pnpmInvocation()` 一起构成「Node 起 pnpm」的唯一出口；`check-format.cjs` / `check-reformat-only.cjs` / `check-app-port-vectors.cjs` / `repair-imports.cjs` / `heal-db.cjs` / `db-push.mjs` / `quality-gate.mjs` / `run-tests.mjs` / `generate-docs.mjs` /
    `build-desktop.mjs` 全部改走它，失败时打印 `error.code` + **实际命令** + 自查入口；回归护栏改为**按形态全仓扫描**（`tests/dev-launcher-toolchain-gate.test.ts`：出现 `pnpm.cmd` 字面量 / 平台三元 / 裸起 pnpm 即失败），新增脚本自动落在判据内（它当场抓出了漏改的 `repair-imports.cjs` 与 `heal-db.cjs`）

- 症状：**启动页一出现就自己最小化进任务栏**（用户没点任何按钮，只能从任务栏还原回来看进度）
  - 根因：**把「探测」写成了「执行」**：splash 页脚本加载即调 `probeWindowCommands()`，用 `invoke('win_minimize')` 探壳兜底命令是否就位——但 IPC 命令没有 dry-run，`invoke` 就是**真的执行**，启动页刚显示就把自己最小化了
  - 对策：已修：删除启动期探测（对有副作用的命令无法无损探测）；「壳过期」的判定改由用户真正点最小化/关闭按钮时的三条互补路径承担（窗口 API / 内联 onclick / 壳命令 `win_minimize`·`win_close`，全失败时消息区给可见提示，见 07 §7.18.7）。改的是 `splash-assets/**`（编译期内嵌），**必须重编壳**：`cd src-tauri; cargo build --release --features custom-protocol`

- 症状：**双击启动后正式窗口一直待在后台 / 任务栏**（用户就守在启动页前面、什么也没做也一样；窗口只在任务栏闪烁）
  - 根因：**执行段缺「用户有没有让出前台」这条判据**：启动期判决只看「双击入口还在不在前台」——那是一条几十秒后必然失真的判据，于是双击启动恒得「不给前台」；交接时窗口一律只 `show()` + 闪烁提醒，用户「一直等在启动页前面」与「切去干别的了」被当成同一回事
  - 对策：已修（§1.3）：执行段（`show_main_window_without_focus()`）在**任何窗口动作之前**采样 `shell_owns_foreground()`（本壳的任一窗口此刻是否 `focused`）——前台还在本壳的窗口上 = 用户没让出前台 = 他还在等，就 `set_focus()` 把前台给他；只有前台已换成别人的窗口才「只显示、不激活 + 任务栏闪烁提醒」。采样必须早于 `show()`：交接时 Windows 会把刚显示的主窗当「新窗口」放行前台，显示之后再问就分不清「用户还在等」与「系统自己给的」。改的是
    `src-tauri/src/**`，**必须重编壳**（`cd src-tauri; cargo build --release --features custom-protocol`）；回归测试见 `src-tauri/src/lib.rs` 的 `foreground_is_granted_unless_the_user_yielded_it`

- 症状：**启动页「查看日志」往上翻看早期编排输出，每 1.5 秒就被拽回最新一行**（读不下去，也选不中要复制的那几行）
  - 根因：**刷新时没有「用户有没有接管滚动」这个判据**：`renderLog` 无条件 `logPanel.scrollTop = logPanel.scrollHeight`，而面板每 1.5s 轮询一次 `get_launch_log` —— 用户上翻的那一刻起，每次轮询都把他正在读的那几行抽走。启动页是**编译期内嵌的独立页面**，既不在 `src/**` 的 P21 硬闸（「视图里自写滚动贴底」）扫描面里，也没有任何用例跑过它的脚本，所以这条一直没被判据拦下
  - 对策：已修（07 §7.18.6）：贴底判据与全库其余日志面板同源——距底 < 32px（`NEAR_BOTTOM_PX`）才算仍跟随，上翻后刷新**一个像素都不动**，并在面板右下角浮出「↓ 回到最新」（硬规则 4 的可见出口；按钮常驻 DOM 只切 `data-visible`，定位上下文在外层 `.log-panel`、滚动容器是内层 `.log-scroll`）。改的是 `public/splash.html`（源）与两份副本（编译期内嵌），**必须重编壳**：
    `cd src-tauri; cargo build --release --features custom-protocol`。回归用例 `tests/splash-log-scroll-follow.test.ts`（在 jsdom 里真跑内联 `<script>`，反向验证：改回无条件贴底即红）
