# 启动与构建流程规范

> 适用范围：桌面壳（app.exe）启动链路、dev server、桌面壳编译与生产构建。
> 2026-09-02 依据当日五类启动故障的复盘制定。改流程前先读本文；改完流程必须更新本文。
> AI 协作：本仓库根的 `AGENTS.md` 会在编码代理会话开始时自动加载，并把本文列为
> 强制前置阅读；修改硬规则时必须同步 `AGENTS.md` 的摘要。

> **占位符约定**：本文中 `{{...}}` 形式的占位符代表文档引用的真实值（如可执行文件名、地址），
> 真实值由 `pnpm doc:check` 运行时从源码/配置动态提取并核对。占位符语义见
> [`docs/reference-facts.md`](../reference-facts.md)。改动上游源码后可运行
> `pnpm doc:check` 检查本文是否有值未同步。

## 1. 启动链路与分层职责

启动**只有一个入口**：双击 src-tauri\target\release\app.exe
（ISSUE #784 的第二轮把 Python 启动器 `start-tauri*.exe` 整体移除）。
所有编排都收敛到同一份实现（`scripts/dev-launcher.mjs`）：

```
双击 src-tauri\target\release\app.exe（**唯一入口**，没有第二层启动器）
  │  壳自己承担的启动职责（src-tauri/src/shell_launch.rs）：
  │    · 单实例判定与「唤起已运行实例」（single_instance）
  │    · 运行模式：检出里有编排器 → prebuilt，没有 → standalone
  │    · 起编排器、认亲、退出时回收整棵树 + Job Object 兜底
  │    · 失败出口：写 run/launch-status.json，启动页显示原因
  ▼
node scripts/dev-launcher.mjs --mode prebuilt        （Windows 侧入口是 scripts/dev-launcher.ps1）
  │  职责：预检（依赖/壳时效）、进程编排、日志体系、进程树回收 —— **全平台唯一实现**
  ├─▶ src-tauri\target\release\app.exe（Tauri 壳，秒出窗口）
  │     ⚠️ 「双击壳 = 壳自己起编排器 = 编排器又起壳」是**同一形态的两条路径**：
  │        自编排那次双击不会再起第二个壳（它这次只负责编排），见 §1.5 的说明。
  │     职责：splash 窗口展示启动进度（读 run/launch-status.json）
  │           + 「查看日志」面板（读 log/ 下启动器日志尾部，get_launch_log 命令）
  │           + 无原生标题栏（decorations: false）：窗口右上角自绘
  │             最小化 / 关闭（三条互补路径：监听 / 内联 onclick / 应用命令
  │             win_minimize·win_close——只挂一条就是「点了没反应」，规范 07 §7.18.7）；
  │             开窗就是「内容多大窗口多大」的紧凑档，
  │             展开日志时由 set_splash_compact 把窗口调到展开档（§7.18.7）
  │           + main 窗口隐藏待命；splash 探测就绪后 navigate_to_app 交换窗口
  │           （交换前做 TCP 可达性校验，失败进入重导航循环——WebView2 对导航
  │           失败同样触发 on_page_load Finished，不校验会把 Edge 错误页
  │           当成应用界面显示）
  │           + 交换窗口**只在「用户已手动让出前台」时才不抢前台**（此时窗口安静
  │           进任务栏、不闪烁，见 §1.3.1）：用户在启动期没切走（前台还在本壳的
  │           窗口上）他就还在等，加载完成必须把前台给他。另有两条明确给前台的通道：
  │           显式注入 COMFYAPP_FOREGROUND、「唤起已运行实例」（单实例的焦点事件），
  │           见 §1.3
  │           + 用户关闭启动页（右上角 ✕）而主窗尚未显示 = **放弃本次启动，
  │           整个壳进程直接退出**：主窗是隐藏待命创建的，只关 splash 会留下
  │           看不见窗口的壳进程（任务栏残留、dev server 继续被拉起、稍后还会
  │           自己把主窗弹出来）；壳退出即回收编排器（它是壳的子进程），
  │           编排器再回收它那棵树（正常交接时主窗已显示，不触发这条退出路径）
  └─▶ node scripts/dev.mjs（与 beforeDevCommand 同形；#4155 起 server 链不经
        pnpm）→ node …/next/dist/bin/next dev（127.0.0.1:<解析端口>，见 §1.1；
        本检出缺省 = 路径推导值，静态兜底才是 3100）
        就绪后 splash 调 navigate_to_app → main 加载 /（入口即根路径，#4957）→ 交换窗口
```

分层边界（不要越层做事）：

- **Python 启动器已移除**（ISSUE #784 第二轮）：它原先的职责分给了两处 ——
  「起编排器 / 认亲 / 回收」进壳（`shell_launch.rs`），「双击入口与开发入口」进
  `.ps1`（`tools/start/start-tauri.ps1` / `start-tauri-dev.ps1`）。**不要再包第二层
  exe**：多一层就多一个「关掉它窗口并不让它退出」的常驻进程，也是历史上
  「产物目录被锁住、提示指不出占用者」那类事故的温床（§7.1.2 的判据随之删除）；
- **`scripts/dev-launcher.mjs`** 是唯一的进程编排者：启动、预检、清理都在这一层
  （**全平台同一份**，见 §3）。`scripts/dev-launcher.ps1` 只是它在 Windows 侧的
  **调用入口**（定位项目根 → 转交 → 透传退出码），不含任何编排逻辑；
- **Rust 壳**负责窗口与导航，**外加**编排宿主（双击 app.exe 时，见 §1.5）：
  此时壳是编排器的父进程，起它是为了「双击一个 exe 就能用」，而不是把编排搬进
  Rust —— 起什么、怎么起、怎么回收都写在 `src-tauri/src/shell_launch.rs`，
  编排本身仍是 `dev-launcher.mjs` 那一份；
- 任何一层失败都必须有人类可见的出口（弹窗/窗口内提示），禁止只写文件。

### 1.1 端口统一配置（COMFYAPP_PORT）

应用端口**不做硬编码**，取值优先级（解析的唯一事实源：Node 侧
`scripts/app-port.mjs` / PowerShell 侧 `scripts/app-port.ps1`）：

1. `.env` 显式 `COMFYAPP_PORT`（每个检出各自的 `.env`；要固定端口、例如与
   其他应用冲突时配置，改一处、重启应用即可）；
2. **按检出路径稳定推导**——对检出绝对路径（反斜杠转正斜杠、转小写、去尾
   斜杠）的 UTF-8 字节取 FNV-1a 32 位哈希，映射到 3200~3999 区间内的固定
   端口；同一检出恒定同端口，多份检出并行开发互不冲突（见 §1.4）。
   **规范化只对相对路径做 resolve**（绝对路径原样处理）：Node 的
   `path.resolve` / Python 的 `os.path.abspath` 语义都是「相对当前工作目录
   解析」，无条件调用会把 `F:\AI\...` 在 Linux 上拼成 `/workspace/f:/...`
   —— 同一检出在不同 cwd / 平台推出不同端口，「恒定同端口」直接失效。
   四侧实现见下方「推导算法是跨语言约定」；
3. 兜底 `3100`：仅在路径推导不可用的异常情况，也是 `tauri.conf.json` 静态
   `devUrl` 的编译期兜底值。

各层读取来源：

| 层                        | 读取方式                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dev-launcher.mjs          | `scripts/app-port.mjs` 的 `resolveAppPort`，用于 dev server 的显式端口（编排器以 `node scripts/dev.mjs -p` 直启，ISSUE 4155）、健康检查、端口占用回收、`COMFYAPP_DEV_URL`（`.ps1` 只是入口，出口径同一处）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| shell_launch.rs（自编排） | `app_port_for_root()`（= `single_instance::resolve_app_port_for_root()`，**唯一出口**）解析端口并注入 `COMFYAPP_PORT` 给编排器；`COMFYAPP_DEV_URL` 由编排器按同一端口拼。启动报告与编排日志一并给出**端口来源**（环境变量 / `.env` / 路径推导）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Rust 壳（lib.rs）         | `default_dev_url()` 经同一出口 `single_instance::resolve_app_port()` 解析（**不再自己读环境变量** —— 那会漏掉 `.env`）；`spawn_sidecar` 用的是 `pick_free_port()`（standalone 内嵌 server 由壳自持，与 dev 端口无关）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| tauri.conf.json           | `beforeDevCommand: node scripts/dev.mjs`，经 `scripts/app-port.mjs` 解析端口后启动 next dev                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm dev` / `pnpm start` | 统一经 `scripts/dev.mjs` / `scripts/start.mjs` → `scripts/app-port.mjs` 解析端口，再显式传 `-p` 与 `-H` 给 next。**`dev` 与 `start` 都必须经脚本**：裸 `next dev` 会落 Next 默认的 3000，与 .env / 路径推导 / Playwright / 启动器找的端口对不上（2026-09-14 修 `dev` 一侧，`start` 此前已修）。监听地址统一由 `scripts/launcher-core/next-listen-host.mjs` 解析：两个脚本缺省都显式传 `-H 127.0.0.1`（默认只绑回环，无鉴权 `/api/mcp` 写端点不对局域网暴露）；仅显式传 `-H/--hostname` 指定非回环地址（如 `-H 0.0.0.0` 做局域网联调）时放行并打印风险提示（此时应用内控制台 `/api/console/run` 直接 403：`Host` / `Origin` 是客户端自报的、可被任意远端客户端伪造，故非回环监听下整条控制台路由关闭）。实际 `-H` 值经 `COMFYAPP_LISTEN_HOST` 交给 Next（`LISTEN_HOST_ENV_KEY` 唯一出处在本模块），控制台准入的第一道判据读它；具体主机名 / IP 还会由 `allowedHostsEnvValue()` 写进入口 Host 白名单 `COMFYAPP_ALLOWED_HOSTS`（入口闸对每个请求校验 `Host`，判据在 `src/lib/network/request-host-allowlist.ts`；通配地址不是可判等的 Host 名，须由使用者在 `.env` 列出真正会出现在 `Host` 里的地址）。两份脚本起 next 均为**直启 bin**（`process.execPath + resolveNextBin`，server 链不经 pnpm，`pnpm exec` 那一跳的 shim 冷启从链上摘掉；bin 落点由 next 自己的 `bin` 字段回答）。`dev.mjs` 的 `-p` / `-H` 供 Windows 启动器显式覆盖，Linux / CI 直接 `pnpm dev` 即走解析值 |
| Playwright                | `playwright.config.ts` 经 `scripts/app-port.mjs` 解析，与 webServer/baseURL 同源                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| agent:* CLI               | `scripts/platform/*.mjs`（agent:film / agent:status…）经 `scripts/app-port.mjs` 的 `resolveAppPort(resolveRepoRoot())` 解析默认地址，CLI 不自带端口常量；`--url` 可覆盖，连不上时报错念出解析到的端口与覆盖办法                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 前端 tRPC                 | `process.env.COMFYAPP_PORT ?? process.env.PORT ?? 3100`（服务端运行时 env 由启动链路注入）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

> **一切需要连应用的工具都经 `resolveAppPort`**：CLI / 脚本不得自带默认端口常量，也不得写死
> `127.0.0.1:<端口>` —— 换检出或改 `.env` 后必然连不上（agent:film 曾写死 3000，而应用
> 永不监听 3000）。默认地址由同一解析器给出，`--url` 一类旗标只做显式覆盖。
>
> **推导算法是跨语言约定**：Node / PowerShell / Python / Rust 四侧实现必须逐字节
> 一致（FNV-1a-32），任一侧改动必须四处同步；四侧读**同一份**共享校验向量
> `tests/fixtures/app-port-vectors.json`（`vectors` = 推导、`envVectors` = `.env`
> 单值解析），由 `scripts/gates/check-app-port-vectors.cjs`（pre-commit 的 D 组「端口推导跨语言一致性」这一步）、
> `tests/app-port.test.ts` / `tests/app-port-cross-language.test.ts` 与
> `src-tauri/src/single_instance.rs` 的单测共同锁住。
>
> **撞槽出口（承接单 7189）**：800 个槽下不同检出仍可能撞进同一槽 —— 推导公式
> 四侧不改，出口在起服务之前。主端口被 `foreign` 占着时 `reconcilePort()` 返回
> `blocked`，由 `scripts/launcher-core/port-collision.mjs` 给占位者定性（另一份
> 检出的应用服务 / 另一个 Next 应用服务 / 其它程序）：编排器**不继续起 dev
> server**，把撞槽说明与一条实测空闲的 `COMFYAPP_PORT=<候选>` 出口写进
> `run/launch-status.json`（双击链路由启动页显示多行错误）；`pnpm dev` /
> `pnpm start` 直连入口起 Next 之前也做同一份预检（探测不可用时放行，不把启动
> 挡在探测坏掉上）。不抢端口、不杀外来进程（§1.4 / §1.7），也不自动顺延改端口
> （壳 / 启动页 / Playwright 各自读端口，自动顺延等于另造一套协调机制）。
> 判据 `tests/port-hash-collision.test.ts` / `tests/port-hash-collision-reconcile.test.ts`。

#### 1.1.1 「谁读 `.env`」与「端口来自哪一条」（ISSUE #821）

**`.env` 的 `COMFYAPP_PORT` 必须对链路上每一侧都可见**，包括**不经过 Node 的壳**。
原先壳只认 OS 环境变量：用户在 `.env` 里写死 `COMFYAPP_PORT="3100"` 时，编排器按
`.env` 在 3100 起 dev server，而壳按检出路径推导出 3809 并**死等** —— 两边永远
对不上（若 3100 又被另一份检出占着，还会叠一个 `EADDRINUSE`）。现象是启动页一直
停在「等 dev server」，而服务其实在另一个端口上跑着。

三条修法（缺一条这条链就还不闭合）：

| 环节               | 判据                                                                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **取值优先级单点** | 环境变量 `COMFYAPP_PORT` → 检出 `.env` 的 `COMFYAPP_PORT` → 按检出路径推导。四侧（`app-port.mjs` 的 `resolveAppPort` / `app-port.ps1` 的 `Get-AppPort` / `app_port.py` 的 `resolve_app_port` / `single_instance.rs` 的 `resolve_app_port_for_root`）**逐条对齐**    |
| **壳侧唯一出口**   | 需要端口的地方一律调 `single_instance::resolve_app_port_for_root()`（`shell_launch::app_port_for_root()` 是它的转发）。**不许**再出现 `derive_app_port_for_root(project_root)` 这种「直接跳到第 ③ 步」的调用点 —— 那就是第二份口径，`.env` 一旦被写死端口就立刻分叉 |
| **来源可归因**     | 解析结果带来源（`PortSource::Env` / `DotEnv` / `Derived`），落进编排日志（`log/current/launcher/shell-launch.log`）与启动报告的「应用端口」一行。**只写数字的现场在两侧对不上时归不了因**：看不出是 `.env` 写的还是路径推出来的，而修法完全不同                     |

> **为什么壳不能只信环境变量**：双击链路里壳是编排的**宿主**而非客户端 —— 编排器
> 继承的是**壳注入的**环境，不是用户 shell 里那份。用户能改的只有检出里的 `.env`，
> 所以「谁在监听」这件事必须以 `.env` 为准。上游显式注入（终端 / 脚本传
> `COMFYAPP_PORT`）仍然最权威，`.env` 不覆盖它。
>
> **`envVectors` 是与 `vectors` 并列的第二组共享向量**：`.env` 单值解析的形态
> （成对引号 / 行尾注释 / 整行注释 / 键名子串 / 空值）四侧必须一致 —— 任一侧对
> 「带引号的 `"3100"` 算不算 3100」理解不同，用户写死的端口就只对一部分进程可见，
> 又回到上面那条「两边永远对不上」。实测这条也很脆：PowerShell 的 `-split "=", 2`
> 与 Node 的正则对「值里含 `=`」的处理就曾不同。
>
> **「值是不是一个整数」这一格同样脆，且两侧的判据形状不同**（ISSUE #1941）：
> Node 侧 `readEnvPort` 曾直接用 `Number.parseInt(value, 10)`，而它**吃前缀**
> （`"3100abc"` → 3100、`"3100.5"` → 3100）；另三侧是整串解析（Python `int()` /
> Rust `parse::<u16>()` / PowerShell `[int]::TryParse`），给的是「未配置」。
> 于是用户在 `.env` 里手滑写成 `COMFYAPP_PORT=3100abc` 时，Node 侧在 3100 起
> dev server、壳按路径推导去等另一个端口 —— 与 ISSUE #821 同一个现象，入口不同。
> 收口在 `parseDotEnvPortValue()`（`scripts/app-port.mjs`）：**trim 后整串必须匹配
> `^\+?[0-9]+$`** 且落在 1..=65535。三处细节按另三侧的实测形状定，别凭直觉改：
> 前导 `+` **要收**（三侧都收）、Unicode 数字位 **不收**（只有 Python 的 `int()` 收，
> 收它等于把 Node 单独翘起来）、越界按「未配置」退回路径推导而不是兜底 3100
> （否则多检出会撞同一个端口）。四处调用点（`readEnvPort` /
> `check-app-port-vectors.cjs` / `tests/app-port-cross-language.test.ts`）一律走这
> 一个出口，**不在门禁与用例里另抄一份 `/^\d+$/ + parseInt`** —— 实测那次就是抄件
> 与实现漂了：`+3100` 三侧都收、抄件不收，于是抄件把实现判成红的。

> **为什么 `pnpm start` 也要经脚本**：`next start` **不认 `COMFYAPP_PORT`**（只认 `PORT`）。
> 默认端口由 3000 改成 3100 那次只改了 config 与文档，`pnpm start` 仍会回落到 Next 的
> 默认 3000 —— 而 Playwright 的 `webServer.url` 与 `baseURL` 都按 3100 找服务，CI 的
> E2E 因此长期起不来（`Timed out waiting 180000ms from config.webServer`，2026-09-12
> 定位）。`scripts/start.mjs` 与 `dev.mjs` 对称：同一端口解析 + `next start -p`，
> 保证「一处配置、dev 与 prod-start 两条链路一致」。

> **端口有两条链路，数值经常不相等，别混用**（ISSUE #489）：解析链是
> `pnpm dev` / `pnpm start` / `tauri.conf.json` 的 `beforeDevCommand` / Playwright ——
> 它们都经 `scripts/dev.mjs` / `scripts/app-port.mjs`，缺省拿到的是**路径推导值**
> （3200~3999）；静态链是 `tauri.conf.json` 的 `build.devUrl`（缺省写 3100）——
> 它是**编译期内嵌的兜底值**，正常启动时被壳注入的 `COMFYAPP_DEV_URL` 覆盖。
> 结论：**文档描述 `pnpm dev` 时写 3100 = 写错**（实测某检出推导为 3311，
> 照 3100 打开即 `ERR_CONNECTION_REFUSED`），必须写控制台打印的
> `[dev.mjs] COMFYAPP_PORT=<n>`；反之描述壳的兜底行为时，3100 才是对的。
> 两条事实在登记表里是分开的（`dev.port` / `dev.port.derived`，见
> [reference-facts.md](../reference-facts.md) §1.1），`pnpm doc:check` 会按文档各自
> 所属语境核对，防「用静态值给解析链文档背书」这类漏网。

> **推荐双击 `app.exe`**（等价入口：`tools/start/start-tauri.ps1`）：壳自己
> 按检出路径解析端口、注入 `COMFYAPP_PORT` / `COMFYAPP_DEV_URL`，`tauri.conf.json`
> 的静态 `devUrl` 仅是编译期兜底，不参与主导航。若绕开壳直接 `pnpm tauri dev`
> 且改了端口，需同步修改 `build.devUrl` 指向新端口。

### 1.2 comfy-cli 运行环境（脚本侧，按需执行）

raw UI-format（liblib 子图）工作流由 `src/lib/comfyui/executor-cli.ts` 交给项目内的
comfy-cli 做 UI→API 转换，解释器固定为 `<项目根>\python-venv\comfy-cli` 下的解释器
（读侧 `src/lib/comfyui/comfy-cli-python.ts` 按平台认 `Scripts\python.exe` / `bin\python`）。
**逻辑全部在 `scripts/devtools/setup-comfy-cli-venv.mjs`**（跨平台唯一实现，ISSUE #2197）；
`scripts/devtools/setup-comfy-cli-venv.ps1` 是 Windows 薄壳入口（定位项目根 → 调用 .mjs，
硬规则 12 形状）。原先由 Python 启动器在每次启动时后台触发它；启动器移除后按需手工执行
（`pnpm setup:comfy-cli-venv`，或双击入口；`--force` / `-Force` 跳过节流）：
POSIX 上 `python3 -m venv` 缺 `ensurepip`（Debian/Ubuntu 系在单独的 `python3-venv` 包里）
时，脚本打印可复制的安装指引后非零退出 —— **不静默安装**（装系统包要 sudo，不是脚本
该做的事；Windows 侧的 Python 安装同样由人做，两侧对称）。

| 环境状态                         | 动作                                                         |
| -------------------------------- | ------------------------------------------------------------ |
| venv 缺失 / `comfy_cli` 不可导入 | 建 venv → 升 pip → 装 comfy-cli + comfy-mcp                  |
| 已就绪，`comfy_mcp` 不可导入     | 补装 `comfy-mcp`（工作区 MCP 用；失败只记日志不阻断，#4521） |
| 已就绪，版本落后 PyPI            | `pip install --upgrade comfy-cli`，状态写 `phase=upgrade`    |
| 已就绪且已是最新                 | 只记日志，零副作用                                           |

`comfy-mcp`（PyPI 包，工作区 MCP 服务器 `comfy-mcp` 的入口 exe 由它提供，ISSUE #4521）
随同一 venv 引导就位：venv 首建时与 comfy-cli 同批安装，旧检出的 venv 缺 `comfy_mcp`
时在「已就绪」路径自动补装；它只服务 MCP，安装失败不阻断启动，仅记日志并给出手工
补装命令。

**工作区 MCP 配置侧的前置**（`.mcp.json` 的 `comfy-mcp` 项）：那里登记的是上面的
exe 路径，而 exe 由本引导产生。新检出 / 从没跑过应用时 exe 不存在，**不等于 MCP
不可用**——先执行 `pnpm setup:comfy-cli-venv`（幂等，已就绪时零副作用），等 exe
就位后再看连接状态。其它 MCP 客户端（如 Qoder）按其自己的配置文件指向同一 exe 即可，
装好前不要把它当成失效配置（本仓登记的 MCP 配置是 `.mcp.json` 与 `.qoder/settings.json`）。

**使用边界（与工坊 MCP 分工）**：`comfy-mcp` 默认指向应用自管 ComfyUI 的同一端口
（`127.0.0.1:8188`），只用于选模型、读模板、调试单个工作流；做片（要任务历史、耗时 /
产物登记、计入 run 花费上限、受应用串行调度）走 `.mcp.json` 的 `comfy-workshop` 或
`comfy film` CLI。执行器入队前会读 `/queue` 区分本应用未收口的 prompt 与外部 prompt，
发现外部任务时只记日志并在界面提示「ComfyUI 里有外部任务」，不驱逐（规范：只提示）。

硬约束（改这条链路前必读）：

1. **不要因为「venv 已存在」就早退**：venv 存在也必须跑脚本，否则它一旦建好就再也
   不会升级，用户会长期停在有缺陷的旧版本上（1.17~1.19 的子图覆盖失效即此类）。
2. **版本检查必须节流**：默认 24h 一次（状态落 `run/comfy-cli-upgrade-check.json`，
   `{ last_check_at, installed, latest }`），手工执行用 `-Force` 跳过节流。启动是高频动作，
   不节流等于每次启动都联网问 PyPI。
3. **查不到最新版 / 升级失败都不得阻断启动**：离线是常态，venv 仍可用旧版本；
   降级路径要有日志（`log/current/tools/comfy-cli-setup.log`）与状态 message 出口。
4. 日志与状态文件沿用 §4 布局：`log/current/tools/comfy-cli-setup.log`、
   `run/comfy-cli-setup.json`（`{ phase, message, done, error, updated_at }`）。

**执行链的提交参数（comfy-cli v1.24+）**：`executor-cli.ts` 的 `comfy run` 固定带
`--wait`（进度与收口事件经 stdout NDJSON 流回，是进度/收口流水线的承重参数），并支持
`--output-node-ids`（可重复）做部分执行：工作流库「实际使用」页签勾选输出后只跑
目标分支及其依赖子图。**不带 `--client-id`**（ISSUE #4599）：comfy-cli 1.26.0 起把它按
「借用的 client id」处理——本次运行的事件会定向给那个 client，`--wait` 下 cli 自己的
watcher socket 收不到事件（静默挂到超时），因此 cli 提前拒绝该组合
（`client_id_rejected`，reason=wait）。ComfyUI 侧对账改用 cli 在 `queued` 事件里回报的
自生成 `client_id`，由 `executor-cli-stream.ts` 带进提交成功日志行。参数构造收在纯函数
`buildComfyCliRunArgs`，部分执行回执
（`partial_execution` / `partial_execution_targets_ignored`）由
`executor-cli-stream.ts` 落进任务日志。排查顺序与命令示例见
`docs/guides/comfy-cli-debug.md`。

### 1.3 启动完成后的前台归属（用户还在等就给，用户让出前台才不抢）

启动要几十秒，用户往往在这段时间切去别的窗口干活。**加载完成时该不该把窗口顶到
最前面，只看一条：用户在启动期有没有手动让出前台。**

- **没让出**（采样这一刻前台仍在本壳自己的窗口上——启动页一直待在他眼皮底下）：
  他还在等这个应用，加载完成就把前台真的给他。只丢进任务栏的观感就是
  「点了启动，窗口自己在后台待着」。
- **让出了**（前台已经换成别人的窗口）：窗口安静地只进任务栏，他处理完手上的事
  自己点开。任务栏按钮与常驻托盘就是入口——**不再请求任务栏闪烁**（ISSUE #3562，
  见 §1.3.1：闪烁会被自动路径的重复显示反复点燃，用户读到的是「后台莫名红色提醒」）。

判据只有两段，都在壳里（原先「判决」那一段在 Python 启动器里，随它一起移除）：

| 段                     | 位置                                                                                             | 职责                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 判决（启动期，一次性） | `src-tauri/src/shell_launch.rs` 的 `read_foreground_env()` / `decide_front_when_self_launched()` | **默认不表态**：`COMFYAPP_FOREGROUND` 缺席时把「给不给前台」留给执行段按「用户有没有让出前台」现判（双击启动走的就是这条）；只有显式注入 `COMFYAPP_FOREGROUND`（`1`/`0`，脚本 / 终端调用场景）才无条件覆盖。变量留空按「未表态」处理，不当作 `0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 执行（窗口显示时）     | `src-tauri/src/lib.rs` 的 `show_main_window_without_focus()` + `shell_owns_foreground()`         | **任何窗口动作之前**先采样 `shell_owns_foreground()`（本壳的任一窗口此刻是否 `focused`）得到 `user_yielded`，再按 `activate = request_focus \|\| configured \|\| !user_yielded` 决定给不给前台。主窗以 `focused(false)` 创建：首次 `show()` 由 tao 走 `SW_SHOWNOACTIVATE`——窗口进任务栏但不向前台要焦点（不带它的话 `show()` 自带的激活语义会让 Windows 把前台放行给主窗）；只有 `activate` 时才调 `set_focus()`，前台到手时 `request_user_attention(None)` 收掉残留闪烁（ISSUE #3562 起不再请求闪烁，见 §1.3.1）；**窗口处于最小化时先 `unminimize()`**——`show()` 走 `SW_SHOW`，对最小化窗口不还原，只把它记为前台，用户看到的是「点托盘 / 二次启动没反应」（再点一次任务栏才出来，因为那次走的是系统自己的还原路径） |

> **为什么采样必须早于 `show()`**：交接那一刻 Windows 会把刚显示的主窗当成「新窗口」
> 把前台**放行**给它；`show()` 之后再问「前台属于谁」，分不清「用户还在等」与「系统
> 自己给的」——这正是交接复核进程（下一节）那套结论只能落在「还回去」上的原因。
> 在显示之前采样，问到的才是用户的意图。

判决表（**默认给前台，只要用户没让出**）：

| 情形                                                         | 结果   | 为什么                                                               |
| ------------------------------------------------------------ | ------ | -------------------------------------------------------------------- |
| `request_focus`（托盘「打开主界面」/ 二次启动的单实例事件）  | **给** | 调用方的显式意图，用户就是想看它                                     |
| 显式注入 `COMFYAPP_FOREGROUND=1`（脚本 / 终端拉起）          | **给** | 命令行路径，用户在终端里等结果                                       |
| 双击启动，前台仍在本壳的窗口上（启动页还待在他眼皮底下）     | **给** | 他没让出前台 = 他还在等这个应用，不能只把窗口丢进任务栏              |
| 双击启动，前台已换成别人的窗口（他在这几十秒里切去干别的了） | 不给   | 手动让出前台：窗口安静进任务栏（不闪烁），用户处理完手上的事自己点开 |

**「再双击一次」= 唤起已运行实例，那是必须给前台的另一条通道**：第二个
`app.exe` 进程在 `run()` 早期经 `single_instance::another_instance_running()`
判定「本检出已有实例」，向右跑的实例发焦点事件（Windows 具名事件 / POSIX Unix socket）
后自己退出（不建窗口）。首实例的 `spawn_focus_waiter` 收到事件即以
`request_focus = true` 显示主窗——用户显式意图，必须真的到前台。两条判据各管一段、
互不重叠，且都不需要第二个进程去复核。

#### 1.3.1 窗口显示是一次性动作（ISSUE #3562）

用户反馈的三个现象是同一个缺陷：**启动完成后「显示窗口」仍被反复执行**——
点图标收起 / 显示发卡、后台莫名有红色闪烁的任务栏按钮、切去别的应用几秒后
窗口又弹回来盖住正在用的窗口。根因不在前台判据，而在调用面：

| 缺陷                                                                                                                  | 后果                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `show_main_window_without_focus()` 无条件 `show()`                                                                    | Windows 的 `SW_SHOW` 对**已可见**窗口同样激活并提到 Z 序最前；页面导航 `Finished`、150s 安全网、无启动页兜底都会在交接完成后重放它 |
| `should_activate_on_launch()` 读进程级持久值 `foreground`                                                             | `useStartupForeground` 每次组件挂载都问一次，注入 `COMFYAPP_FOREGROUND=1` 后每次都补一次前台                                       |
| 只发 `request_user_attention(Informational)`（tao Windows = `FLASHW_TRAY` 闪 4 次），从不发 `None`（= `FLASHW_STOP`） | 闪烁被每次重复显示重新点燃、用户点开窗口后也不收，就是现场截图里那块红色高亮                                                       |

现行契约（判据都落在 `src-tauri/src/lib.rs` 的 `show_main_window_without_focus()`）：

1. **自动路径只交接一次**：`request_focus == false` 且窗口已显示过即早退；
   `on_main_page_finished` 另以「splash 是否还在」挡住页面导航重放。此后窗口显隐
   只由用户操作（任务栏 / 托盘 / 二次启动，均带 `request_focus = true`）决定。
2. **显式唤起做最小动作**：窗口已可见且已聚焦时不再发任何窗口动作（托盘点击因此
   不再重复激活 + 重绘）；只有隐藏或最小化时才 `unminimize` / `show`。
3. **不再请求闪烁**：不抢前台那一档只把窗口留在任务栏；前台真的到手时发
   `request_user_attention(None)` 收掉残留。启动页 `bring_splash_to_front()` 的两处
   闪烁请求一并移除——它是 `WS_EX_TOOLWINDOW`，闪的却是主窗的任务栏按钮。
4. **前端启动标记一次性消费**：`should_activate_on_launch` 改走
   `AppState::take_startup_activation()`，只放行第一次；壳在交接那一刻已经按
   `configured` 给过前台，前端这一跳只是补唤。
5. **前端补前台的时间边界**（ISSUE #3568）：`useStartupForeground` 同一组件实例
   只问壳一次（StrictMode 双跑 effect 共享同一份答复，否则首轮就吃掉壳的
   一次性标记、活着的第二轮反而拿不到前台）；答复落地前组件已卸载则不再补唤，
   命令 reject 静默降级。判据见
   `src/components/studio/hooks/use-startup-foreground.test.ts` 的 6 条用例。

回归判据：`src-tauri/src/lib.rs` 的
`window_show_is_idempotent_and_never_restarts_taskbar_flashing` /
`startup_foreground_is_consumed_only_once`，以及
`tests/check-file-structure.test.ts` 的「窗口显示幂等与任务栏闪烁（ISSUE #3562）」用例组。
§11 排障手册里 #359 那几条描述的是**当时**那一版（含「闪烁提醒」），现行口径以本节为准。

#### 1.3.2 运行期读数：交接完成后有没有被重放（ISSUE #3569）

上面那些判据都是**源码形态**层，回答不了「这次启动里窗口动作到底发了几次」。
#3562 的事故恰恰是「同一次启动里被重放」，所以壳另留一组只读诊断信号：

| 读数                | 记在哪                                      | 怎么读                               |
| ------------------- | ------------------------------------------- | ------------------------------------ |
| `attempts`          | 每次进入 `show_main_window_without_focus()` | 自动交接 + 显式唤起的总次数          |
| `auto_show_skipped` | 自动路径被 `already_shown` 早退拦下         | **交接完成后每多一次，就是一次重放** |
| `focus_granted`     | 窗口真正聚焦到前台                          | 补前台动作实际生效了几次             |

- 早退时落一条结构化日志：`window-show diagnostics: reason=already_shown skipped=N attempts=M`，带当时的总读数；
- 退出时在壳日志落一行汇总：`window-show diagnostics at exit: attempts=… auto_show_skipped=… focus_granted=…`；
- 运行期可读出口是 Tauri 命令 `window_show_diagnostics`（只读快照，**不推断重放合不合法**）。

这三个计数**只做诊断**：不参与 `activate` 判决，也不改变任何窗口动作（见 `AppState`
字段注释与 Rust 单测 `window_show_replays_are_counted_for_diagnostics`）。真实 Win32
前台 / Z 序 / 任务栏闪烁是否收敛仍要由真实 `app.exe` 的壳冒烟去判（`pnpm shell:smoke`）；
本节只保证「有没有重放」在日志里看得见。

### 交接时刻的复核（`scripts/devtools/win32-window-focus.py`）

只判一次不够——双击后用户切去干别的可以持续几分钟，等应用真正冒出来时「双击入口还在
前台」这条判据早已失真；更关键的是**窗口交接那一刻 Windows 会把前台自动放行给新显示
的主窗**：启动页窗口一直是 `WS_EX_TOOLWINDOW`（不产生任务栏按钮），主窗 `show()` 时
任务栏按钮首次创建，Windows 把它当成「新窗口」按「用户刚启动 → 允许置前」放行。
于是壳里任何 `set_focus()` 都「成功」——「不打断用户」的策略在交接这一瞬间被架空，
这正是 ISSUE #359 修复后用户仍反馈「启动仍然抢前台」的原因。

因此壳侧**不再无条件调 `set_focus()` 试探**（只有 `activate` 为真——显式意图、
`COMFYAPP_FOREGROUND`，或用户还没让出前台——才争取前台）：

| 段                       | 位置                                                                                         | 职责                                                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 执行（窗口显示）         | `src-tauri/src/lib.rs` 的 `show_main_window_without_focus()`                                 | 首次显示不激活（`focused(false)` → `SW_SHOWNOACTIVATE`，窗口必须出现在任务栏）；只有显式要求给前台时调 `set_focus()`，已聚焦时主动停掉残留闪烁（ISSUE #3562 起不再请求闪烁，见 §1.3.1） |
| 复核（交接后，独立进程） | `scripts/devtools/win32-window-focus.py`（判据与执行都在这一份里；**当前没有调用方**，见下） | 主窗口可见后复裁一次：`give` 把前台拿到手（含键盘焦点）／`restore` 把系统自放的前台还回去／`leave` 什么都不做                                                                           |

复核判决表（`decide_handoff()`，**默认什么都不做**）：

| 情形                                             | 动作      | 为什么                                                                     |
| ------------------------------------------------ | --------- | -------------------------------------------------------------------------- |
| 启动期判决允许（`COMFYAPP_FOREGROUND=1`）        | `give`    | 用户就在等这个应用，前台必须真的到手（含键盘焦点，否则输入会落到别的窗口） |
| 不该给，但窗口自己已是前台（系统交接时自动放行） | `restore` | 这个前台不是用户要的，留着就是「还是会抢前台」                             |
| 不该给，且前台是别的应用                         | `leave`   | 用户切去干别的了，窗口只留在任务栏 + 任务栏闪烁提醒                        |
| 窗口还没显示                                     | `leave`   | 没有前台归属要处理                                                         |

「还回去」用 `SendInput` 发一个**无副作用的 Alt 按键**（不产生输入内容、不切换窗口），
把输入权交回用户当前线程，再靠 `SetForegroundWindow` 把前台还回去——单独调
`SetForegroundWindow` 会被前台锁定挡下（实测就是「`already=focused` / 任务栏闪烁反复
触发」那条路径）。复核只在交接那一刻执行一次，之后不再动前台：用户后来自己点了别处，
就不该再被拉回去。

> **这条路径目前没有调用方**：原先由 Python 启动器在三条完成路径（prebuilt / tauri dev /
> standalone）上派发，启动器已随 ISSUE #784 移除。判据本身留在
> `scripts/devtools/win32-window-focus.py`（纯函数、可测，且 `restore` 那条能力不可替代：
> 主窗显示那一刻系统自动放行的前台需要有人还回去）。要重新启用它，调用方按
> `foreground-watch.log` 的落盘约定派发即可，不要另写一份判决表。
>
> **但它回答不了「用户有没有让出前台」**：它只能等到主窗**可见之后**再看前台归属，
> 而那一刻 Windows 自己就可能已经把前台放行给了主窗——「用户还在等」与「系统自己给
> 的」在它的输入里长得一样，于是它那套表只剩「还回去」。现行判据因此上移到了壳里
> 的**显示之前**采样（见上表执行段）；谁要重新接线，先解决这一条，别照抄这张表。

复核跑在**独立进程**而非线程：前台输入相关的动作（`AttachThreadInput` / `SendInput` /
`SetForegroundWindow`）都绑定调用线程的输入状态，混进 GUI 线程会干扰窗口消息；
独立进程还带 60s 超时熔断，不留常驻进程。日志：`log/current/launcher/foreground-watch.log`
（交接发生在启动完成之后，那时启动器主日志已经收尾，独立落盘才排得到）。

启动页与「应用」窗口的置前是**两套判据**：启动页是用户刚点下去的直接反馈，必须出现在
前面（`bring_splash_to_front`）；主窗才有上面这套「不打断」策略。

### 窗口几何：谁可以摆启动页、主窗几何什么时候套用

两条规则都是「启动页出现后自己挪一下 / 整屏闪一下」这个现场逼出来的
（2026-09-22 实测，2560x1600 / 150% 缩放）：

| 规则                                     | 现状                                                                                                                                                  | 为什么                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动页尺寸位置**只有一个设置者**         | `tauri.conf.json` 的 `splash` 声明（width / height / center）；`setup_splash_window` 只在「显示器上限真的把尺寸收窄了」时才 `set_size` + `center()`   | 两次居中的口径不同：**声明式窗口按客户区居中**（实测落在 (722,602)），`center()` 按**外框**居中（(711,595)）—— resizable 窗口的不可见边框让两者整整差一条边框（本机 11px）。而 `setup` 比窗口显示晚约 1.3 秒才跑到那里（t=+0.25s 显示、t=+1.6s 执行），用户看到的就是「黑框出现一会儿后自己挪了一下」。同一句话在 `src-tauri/splash-assets/splash.html` 的 `applyCompact` 注释里已经写过一次：**不允许出现第二个人去摆这个窗口** |
| 主窗记忆的几何**在首次显示那一刻**才套用 | `build_window_state_plugin` 用 `skip_initial_state("main")`，由 `show_main_window_without_focus()` 的首次显示分支调 `apply_saved_main_window_state()` | 窗口状态插件的还原里，`maximized: true` 的分支是 `window.maximize()`，而 Windows 上这个调用**自带显示语义**：对一个还该隐藏的主窗调它，等于把窗口显示出来（实测 t=+2.7s 铺满屏幕、95ms 后被建窗流程重新隐藏 —— 用户看到「启动页之外整屏闪一下」）。挪到「窗口本来就要显示」的那一刻，最大化不再有副作用，**不抢前台**的语义也不变（实测 `shown without stealing focus (focused_after_show=false)`）                              |

「提前套用几何、随后立刻 `hide()` 回去」这条绕法**实测更差**：`maximize()` 自身要
跑几百毫秒（要等窗口过程把消息处理完），窗口可见 379ms —— 比原缺陷的 95ms 还久。
判据钉在 `window_startup_tests`（`src-tauri/src/lib.rs`）：位移不许无条件发生、
几何不许在窗口还该隐藏时套用、上面那条绕法被显式禁止。

### 1.4 启动等待期的画面只有一个出口（ISSUE #730）

启动期有两个窗口、三段画面，**任何一段都不能是「空白」或「错误页」**：

| 阶段                    | 画面来源                                                                     | 谁能保证                                                                       |
| ----------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 拉起 → 应用服务就绪     | 启动页（`src-tauri/splash-assets/splash.html`：进度 / 日志 / 最小化 / 关闭） | 壳（`spawn_splash_watchdog` 把被带走的 URL 拨回来）                            |
| 应用服务就绪 → 应用首帧 | **壳注入的加载占位**（`MAIN_LOADING_STUB_JS`）                               | 壳的 `watch_main_first_paint`（注入）+ 应用的 `clearLaunchLoadingStub`（收尾） |
| 应用首帧之后            | 应用自己（`src/app/layout.tsx` 起）                                          | 前端                                                                           |

第二段是历史缺口：启动页探测到应用端口**可响应**就调 `navigate_to_app`，但
navigate 一发起，主窗画面就离开启动页；而「TCP 可连」到「首帧画出来」之间
要等 dev server 首次编译（冷启动十几秒）。这段时间里 WebView2 先给空白、连接
被拒时给内嵌的 Edge「无法访问此页面 / ERR_CONNECTION_REFUSED」；更迷惑的是
主窗 `decorations: false`（标题行由前端接管），**页面没画出来时右上角的关闭按钮
也不存在**——用户看到的就是「窗口没有关闭按钮」。

两条已收口的判据（改启动链路前先看这两条）：

1. **TCP 可达性校验不足以防住这段**：`url_reachable()` 只证明端口能连，
   连接被接受而首编译没完成时 `on_page_load(Finished)` 照样触发，交换窗口就把
   空白 / 错误页顶给用户。
2. **占位必须由壳注入、由应用收尾**：导航一发起 WebView2 就已切走画面，应用
   那一端此刻连首帧都没有，能抢在它前面的只有壳侧 `eval`；而占位为了不被
   「错误页换掉整个 DOM」冲走，自带一个自我重贴的定时器，**必须由应用在挂载时
   收掉**（`clearLaunchLoadingStub()` 清定时器 + 摘节点），否则它会在真界面画好
   之后又盖回来。注入与收尾是同一件事的两半，标记（`__comfyapp_loading_stub`
   / `__comfyappStubTimer`）写在两处就必须同源。

`standalone` 模式**不注入占位**：内嵌 server 随壳一起就绪，主窗很快有画面，
提前贴反而白闪一下（判据 `expect_slow_first_paint = launch_mode != "standalone"`）。回归测试见 `tests/check-file-structure.test.ts`
的「主窗首帧之前由壳注入加载占位」用例。

### 1.6 多检出并行（同一项目检出多份同时开发）

同一项目检出多份是开发期的常态，**各检出必须能同时运行、互不干扰**。为此
启动链路做了三层按检出隔离：

| 机制             | 位置                                    | 行为                                                                                                                                                                                                                                                                                                                              |
| ---------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 端口按检出推导   | §1.1（`.env` 显式值优先）               | 各检出各自稳定的端口；800 槽哈希仍可能撞槽（承接单 7189）：撞槽时由编排器 / 直连入口在起服务前快速失败，给实测空闲的 `.env` `COMFYAPP_PORT=<候选>` 出口（不默默往同一端口起服务）                                                                                                                                                 |
| 单实例按检出隔离 | Rust 壳 `single_instance.rs`            | 互斥量与焦点事件名带**检出路径哈希**：同检出二次启动 → 唤起已有窗口；不同检出 → 各自独立运行；安装态 / 免安装版没有检出根，身份固定锚定 exe 所在安装目录（不随 cwd 变化），POSIX 锁文件落系统临时目录并按该目录哈希命名，锁由 `flock` 原子持有、唤起经同哈希 Unix socket                                                          |
| 端口清理只动自己 | `dev-launcher.mjs` 的 `reconcilePort()` | 回收占用端口的进程前先核对其工作目录是否落在本检出根内（`launcher-core/procs.mjs`）；外部进程（别份检出 / 其它程序）**绝不清理**。主端口被外来进程占着时**不起 dev server**：定性占位者并快速失败，给出实测空闲的 `.env` 的 `COMFYAPP_PORT` 出口（启动页可见，承接单 7189）。判据不清时一律不杀 —— 「猜着杀」比「说清楚」危险得多 |

历史行为（已废弃）：单实例用全局固定名，端口清理按端口号无差别击杀——表现为
「启动第二份检出时，把第一份检出的 dev server / 壳杀掉，或自己被第一份检出吞掉」。

> **窗口识别只按检出**：单实例的具名对象（Windows 互斥量 + 焦点事件 /
> POSIX `flock` 锁文件与焦点 socket）名字里带**检出路径哈希**，因此另一份检出的同名壳
> （进程都叫 app.exe、标题相同）不会被误认成自己的实例。
>
> **注意**：两份检出共用外部服务（如 ComfyUI 默认端口）的行为不变——后启动
> 的一方会探测到已运行的实例并复用；需要隔离时在各自设置里配不同端口。
> WebView2 用户数据目录按应用标识共享（同一台机器上的两份检出同一身份），
> localStorage 等按源隔离（端口不同即不同源），不互相污染。

### 1.5 只启动一个 exe：壳自编排（ISSUE #784）

用户要的形态是「双击**一个** exe 就能用」。历史上做不到：双击的是启动器
（`start-tauri*.exe`），它再拉起编排器与壳——任务栏上是两个图标，而
`target\release\app.exe` 直接双击则因为没人编排而加载一个连不上的
静态 `devUrl`（内嵌错误页）。

第一轮（早期那次收口）让双击 `app.exe` 也能起来；**第二轮（本次）把 Python
启动器整体删除**：`start-tauri*.exe`、它的 PyInstaller spec 与三条打包脚本
（`build-launcher*.ps1`）全部移除，`app.exe` 成为唯一入口。
「双层 exe」这个形态从此不存在，也就没有「两个同名 exe 谁是谁」的问题。

| 环节                    | 判据 / 实现                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 谁在编排                | `COMFYAPP_PROJECT_ROOT` 环境变量。它**只在壳自己从 exe 位置推导出项目根时缺席**——那正是「双击 exe」。启动模式的 `COMFYAPP_LAUNCH_MODE` 现在由壳自己写（见下），不能拿它当判据（判据会随写入顺序漂）                                                                                                                                                          |
| 起什么                  | `node scripts/dev-launcher.mjs --mode prebuilt`（`shell_launch::spawn_orchestrator`），经官方 shell 插件                                                                                                                                                                                                                                                     |
| 跑步模式                | `ensure_launch_mode()`：编排脚本在 → `prebuilt`（走 dev server）；不在 → `standalone`（走内嵌 server）。**只在 release 写**，debug 归 `pnpm tauri dev` 管。standalone 那一支的载荷装配与运行入口（`bundle.resources` + `scripts/standalone-runtime.mjs`）见 §7.6                                                                                             |
| 起不起得来              | `can_self_launch()`：编排脚本 + `node_modules\.modules.yaml` + 关键依赖存在（只读、极快）；不满足时不静默 —— `mark_launch_failed()` 把原因与修法写到 `run/launch-status.json`                                                                                                                                                                                |
| 上一次的残留            | 起之前先用 `find_owned_orchestrator()` 找**自己认领过的**编排器（壳被强杀时 job 与进程组都可能落空，它会原地留着占端口，表现是「双击没反应」）；命中即 `reap_pid()` 回收再启动                                                                                                                                                                               |
| 认亲                    | 进程环境块里的 `COMFYAPP_SHELL_OWNED=1`（只有壳写、只有它起的编排器才有）。**不按形态猜**——「有没有 dev server」「命令行里有没有项目根」都认不出是谁起的                                                                                                                                                                                                     |
| 回收                    | 壳的 `RunEvent::Exit` → 插件 `kill()` + `scripts/reap-process.mjs`（`--detach`，自杀路径等不起 `wait`）；另挂 `KILL_ON_JOB_CLOSE` Job Object 兜住壳崩溃 / 被硬杀（壳内联实现，唯一出处）。`kill()` 成功后顺手清编排器的会话锚点（`clear_session_anchor`）——被 `TerminateProcess` 收走的编排器没机会清，不清就会每次启动都报一条「回收遗留进程树」（见 §3.3） |
| 前台                    | 双击一律不给（`decide_front_when_self_launched` = false）；`COMFYAPP_FOREGROUND` 已注入时以它为准。**唤起已运行实例**是另一条通道（单实例焦点事件），见 §1.3                                                                                                                                                                                                 |
| 只 debug / release 哪边 | **只在 release**：debug 下的壳归 `pnpm tauri dev` 管，那时 dev server 由 `beforeDevCommand` 起着                                                                                                                                                                                                                                                             |
| 第二个壳（已移除）      | 自编排链路里编排器**不再起壳**：编排器带 `COMFYAPP_SHELL_SELF_LAUNCH=1`（壳起它时注入）时直接跳过 `spawnShell`——拉起编排器的那只壳就是本次启动唯一的应用宿主。直接 `--mode prebuilt` 跑编排器（标记缺席）时才会起壳，那只壳照常走 `single_instance::another_instance_running()`。见 §1.7                                                                     |

> **双击壳不会起第二个壳**：这条链是「壳 → 编排器」，到编排器就停了。
> 自编排那次双击里，本进程**既当编排者也当应用宿主**（起编排器，启动页与主窗
> 都建在它身上）；编排器带着启动器语义的环境（`COMFYAPP_PROJECT_ROOT` /
> `COMFYAPP_LAUNCH_MODE` 都在，外加 `COMFYAPP_SHELL_SELF_LAUNCH=1`），它见标记即
> **不再起第二个壳**，只把本地服务起起来。历史上编排器曾再起一只壳，而那只壳靠
> 短路跳过单实例判定活着——启动页是声明式窗口、每个壳进程各建一份，结果一次
> 双击出现两个一模一样的启动窗口（PR #1712 引入的回归）；现在「第二个壳」这个
> 形态整个不存在了，单实例判定也没有例外分支。

**这一形态顺带修掉的两件事**：① 旧链路里壳只是编排器的子进程之一，python
启动器早已退出，用户关掉主窗后整棵树能否回收取决于它退出前有没有把 Job Object
句柄交出去；现在编排器是壳的孩子，「壳退出 → 回收编排器 → 编排器回收它自己那
棵树」是一条没有中断的链。② 前台归属不需要第二个进程复核（判据与执行都在壳里）。

> **路径判据仍是一条**：壳用「项目根 + `scripts/dev-launcher.mjs`」定位编排器
> （`orchestrator_script`），不另拼一份会漂的相对路径。

**失败出口（原先由启动器的弹窗承担）**：起不来时 `mark_launch_failed()` 写
`run/launch-status.json`（`phase=error` + 可行动作），启动页据此显示原因；编排器
的 stdout/stderr 由壳原样转发成 `[orchestrator] …` 进壳日志，点「查看日志」就是
第一现场。**不再有第二个进程弹系统对话框**——窗口本来就开着，页面说比弹窗更贴近现场。

#### 1.5.1 起编排器这一层自己也必须留痕（ISSUE #784 手验反馈）

第一轮落地后手验发现：**编排没坏，坏的是「编排刚开始那 1~2 秒什么都读不到」**。
`run/launch-status.json` 由 `dev-launcher.mjs` 在壳起编排器**之后**才创建，而
release 壳（Windows `windows_subsystem = "windows"`，无控制台）的 stdout/stderr
没有任何去处——于是「壳已接手、编排器还没写字」这段**唯一的启动路径**在磁盘上是
一片空白。启动页显示「暂时读不到日志」，并让用户去翻那两份此刻恰好为空的编排日志：
诊断信息指向了自己缺席的地方。

三条补齐（**壳侧的每一次出手都要有一份磁盘痕迹**）：

| 环节                | 实现                                                                                                                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 壳侧编排链路日志    | 新增 `log/current/launcher/shell-launch.log`：壳把「拉起编排器的完整命令与 cwd」「编排器的 `[orchestrator] …`」「启动报告」都落这一份。它**不依赖编排器起来**，因此是启动期最先有内容的那份日志；`get_launch_log` 也读它（末段）             |
| 常驻进度快照        | 壳接手时写 `run/launch-status.json`（`fallback: true`，`progress: 0`），编排器一写自己的状态就顶掉它。启动页据此显示「壳在做什么 / 在等谁」，但**不当就绪判据**——就绪仍只有 `status.ready === true`（壳快照期间退回 `/api/health` 自主探测） |
| 失败 / 空面板的出口 | `mark_launch_failed` 与「一条日志都没有」的兜底都带 `diagnostics`（壳侧链路日志 / 壳日志 / 状态文件 / 项目根），或按**文件存在性**逐项列出候选。原先写死的 `run/launch-status.json` 在项目根推不出来时指向一个不存在的位置                   |

`get_launch_status` 同时改掉「读不到 = 一句 `Err`」：`NotFound` 回结构化兜底
（`phase: "no-status-file"` + 原因 + 诊断路径），**真故障（权限 / IO）仍然回 `Err`**
——兜底不吞真问题。「编排器还没写」与「项目根推不出来」这两件事的处理方式相反
（前者等、后者修环境），判据必须分得开。

判据落在两处、形态一致：Rust 侧 `src-tauri/src/shell_launch.rs` 与
Node 侧 `src/lib/shell/launch-diagnostics.ts`。用例条数不在这里记账——Rust 侧以
`cargo test` 自己的输出为准，Node 侧以 `src/lib/shell/launch-diagnostics.test.ts`
为准。两侧共用**同一组路径与行形态**——路径若漂开，表现是「壳写了一份、面板读的是
另一份」，而两侧看各自都对。
可枚举的部分（路径、快照内容、日志行形态、清单）在 Node 侧，Rust 侧不可能也做不到
那部分 IO；平台机制（环境块认亲 / Job Object）仍只在 Rust。

#### 1.5.1.1 会话标记要自解释，且三份副本必须折叠成一条（ISSUE #1364）

壳每次启动往**三份**追加写文件（`shell-launch.log` / `dev-launcher-stderr.log` /
`shell.log`）各写一行会话标记，`get_launch_log` 与面板按**最后一个标记前缀**以后
取内容 —— 否则「查看日志」里会混进上周的 stderr 与壳诊断（PR #203）。

这条标记有两个读者，两条口径都是硬约束：

| 读者           | 约束                                                                                                                                                                                                                   | 判据                                                                                                          |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 面板的裁剪判据 | 前缀 `SESSION_START_MARKER` 是判据本身，**一个字都不能改**；标记必须是**单行**（多行会被解析成「标记 + 缩进续行」，裁剪时连着第一段真实日志一起裁掉）                                                                  | Rust `shell_launch.rs` 的 `session_marker_keeps_the_panel_prefix_contract` / `session_marker_explains_itself` |
| 用户           | 这是双击之后**第一眼看得到、也往往唯一看得到**的一行，得自己说清「它是什么（本次启动的会话边界）/ 壳做了什么（已接手）/ 接下来是谁（即将拉起编排器）」——原先括号里只有 `shell_pid`，用户只能来问「启动会话是做什么的」 | 同上；TS 侧 `log-store.test.ts` 钉住面板这一侧的解析与该行的下游不被吞                                        |

**「有很多」曾经是它的第二个毛病**：三份文件是分开轮询的三个来源，面板把三路合进
同一条时间线、按「时刻 + 级别 + 正文」去重，而两个裸行文件原先写的标记**不带时间戳**
（面板只好盖上「解析此刻」，每轮不同）—— 同一行于是被读成三条。修法是三份共用**一个**
`stamped`（时刻只算一次），三份的行逐字相同，去重自然折叠成一条；判据是 Rust 侧
`session_start_writes_marker_with_pid` 里对「三份时刻 + 正文逐字相同」的断言。

#### 1.5.2 项目根必须**逐级上溯**得到（ISSUE #784 手验反馈·第二轮）

§1.5.1 落地后手验仍未过：启动页写着**同一句**「项目根未推导出来
（`COMFYAPP_PROJECT_ROOT` 为空）」，进度停在 0%、一直卡住。根因不在留痕，而在
**项目根推导只看 exe 的同级目录**：

```
唯一入口的落位：  <检出>/src-tauri/target/release/app.exe      ← 规范 §1
package.json 在： <检出>/                                                ← 上溯三级
```

`resolve_project_root()` 原来只对 `exe.parent()`（= `target/release`）跑一次
`looks_like_project_root`，那里当然没有 `package.json` —— 于是「**按文档唯一入口
的落位双击**」这条路径，推导项目根**永远失败**。而项目根是壳内所有编排决策的锚点：
编排器路径、`run/launch-status.json`、`log/` 目录、**端口推导**（`identity_root`）
全都挂在它上面，一处失败就全部落空。

| 症状                                                                                                                             | 成因                                                                                                                                                                                                                                       | 修法                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动页写着「项目根未推导出来（`COMFYAPP_PROJECT_ROOT` 为空）」，进度 0% 不动                                                     | `resolve_project_root()` 只查 `exe.parent()` 一层，而 `package.json` 在那里**不存在**                                                                                                                                                      | 新增 `find_project_root_from(start)`：从起点**逐级上溯**到最近的检出根（认 `package.json` + `scripts/dev-launcher.mjs` 两个标识）。**不拼死 `../..` 层数** —— 那等于把「产物落在哪儿」这条会变的形态写进判据（换一次布局就静默失效一次） |
| 同一检出双击第二次不唤起已有实例、推导端口也不是 dev server 真正在听的那个                                                       | `single_instance::identity_root()`（单实例身份 + 端口推导的锚点）在 `run()` 的**第一行**就读走，那时还没人给过它项目根，只能退回 cwd（双击时是 `C:\Windows\System32`）——这两个值原先由已删除的 Python 启动器注入，启动器没了就成了无主字段 | 新增 `publish_project_root_env()`：`run()` 里**先捕获 `self_launch` 判据、再回填** `COMFYAPP_PROJECT_ROOT` 进自己的环境（只在不覆盖外部注入的前提下写），使单实例与端口推导都锚在同一份检出上                                            |
| 「找不到项目根」的提示**不可行动**（只说「请确认 app.exe 位于项目根的 src-tauri/target/release/ 下」——而那正是用户已经在做的事） | 提示没有说出「找过哪儿、什么样才算检出」                                                                                                                                                                                                   | 新增 `project_root_search_hint()`：把 **exe 位置 / 当前目录 / 检出标志（两个文件）** 一并写进提示                                                                                                                                        |

> **顺序即语义**：`run()` 里必须是「取 `self_launch` 判据 → 回填项目根」。
> 反过来会把判据（`COMFYAPP_PROJECT_ROOT` 是否缺席）变成**永远为假**的常量，
> 双击链路于是不再自编排 —— 这类顺序耦合由 `tests/shell-self-launch.test.ts`
> 的用例钉住（断言「捕获位置 < 回填位置」）。
>
> **cwd 不再参与项目根判定**：安装态（exe 同目录存在 `static/server.js` 载荷）固定
> 没有源码检出根，忽略 cwd 上溯出的其它检出与外部注入，启动模式固定为 standalone；
> 开发态项目根只认「环境注入 → exe 位置逐级上溯」。cwd 仅保留在诊断提示里，避免
> 安装版从别的代码检出目录启动时被误判成 `prebuilt`。

回归判据：Rust 侧 `project_root_tests`（6 条，含「唯一入口的落位必须能推出检出根」
与跨语言端口一致性），TS 侧 `tests/shell-self-launch.test.ts` 的
「项目根推导：必须逐级上溯」用例组。

#### 1.5.3 壳转发编排器输出时必须**摘掉编排器自己那层前缀**（ISSUE #1365）

编排器的每条日志（`scripts/launcher-core/log.mjs` 的 `createLogSink`）本来就已经
带了「本地时刻 + 级别」：`[2026-10-02 11:50:31.384] [STEP ] 检查端口占用`。而壳转发
时若把它原样塞进正文，再让 `log_launch_line` 补一层自己的时刻 + 级别，同一条物理行
里就会叠出**两份时刻两份级别**——面板上用户读到的是
`[orchestrator] [2026-10-02 11:50:31.384] [STEP ] 检查端口占用`（外面还套一层
壳的时刻与级别），比不套前缀更难看。

| 环节     | 实现                                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 前缀摘除 | `shell_launch.rs` 的 `strip_orchestrator_line_prefix`：认得出 `[定宽时刻] [级别] 正文` 就返回 `(正文, 级别)`，认不出（pnpm / next 的裸输出）整行原样返回     |
| 级别归一 | `orchestrator_level_to_shell`：`WARN`→warn、`ERROR`→error，其余已认出的 →info；**只有认不出前缀**时才按出口方向兜底（stdout→info / stderr→warn）             |
| 单出口   | `log_orchestrator_line`：`log::`（channel / release 的 shell.log）与壳侧编排链路日志（`shell-launch.log`）**同一份正文、同一级别**，任一条漏改另一条也不会漂 |

摘除后的行结构由壳这一层统一，两个出口都是
`[<壳时刻>] [<级别>] [orchestrator] <正文>`——面板侧由 `APP_RUNTIME_LOG_RE`
（`[时刻] [级别] [ns] 正文`）解析，`[orchestrator]` 恰好落在 `ns` 上，行首只显示
一个时刻、徽标只显示一个级别，正文只剩 `[orchestrator] 正文`。

回归判据：Rust 侧 `shell_launch` 的 `strips_dev_launcher_line_prefix` /
`keeps_raw_output_untouched` / `maps_orchestrator_level_to_shell_level` /
`forwarded_line_has_single_timestamp_and_level`；TS 侧
`log-store.test.ts` 的「壳转发编排器输出：只保留一层时刻与级别」用例组。

### 1.7 端口族回收只能由编排器做（ISSUE #1687 的边界）

双击链路是 `app.exe → 编排器`（§1.5，编排器不再起第二个壳），而「这个检出现在
能不能起」这件事，壳自己判定（单实例）之后，编排器接手**再走一遍端口判据**——这不是冗余
的「问两遍」，而是**职责唯一**：壳的单实例判据（`another_instance_running` 的命名互斥量）
只认「有没有别的壳在跑」，**从不碰端口**；回收本检出上次启动残留的 dev server 只能由
编排器的 `reconcilePort()` 做（§1.4 只收自己的残留）。两件事不能合并到壳侧。

| 判据                                         | 壳（双击的那个）                                                           | 编排器（壳拉起的）                                                                                                                                                                            | 现状                                                                                                                                                                                                                                                      |
| -------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 「本检出已有壳在跑吗」                       | `single_instance::another_instance_running()`（名字带检出哈希的互斥量）    | 不存在这一问：编排器不起壳，任何壳进程都各自照常判定                                                                                                                                          | 单实例判定**没有例外分支**（曾有「编排器起的壳跳过」的短路，因声明式启动页随壳翻倍而移除）                                                                                                                                                                |
| 「应用端口族（本端口 +1 / +2）上的残留归谁」 | 单实例判定的同一时刻（§2.2 第 2 条）只判「有没有别的壳」，**不收端口残留** | `reconcilePort()` 始终跑：free 就报告空闲，own（本检出上次残留）就整树回收，foreign 不碰；**主端口被 foreign 占着 ⇒ 起服务前快速失败**（`blocked`，定性占位者 + 给候选端口出口，承接单 7189） | **编排器侧不按 `launchedByShell` 跳过端口判据**：壳的互斥量看不到「上次 dev server 孤儿还占着 3790」这种互斥量已释放、只剩端口占用的现场，跳过 `reconcilePort` 会让新 dev server 撞 `EADDRINUSE` 立刻退出，编排器随之整体退出（一次双击起不来的典型现场） |

**口径**：端口判据「每次必跑」不是浪费，而是它**独占回收职责**——壳的单实例互斥量
看不见端口占用（见上表）。真正「只问一次」的是单实例判定（壳在拉起编排器前问过一次，
编排器不再重复），而端口族回收必须每次都做，因为残留是**上一次**启动留下的，不在
本次启动的单一实例假设里：

- **上一次运行留下的**残留（孤儿 dev server / 占着 3790 但互斥量已释放）：只能由
  `reconcilePort` 的 own 分支整树回收；跳过它，新 dev server 立刻 `EADDRINUSE`，
  编排器随之 `await [dev]` 解析为 1 整体退出（这就是「双窗口没了、应用也起不来」的现场）；
- **别人的进程**任何时候都不碰（§1.4 的多检出保护），`reconcilePort` 的 foreign 分支
  不回收；**主端口（不是 +1/+2 探测位）被 foreign 占着时**只记 WARN 不够 —— 照样起
  Next 会 `EADDRINUSE` 或被静默顺延到邻位（就绪探测命中别家服务），所以编排器在起
  服务前快速失败：按占位者命令行定性（另一份检出的应用服务 / 另一个 Next 应用服务 /
  其它程序），把撞槽说明与实测空闲的 `COMFYAPP_PORT=<候选>` 写进 launch-status
  （承接单 7189，`launcher-core/port-collision.mjs`）。

反向约束同样明确：**标记只回答「谁起我的」，不回答「怎么跑」**。
跑步模式是 `COMFYAPP_LAUNCH_MODE`（§1.5 的 `ensure_launch_mode`），别把两个问题
合成一个判据——那正是「一个环境变量承载两件事」的老路。

### 1.8 首屏编译怎么省：预编译（`pnpm start`）与实验档（#3943）

「启动慢、打开界面要等」这里的**大头是 dev server 的首屏现场编译**，不是 TypeScript
类型检查：`tsc` 那条链（`next.config.js` 的 `experimental.useTypeScriptCli: true`）
**不产出任何运行期代码**，它只保证类型正确。真正把 TSX / TS 变成可执行 chunk 的是
Turbopack（`next dev` / `next build` 里的那一步），而 `next dev` 是**按路由按需编译**：
某个第一次被访问到的页面要在那一刻编译出来，这就是「点了菜单要等几秒」的来源。

所以「预编译」这件事在本仓只有一条正路，别去改 tsc：**先把产物构建出来，再拿
`next start` 跑它** —— 这是同一份 `next build` 产物、首屏零编译。

#### 1.8.1 三档（各自解决什么，别混着读）

| 档       | 入口                        | 首屏编译               | 热更新                | 产物是否随源码走 | 用在哪                                                     |
| -------- | --------------------------- | ---------------------- | --------------------- | ---------------- | ---------------------------------------------------------- |
| 开发档   | `pnpm dev` / 双击壳         | **现场编译**（按路由） | ✅ HMR + Fast Refresh | 不适用           | 改代码的日常                                               |
| 预编译档 | `pnpm build` → `pnpm start` | **零**                 | ❌ 改了要重建         | `.next` 跟着树走 | 看「用户会看到什么」、E2E 的 `COMFY_E2E_SERVER=start` 一档 |
| 打包档   | 桌包（`standalone`，§7.6）  | **零**                 | ❌                    | 产物内嵌 exe     | 分发给用户                                                 |

**预编译与热更新不可兼得**是这个形态本身就有的取舍，不是本仓的实现缺陷：
`next build` 的产物是按「这一份源码」算好的静态分块，改一个组件它不会自己重算。
要两边都要，只有开发档一条路 —— 而开发档的首屏代价就是现场编译。

⚠️ **别拿 `pnpm start` 当日常开发入口。** 它读的是**上一次** `next build` 的产物：
改了代码不重建 ⇒ 界面还是旧的（这类「改了没生效」在现场会被归因成缓存、端口、
甚至「Next 抽风」，而真相只是没重建）。只想让**首屏**不再等编译、又确实在改代码 ⇒
用下面 1.8.2 的实验档，别换挡。

#### 1.8.2 观察期默认开：Turbopack dev 持久缓存（`COMFY_TURBOPACK_DEV_CACHE=0` 回退）

dev 档的首屏编译此前每次都要重来，是因为 `next.config.js` 把 Turbopack 的
**dev 持久缓存关掉了**（`experimental.turbopackFileSystemCacheForDev`）。关它的理由
是实打实的现场事故：Next 16.4.3 默认开它，与 turbopack-subscribe 的 hmrVersion 校验
组合出**整页每 ~2.3s 硬重载一次**的死循环（#3559 / 上游 vercel/next.js #100267，
机制与逐条排查见 `next.config.js` 该键上方那段注释）。真出现时用户看到的是「界面自己
在刷」，console 一条报错都没有。

**#6309 起改为观察期默认开启**：16.5 的自动磁盘缓存清理（GC）只在持久缓存开启时有
意义，默认关等于这项新能力完全没用上；上游 #100267 仍未关闭，所以配一键回退与频率账：

- 默认：`pnpm dev` 即开启；`COMFY_TURBOPACK_DEV_CACHE=0 pnpm dev` 才关闭（**只认 `"0"`**
  关，写 `1` 或别的值都保持开启）；
- 每次启动 `scripts/dev.mjs` 念一行观察期提示：出问题用
  `pnpm dev:cache:report --post` 上报到 ISSUE #6309，临时关闭用上面的 `=0`；
- 上报工具采集平台 / Node / Next / 分支 / HEAD / 缓存档 / 最近 nextjs 日志尾部；
  默认只落 `.tmp/dev-cache-report.md`，`--post` 才评论（平台写动作走 `pnpm ship --comment`）；
- **观察期判断**：单子评论就是频率账。若多个开发者 / 多次检出稳定复现（如一周 ≥3 个
  独立报告），再回退默认值并恢复 #3559 的原处置；没有报告前不预先判死。
- 它**值多少**：只认同机、同依赖、同一次提交的前后比（冷启动到首屏可交互的墙钟），
  文档里的数字不能替你作证（冷 / 暖两态差数倍，见
  `docs/audits/2026-10-21-timing-baseline-refs-volume.md`）；
- **上游 #100267 修好之后**删掉整条分叉与观察期提示（不是继续把默认值改来改去）。

契约由 `tests/next-config-turbopack-cache.test.ts` 钉住两条：默认开启（只认 `"0"` 关）、
赋值里不许再出现裸 `true` / 「只认 1 开」的旧形状。

#### 1.8.3 别往「把 `.ts` 预编译成 `.js` 再跑」这条路上走

它是自洽的，但它替换掉的不是**首屏**那一步，而是**整条构建链**：

- `next.config.js` 的 `turbopack.resolveAlias` 与 Web 侧 `resolve.alias` 是按
  `~/* → ./src/*` 配的，改成 `.js` 就得同步改这两处，并处理 `.ts` 后缀的 import
  （本仓 `scripts/**` 已经在用 `.ts` 后缀 import，`allowImportingTsExtensions`）；
- `src/**` 里 `"use client"` 指令、`server-only` 哨兵、`src/lib/**` 的
  `.server.ts` 边界（§18.4）都依赖 Next 的编译期语义，先转成 JS 再把它们交给 Turbopack
  ＝ 让 **Turbopack 再编译一次**，省不下那一步，只是多了一次转换；
- 多出来的编译产物会撞上产物层那两道判据：`scripts/gates/check-standalone-contents.cjs`
  的顶层**默认拒绝**（新增顶层条目必然红）与 `check-infra-file-size.cjs`。

结论：**要「不编译」就用预编译档（1.8.1），要「改了立刻生效」就用开发档。**
把两边拼起来的那条路在本仓是净负债。

### 1.9 退出语义与退出前确认

**结论：只在「有任务正在运行或排队」时，退出前才二次确认；没在跑任务时保持原语义
（关主窗即退 / 托盘「退出」直接 `app.exit(0)`）**—— 日常关窗不该凭空多一步。
「未保存的草稿」这一半不加全局确认框：编辑器自己已有轻提示
（`src/components/ui/use-exit-reminder.tsx`），把「没在跑任务也拦一下」做成全局模态
是在给每一次退出加税。

判据与实现（一处口径，三端引用）：

- **在跑任务数**：前端按 `/api/comfy/queue` 快照算 `activeTaskCount`
  （`src/lib/shell/exit-guard.ts`）＝ `running` 记 1 ＋ `queued` ＋ `comfy.pending`
  （ComfyUI 原生队列也数：退出会连带关掉非保活模式的 ComfyUI），与状态栏
  `comfyQueueNotice` 的 `waiting` 口径同源。靠 `report_active_tasks` 上报给壳；
  壳读最后一次上报，**从未上报 = 0 = 不拦**。
- **两处退出入口都判**：主窗 `CloseRequested` 分支（`closeKeepTray` 命中时仍先走
  「拦下 + 隐藏到托盘」那一支，不问）与托盘 `"quit"` 分支，共用
  `intercept_exit_for_running_tasks(app, source)`（`src-tauri/src/lib.rs`，口径注释
  就在该函数上）。有在跑任务时：关窗那一支 `api.prevent_close()`、托盘那一支不调
  `app.exit(0)`；两边都先把主窗带出来（托盘退出时主窗可能隐藏/最小化，不带出来
  用户看不见问题），再 `emit_to` 主窗事件 `shell:exit-confirm-requested`
  （payload `{ seq, runningTasks, source }`，`source` = `window-close` | `tray-quit`）。
- **回声闸门（2 秒）**：前端收到事件先 `ack_exit_confirm(seq)` 再弹确认框
  （`ExitConfirmGuard`，`ConfirmDialog` 危险态、初始焦点在「继续运行」）；壳收到回声
  才一直等用户决定 —— **没有回声（页面死了 / 旧前端 / 卡死）2 秒后自动
  `app.exit(0)`**：页面异常不许把关窗变成关不掉。
- **用户决定**：`confirm_exit`（「仍然退出」）→ 记日志 + `app.exit(0)`；`cancel_exit`
  （「继续运行」/ 关掉框）→ 撤掉挂起。弹框期间在跑数归零（上报 0）壳自动撤挂起，
  前端同时收起已过期的弹框（不必再问）。
- **重复请求**：已有挂起提示时再来的退出请求仍被拦下、不重复发事件，等原来的决定。
- **判据落点**：壳侧状态机单测 `exit_guard_tests`（`src-tauri/src/lib.rs`，6 条）；
  源码形态判据 `tests/check-file-structure.test.ts`；前端 `src/lib/shell/exit-guard*.test.ts`
  与 `src/components/exit-confirm/ExitConfirmGuard.test.tsx`。设置页「关闭窗口时最小化到
  托盘」说明（`src/app/(main)/settings/components/ExitSection.tsx`）同步写明这一行为。

### 1.10 前后端**不拆**（一次启动一个 Next 进程，只有执行编排分了出去）

**结论：不拆。** `pnpm dev` / 双击壳一次启动起的是「编排器 → Next（UI + API routes + tRPC 同一个进程）
→ 用时才拉起的 ComfyUI」，没有第二条「后端服务」。真正该分、也已经分了的那一格是
**ComfyUI 执行编排**（`COMFY_EXECUTOR=host` 的 `executor-host.mjs`，见 §7.5 与
[执行器宿主指南](../guide-executor-host.md)）——它分出去是为了故障隔离（Next 重启不打断在跑的任务），
不是为了「前后端解耦」。

为什么「前端 / 后端整体拆两个进程」在本产品里不成立（逐条核过，不是印象）：

| 拆分的常见理由      | 本仓的现实                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 启动更快            | 否。瓶颈是 Next 首编译与产物落盘，不在「一起起」；多一个进程 = 多一个要等的就绪检查点（壳要等两台都 ready 才交换启动页）                                                 |
| 故障隔离            | 已各有答案：schema 同步失败带「正在同步」降级加载、ComfyUI 失败有重试与可读原因、宿主已把执行链隔离出去、Next 自身假死有事件循环阻塞观测（`event-loop-watch.server.ts`） |
| 独立部署 / 更新     | 否。桌包是单一 exe、内嵌 standalone                                                                                                                                      |
| 独立扩容            | 否。单用户，数据库只有一个（WAL 单写者），拆了也是同一把锁                                                                                                               |
| 前端 HMR 被后端阻塞 | 否。实测页面 / 样式秒级热更                                                                                                                                              |
| 权限面 / 安全       | 否。本机回环；鉴权长在同一条请求链里，拆了要在两条链上各写一遍中间件                                                                                                     |

**判据**：产品定位是「本机单用户桌面工作台」（[product/overview.md](../product/overview.md)），
拆分服务的经典收益（扩缩容 / 灰度发布 / 多实例高可用 / 跨团队部署）在这里全部没有落点。

**因此以下都不要再提**（考虑过、明确否决）：独立 Node API 服务 + 网关；`dev:web` / `dev:api` 双入口
（没有独立可起的 backend，两个入口就是两个事实源）；把 schema 同步挪进请求路径；
把 MCP 并进 Next 服务（它是第三个进程、另一个题，入口已存在）。

**「还想要更隔一层」时的对照检验**：先证明有用户可见收益或现存事故，否则不拆；
真有长任务挤占事件循环，优先走 `COMFY_EXECUTOR=host`（`[event-loop]` 长期 ≥3s 阻塞就是那条信号）。

## 2. 启动预检（dev-launcher.mjs）

分篇详见 [启动预检与进程树管理](launch-preflight-and-process.md)：包括 `check-pnpm-available.mjs` 工具链自检、依赖同步、端口与工作区恢复规则。

## 3. 进程树管理规范

分篇详见 [启动预检与进程树管理](launch-preflight-and-process.md)。

## 4. 日志布局（排障从上往下看）

分篇详见 [日志布局](launch-log-layout.md)（导航：[launch-logs-and-troubleshooting.md](launch-logs-and-troubleshooting.md)）。

## 5. 排障手册（症状 → 已知根因）

分篇详见 [启动、构建与壳](launch-troubleshooting-startup.md) / [服务、ComfyUI 与任务](launch-troubleshooting-runtime.md) / [界面、桌包与门禁](launch-troubleshooting-ui-and-gates.md)（导航：[launch-logs-and-troubleshooting.md](launch-logs-and-troubleshooting.md)）。

## 6. 工具链钉死项（改之前必须理解原因）

| 位置                   | 配置                                   | 原因                                                                                                                                                          |
| ---------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm-workspace.yaml`  | `minimumReleaseAge: 0`                 | lockfile 锁定的新包会被 pnpm 默认 24h 年龄门槛拒装                                                                                                            |
| `pnpm-workspace.yaml`  | `allowBuilds` 名单（条数以该文件为准） | pnpm 未批准构建脚本时非交互 install exit 1                                                                                                                    |
| `package.json`         | `packageManager: pnpm@12.30.1`         | 钉死 pnpm 大版本（corepack 经它切换）；`pnpm-workspace.yaml` 里无法识别的键在 12 下会**报错而非静默忽略**（`ERR_PNPM_UNRECOGNIZED_WORKSPACE_SETTINGS`）       |
| `pnpm-workspace.yaml`  | `verifyDepsBeforeRun: false`           | 隐式 install 在 dev server 运行期必然 EPERM                                                                                                                   |
| `next.config.js`       | `experimental.useTypeScriptCli: true`  | Next 16.3.2+ 默认档，显式写明防回退；16.4.6 起 CLI 入口按 bin 元数据解析并对 `tsc<N>` 兜底，TS6 别名（bin/tsc6）可用。曾因 16.3.x 误报缺失而钉 false（#4905） |
| `.githooks/pre-commit` | `pnpm exec`（非 npx）                  | npm 11.19 在本机损坏                                                                                                                                          |
| `package.json`         | typescript 双别名（TS6 API + TS7 CLI） | Next 检测不认识别名，类型正确性由 `pnpm exec tsc --noEmit` 门禁保证                                                                                           |

### 6.1 SQLite 驱动这一族的三条事实，与「better-sqlite3 → `node:sqlite`」这次评估（ISSUE #2555，2026-10-28）

这一节存在的理由是一条**被旧举例带偏的排查**：#2555 是照 `AGENTS.md` 硬规则 9 那句
「better-sqlite3 等原生模块（`.node`）被进程锁定会 EPERM 连锁失败」立的案，主张换掉它来收掉
那一族成本 —— 而**运行时早就不用它**。下面三条读数都是本机实测（2026-10-28），此后一切
「要不要换 SQLite 驱动」的讨论从这一节出发，不要再从旧举例出发。

| 问的问题                              | 读数                                                                                                                                                                                                                                        | 结论                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 运行时用的是谁                        | `src/server/db.ts` 是 `@libsql/client` 的 `file:` 本地模式，第 9 行还写着「Why libsql (was better-sqlite3)：同步驱动会把整个 Next 事件循环钉住」；而 `tests/db-backup-wiring.test.ts:180` 直接断言运行时源码里**不许出现** `better-sqlite3` | 它只是 `devDependencies`，全仓唯一真实 `import` 在 `tests/helpers/test-db.ts:22`                                         |
| 删掉它收不收得掉 EPERM 那一族         | 探针：`createClient({url:"file:…"}).execute("select 1")` 之后，进程里被加载的是 `@libsql/win32-x64-msvc/index.node`（8,875,520 B ≈ 8.5 MB）；`better-sqlite3` 的 `win32-x64.node` 是 1,989,632 B ≈ 1.9 MB，且只有跑测试的 worker 会 mmap 它 | **收不掉** —— dev server 锁的是 libsql 那一份。论体积 `better-sqlite3` 也排不进前列（`@img/sharp-win32-x64` 单包 19 MB） |
| 「Node 升级会触发重编」这一条还在不在 | `pnpm-workspace.yaml:21-31`：v13 删掉了 `install: prebuild-install \|\| node-gyp rebuild`，改成随包附带八个平台的 `prebuilds/*.node`，于是 `allowBuilds` 从 `true` 改成**显式 `false`**（判据是 `require("better-sqlite3")` 能开库建表）    | install 阶段**没有可跑的构建脚本**（pnpm 也不会去跑一个不存在的），所以「换 Node 大版本 ⇒ 重编」在这一版不成立           |

**决定：不迁。** 剩下的收益只有一小格（测试基建少一个 dev 依赖：整包 26.8 MB，其中 16.5 MB 是
八个平台的 prebuild、10 MB 是随包的 SQLite 源码；外加 `allowBuilds` 少一行），而成本落在
两处**语义**上，不在工作量上：

- `drizzle-orm@0.45.4` 的 exports 里**没有** `node:sqlite` 驱动（本机 `ls node_modules/drizzle-orm`
  实测只有 `better-sqlite3 / bun-sqlite / durable-sqlite / expo-sqlite / op-sqlite / sqlite-core /
  sqlite-proxy`）⇒ 只能走 `sqlite-proxy`，而它是**异步**形状；
- 测试基建要的恰好是**同步**形状。这条不是推测，是本仓拍板过的：
  `src/lib/core/repository-user.ts` 里那句「不包事务：测试基建跑 better-sqlite3（同步驱动）
  不接受 async 事务回调」（当时在 :264，下面的 #2586 把它删了）——同步宿主上 async 事务回调会在
  continuation 之前 COMMIT，**原子性静默失效**（执行宿主设计文档里那次改签记的就是这个）。

**上面那一条在同一天被自己推翻了（ISSUE #2586，2026-10-28）**：它把**测试宿主的形状**
当成了生产的约束。那句注释所在的 `replaceAll` 是一条「整份覆盖」，删与写分两次落库，
第二条失败时第一条已提交 ⇒ 用户整份远端模型配置消失，而其中的密钥是密文、删掉就找不回来
——「不能包事务」从来不是生产事实，运行时那一侧一直拿得到带写锁的事务
（`drizzle-orm/libsql` → `client.transaction()`，默认 mode `write` ⇒ `BEGIN IMMEDIATE`，
整条事务绑在池里同一条连接上）。这一格落地之后，`src/lib/core/repository-user.ts` 是本仓
**第一处事务站点**（此前 `db.transaction(` 在 `src/` 与 `scripts/` 下零命中）。

换宿主实测只动了 **一处调用点 + 一个宿主回调**，不是当初记的那半条「同步 seed 要改异步」：
`tests/helpers/test-db.ts` 的 drizzle 层换成 `drizzle-orm/sqlite-proxy`（宿主仍是同一个
better-sqlite3 实例），而 `$reset` / `$tables` / 六个 `seed*` 本来就打裸实例
（实测调用点 38 / 75 / 217 处，一处没动）。留在这一节的是下次谈「换驱动」必须从这儿出发的三条读数：

1. **宿主回调的返回形状**：`get` ⇒ `{ rows: 单行 }`、`all` / `values` ⇒ `{ rows: 行数组 }`、
   `run` ⇒ 原样透传（`RemotePreparedQuery` 没覆写 `mapRunResult`）。而且**行必须是位置数组**——
   `mapResultRow` 取的是 `row[columnIndex]`；返回列名对象时的表现不是「查不到」而是
   `SyntaxError: "undefined" is not valid JSON`（JSON 列的 decoder 先炸），看着像数据坏了。
   另：`raw()` 只能对会返数据的语句调，`run` 那一支调它会抛
   `The raw() method is only for statements that return data`。
2. **`config.behavior` 两侧不对称**：`libsql/session.cjs:85` 是
   `async transaction(transaction, _config)` —— 第二参数整个被丢；而
   `sqlite-proxy/session.cjs:71-73` **读** 它（把 `begin` 加上 behavior 拼成一条语句送进回调）。
   所以本仓口径是**两侧都不显式传 `behavior`**：传与不传的差别只存在于测试宿主那一侧，
   不传才能让同一个调用形状只依赖「回调被 await」这一件事。
3. **等锁预算只能落在重试层**：`BEGIN IMMEDIATE` 撞上并发写事务时是**立刻**抛 `SQLITE_BUSY`
   （Next 侧刻意不给 `createClient({ timeout })`，理由见 §7.6：libsql 的语句执行是同步的，
   等锁多少毫秒就是本进程停摆多少毫秒）。这一族的具名预算是 `SETTINGS_DB_WRITE`
   （3 次、基数 40ms、封顶 200ms），循环体的唯一实现是 `src/lib/sqlite/sqlite-busy-retry.ts`
   —— 同一段八行循环此前在 `sqlite-pragmas.ts` 与 `comfyui/executor-write-retry.ts` 各写一遍，
   第三处不再写（§12.18）。它抽的只是三处逐字相同的那一半，**不是** `retryAsync`
   那种把域逻辑塞进回调的通用件（`retry-policy.ts` 文件头反对的正是后者）。

**而真正该评估的那一格，不是这张单问的那一个**：`node:sqlite` 在本仓**已经在生产路径上跑着**——
`src/lib/db-schema-ready.ts:58`（表就绪探针，§18.4 第三形态的纯 Node 宿主件）与
`scripts/db/db-backup-core.mjs:30`（热备份走 `VACUUM INTO`；`@libsql/client` 与 `node:sqlite` 两条链
在 WAL 模式下都实测过：产物单文件、`integrity_check` 回 `ok`、连未 checkpoint 的已提交写入也在产物里）。
所以「能不能用」从来不是问题；问题是**把运行时主驱动换成它**能不能删掉载荷里那 8.5 MB 原生件、
并顺手解掉 §7.3 那批「非本平台 `@libsql/*` 变体」的拷贝告警。那一格另立 **ISSUE #2579** 跟踪，它必须重验的语义
清单写在那张单里（`file:` 客户端是连接池 ⇒ 开机 PRAGMA 只覆盖当时借到的那条连接、
`createClient({ timeout })` 的等锁预算与 250ms 那格实测、`src/lib/sqlite/sqlite-pragmas.ts` 的四处站点、
宿主 external 三件的清单，以及 drizzle 无官方驱动 ⇒ 同样要 `sqlite-proxy` 适配 + 事务语义显式实现）。

**#2579 的评估结论（2026-11-05，探针与本仓真构建实测）：换，按下面四件条件落地。**
判定面是「换了以后那些靠 libsql 语义立起来的东西还站不站得住」，逐条实测如下
（探针全部留在 `temp/sqlite-eval/` —— gitignored，结论与本节数字为准）：

| 重验项                                           | 实测读数                                                                                                                                                                                                                                                                             | 结论                                                                                                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原子领取单语句在 async proxy 下                  | `drizzle-orm/sqlite-proxy` + `node:sqlite`：`UPDATE … WHERE id IN (SELECT … ORDER BY … LIMIT ?) RETURNING id` 返回被领的行                                                                                                                                                           | **成立** —— 它是单语句、无事务，#2396 的「async 事务在 continuation 前 COMMIT」不在这一格                                                                                                                   |
| 事务语义                                         | `db.transaction(async tx => …)` 两语句一次提交、回调中途抛 ⇒ 半截不落（COMMIT/ROLLBACK 都等回调）                                                                                                                                                                                    | **成立** —— proxy 形状下是真事务；`tests/helpers/test-db.ts` 早已是同一宿主形状，整套测试都在跑生产代码                                                                                                     |
| 事务的 BEGIN 档位                                | §6.1 第 2 条：proxy **会读** `config.behavior` 拼进 `begin`；libsql 侧 `client.transaction()` 默认 `write`（= `BEGIN IMMEDIATE`），proxy 侧默认 deferred                                                                                                                             | **迁移改件①**：`repository-user.ts` 两处事务站点显式传 `behavior: "immediate"`，否则锁竞争窗口变大（两侧不对称的实测出处见上）                                                                              |
| 等锁预算的等价机制                               | `PRAGMA busy_timeout = 250` 实测等 359ms 抛；构造器 `timeout: 400` 实测等 515ms 抛；**不设** ⇒ 默认 0、1ms 即抛（`busy_timeout` 读数 `{"timeout":0}`）                                                                                                                               | **机制存在且更简单**：单连接形状下 §7.6 那条「池后开连接没预算」的坑结构上消失；宿主侧给 250、Next 侧不设（fail-fast）与现行两族划分逐格对应                                                                |
| 锁码识别                                         | node:sqlite 的 `code` 是 `ERR_SQLITE_ERROR`（**不是** `SQLITE_BUSY`），锁族信息在 `errcode=5` + `errstr="database is locked"`；`message` 同文                                                                                                                                        | **迁移改件②**：`sqlite-error.ts` 的 `TRANSIENT_LOCK_PHRASES`（message 含 "database is locked"）已接得住，但 `TRANSIENT_LOCK_CODES` 一支落空 ⇒ `collect()` 取数面补 `errcode`（5=BUSY、6=LOCKED）与 `errstr` |
| PRAGMA 四处站点                                  | 实际是 **3×libsql**（`db.ts` / `workshop/db.ts` / `host-runtime.ts`，走 `SqlitePragmaTarget.execute`）+ **1×node:sqlite**（`standalone-runtime-env.mjs` 早已是 `DatabaseSync`）；`db-schema-ready` / `db-backup-core` **不在**站点族（只读探针/备份，自开连接）                      | **迁移改件③**：`SqlitePragmaTarget` 增 `exec` 适配一处、三处调用点同批；launcher 那处零改。**不算证据**：`db-schema-ready` / 备份两处与主驱动不是一回事（单子明令）                                         |
| 宿主 external 与产物                             | `build-executor-host.mjs` 的 `EXTERNAL_PACKAGES` 挂 `@libsql/client`×2；本轮真构建实测：standalone 层 `.pnpm` 内 5 包 **9,198 KB**（`.node` = 8,875,520 B）、桌包层 `node_modules/@libsql` **9,238 KB** + `.next/node_modules/@libsql` 159 KB（载荷全量 95,800 KB ⇒ @libsql ≈ 9.8%） | **迁移改件④**：`EXTERNAL_PACKAGES` 减两行、`check-standalone-contents.cjs` 必须项同批减；node:sqlite 内建 ⇒ 宿主 bundled inputs 反而少一截                                                                  |
| §7.3 变体拷贝告警                                | 本轮两跑（`pnpm build` / `build-desktop`）日志实测 **0 条**非本平台变体告警 —— pnpm 只物化本机平台 optional 依赖（`.pnpm` 里只有 win32-x64-msvc）                                                                                                                                    | 迁移后该告警族**无对象**（CI 物化集合可能不同，但那批告警的宿主包整个不在运行时依赖里）                                                                                                                     |
| install / EPERM 族                               | 材料化差 ≈ 9.6 MB（5 包，其中 8.5 MB 是单个 `.node`）；EPERM 的正身 = dev server 持 `@libsql/win32-x64-msvc/index.node`                                                                                                                                                              | 运行时进程不再加载任何 SQLite 原生件 ⇒ **EPERM 族结构性消失**；`@libsql/client` 降级为 devDependencies（drizzle-kit@0.31.11 的 sqlite 驱动就是它，`db:push` / `db:migrate` / `db:studio` 零改动保留）       |
| 同步钉事件循环（db.ts 头注那条换 libsql 的原由） | 探针：点查 ×100 = 1.0ms；20 万行全表扫 14ms（心跳 0 次）；批写 500 行 5.6ms。而 **libsql `file:` 的语句执行同样同步**（§7.6 实测 2.2s 等锁 0 心跳）                                                                                                                                  | **不是两驱动的差异轴** —— 两者语句执行都同步；awaitable 的 JS API 面是 proxy 给的。量级上典型业务查询 <0.02ms/条、最坏单语句 14ms，可接受                                                                   |

**落地路径**：四件迁移改件（①事务 behavior ②锁码取数面 ③PRAGMA 站点适配 ④宿主/产物清单减项）

- 一处宿主适配层（sqlite-proxy 回调，`test-db.ts` 同形已存在于仓）。迁移另立单子跟踪
  （见 #2579 关单评论里的号）；**主干在本单只落结论，不落迁移**。

### 6.2 `minimumReleaseAge: 0` 的决策记录（为什么接受「投毒时间窗」）

**决策：保持 `0`**（不启用 pnpm 的最短发布年龄门槛）。本节是硬规则 2 要求的「改这个键之前必须先理解原因」的签字面：要动它，先读完本节并在提交说明里给理由。

**它关掉的是什么。** pnpm 的 `minimumReleaseAge` 会拒绝安装「发布不足 N 分钟」的版本（默认 1440 = 24h）。那是对投毒包（发布后很快被拉走的恶意版本）的**唯一机械拦截**；关掉等于把这一层让给人和其他判据。

**为什么还是关掉。** 本仓的安装形态是「锁文件冻结安装」（`pnpm install --frozen-lockfile`：CI、启动器补装 `pnpm deps:sync` 都是这一档），而年龄门槛对**锁定版本**同样生效：锁文件里只要有一个版本的发布时刻不到门槛，`install` 直接拒装、`node_modules` 残缺。升级候选 PR（下表第 ② 层）挑到的正是刚发布的版本，于是**升级 PR 的 CI 当天必红**、拉同一锁文件的开发机也红 —— 这条门槛在这里换来的是「不可控的当天红灯」，不是多一层安全。

**谁在别处补位（四层，各自能做什么、不能做什么）。**

| 层              | 在哪                                                                                                                                                                                                       | 能挡住什么                                                                    | 挡不住什么                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------- |
| ① 锁文件冻结    | `pnpm-lock.yaml` + `--frozen-lockfile`（CI / 启动器补装 / `pnpm deps:sync`）                                                                                                                               | 装进来的版本必须先在锁文件里出现过，不会被 `^` / `~` 范围里的新发布悄悄带进来 | 锁文件本身被评审放行的恶意版本               |
| ② 升级走评审 PR | `.github/workflows/dependency-updates.yml`（每周一次；分组口径唯一出处是 `renovate.json`，本仓不开 `automerge`）                                                                                           | 从「包发布」到「进入本仓锁文件」之间至少隔一次人工评审与一次完整门禁          | 评审看不出来的投毒（残余风险的主体就在这里） |
| ③ 已知漏洞扫描  | `node scripts/gates/check-dependency-audit.mjs`（按「包 + advisory」双向棘轮）、`.github/workflows/dependabot-triage.yml`（每日把 GitHub 告警聚合成 CNB 单）、`.github/workflows/code-scanning-triage.yml` | 已被收录的 CVE / 告警会变成红灯或一张单                                       | 刚发布、还没进任何 advisory 库的投毒         |
| ④ 评审期可见性  | `pnpm deps:diff`（锁文件差异读数）、`pnpm license:check`（每日档也有定时执行者）/ `pnpm sbom:generate`（按需）                                                                                             | 新增包与新许可证在评审时看得见                                                | 不自动判「这个包可不可信」                   |

**残余风险（已知且被接受）。** 升级候选 PR 若恰好挑中发布不足一小时的恶意版本、且评审没识别，本仓没有任何机械拦截会挡下它 —— 这扇窗是**敞开的**，承重的是第 ② 层的人。

**将来要收紧时的最小路径**（不是现在做）：把值改成正数之前，先让升级候选**只挑发布 ≥ 门槛时长**的版本（在候选计算那一侧读 registry 的发布时间；`pnpm deps:triage` 是现成入口），否则每周那一跑会稳定变红；同时要给出「确实需要装刚发布版本」的显式出口（临时覆盖配置），并承认那个出口就是这扇窗的替代品。改这个键属硬规则 2 的钉死项，同批更新本节。

**判据**：现状**没有机器判据**（仅评审）。`pnpm check:deps-freshness` 判的是另一件事（远端升过依赖而本地没同步），不要拿它当本节的读数。

## 7. 构建流程

分篇详见 [构建流水线与产物](build-pipeline.md)（含 `.next/diagnostics/analyze` 构建耗时报告、standalone 产品完整性）与 [桌包成品档与发布](desktop-packaging.md)。

## 8. Windows 入口规范：一律 .ps1，禁用 .bat / .cmd / .vbs

分篇详见 [Windows 与跨平台规范](windows-and-cross-platform.md)。

## 9. 跨平台模式（Linux / macOS，零 `.ps1` 依赖）

分篇详见 [Windows 与跨平台规范](windows-and-cross-platform.md)（含 9.6 注释语言与纯 ASCII 模块白名单）。
