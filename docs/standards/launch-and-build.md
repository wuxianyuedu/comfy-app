# 启动与构建流程规范

> 适用范围：桌面壳（{{shell.app.exe}}）启动链路、dev server、桌面壳编译与生产构建。
> 2026-09-02 依据当日五类启动故障的复盘制定。改流程前先读本文；改完流程必须更新本文。
> AI 协作：本仓库根的 `AGENTS.md` 会在编码代理会话开始时自动加载，并把本文列为
> 强制前置阅读；修改硬规则时必须同步 `AGENTS.md` 的摘要。

> **占位符约定**：本文中 `{{...}}` 形式的占位符代表文档引用的真实值（如可执行文件名、地址），
> 真实值由 `pnpm doc:check` 运行时从源码/配置动态提取并核对。占位符语义见
> [`docs/reference-facts.md`](../reference-facts.md)。改动上游源码后可运行
> `pnpm doc:check` 检查本文是否有值未同步。

## 1. 启动链路与分层职责

启动**只有一个入口**：双击 src-tauri\target\release\{{shell.app.exe}}
（ISSUE #784 的第二轮把 Python 启动器 `start-tauri*.exe` 整体移除）。
所有编排都收敛到同一份实现（`scripts/dev-launcher.mjs`）：

```
双击 src-tauri\target\release\{{shell.app.exe}}（**唯一入口**，没有第二层启动器）
  │  壳自己承担的启动职责（src-tauri/src/shell_launch.rs）：
  │    · 单实例判定与「唤起已运行实例」（single_instance）
  │    · 运行模式：检出里有编排器 → prebuilt，没有 → standalone
  │    · 起编排器、认亲、退出时回收整棵树 + Job Object 兜底
  │    · 失败出口：写 run/launch-status.json，启动页显示原因
  ▼
node scripts/dev-launcher.mjs --mode prebuilt        （Windows 侧入口是 scripts/dev-launcher.ps1）
  │  职责：预检（依赖/壳时效）、进程编排、日志体系、进程树回收 —— **全平台唯一实现**
  ├─▶ src-tauri\target\release\{{shell.app.exe}}（Tauri 壳，秒出窗口）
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
- **Rust 壳**负责窗口与导航，**外加**编排宿主（双击 {{shell.app.exe}} 时，见 §1.5）：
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

| 层                        | 读取方式                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dev-launcher.mjs          | `scripts/app-port.mjs` 的 `resolveAppPort`，用于 dev server 的显式端口（编排器以 `node scripts/dev.mjs -p` 直启，ISSUE 4155）、健康检查、端口占用回收、`COMFYAPP_DEV_URL`（`.ps1` 只是入口，出口径同一处）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| shell_launch.rs（自编排） | `app_port_for_root()`（= `single_instance::resolve_app_port_for_root()`，**唯一出口**）解析端口并注入 `COMFYAPP_PORT` 给编排器；`COMFYAPP_DEV_URL` 由编排器按同一端口拼。启动报告与编排日志一并给出**端口来源**（环境变量 / `.env` / 路径推导）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Rust 壳（lib.rs）         | `default_dev_url()` 经同一出口 `single_instance::resolve_app_port()` 解析（**不再自己读环境变量** —— 那会漏掉 `.env`）；`spawn_sidecar` 用的是 `pick_free_port()`（standalone 内嵌 server 由壳自持，与 dev 端口无关）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| tauri.conf.json           | `beforeDevCommand: node scripts/dev.mjs`，经 `scripts/app-port.mjs` 解析端口后启动 next dev                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm dev` / `pnpm start` | 统一经 `scripts/dev.mjs` / `scripts/start.mjs` → `scripts/app-port.mjs` 解析端口，再显式传 `-p` 与 `-H` 给 next。**`dev` 与 `start` 都必须经脚本**：裸 `next dev` 会落 Next 默认的 3000，与 .env / 路径推导 / Playwright / 启动器找的端口对不上（2026-09-14 修 `dev` 一侧，`start` 此前已修）。监听地址统一由 `scripts/launcher-core/next-listen-host.mjs` 解析：两个脚本缺省都显式传 `-H 127.0.0.1`（默认只绑回环，无鉴权 `/api/mcp` 写端点不对局域网暴露）；仅显式传 `-H/--hostname` 指定非回环地址（如 `-H 0.0.0.0` 做局域网联调）时放行并打印风险提示。两份脚本起 next 均为**直启 bin**（`process.execPath + resolveNextBin`，server 链不经 pnpm，`pnpm exec` 那一跳的 shim 冷启从链上摘掉；bin 落点由 next 自己的 `bin` 字段回答）。`dev.mjs` 的 `-p` / `-H` 供 Windows 启动器显式覆盖，Linux / CI 直接 `pnpm dev` 即走解析值 |
| Playwright                | `playwright.config.ts` 经 `scripts/app-port.mjs` 解析，与 webServer/baseURL 同源                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| agent:* CLI               | `scripts/platform/*.mjs`（agent:film / agent:status…）经 `scripts/app-port.mjs` 的 `resolveAppPort(resolveRepoRoot())` 解析默认地址，CLI 不自带端口常量；`--url` 可覆盖，连不上时报错念出解析到的端口与覆盖办法                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 前端 tRPC                 | `process.env.COMFYAPP_PORT ?? process.env.PORT ?? 3100`（服务端运行时 env 由启动链路注入）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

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

> **推荐双击 `{{shell.app.exe}}`**（等价入口：`tools/start/start-tauri.ps1`）：壳自己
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
`{{shell.app.exe}}` 进程在 `run()` 早期经 `single_instance::another_instance_running()`
判定「本检出已有实例」，向右跑的实例发焦点事件（Windows 具名事件 / POSIX `SIGUSR1`）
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
前台 / Z 序 / 任务栏闪烁是否收敛仍要由真实 `{{shell.app.exe}}` 的壳冒烟去判（ISSUE #3570）；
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

| 规则                                     | 现状                                                                                                                                                  | 为什么                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动页尺寸位置**只有一个设置者**         | `tauri.conf.json` 的 `splash` 声明（width / height / center）；`setup_splash_window` 只在「显示器上限真的把尺寸收窄了」时才 `set_size` + `center()`   | 两次居中的口径不同：**声明式窗口按客户区居中**（实测落在 (722,602)），`center()` 按**外框**居中（(711,595)）—— resizable 窗口的不可见边框让两者整整差一条边框（本机 11px）。而 `setup` 比窗口显示晚约 1.3 秒才跑到那里（t=+0.25s 显示、t=+1.6s 执行），用户看到的就是「黑框出现一会儿后自己挪了一下」。同一句话在 `src-tauri/splash-assets/{{shell.splash}}` 的 `applyCompact` 注释里已经写过一次：**不允许出现第二个人去摆这个窗口** |
| 主窗记忆的几何**在首次显示那一刻**才套用 | `build_window_state_plugin` 用 `skip_initial_state("main")`，由 `show_main_window_without_focus()` 的首次显示分支调 `apply_saved_main_window_state()` | 窗口状态插件的还原里，`maximized: true` 的分支是 `window.maximize()`，而 Windows 上这个调用**自带显示语义**：对一个还该隐藏的主窗调它，等于把窗口显示出来（实测 t=+2.7s 铺满屏幕、95ms 后被建窗流程重新隐藏 —— 用户看到「启动页之外整屏闪一下」）。挪到「窗口本来就要显示」的那一刻，最大化不再有副作用，**不抢前台**的语义也不变（实测 `shown without stealing focus (focused_after_show=false)`）                                   |

「提前套用几何、随后立刻 `hide()` 回去」这条绕法**实测更差**：`maximize()` 自身要
跑几百毫秒（要等窗口过程把消息处理完），窗口可见 379ms —— 比原缺陷的 95ms 还久。
判据钉在 `window_startup_tests`（`src-tauri/src/lib.rs`）：位移不许无条件发生、
几何不许在窗口还该隐藏时套用、上面那条绕法被显式禁止。

### 1.4 启动等待期的画面只有一个出口（ISSUE #730）

启动期有两个窗口、三段画面，**任何一段都不能是「空白」或「错误页」**：

| 阶段                    | 画面来源                                                                          | 谁能保证                                                                       |
| ----------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 拉起 → 应用服务就绪     | 启动页（`src-tauri/splash-assets/{{shell.splash}}`：进度 / 日志 / 最小化 / 关闭） | 壳（`spawn_splash_watchdog` 把被带走的 URL 拨回来）                            |
| 应用服务就绪 → 应用首帧 | **壳注入的加载占位**（`MAIN_LOADING_STUB_JS`）                                    | 壳的 `watch_main_first_paint`（注入）+ 应用的 `clearLaunchLoadingStub`（收尾） |
| 应用首帧之后            | 应用自己（`src/app/layout.tsx` 起）                                               | 前端                                                                           |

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
| 单实例按检出隔离 | Rust 壳 `single_instance.rs`            | 互斥量与焦点事件名带**检出路径哈希**：同检出二次启动 → 唤起已有窗口；不同检出 → 各自独立运行                                                                                                                                                                                                                                      |
| 端口清理只动自己 | `dev-launcher.mjs` 的 `reconcilePort()` | 回收占用端口的进程前先核对其工作目录是否落在本检出根内（`launcher-core/procs.mjs`）；外部进程（别份检出 / 其它程序）**绝不清理**。主端口被外来进程占着时**不起 dev server**：定性占位者并快速失败，给出实测空闲的 `.env` 的 `COMFYAPP_PORT` 出口（启动页可见，承接单 7189）。判据不清时一律不杀 —— 「猜着杀」比「说清楚」危险得多 |

历史行为（已废弃）：单实例用全局固定名，端口清理按端口号无差别击杀——表现为
「启动第二份检出时，把第一份检出的 dev server / 壳杀掉，或自己被第一份检出吞掉」。

> **窗口识别只按检出**：单实例的具名对象（Windows 互斥量 + 焦点事件 /
> POSIX 锁文件）名字里带**检出路径哈希**，因此另一份检出的同名壳
> （进程都叫 {{shell.app.exe}}、标题相同）不会被误认成自己的实例。
>
> **注意**：两份检出共用外部服务（如 ComfyUI 默认端口）的行为不变——后启动
> 的一方会探测到已运行的实例并复用；需要隔离时在各自设置里配不同端口。
> WebView2 用户数据目录按应用标识共享（同一台机器上的两份检出同一身份），
> localStorage 等按源隔离（端口不同即不同源），不互相污染。

### 1.5 只启动一个 exe：壳自编排（ISSUE #784）

用户要的形态是「双击**一个** exe 就能用」。历史上做不到：双击的是启动器
（`start-tauri*.exe`），它再拉起编排器与壳——任务栏上是两个图标，而
`target\release\{{shell.app.exe}}` 直接双击则因为没人编排而加载一个连不上的
静态 `devUrl`（内嵌错误页）。

第一轮（PR #788）让双击 `{{shell.app.exe}}` 也能起来；**第二轮（本次）把 Python
启动器整体删除**：`start-tauri*.exe`、它的 PyInstaller spec 与三条打包脚本
（`build-launcher*.ps1`）全部移除，`{{shell.app.exe}}` 成为唯一入口。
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
唯一入口的落位：  <检出>/src-tauri/target/release/{{shell.app.exe}}      ← 规范 §1
package.json 在： <检出>/                                                ← 上溯三级
```

`resolve_project_root()` 原来只对 `exe.parent()`（= `target/release`）跑一次
`looks_like_project_root`，那里当然没有 `package.json` —— 于是「**按文档唯一入口
的落位双击**」这条路径，推导项目根**永远失败**。而项目根是壳内所有编排决策的锚点：
编排器路径、`run/launch-status.json`、`log/` 目录、**端口推导**（`identity_root`）
全都挂在它上面，一处失败就全部落空。

| 症状                                                                                                                                       | 成因                                                                                                                                                                                                                                       | 修法                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动页写着「项目根未推导出来（`COMFYAPP_PROJECT_ROOT` 为空）」，进度 0% 不动                                                               | `resolve_project_root()` 只查 `exe.parent()` 一层，而 `package.json` 在那里**不存在**                                                                                                                                                      | 新增 `find_project_root_from(start)`：从起点**逐级上溯**到最近的检出根（认 `package.json` + `scripts/dev-launcher.mjs` 两个标识）。**不拼死 `../..` 层数** —— 那等于把「产物落在哪儿」这条会变的形态写进判据（换一次布局就静默失效一次） |
| 同一检出双击第二次不唤起已有实例、推导端口也不是 dev server 真正在听的那个                                                                 | `single_instance::identity_root()`（单实例身份 + 端口推导的锚点）在 `run()` 的**第一行**就读走，那时还没人给过它项目根，只能退回 cwd（双击时是 `C:\Windows\System32`）——这两个值原先由已删除的 Python 启动器注入，启动器没了就成了无主字段 | 新增 `publish_project_root_env()`：`run()` 里**先捕获 `self_launch` 判据、再回填** `COMFYAPP_PROJECT_ROOT` 进自己的环境（只在不覆盖外部注入的前提下写），使单实例与端口推导都锚在同一份检出上                                            |
| 「找不到项目根」的提示**不可行动**（只说「请确认 {{shell.app.exe}} 位于项目根的 src-tauri/target/release/ 下」——而那正是用户已经在做的事） | 提示没有说出「找过哪儿、什么样才算检出」                                                                                                                                                                                                   | 新增 `project_root_search_hint()`：把 **exe 位置 / 当前目录 / 检出标志（两个文件）** 一并写进提示                                                                                                                                        |

> **顺序即语义**：`run()` 里必须是「取 `self_launch` 判据 → 回填项目根」。
> 反过来会把判据（`COMFYAPP_PROJECT_ROOT` 是否缺席）变成**永远为假**的常量，
> 双击链路于是不再自编排 —— 这类顺序耦合由 `tests/shell-self-launch.test.ts`
> 的用例钉住（断言「捕获位置 < 回填位置」）。
>
> **cwd 也是一条候选**：`tools/start/start-tauri.ps1` 用
> `Start-Process -WorkingDirectory $root` 拉起壳，因此「双击 .ps1 能进、双击 exe
> 卡住」的差异里 cwd 是一条真实来源。候选顺序刻意是「环境注入 → exe 位置 → cwd」：
> 注入最权威，exe 位置与本检出绑定最紧，cwd 是旁证。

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

双击链路是 `{{shell.app.exe}} → 编排器`（§1.5，编排器不再起第二个壳），而「这个检出现在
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
- 多出来的编译产物会撞上产物层那两道判据：`scripts/check-standalone-contents.cjs`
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

## 2. 启动预检（dev-launcher.mjs，新增于 2026-09-02）

预检分两段：**工具链门禁**在壳起编排器**之前**执行，只做只读致命快检——命中即
throw，由 dev-launcher 把结论写进 `run/launch-status.json`（启动页显示「为什么起不来 +
先做什么」）；**完整依赖预检**在窗口出现之后执行（见 §1：窗口秒出后再由 splash 展示进度）。
两侧的口径都收在 `scripts/dev-launcher.mjs` / `launcher-core/*`，**没有第二份实现**。

### 2.1 工具链门禁（弹壳前，只读快检，任一失败立即终止并弹窗）

1. **pnpm 命令可用性**：install / dev 全依赖 pnpm，命令不可用即致命损坏 ——
   直接给修复指引，不弹黑窗口。判据与文案收在
   `scripts/launcher-core/corepack.mjs`（`orchestratePnpm()`），编排器只接线
   （`runToolchainGate()`）。三条口径见下。
2. **node_modules 是否完全未装**：`.modules.yaml` 缺失 = 依赖从未正确安装，引导先跑
   `tools\start\run-local.ps1`（Windows 双击）/ `pnpm install`（三平台通用）。

#### 2.1.1 「pnpm 可用」的判据：**选中的可执行形态真的起得来**（ISSUE #576）

`whichCommand()` 只保证「PATH × PATHEXT 上存在同名文件」，**不等于能跑**：

- Node 的 `spawnSync` 在 Windows 上**不解析 shebang**（libuv 直接 `CreateProcess`
  传文件路径），所以 corepack 那只无扩展名 shim（`#!/usr/bin/env node`）被 spawn 时
  一律 `EACCES` / `ENOEXEC`；
- 而 PATHEXT 的常见顺序把 `.CMD` 排在最前，`.CMD` **只有 cmd.exe 会解释** ——
  同一目录里「能跑的 `pnpm.ps1` / 能跑的 `pnpm`」会被**跳过**，选中的偏偏是跑不起来的那个；
- **`.CMD` 被选中时 Node 一定会失败**（实测 `EINVAL`，不是 `EACCES`）：它既不是
  能做 `CreateProcess` 的 PE 镜像，也没有 Node 认的 shebang。所以「批处理」必须是
  一个**独立形态**，不能被塞进通用的「文本脚本」里当成可执行 —— 那会让它一路通过
  候选确认，直到真跑起来才炸。

表现是 `pnpm -v` 探测失败、**stdout / stderr 全空**，用户只看到
`pnpm 工具链不可用（exit=?）：未知错误`（选中的若正是 `.CMD`，则是
`EINVAL（未发现可回退形态）`）—— 看起来完全像 corepack 缓存损坏，
而真正的修法是「别选中那个文件，改用它旁边的 `.ps1`」。因此判据分两层：

| 层           | 位置               | 做什么                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 候选**顺序** | `executableExts()` | 无扩展名 / `.EXE`（CreateProcess 能直接起）→ `.PS1`（经 PowerShell 宿主）→ `.CMD` / `.BAT`（Node 起不了，只能垫底）→ PATHEXT 其余项。**`.PS1` 与无扩展名 shim 一样无条件在列**（见下「`.PS1` 不看 `PATHEXT`」）                                                                                                                                                                              |
| 候选**形态** | `executableKind()` | `shebang`（`#!` 起头）/ **`batch`**（`@echo` / `@setlocal` 起头，即 `.cmd` / `.bat`）/ `script` / `binary` / `unknown`。**批处理单列一类**，不与 `.ps1` 混                                                                                                                                                                                                                                   |
| 候选**确认** | `usableCommand()`  | `fs.accessSync(X_OK)`；**Windows 上的 `batch` 直接走回退、不真起**（真起必 `EINVAL`）；**Windows 上的 `.ps1` 同样不真起，直接交 `powershellHost()` 给 `-File`**（见下）；其余形态**真起一次**（`stdio: "ignore"`）。起不来 / 属 `batch` 时在**同目录**取 `<去掉自身扩展名>.ps1`（`powershell -NoProfile -ExecutionPolicy Bypass -File`）。**选第一个真的能跑的**，全都不能跑才返回「没找到」 |

> 为什么是「真起一次」而不是「看扩展名」：扩展名只说明「谁解释它」，不说明
> 「这台机器上现在能不能跑」。探针的退出码无关紧要（`--version` 报错也算起得来），
> 只有 `probe.error.code`（EACCES / ENOENT / ENOEXEC）才算不可用。
> shebang **不按形态一刀切**：libuv 在 Windows 上确实不解析它，但机器上真配好了
> 文件关联时它仍可用，所以留给「真起一次」去发现；起不来自然落到回退。
> POSIX 上只有一种形态（无扩展名），且内核自己解析 shebang，整条判据退化为原来的行为
> ——「批处理专属」的短路**只在 Windows 生效**。

> **`.PS1` 不看 `PATHEXT`，而且必须交宿主起**（PR #1961）。这两条是同一次立案的两半，
> 少任一半都会让同一格红：
>
> ① **候选表里无条件有 `.PS1`**。它此前与 `.CMD` / `.BAT` / `.COM` 一样要 `PATHEXT`
> 声明才进得来，而 Windows 系统的默认 `PATHEXT`（`.COM;.EXE;.BAT;.CMD;.VBS;…`）
> **从不含 `.PS1`** —— `PowerShell.exe` 不是靠文件关联启的，`.ps1` 也不在「cmd.exe 敲
> 名字就会跑」的那一类里。于是 corepack 摆在盘上的三个形态（无扩展名 shim / `.cmd` /
> `.ps1`）里**唯一能被 Node 起起来的那一个，一个候选都命中不了**，`whichCommand()`
> 返回 `null` ⇒ 上层报「PATH 上没有任何可用的 pnpm 形态」，而能跑的那个就摆在旁边。
> 判据改成按「**Node 能起得来哪些形态**」问，而不是按「cmd.exe 会试哪些后缀」问 ——
> 两个问题不同，答案也就不能共用一份 `PATHEXT`。
>
> ② **`.ps1` 不交给「真起一次」判**。它与 `.cmd` 是同一类「Node 自己起不来、要别人
> 解释」的形态（只是解释器是 PowerShell 而不是 cmd.exe）。落在「真起一次」那一档时，
> `usableCommand()` 会返回 `{ok: true, command: <那个 .ps1>, prefixArgs: []}` ——
> 上层拿去 spawn 就是「拿 `.ps1` 当可执行文件起」，在 Windows 上必失败，而这一步的
> 结论却是「可用」。**这一档在开发机上判不出来**（POSIX 宿主的探针会把「起一个
> `.ps1`」报成功，那边它不过是个普通文本文件），所以判据按形态分派：Windows 上的
> `.ps1` 直接交 `powershellHost()` 给 `-File`；**没有宿主时判 `no-powershell-host`**
> （不能把起不来的东西报成可用）。
>
> 现场（自托管 Windows 节点 `cnb-t62-1k50merp0`，流水线第 1 步）：
> `== git ==` / `== node ==` / `== python ==` 都答得出读数，只有 `== pnpm ==` 空着
> ⇒ 整条流水线第 1 秒停下、后面 30 个 stage 全 skipped，而那台机器上 `pnpm install`
> 本来跑得好好的。**同一个 `run()` 探四件工具，只有 pnpm 红** —— 因为 git / node /
> python 都是 `.exe`，裸名字能直接命中；pnpm 唯一可用的形态是那个最「绕」的 `.ps1`。
> 于是工装自证里那一步也一并改成按 `PATH × 扩展名` 解析（`findPnpm()`，
> 见 `scripts/ci/ci-toolchain-selfcheck.mjs`），不再裸起一个名字。
> 回归：`tests/dev-launcher-toolchain-gate.test.ts` 与 `tests/ci-toolchain-selfcheck.test.ts`
> 各一组（修复前 9 条全红）。

> **回退同胞名按「去掉自身扩展名再拼 `.ps1`」求**：无扩展名 shim 是 `pnpm` → `pnpm.ps1`，
> 批处理是 `pnpm.CMD` → `pnpm.ps1`（**不是** `pnpm.CMD.ps1`）。只做字符串拼接会让
> `.CMD` 一侧的回退永远找不到，等于没修 —— 这正是第二轮现场里提示说
> 「未发现可回退形态」而 `pnpm.ps1` 明明就在旁边的原因。

> **「起得来」的几种形态之间还有一层先后**（ISSUE #2562）：JS 入口 → 直接可执行 →
> `.ps1` 经宿主，见 §2.1.9。上表回答的是「哪些形态 Node 起得来」，那张表回答
> 「起得来的里面先挑哪个」—— 代价差一个数量级，Windows 上尤其明显。

**同一个形态必须一路走到起服务**：`spawnDevServer()` 经 `commandInvocation()`
拿 `{ command, prefixArgs }`，不再自己拼可执行名 —— 否则会出现「门禁探测通过了，
起 dev server 时换一种方式又失败一次」。

#### 2.1.2 探测结果要区分成因，并且**不把猜测写成结论**

`probePnpm()` 返回结构化结论（`ok` / `reason` / `reasonText` / `detail` / `exitCode`）：

| reason         | 现场                                        | 提示口径                                                               |
| -------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| `not-found`    | PATH 上没有任何可用形态                     | 给 `corepack enable`，并点明「检查 PATH 上是否同时存在多个 pnpm 形态」 |
| `spawn-error`  | 命令**起不来**（EACCES / ENOENT / ENOEXEC） | 附 `error.code` 与回退结果；**自动 corepack 重建 + 复核**（见 §2.1.3） |
| `exit-nonzero` | 命令能起，自己报错退出                      | 原样带出 stderr 头几行（不再塌成「未知错误」）                         |
| `no-version`   | 能起、退出 0，但没打印版本号                | 同上，带出实际输出                                                     |

文案里「你看到的是现象」与「可能的成因」分两句写：此前把
`疑似 corepack 切换版本时本地缓存损坏` 直接当结论（`疑似` 又写成陈述句），
用户会照着错的方向删缓存 / 重装 Node，而真正该做的是**先看命令起没起来**。

修复提示里的版本号**取自 `package.json` 的 `packageManager`**
（`packageManagerVersion()`），不再出现 `corepack prepare pnpm@<项目版本>`
这种没人会去填的占位符。提示是多行文本，经 launch-status 的 `stale_shell`
横幅落到启动页（启动页的横幅用 `white-space: pre-wrap` 渲染，
修复动作不会被压成一行挤没）。

#### 2.1.3 能自愈的先自愈，**修完必须复核**

`spawn-error` / `not-found` 一类看起来就是「缓存或可执行形态坏了」，正是 corepack
的修法能治的；`no-version` / `exit-nonzero` 则往往是 pnpm 自己在报业务错误
（工作区配置、磁盘权限），重建既治不好又白等几分钟下载 —— 所以自动重建只对前者触发
（`shouldRepair()`）。重建后**必须用同一条探测再验一次**（`repairPnpm()`）：
`corepack prepare` 的退出码只说明「下载/激活动作完成」，而「shim 仍不可执行」
这类现场里正好是 prepare 成功、`pnpm -v` 依旧起不来 —— 只报 prepare 成功
等于把「修好了」当结论，用户下一次启动会原封不动再撞一次。

#### 2.1.4 独立自查入口：**与编排器同一条口径**（ISSUE #576）

`pnpm check:toolchain` → `scripts/gates/check-pnpm-available.mjs`，登记在 §9.5 对照表。
启动被门禁拦下之后，用户需要的是「只跑一次自查、看清结论与动作」，而不是反复双击
入口撞同一堵墙。它是**薄壳**，判据全部复用上面这些函数；且与 `dev-launcher.mjs`
一样**不需要任何 `.ps1` 副本**（Windows 双击侧由 `prepare-local-run.ps1` 的第 2/3 步
覆盖同一件事）。

「薄壳」也包括**动作**，不只是判据 —— 自检看到的每条结论，都必须是启动链路里
真正会发生的事，否则用户会照着自检去手工修一个「真启动时它自己就会好」的问题：

| 情况                           | 启动链路会怎么做                                                                                | 自检必须怎么做                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| pnpm 不可用                    | 门禁终止 + 给修复提示                                                                           | 同样非零退出 + 同一份 `buildTip()` 文案                                                                             |
| 版本与 `packageManager` 不一致 | `reconcilePnpmVersion()`：`preparePnpm()` 对齐后用**同一条探测复核**，仍不一致才 WARN（不阻断） | **先试同一条对齐**：复核通过 → `[OK] 已对齐（10.34.5 → 12.4.1）`；复核仍不一致才 `[WARN] 自动对齐未生效` + 手动命令 |
| `node_modules` 未装            | 完整依赖预检（§2.2 第 5 步）终止                                                                | 点出这一道门禁与 `pnpm install`，不让「`[OK] pnpm 可用`」被读成「可以启动了」                                       |
| 探到的是「哪个 pnpm」          | 日志里记选中的可执行文件（`commandInvocation()`）                                               | 另打印「选中的 pnpm：<文件>」与「经宿主执行：<宿主> → <文件>」两行（§2.1.5）                                        |

> 反例（已修）：自检此前只对版本不一致打一句 `[WARN]`、什么也不做，还以 0 退出；
> 而编排器在同一情形下会自己 corepack 对齐。用户看到的是「排查完了、没办法」，
> 只能手动跑 corepack —— **自检与真启动两套说法**，正是 §9.5「一份逻辑两端复用」
> 要消灭的形态。判据（`probePnpm` / `preparePnpm`）与动作（对齐 + 复核）现在都在
> `corepack.mjs`，自检与 `reconcilePnpmVersion()` 各调用一次，不各写一份。

#### 2.1.5 「版本对不上终端」先看探测身份：选中的是哪个文件（ISSUE #576 第四轮）

用户现场（Windows，`F:\AI\Other\Comfy-APP-T3`）：同一个窗口里
`pnpm --version` → `12.4.1`，而 `pnpm check:toolchain` →
`[OK] pnpm 可用：10.34.5（C:\Program Files\PowerShell\7\pwsh.EXE）`。

两句都不假，因为它们说的**不是同一个文件**：终端敲的 `pnpm` 由 shell 的 PATHEXT 解析
（会走 `.cmd` 交 cmd.exe）；Node 侧由 `whichCommand()` 解析，只看节点**真的能起**的形态
（`.cmd` / `.bat` 被跳过，见 §2.1.1），选中 `.ps1` 时命令名就变成宿主 `pwsh.EXE`。
再叠上「PATH 上并存多个 pnpm」（独立安装 / 另一份 corepack 副本 / 另一个检出）时，
被选中的那个完全可能是另一个版本 —— 旧文案只给「版本号 + 命令名」，现场于是无解。

因此自检必须打印**探测身份**（`scripts/gates/check-pnpm-available.mjs`）：

- `[INFO] 选中的 pnpm：<文件>` —— PATH 上真正命中并被 spawn 的那个；
- `[INFO] 经宿主执行：<宿主> <参数> → <文件>` —— 仅当形态需要宿主时打印；
- 版本漂移的提示把方向指向「选中的 pnpm」，而不是项目里的 `package.json`。

判据仍在 `shell.mjs` 的 `commandInvocation()`（形态 + 宿主前缀只有一处定义），
自检只是把它返回的 `{ command, prefixArgs }` 印出来，不自己拼可执行名。

> **排障口径**：看到 `（…\pwsh.EXE）` 不是异常，含义是「本次探测经 PowerShell 宿主
> 跑的是同目录的 `pnpm.ps1`」；要改「用哪个 pnpm」，改的是 **PATH 顺序**
> （把想用的形态目录排到前面），而不是改仓库里的任何文件。

#### 2.1.6 内层 spawn pnpm 也必须走同一个形态判据（ISSUE #576 第五轮）

第五轮现场（用户第二次双击桌面壳）：启动页报
`应用启动失败：启动进程 dev-launcher.mjs 提前退出（exit=1）`，而 `dev-launcher.log`
里 `dev server 已启动（PID …）` 之后**两秒**就出现 `dev server 自身退出（exit=0）`，
`最近 stdout` 只有一行 `[dev.mjs] COMFYAPP_PORT=3734 host=127.0.0.1`，stderr 全空。
用户的反馈是「还是看不出那有问题，日志需要详细」。

根因在**编排器之下**：`scripts/dev.mjs`（`pnpm dev` 的入口，由编排器 spawn）当时写死
`spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", …)`。Windows 上批处理
只有 cmd.exe 会解释，**Node 起它会失败**（实测 `EINVAL`，正是 §2.1.1 已记录的那条判据），
于是 `result.status === null`，而旧代码 `process.exit(result.status ?? 0)` 把它读成
**成功退出 0** —— dev server 静默消失，Next 一行输出都没有。

| 缺陷                     | 形态                                                                                | 修法                                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 内层起服务自己拼可执行名 | `dev.mjs` / `start.mjs` / `analyze-bundle.mjs` 各自写 `win32 ? "pnpm.cmd" : "pnpm"` | 一律经 `shell.mjs` 的 **`pnpmInvocation()`**（它内部就是 `whichCommand()` + `commandInvocation()`，见 §2.1.1），拿 `{ command, args }` 直接 spawn |
| 「命令没起来」被读成成功 | `process.exit(result.status ?? 0)`                                                  | 先判 `result.error`（带 `error.code` + 实际命令），再判 `status === null`，两者都以非零退出并打印**真实命令**                                     |
| PATH 上没有任何可用 pnpm | 静默 —（`status` 也是 null）                                                        | `pnpmInvocation()` 返回 `null`，调用方打印可行动作（`pnpm check:toolchain`）并非零退出                                                            |

> `pnpmInvocation()` 是**唯一出口**：任何「Node 去 spawn pnpm」的地方都从这里拿命令，
> 不许自己拼可执行名、更不许按平台写后缀 —— 那正是本条缺陷的形态本身。
> 回归护栏：`tests/dev-launcher-toolchain-gate.test.ts` 的
> 「内层 spawn pnpm 复用同一形态判据」一组（含「不得再出现 `?? 0`」的源码级断言）。

**失败出口的日志必须落在「本次运行」的文件上**：同一次现场里，
`concludeDownstreamExit()` 还按文件名重找「最近一份」nextjs 日志
（`lastNextLog()` → `readdirSync().sort().reverse()` 的**字典序**）。目录里同时存在
历史命名（`…<date>_<time>.log`）与现命名（`…<date>T<time>.log`）时，
`_`（0x5F）排在 `T`（0x54）之后，「最新」恒定指向**上一次运行**那份 ——
用户照着弹窗给的路径去翻，看到的是别的失败现场。现在把本次起的
`nextOut` / `nextErr` **直接传进**收尾函数，不再按名字猜（`lastNextLog` 已删除）。

**失败出口现在只有一处**（原先那一对是「python 启动器弹窗 + 启动页面板」）：
编排起不来时壳写 `run/launch-status.json`（`mark_launch_failed`），启动页把原因
与可行动作显示出来；编排器自己的 stdout/stderr 被壳原样转发成 `[orchestrator] …`
进壳日志，「查看日志」面板就是第一现场。**不要再让失败依赖一个系统对话框**：
它只在「双击后还没有窗口」时才有意义，而壳的启动页窗口本来就是先出现的那个。

#### 2.1.7 门禁与工具脚本同样走同一个形态判据（ISSUE #638）

第五轮修的是「起**服务**」那一层（`dev.mjs` / `start.mjs` / `analyze-bundle.mjs`），
而**门禁与工具脚本**仍在自己拼可执行名 —— 于是同一个坑换了地方复发。现场是 Windows 上
跑格式门禁：

```
[format] 无法执行 prettier:spawnSync pnpm.cmd EINVAL
```

`scripts/gates/check-format.cjs` 里写着 `process.platform === "win32" ? "pnpm.cmd" : "pnpm"`，
而那**正是** §2.1.1 早已判定「Node 起不来」的批处理形态（只有 cmd.exe 解释它，实测
`EINVAL`）。它是提交门槛的格式棘轮入口、也是 `pnpm check:all` 的一环，于是 Windows 上
`pnpm format:ratchet` 直接以 exit 2 崩掉；更糟的是同族脚本的失败形态是**静默**的
（`check-reformat-only.cjs` 每个文件都退回「无法判定」，门禁一声不吭地失效）。

| 位置                                                                                             | 旧写法                                                                         | 现在的写法                                                                                   |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `check-format.cjs`                                                                               | `win32 ? "pnpm.cmd" : "pnpm"` 后 `spawnSync`                                   | `runPnpmSync()`（唯一出口），失败时打印 `error.code` + **实际命令** + `pnpm check:toolchain` |
| `check-reformat-only.cjs`                                                                        | 同上（prettier 兜底档），判据模块与格式棘轮**各写一份**平台分叉                | 同上；`entry` 档起的是当前 Node 运行时（无平台分叉），只有兜底档走 `runPnpmSync()`           |
| `check-app-port-vectors.cjs` / `heal-db.cjs`                                                     | `execSync("pnpm exec tsc …")` / `spawnSync("cmd", ["/c", "pnpm", …])`          | 同上（`cmd /c` 那版在 POSIX 上等于**什么都不做**：`cmd` 根本不存在）                         |
| `db-push.mjs` / `quality-gate.mjs` / `run-tests.mjs` / `generate-docs.mjs` / `build-desktop.mjs` | 各自 `whichCommand("pnpm")` 后裸 `spawn`（拿到的是**文件**，不是**命令形态**） | 同上：`runPnpmSync()` / `pnpmInvocation()`（后者连宿主前缀一起给，`.ps1` 形态才起得来）      |

**唯一出口是 `shell.mjs` 的 `pnpmInvocation()` + `runPnpmSync()`**：前者解决「服务怎么起」
（返回 `{ command, args }` 供 `spawn`），后者解决「同步跑一条 `pnpm …`」（返回带
`error` 的结构化结果，`status === null` 只表示「没起来」而不是「成功 0」）。
调用方只给 pnpm 后面的参数，**不拼可执行名、不按平台分叉**。

> 为什么不是「逐个文件修」：这条坑在本仓库已经复发到第四次（`.cmd` 形态被选中、
> `dev.mjs` 写死 `pnpm.cmd`、`dev-launcher.mjs` 的探测、门禁脚本）。每次都是
> 「同一个判据在另一个文件里被重写一遍」。所以回归护栏改为**按形态全仓扫描**
> （`tests/dev-launcher-toolchain-gate.test.ts`）：
> `scripts/**` 里出现 `pnpm.cmd` 字面量、按平台三元拼可执行名、或**裸起一个 pnpm**
> 而没有复用 `pnpmInvocation` / `runPnpmSync`，即失败。它不靠一张会漂移的文件清单
> ——新增脚本自动落在判据内（这正是 `heal-db.cjs` 被它当场抓出来的原因；
> `repair-imports.cjs` 那份一次性脚本已随 ISSUE #5441 退役，判定归
> §12.7.1 的 `check-unreachable-imports.cjs`，改写没有自动化执行者）。

> **`.cjs` 门禁怎么复用 ESM 判据**：判据模块是 ESM，`.cjs` 里 `require()` 拿不到它，
> 用 `await import()` —— 那件事让整个脚本变异步，因此 `check-format.cjs` /
> `check-reformat-only.cjs` / `heal-db.cjs` / `check-unreachable-imports.cjs`
> 的主逻辑都收进 `async function main()`。薄壳式的 `loadShell()` /
> `loadModuleGraph()` 只加载一次，加载失败时以非零码
> 退出并指出缺的是哪个模块（门禁的「加载失败」不许表现为「判定通过」）。

#### 2.1.8 Node 下限：声明必须被**每个依赖自己声明的**范围接受

`next` 的下限是 `>=20.9.0`，而测试链明显更高（实测装机版）：

| 依赖             | 它自己声明的 `engines.node`                              |
| ---------------- | -------------------------------------------------------- |
| `vitest`         | `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0`                    |
| `jsdom`          | `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`                   |
| `msw`            | `>=22.12.0`                                              |
| `eslint`         | `^20.19.0 \|\| ^22.13.0 \|\| >=24`                       |
| `@sentry/nextjs` | `>=20.19.0 <22.0.0 \|\| >=22.12.0 <23.0.0 \|\| >=23.2.0` |

三者叠起来的表现是这一族里最难归因的那一种：**低版本 Node 上 `pnpm dev` / `next build`
全绿，只有用例档炸**，而报错形状是 `Cannot find module` / `Failed to start forks worker`
—— 读起来像「依赖坏了」，实际是「这台机器的 Node 不在支持范围内」。此前仓库里
只有 `.nvmrc`（对 nvm 用户有效）与一句 README「Node.js ≥ 22」（比 jsdom 的 `^22.22.2` 还松，
恰好把 22.0–22.22.1 这一段放进「看起来合格」）。

**判据方向是「本仓声明 ⊆ 每个依赖声明」，不是反过来**：`next` 那条是无上界的
`>=20.9.0`，倒过来判会永远不成立。方向记反还有第二种形态 —— 写 `>=24.15.0`（看着很新）
同样不合法，因为它放进 25.x，而 `vitest` / `jsdom` / `eslint` 声明的是 `^24` 档。

| 落点                                                               | 做什么                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json` 的 `engines.node`                                   | 声明值 `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` —— 这是上表现算出来的交集，不是抄来的数                                                                                                                                                                                                                    |
| `scripts/launcher-core/node-engines.mjs`                           | 范围解析 + 满足判定 + **「本仓声明是否被每条依赖接受」** 的唯一实现                                                                                                                                                                                                                                      |
| `scripts/gates/check-pnpm-available.mjs`（`pnpm check:toolchain`） | 打印结论；越界时点名坏的是哪一档、给「最近的可达档」建议，**退出码仍为 0**（与 pnpm 版本不一致只 WARN 同一立场：本入口回答「能不能跑」，拦截归启动器与钩子）                                                                                                                                             |
| `tests/dev-launcher-toolchain-gate.test.ts`                        | 不变量的执行者：扫描面非空（必须点名 `vitest` / `jsdom` / `msw`，否则「零命中」会长得像「谁都不挑 Node」）、当前声明成立、README 那行与 `engines.node` 同源；另三格是反向证明 —— 放宽成 `>=20.9.0` 必须点名被越过的依赖、写成无上界的 `>=24.15.0` 必须红、读不懂的形状（`20.x`）判「没跑起来」而不是判绿 |

**下限的数字不在任何地方手抄**：判据是遍历 `package.json` 声明过的依赖、逐个读它们
装机后的 `engines.node` 现算的（`collectDependencyFloors()`）。于是哪天升某个依赖把
Node 下限抬上去、而本仓的 `engines` 没跟着走，这一格会直接红 —— 与 §12.14「端点收口」、
§13.5.13「依赖新鲜度」是同一手法：**会烂的数字改成从事实算**。

形状解析只覆盖真实出现的三种写法：`^X.Y.Z`、`>=X.Y[.Z]`（含 `>= 10` 这种操作符后带空格）、
一档内并排两个比较符（`>=22.12.0 <23.0.0`）以及它们的 `||` 并集。读不懂的返回 `null`
⇒ 判「没跑起来」，**不许**读成「没有违规」（同 `merged-side-loss-git.mjs` 的口径，§11.23.6.2）。

#### 2.1.9 形态的优先顺序：JS 入口 → 直接可执行 → PowerShell 宿主（ISSUE #2562）

§2.1.1 那张候选表回答的是「**哪些形态 Node 起得来**」。它没有回答的是「**起得来**的
那几种里该先挑哪一个」—— 而它们的代价差一个数量级：

| 形态                                                   | Node 起得来吗                                                         | 每条 `pnpm …` 的代价                             |
| ------------------------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------ |
| `<落点>/…/pnpm/<bin 指向的入口>` 经 `process.execPath` | 能，**全平台同一条路**                                                | 一次 node 启动                                   |
| `pnpm.exe` / `pnpm-native.exe` / POSIX 无扩展名        | 能                                                                    | 一次进程启动（**没有** Node 进程）               |
| `.ps1` 经 PowerShell 宿主                              | 能                                                                    | 一次 node **+ 一次 PowerShell 冷启动**（0.6~3s） |
| 无扩展名 shim / `.cmd` / `.bat`                        | **不能**（shebang 与批处理 Node 都不解释，`EINVAL` 与 Node 版本无关） | ——                                               |

Windows 上 corepack 那三个垫片里**只有 `.ps1` 起得来**，于是「起得来」这一档挑出来的
永远是它：一次启动里十来条 `pnpm …`（`dev-launch` 的依赖同步、`check:all` 的每一格、
`ship` 的每一跳、`base-check` 复算的那条）就付十来次 PowerShell。而**包真身就摆在旁边**
—— corepack 的版本目录与 pnpm 自己的落地目录都带完整的 `node_modules/pnpm/`。

所以 `pnpmInvocation()` 的形态顺序改成三段，且第一段与平台**无关**
（POSIX 上只是少起一层进程，行为零改动）：

1. **包真身 JS 入口** —— `spawn(process.execPath, [<入口>, …])`，`shell: false` 恒定、
   不需要宿主、不需要为 win32 开第二条代码路径。判据是 `pnpmJsEntry()`：
   入口**从包的 `bin` 字段读**（不猜文件名）；`bin` 指向原生二进制时（pnpm 11+ 把
   `pnpm` 写成 `{ "pnpm": "pnpm" }`，那个文件是 MZ / ELF）改用 Corepack 对 pnpm ≥ 11
   写死的 `bin/pnpm.mjs`。落点的两种形状都接（`<落点>/node_modules/pnpm/` 与
   落点自己就是包）—— 后者正是 `corepack enable` 之后 PATH 上那一格的形状。
2. **直接可执行**（§2.1.1 的候选表，`.ps1` 除外）。
3. **`.ps1` 经宿主** —— 前两段都拿不到形态时的出口。

**同一条判断对仓里装的其它 CLI 也有一个入口**（ISSUE #2572）：
`scripts/ci/ci-run-tool.mjs <垫片名> [参数…]` —— 它问的是「`.bin/<名字>` 这一跳实际跑的是
哪份文件」，答完直接 `spawn(process.execPath, [入口, …])`，第三段那层宿主根本不出现。
⚠️ **它按名字问、不按依赖名问**，这一条不是洁癖而是本仓的事实：`typescript` 是别名
`npm:@typescript/typescript6@6.0.2`（`bin` 键 `tsc6`），而 `tsc` 这个名字归
`@typescript/native`（7.0.2，自报名恰恰是 `typescript`）—— 按依赖名正推两条路都拿不到
入口，而「拿不到就取 `bin` 的第一个键」那个自然兜底会把 `tsc` 安静地跑成另一份。
读数、两层解析（pnpm 写在垫片末尾的 `# cmd-shim-target=` 声明优先，回落读 `.cmd` / sh
里那条相对路径）与回归判据都在 `scripts/lib/package-bin-entry.mjs` 的 `resolveBinEntryByName`
上方与 `tests/spawn-shell-scan.test.ts`。`.cnb.yml` 的 `类型检查` / `lib Node-only 声明`
两格用的就是它（那两格过去直接写 `node_modules/.bin/…`，被外壳回退成经 PowerShell 起）。

⚠️ **这一簇必须住在一个文件里**，别把它拆成 `pnpm-js-entry.ts` 那种"更清爽"的形态：
`executable-resolve.ts` 在 `tests/esm-cross-host-imports.test.ts` 的跨宿主清单里
（`shell.mjs` 静态 import 它），而那条链要求**每个节点都是叶子**（只 import 同批清单内
的模块）。判"这份文件能不能被 node 起"的唯一实现是那边的 `executableKind()`，所以拆出去
的那一半必然要回 import 它 —— 要么成静态依赖环（环上按声明顺序取值，`executableKind()`
可能在第一次被调用时仍是未初始化绑定），要么那份模块不是叶子、**整条链在加载阶段就
`ERR_MODULE_NOT_FOUND`**。后者实测过：`shell.mjs` 拷进临时仓库的那些用例（`check-reformat-only`
/ `dependency-audit` / `linux-env-bootstrap`）加两份真加载用例，4 个文件 20 条一起红，而
报错读起来跟本判据毫无关系。文件长度这一侧由 R5 那 900 行顶着 —— 要挤出空间就压注释，
不要把判据搬出去。

`viaHost` 的语义跟着收口：判据是「**真正要 spawn 的那个文件是不是宿主**」，
不是「它等不等于 `candidate`」。走 JS 入口时 `command` 是 `process.execPath`、
`candidate` 是落点目录，两者本来就不相等 —— 用旧式子会把它读成「经宿主」，
而 `runPnpmSync` 里那道 PS 参数切分防线（`hostUnsafeArgs`）正是按这个布尔值决定
要不要拦 `--x=…:…`。**同一个布尔值既当排障读数又当防线开关，判据错一次就两处一起错。**

自检（§2.1.4）与流水线第一步的工具链自证（`scripts/ci/ci-toolchain-pnpm.mjs` 的
`findPnpm()`）都跟同一条顺序。后者刻意不 import 仓库内模块（它要能在「Node 模块链
还没被证明可用」的机器上给出可读输出），所以这是**同一件事的两份实现** ——
一致性由 `tests/ci-toolchain-selfcheck.test.ts` 的一组对账用例钉着，两处都钉：
垫片与包真身并存时选中前者，以及 `bin` 指向原生二进制时改用 `bin/pnpm.mjs`。

> 现场代价的量级（同一台 Windows 开发机、同一份检出）：`pnpmInvocation()` 走 `.ps1`
> 时单次 0.6~3s（corepack shim 起 node 再起 pnpm，外加一次 PowerShell 冷启动）；
> 走 JS 入口时是一条 `node <入口>`，与 POSIX 上同一个量级。启动链路里这条路径被
> 调用 4~6 次（§2.1 结尾的「一次启动只探一次」那段也是为同一件事减了一次）。

### 2.2 完整依赖预检（壳窗口出现后）

按顺序执行，任一失败立即终止并展示日志尾部：

1. **残留编排器清理**：按进程环境块的 `COMFYAPP_SHELL_OWNED=1` 认出上一次运行遗留的编排器并回收（壳被硬杀时 job 与进程组都可能落空，它会原地占着端口，表现是「双击没反应」）。**壳本身**不在这里清理：同一检出的二次双击由壳自己的单实例判定拦下（只把已有窗口唤到前台）。
2. **端口清理**：杀掉**本检出端口族**的监听进程——族 = `Get-AppPort` 的解析端口
   `[COMFYAPP_PORT, +1, +2]`（端口缺省时为路径推导值，静态兜底 3100 只是该族的一个
   特例，**不要写成写死的 3100/3101/3102**：那会在推导端口上留下残留实例，新实例
   被挤到 +1 后浏览器连着旧代码）。
   **同一个进程里已经查过的端口族不重复查**（ISSUE #1687）：壳自编排链路里，
   壳起编排器之前刚判过同一族（见 §1.7），编排器接手后再走一遍这条判据链
   （每个端口一次 netstat 快照 + 一次批量 CIM 查命令行）买不到新事实。
   放行的前提是「编排器由壳起 + prebuilt 形态」两个条件同时成立，
   两者任一不成立就照常查。
3. **缓存指纹**：next.config/tsconfig/package.json/lockfile 指纹变化才清 .next。
4. **pnpm 版本一致性检查**：比对 `package.json` 的 `packageManager` 声明版本与
   `probePnpm()` 报告的实际版本。一致则跳过；不一致时按同一版本号
   `corepack prepare pnpm@<期望版本> --activate` 对齐（需联网一次），**并用同一条
   探测复核**（不看 prepare 的退出码，见 §2.1.3），成功 OK；不一致仍持续时只 WARN
   并透出到启动页（复用 stale_shell 字段，不阻断启动），提示里的版本号取自
   `package.json`（不再有 `<期望版本>` 占位符）。
   > 本步与 §2.1 门禁共用 `corepack.mjs` 的探测与重建（规范 §9.5「一份逻辑两端复用」）：
   > 探测失败**不在这里二次解释** —— 门禁已给过「不可用 + 怎么修」，这里不再叠一句。
   > 若已先经过 §2.1 门禁，此处通常到不了该分支。
   >
   > **本步不再真的再问一次 pnpm**（ISSUE #1516）：`probePnpm()` 带进程内记忆化
   > （`probeMemo`，键 = 平台 + root + PATH），上面 §2.1 门禁刚问过的结论直接复用。
   > 此前两步各 `spawnSync` 一次 `pnpm -v`，Windows 上 corepack shim 冷启要经 node
   > 中转到 pnpm，**白付 1~3s**（实测日志：「端口检查」到「pnpm 版本匹配」空 2.77s）。
   > 唯一能让结论作废的动作是 `preparePnpm()`（它换的就是 pnpm 的激活版本），
   > 由它在 spawn **之前**调 `clearPnpmProbeCache()` —— 否则对齐后的复核会拿到
   > 「准备之前」的结论。新增任何「问 pnpm 版本」的步骤都走 `probePnpm()`，不要
   > 自己 `spawnSync`。
5. **node_modules 健康检查 + 补装（编排器侧）**：`.modules.yaml` 与 `.bin/next` 缺失，
   或关键依赖目录（`typescript`、`@typescript/native`、`next`）**存在但为空**
   （pnpm 策略拒装/中断安装的典型残留——空目录会让 tsc 垫片找不到入口），即视为残缺。
   直接 `pnpm dev` / 双击入口的判据与动作收在 `scripts/dev-launcher.mjs` 的
   `runToolchainGate()` + `syncDependencies()`（配合 `launcher-core/worktree.mjs`）：
   - 门禁只回答「装没装」；**补装与否由 lockfile 漂移决定**
     （`lockfileDrift()` 比对 `node_modules/.pnpm/lock.yaml` 与仓库 `pnpm-lock.yaml`）。
     「装了」与「装的是不是当前 lockfile」是两件事：只看前者会让「拉了更新没重装」
     被当成「已就绪」跳过，而报错落在业务模块解析失败上（看不出是依赖问题）。
   - **漂移判据是「实质差异」，不是字节相等**：两份 lockfile 必然不同形（少 YAML
     文档头 `---`、`settings:` 段位置不同；实测干净安装后 12300 / 12142 行、首行就不同），
     哈希比对会让每次启动都判成漂移并重装一遍。判据用
     `scripts/lockfile/lock-diff.mjs` 的 `diffLockfiles()/isEmptyDiff()`（与质量门禁、
     `diff-cli.mjs` 同源），注释 / 空行 / 条目顺序不算差异。
   - 补装走 `pnpmInvocation(["install"])`（形态判据的唯一出口，§2.1.6），
     **复核走 `verifyInstall()`**（`.modules.yaml` + 关键依赖目录 + 安装时 lockfile 与
     仓库 lockfile 实质一致）—— 不看退出码（§9.2 第 4 条：`drizzle-kit push` 的
     「报错 + exit 0 + 留空库」是同一族的坑）。复核不通过即非零退出 + 可行动提示。
   - lockfile 一致时**不再无条件跑 install**（正常路径上那是一次纯等待）。
   > 差异明细复用 `scripts/lockfile/diff-cli.mjs` 同一条判据，逐项打印（ISSUE #550）。
   > 日志：`log/current/launcher/pnpm-install-stdout/stderr.log`（.ps1 侧）。
   > 判空注意：顶层关键依赖在 pnpm 下是指向 `.pnpm` store 的 **junction/symlink**。
   > 不能直接用 `Get-ChildItem -LiteralPath` 枚举判空——pwsh 对 reparse point 的
   > 枚举跨版本不一致，健康安装也可能被误判为空（假阳性 → 启动中断，见 ISSUE #196）。
   > 正确做法：先用 `Resolve-Path` 解析出链接目标的真实绝对路径，再对真实目录用
   > .NET `[System.IO.Directory]::EnumerateFileSystemEntries` 判非空（Win32 层透明跟随，
   > 稳定）。已由 `Get-BrokenKeyDeps` 落地。
   > 返回语义注意：`Get-BrokenKeyDeps` 必须 `return $broken`，不能写成 `return ,$broken`
   > （unary comma 防展开）。后者在依赖健康、`$broken` 为空数组时会把「一个空数组」
   > 当作单对象输出，调用方 `@(Get-BrokenKeyDeps)` 收集成 `.Count=1` 的空子数组，健康
   > 环境也会被判残缺、反复 `pnpm install` 却 “Already up to date” 无法自愈（见 §5 对应行）。
6. **依赖漂移差异定位（ISSUE #550）**：判定「依赖与 lockfile 不一致」只回答了一半问题——
   用户接着要问的是「哪儿不一致」。启动链路与质量门禁统一调用
   `scripts/lockfile/diff-cli.mjs`（内核 `scripts/lockfile/lock-diff.mjs`），把两份 lockfile
   分段比对后**逐项打印**：顶层配置（`settings` / `overrides`）、各 importer 的直接依赖
   （新增 / 删除 / `specifier` 或解析版本变更）、以及 `packages` / `snapshots` 的条目增删。
   只依赖 Node 内置能力，不引第三方 YAML 解析器（standalone 产物里也不带）。
   > 判据仍是 `node_modules\.pnpm\lock.yaml` 与仓库根 `pnpm-lock.yaml` 的内容差异，
   > 差异定位只是把「为什么不一致」讲清楚，不改变谁触发重装。
   > 两份 lockfile 的正文段必须用 `splitTopSections` 统一处理：仓库 lockfile 头部含一段
   > pnpm 自举（bundled CLI）内容与正文同形，整体拿去比对会被误判成「重复段落」。
7. **壳时效提醒**：{{shell.app.exe}} 比 tauri.conf.json / src\*.rs / splash-assets 旧时
   WARN 提醒重编（`cd src-tauri; cargo build --release --features custom-protocol`）。
   窗口配置与启动页是编译期内嵌的，只改源码不重编壳 = 跑旧逻辑（黑屏问题的
   直接来源）。
   **可选 feature `devtools`**：要让桌面包能开 webview 开发者工具（顶栏「开发者工具」
   / `⌘/Ctrl+Shift+I` / `F12`）时，命令补成
   `--features custom-protocol,devtools`。日常发布流程**不带**它 —— 带了等于发布壳
   自带调试能力，且前端菜单项会多出一个入口（判据是壳编译期有没有这个 feature，
   见 `devtools_available` 命令）。之所以能靠 feature 而不是 `debug_assertions` 分
   debug / release：这条路径**一律是 release 构建**（`custom-protocol` 那条），后者恒为 false。
8. **数据库 schema 同步（Drizzle）**：启动时**后台**跑（`spawnSchemaSync` →
   `scripts/db/db-sync.mjs` → `db-schema-state.mjs` 的 `ensureSchemaCurrent`），
   **不阻塞启动**；指纹一致时毫秒级通过，不一致时自动同步，且**只自动应用
   「建表 / 建索引 / 加列」**，含丢数据语句的一律交人工（见 §9.1）。改用
   Drizzle 后不再有「运行时必须重新 prisma generate 一个庞大 client + DLL 被锁」
   的步骤；改了 schema 后直接启动即可生效，**不需要记得跑 `pnpm db:push`**，
   进度与结果在底部状态栏可读（同步中 / 已同步请刷新 / 需人工同步）。失败仅
   WARN（不阻断启动）。

   > 本节此前写的是「依赖预检后执行 `pnpm exec drizzle-kit push` … 失败仅 WARN，
   > 日志：`log/current/launcher/drizzle-push-stdout/stderr.log`」——那是 `.ps1` 启动链的
   > 行为，`dev-launcher.mjs` 从未实现过（它只探哨兵表 `task`），已按实际改口径。

### 2.3 存储根预检（产物根可配置，FR-TM-06）

产物根从默认 `<appRoot>/generated` 扩展为可配置本机目录或已挂载 NAS 路径，URL 前缀
`/api/generated/...` 与既有子层布局不变。**解析与预检只有一份实现**：
`scripts/launcher-core/storage-root.mjs` —— Next / 执行器宿主经
`src/lib/media/output-paths.ts` 的 `generatedRoot()` / `generatedPreviousRoots()` 取根，
启动编排经 `scripts/launcher-core/preflight.mjs` 的 `checkStorageRoot()` 调
`runStoragePreflight()`，两边共用同一优先级：`COMFYAPP_GENERATED_ROOT` >
`<appRoot>/data/storage.json`（`root` / `previousRoots`）> 默认 `<appRoot>/generated`；
相对路径一律按 `appRoot` 解析。`comfyapp://` 协议处理脚本
（`scripts/devtools/comfyapp-open-folder.ps1`）同样读取该配置并接受主根与 `previousRoots`。

**根校验与只读回退**：

- 初始化标记为根目录下的 `.comfyapp-storage.json`（`kind: "comfyapp-storage"`、`version: 1`）。
  默认根缺失或历史已有产物但尚无标记时，预检自动补标记；显式配置/迁移的目标根必须是
  空目录或带合法标记的目录，**拒绝直接写入任意非空未标记目录**。
- 新写只落主根；`artifactDiskPath()` 在主根找不到文件时按 `previousRoots` 只读回退，
  `/api/generated/[...path]` 也走同一映射，因此换根后历史地址仍可读旧产物；越界地址仍返回
  `null`。产物落盘走同目录临时文件 + 原子 rename（`atomicWriteFile` / `atomicCopyFile`）。
- 切换根用 `pnpm storage:migrate --root <新根> [--from <旧根>]`：copy → 逐文件 sha256/size
  校验 → 原子写 `data/storage.json`（把旧根记入 `previousRoots`）→ 保留旧根只读。
  中断时配置不切换，重跑按迁移记录继续/修复并最终校验通过；配置已经切过时为幂等空转。
  新根初始化可用 `pnpm storage:init <目录>`（Windows 薄壳 `scripts/devtools/storage-root.ps1`）。
- SQLite 与 `data/` 仍留在本机，不随产物根迁到共享存储；不内置 NAS 协议客户端或云同步。
  启动预检与迁移目标校验都要求存储根与 `<appRoot>/data/`、`DATABASE_URL`（SQLite 文件）路径不相交，
  且 `DATABASE_URL` 不得是 UNC / 网络共享路径；迁移目标也不能与当前主根相互包含。

**启动预检项**（`runStartupGates` 在起服务前调用；失败即写启动页并退 1）：

| 检查                                                                        | 失败处理                                              | 告警 / 通过                                                        |
| --------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------ |
| 解析存储根（配置损坏且无 env 恢复出口）                                     | 阻断，文案含配置路径与 `COMFYAPP_GENERATED_ROOT` 出口 | 有 env 覆盖时按 env 运行并念配置告警                               |
| 显式配置根存在且为目录（挂载失联 / 未挂载）                                 | 阻断；**不静默回退本机默认根**                        | —                                                                  |
| 初始化标记存在且合法（默认根按上自动初始化，历史默认根允许补标记）          | 阻断（未初始化 / 标记无效）                           | —                                                                  |
| 存储根与 `data/`、`DATABASE_URL` 路径不相交；`DATABASE_URL` 非 UNC 网络路径 | 阻断（SQLite / `data/` 必须留在本机本地盘）           | —                                                                  |
| 同目录临时文件写 + `fsync` + rename + 回读 + 清理                           | 阻断（不可写 / fsync 失败 / 原子 rename 不可用）      | 目录 `fsync` 仅 POSIX 尽力，Windows EPERM 不算失败；探针清理不残留 |
| 剩余空间（`statfs` 可用时）                                                 | 低于 512 MiB 阻断                                     | 低于 2 GiB 记 WARN；读数失败显式记 WARN（不吞掉）                  |

所有阻断文案都包含**当前存储根**与**手动恢复出口**（设置 `COMFYAPP_GENERATED_ROOT=<可写本机目录>`
后重启，或修复 `data/storage.json` 的 `root` / `previousRoots`）。预检通过后编排日志记一行
`存储根预检通过：<根>`；回归判据见 `tests/storage-root.test.ts`、`src/lib/media/output-paths.test.ts`
与 `tests/artifact-layout-single-source.test.ts` 的跨语言配对。

## 3. 进程树管理规范

### 3.1 跨平台入口：`src/lib/process/kill-process-tree.ts`（Node 侧唯一收口）

Node 侧**只允许经 `killProcessTree()` / `killProcessTreeSync()` 回收进程树**，
不要在各服务生命周期里自己写 `taskkill` / `process.kill`——历史实现正是各写一遍，
且 POSIX 分支只剩 `child.kill("SIGTERM")` 单杀 leader，实测给一个含 3 个子进程的
shell 发 SIGTERM 后 3 个子进程全部残留（PPID=1，占端口、锁日志文件），
正是硬规则 3 明令禁止的形态。平台判据收在该模块一处：

| 平台    | 机制                                                | 说明                                                                                                                                                                                                                                                                                                                                                                                          |
| ------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows | `taskkill /PID <pid> /T /F`                         | 硬规则 3 的原始要求；`/F` 走 TerminateProcess，被杀进程没有清理机会（这也是 bound / keepAlive 只能在「拉起时」决定的原因）                                                                                                                                                                                                                                                                    |
| POSIX   | 读目标 PGID 后 `process.kill(-pgid, SIG)`（进程组） | **组长归属由 OS 回答**（`ps -o pgid= -p <pid>`），不由调用方按 `detached` 布尔值猜——经 `sh -c` / `pnpm exec` 中转后 leader 往往不是组长，`kill(-pid)` 会 ESRCH 静默落回单杀（实测 `pnpm dev` 留下 5 个孤儿）。另设**防自杀判据**：目标 PGID 等于调用者自身 PGID 时（bound 模式子进程与调用者同组）禁止走组路径，只单杀 leader，否则信号会打向应用自己的进程组。拿不到 PGID 时也退化为单杀兜底 |

只用 Node 内建能力：`lsof`、`pstree` 在很多发行版默认不装，依赖它们等于把
「回收失败」变成静默失败（探测链路另有 `proc-detect.ts` 的同类约束）。
回收结果由调用方**探测确认**收口（各服务生命周期自己那份），本模块不抛错。

**「派发」与「等到结束」是两件事（`wait` 选项）**：Windows 上 taskkill 是独立进程，
默认只派发（服务生命周期随后自行探测确认）；但**派发完就退出的调用方必须传
`wait: true`** —— 父进程紧接着 `process.exit()` 会把还没跑起来的 taskkill 一起带走，
现象是**打印了命令、退出码 0、目标进程却还在**（实测：不等时目标存活，等 3 秒后消失）。
命令行入口 `scripts/reap-process.mjs` 正是这种形态，因此它显式等待，并把回收命令的
退出码写进 `via`（宿主日志据此能看出这一刀落没落）。`spawn` 会同步抛错的情形
（命令不是可执行映像 / 取不到命令名）一并收成 `ok: false`，不让「回收失败不抛错」
这条承诺在实现里破口。

回归测试：`src/lib/process/kill-process-tree.test.ts` —— **真起多进程树、杀完数残留**，
而不是断言 `via` 字符串（只查命令构造正是让「按 detached 猜组长」漏过去的原因）。
覆盖：detached 进程组整树 0 残留、与调用者同组时禁走组路径（防自杀）、
`detached` 标记与实际组不一致、单杀兜底、目标已退出的返回语义；
Windows 分支只在 win32 上断言命令构造。
命令行入口另有**端到端**用例（`tests/cross-platform-launcher.test.ts`，Windows 上真起
一个长命进程 → 真跑 `node scripts/reap-process.mjs <pid> --force` → 核实目标**真的没了**）：
「打印了命令」不等于「杀掉了」，而这条兜底恰恰曾经停在前者。
POSIX 端口探测回归：`src/lib/comfyui/proc-detect.test.ts`（`/proc/net/tcp` 解析、
真起监听 socket 的 fd 交集、失败路径返回 null）。

### 3.2 编排器入口（`dev-launcher.ps1` / 壳 / Build-Guard.ps1）

> 编排的**唯一实现**是 `scripts/dev-launcher.mjs`（§3.3）。Windows 侧只保留
> 「怎么被拉起」这一层入口，`taskkill` 之类的平台命令一律不在入口里。

- `scripts/dev-launcher.ps1` 是**薄入口**：定位项目根 → `node scripts/dev-launcher.mjs`
  → 透传退出码。它不再自己拼任何平台命令（长度判据有回归测试守着，见
  `tests/cross-platform-launcher.test.ts`）。
- `scripts/entry-common.ps1` 的 `Get-ProjectRoot` 判据是 `scripts/dev-launcher.mjs`
  （编排器的唯一实现），**不是** `.ps1` —— 判据绑在入口形态上，换入口时就会
  静默失效一次（本仓库已经栽过一回，见 §9.3 的 `looks_like_project_root`）。
- **桌面壳进程树由编排器回收**（壳退出 → 编排器收到 `exit` → `shutdown()` 整树回收）。
  原先入口侧还有两条兜底（回收残留壳 + `tauri-shell.pid` 监控线程），它们随 Python
  启动器一起删除 —— 编排器现在**就是壳的子进程**，「宿主退出 → 整棵树回收」这条链
  没有中断点，不再需要「谁替谁补刀」的中间人。
- **Job Object 归壳**（`shell_launch::attach_kill_on_close_job` 内联实现，唯一出处）：
  句柄**故意不关**，壳一死 job 就关、OS 当场终止
  整棵树；这是「壳被硬杀」时的兜底，正常路径仍走进程组 / `taskkill /T /F`
  的统一回收（`kill-process-tree`）。两者不冲突，也不再有第二套「看起来生效
  其实没生效」的机制。
- pnpm 已关闭 `verifyDepsBeforeRun`（见 §6）：任何 pnpm 命令都不会隐式
  补跑 install。dev server 运行期间不要手动跑 `pnpm install`
  （被活进程锁住的是运行时驱动那份原生件 `@libsql/win32-x64-msvc/index.node`，install 会
  EPERM 连锁；`better-sqlite3` 与运行时无关（§6.1；#2579 已评估换 `node:sqlite`，结论与四件迁移条件同在那一节）。
  **这条现在有现场执行者，且两侧同一份判据**：`launcher-core/port-reap.mjs` 的
  `runningAppInstances(root)` 按**归属**回答「本检出的应用服务在不在跑」——会话锚点
  （`run/launcher-session.json` 心跳新鲜 + launcher PID 存活）或端口上的进程命令行命中
  本检出的 `dev.mjs` / `start.mjs`。两个消费点：① 编排器补装路径
  （`launcher-core/downstream.mjs` 的 `syncDependencies`）**在决定要装之前**问一句，
  判到在跑就不装、报出 PID 与出口 —— 顺序是这条判据存在的理由：主流程里
  `reconcilePort` 排在补装**之后**，而更早的 `reapStaleSession` 在「上一位 launcher
  还活着」时刻意什么都不做；② 人不经过编排器直接装的那条路走
  `scripts/devtools/deps-install-guard.mjs`（`pnpm deps:guard`，Windows 双击
  `tools/start/sync-lint.ps1` 在 `pnpm install` 之前调它，判到即停）。
  刻意**不**按「端口有没有人监听」判：隔壁检出占着同一端口并不会锁本检出的
  `node_modules`，那样会在多检出并行下天天误拦（这也是 `sync-lint.ps1` 原先那份
  自带端口探测的问题——它既判不出归属，又只是警告完照样装）。回归测试见
  `tests/dev-launcher-dependency-sync.test.ts`（含「拦截必须排在 install 之前」那条
  源头形状断言）。

### 3.3 跨平台启动编排器（`scripts/dev-launcher.mjs`）

`dev-launcher.mjs` 是**全平台唯一实现**（Windows 也走它）。历史形态是「Windows
一份 `.ps1`、POSIX 一份 `.mjs`」，两套各自演进 → 平台间行为不一致，且只能靠
「记得同步另一侧」维持，而漏同步是静默的（`dev` 一侧长期没走端口契约就是这么
来的；上一版 `.ps1` 有 1324 行 / 19 处 Windows 专属调用：`taskkill` /
`Get-CimInstance` / Job Object / `cmd.exe`——那份文件已不入库，形态对比转 `git log`）。

编排的 90% 本就与平台无关，现在按职责分成三层，**每层只有一个出处**：

| 层         | 文件                                                                              | 内容                                                                                 |
| ---------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 编排       | `scripts/dev-launcher.mjs`                                                        | 主流程的顺序与状态串联、常驻循环、收尾定性（**不摸 `process.platform`**）            |
| 编排分段   | `scripts/launcher-core/{startup-gates,shell-stage,dev-boot,ready-wait}.mjs`       | 主流程按阶段拆出的四段：预检桥段 / 桌面壳阶段 / 起服务桥段 / 就绪等待（ISSUE #1811） |
| 编排件     | `scripts/launcher-core/**` 其余                                                   | 端口、缓存指纹、进度快照、会话锚点、壳产物名、日志布局、执行器模式判据               |
| 平台机制   | `scripts/launcher-core/{procs,shell}.mjs`                                         | 进程与端口探测、进程组拉起、可执行文件解析                                           |
| 进程树回收 | `src/lib/process/kill-process-tree.ts`（`scripts/reap-process.mjs` 为命令行入口） | Windows `taskkill /T /F`；POSIX 读 PGID 后发组信号                                   |

> **编排分段为什么拆**：`dev-launcher.mjs` 一度 953 行、其中 `run()` 一个函数约 490 行
> （「预检 → 端口 → 缓存 → 起服务 → 起壳 → 等就绪 → 常驻」全在一个函数体里），
> 撞在基础设施层文件长度硬闸（`scripts/gates/check-infra-file-size.cjs`，§12.6 R5 姊妹档）上。
> 拆法是**按阶段提函数**：四段各自成模块、依赖靠 `ctx` 注入（回引主文件会成环，
> 复制模块级状态等于「两处各记一半子进程」—— 少收的那半正是残留进程）。
> 拆完两侧都回到各自硬闸之内（文件长度那条上面已点名，函数长度是
> `scripts/gates/check-function-length.cjs`）；拆完具体多少行不在这里记账——那两个数随每次
> 改动漂开，而会失败的从来是闸门，不是这句描述。
> 每一段都以「产出什么」为边界，顺序仍由主文件那一层定（0~2 → 3 → 4 → 5~8 → 9 → 10 → 11）；
> **内部顺序是契约**：换库（`applyPendingRestoreAtBoot`）必须排在起任何开库的东西之前
> （§9.1），端口族回收必须每次都跑（§1.7）—— 两条都有回归判据钉着（`db-backup-wiring` /
> `dev-launcher-port-reclaim`）。

> **Windows Job Object 的实现只有一处**：编排器（node）是壳的子进程，若**壳被硬杀**
> （任务管理器 / 崩溃），它拉起的 `node → pnpm → next` 会残留成孤儿（占端口、锁日志）。
> OS 级兜底是一个 `KILL_ON_JOB_CLOSE` 的 Job Object：最后一个句柄关闭 → 当场终止整棵树。
> **句柄归壳持有**（`shell_launch::attach_kill_on_close_job` 内联实现，用 `windows` crate，
> 故意不 `CloseHandle`）——壳一死 OS 关掉句柄即触发。#784 前经外部脚本 `scripts/win_job.py`
> 把句柄交给编排器持有的模型，在 #784「壳是顶」下兜不住「壳被硬杀、node 还活着」，已废弃删除。
> 挂不上只记 WARN，退回进程组 / `taskkill /T /F` 的统一回收（`kill-process-tree`）。
> POSIX 侧无 Job Object，靠 `run/launcher-session.json` + 心跳 + 杀进程组兜底（见上表）。

各环节的取值来源仍是**同一事实源**，只是不再有「第二份实现」：

| 环节       | 出处                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 端口       | `scripts/app-port.mjs` 的 `resolveAppPort`（绝不在这里重算）                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 缓存指纹   | `launcher-core/worktree.mjs` 的 `configFingerprint()`（sha256 逐文件）                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| dev server | `spawnInGroup(pnpm, ["dev","-p",N,"-H",…])` —— POSIX 自建进程组                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 回收       | `killProcessTree`（Windows `taskkill /PID /T /F`；POSIX 杀进程组）                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 孤儿线索   | `run/launcher-session.json` + `run/launcher-heartbeat.txt`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 进度快照   | `run/launch-status.json`（字段口径见 §9.3）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 耗时时间线 | `launcher-core/timeline.mjs`（ISSUE #4185）：逐阶段 span（预检 / 依赖对齐 / 备份恢复 / 端口 / 桌面壳 / 缓存 / 服务拉起 / 执行器宿主 / 后台建表 / 等待端口应答 / 等待健康检查——#4577 把原「等待就绪」整格拆成两段：首跳拿到任意 HTTP 应答前记端口应答，之后到 `/api/health` 200 记健康检查，装着首次按需编译 / 建表 503 等待 / 陈旧路由 404 重试与轮询间隔），**一份读数三处出口** —— `launch-status.json` 与 `run.json` 的 `timings` 字段、`dev-launcher.log` 的「启动耗时分解」行（成功 / 超时 / 失败路径都打）；合计取墙钟，并行段不求和 |
| 结束原因   | `run/app-service-exit.json`（ISSUE #1692，见 §5 那一行）——**写在回收之前**，且**启动时不清**（清了恢复后就读不到）。写入方两处：启动编排（dev / prebuilt，`scripts/app-service-exit.mjs`）与**桌面壳**（standalone sidecar 档，`shell_launch::write_sidecar_exit_record`，写在 `CommandEvent::Terminated` 那一支里）。**读回的通道有两条，按「此刻谁还活着」选**（ISSUE #1915）：断开那一刻服务已经不在了 → 走壳的 IPC（`get_app_service_exit` → `shell_launch::read_app_service_exit`）；服务恢复应答之后 → 走 `GET /api/dev/last-exit`   |

**增量决策：不在 Rust / Python 里重写平台判据。** 壳的 sidecar 回收（`kill_sidecar`）
与**壳自编排的编排器回收（`shell_launch::reap` / `reap_pid`，§1.5）**都转交
`scripts/reap-process.mjs`：Rust 里再写一套 `taskkill` 分支，就是
「各写各的、POSIX 上退化成单杀」那条老路的翻版。

> **「正在退出的宿主」用 `--detach`**：壳的 `Exit` 事件只剩几十毫秒，
> 而默认的 `wait: true` 要等 `taskkill` 跑完。`node scripts/reap-process.mjs <pid>
> --force --detach` 改为派发即返回——命令已经落地，宿主随后退出不会把它带走。
> 其余场景保持等待（退出码能写进日志，落没落可核对）。

> **Job Object 的持有者只有一个：壳**（`shell_launch::attach_kill_on_close_job`，
> 句柄故意不关，壳一死 job 就关）。老链路里那个「句柄复制进编排器、由编排器决定
> 生死」的形态已随 Python 启动器删除 —— 编排器现在是壳的孩子，壳就是那个
> 「死了一起走」的锚点，不需要再复制句柄。

**进程组是本方案的地基，不是优化项**。POSIX 上没有 Job Object，而
`spawn` 默认让子进程与编排器**同组**：此时 §3.1 的防自杀判据会禁用组路径，
回收退化成单杀 leader，其下的 `pnpm` / `next` / `turbopack worker` 全部残留。
实测（本机）对照：

```
编排器起来后的真实进程树（与 §3.1 记录的历史形态一致）：
  PID 23201  PGID 23199  node scripts/dev-launcher.mjs
  PID 23246  PGID 23210  pnpm exec next dev --turbopack -p 3311
  PID 23273  PGID 23210  node .../next/dist/bin/next dev
  PID 23290  PGID 23210  next-server

旧做法（单杀 leader）：残留 2 个进程（PPID=1），继续占着端口
spawnInGroup（自建进程组）+ 整组回收：残留 0，端口立即释放
```

**会话锚点为什么是「心跳 + PID」两条**（`run/launcher-session.json`、
`run/launcher-heartbeat.txt`）：编排器被 SIGKILL 时没有任何清理机会，
下次启动必须能认出「上一次留下的孤儿」。只看 PID 会被**系统复用**骗过
（旧号可能已归某个无关进程，照着杀就是误伤）；只看心跳会把「卡死但活着」
的实例当成死的。两条都满足才算「上一位还活着」：

| 心跳          | PID  | 判定              | 动作                                                                        |
| ------------- | ---- | ----------------- | --------------------------------------------------------------------------- |
| 新鲜          | 存活 | 上一位在跑        | 不回收，提示端口占用（**不擅自杀**，可能属另一份检出，§1.4）                |
| 陈旧（> 30s） | 任意 | 上一位卡死 / 被杀 | `child_pids` 里还有活着的 → 按组回收并回报；一个都不活着 → 只清锚点、不回报 |
| 新鲜          | 已死 | 写完心跳即被收走  | 同上                                                                        |
| 不存在        | —    | 没有会话          | 无事发生                                                                    |

**「锚点残留」不等于「有孤儿」**：壳正常退出时用 `Child.kill()`（Windows 上是
`TerminateProcess`）收编排器，编排器收不到信号、没机会执行自己的清理 —— 它拉起的
整棵树早已被插件 `kill()` / Job Object 收干净，锚点却**必然**留下。因此回收前要再探
一次 `child_pids`：一个都不活着就只清锚点（**不打印**「回收上一次运行遗留的进程树」
—— 否则每次正常关窗后的启动都刷一条，而那些 PID 早已不存在，旧号被系统复用时还会
误伤无关进程）。壳那一侧也在 `shell_launch::reap()` 的 `kill()` 成功后顺手清掉锚点
（`clear_session_anchor`，见 §1.5），把这条必经的残留从源头去掉；壳被硬杀（只剩
Job Object 兜底）时锚点仍会留下，由上面这条探活接住。

**同一检出的编排器同时只允许一个（并发互斥，ISSUE #4345）**：纯 dev 链路
（`pnpm dev` / `node scripts/dev-launcher.mjs`）没有壳那道命名互斥量，两个编排器
**同时**启动会各自通过孤儿回收与端口检查、各自 spawn dev server —— 后到者的 Next
静默顺延 +1，就绪探测却打原端口，命中先到者的服务，「就绪」结论被冒领。修法是
**会话锚点的原子占坑**：预检桥段的最后一步（依赖补装之后、起服务之前）用
`claimSession()` 以 `wx` 独占创建 `run/launcher-session.json`，先到者得；占不到且
`isSessionOwnerAlive` 判上一位还活着 ⇒ 报「已有实例在运行（PID …）」并退出；锚点在
但上一位已死 ⇒ 清坑重占一次。占坑即写锚点，所以**必须排在依赖补装之后** ——
补装前的「实例在跑」判据（`runningAppInstances` 的 session 支路）会把自己当成
已在跑的实例、误停补装。

**端口占用只回收自己的**：判据分两层，收在 `launcher-core/procs.mjs`
（`pidBelongsToRoot`）与 `launcher-core/orchestrator.mjs`（`usesExplicitPort` /
`portOwnershipVerdict`）里，本机平台机制由前者按平台实现（POSIX 读
`/proc/<pid>/cwd`；Windows 经 `Win32_Process` 的命令行）：

| 层                            | 判据                   | 说明                                                                                                                                                 |
| ----------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| ① 工作目录 / 命令行命中检出根 | `pidBelongsToRoot`     | 「该 PID 的命令行里有没有出现过本检出根路径」                                                                                                        |
| ② **应用服务自证**            | `portOwnershipVerdict` | 命令行跑的是本仓库的启动脚本（`scripts/{{dev.script}}` / `scripts/start.mjs`）或 `next dev` / `next start` CLI。**只在端口由编排器显式指定时才成立** |

**为什么需要第 ② 层**（ISSUE #621）：第 ① 层回答不了「这个进程是不是本仓库的
应用服务」——`node_modules`、缓存路径、用户传进来的相对路径参数**都会**把检出根
带进命令行，于是「别的程序恰好从本检出目录启动」与「本检出上次留下的 dev server」
在旧判据下无法区分，而这两种情形的正确动作完全相反。第 ② 层加的是**形状判据**，
不依赖任何状态文件（`run/`、`log/` 里的锚点会就地重建或提前清掉，见上文会话锚点）。

**为什么第 ② 层只在「显式端口」上成立**：编排器一律用 `node scripts/dev.mjs -p <port>`
拉起 dev server（Next 不认 `COMFYAPP_PORT`，必须显式传；#4155 起为直启形态，
此前是 `pnpm dev -p <port>`），所以**端口上服务只可能是编排器
起的、或用户/别的检出手工起的**；而缺省解析链上这两者**无法区分**——
另一份检出的 `.env` 恰好解析到同一个号码时，双方都会判定「端口是我该用的」。
因此 `usesExplicitPort()` 是第 ② 层的开关：缺省端口（`null` / 非正整数）一律退回
第 ① 层结论，**宁可放过一次残留，也不猜着杀别人的进程**。

两种情形必须分清：

- 属本检出的残留（上一次启动留下的实例，或显式端口上自证为本仓库应用服务的进程）
  → 回收整棵进程树后继续启动，用户无感；
- 判据不清或属别的检出 / 别的程序 → **清楚地告诉用户怎么办**（改 `.env` 的
  `COMFYAPP_PORT` 或关闭残留实例），绝不猜着杀。这是 §1.4 的直接推论，也是
  「本机 Windows 上突然起不来」最容易踩的一格 —— 误杀别人的服务比失败更难查。

回归测试与反向验证锚点：

| 用例                                                | 锁什么                                                                                                                                                                                                                                                                                                            | 反向验证（改回旧实现必失败）                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `tests/cross-platform-launcher.test.ts`             | 真起进程组、杀完数残留；会话锚点四种心跳/PID 组合；**回收前探活子进程**（全不在时只清锚点、不回报；还有活着的才真回收并回报）；缓存指纹清留判据；**`.ps1` 只剩入口**（不得含 `taskkill` / `Get-CimInstance` / Job Object，且 < 120 行）；编排器不摸 `process.platform`                                            | `spawnInGroup` 的 `detached` 改回 `false` → 进程组用例残留 > 0 |
| `tests/shell-self-launch.test.ts`（回收链组）       | 壳 `kill()` 成功后清掉会话锚点（`clear_session_anchor`），且只在成功那一支清；两份锚点路径与 `dev-launcher-session.mjs` 同源（漂开 = 壳清了个不存在的文件）                                                                                                                                                       | 去掉 `clear_session_anchor(project_root)` → 必失败             |
| `src/lib/process/kill-process-tree.windows.test.ts` | **Windows 分支真跑**：注入同名假 taskkill，断言 `taskkill /PID <pid> /T /F`、`/IM <name> /T /F` 真的被调起；空 target 不猜测性击杀；`wait: true` 等到命令结束并把退出码写进 `via`；命令起不来返回 `ok:false` 而不抛错（「参数真的发出去了」两条在 Windows 上跳过：假件只能是 `.cmd`，Node 不能直接 spawn 批处理） | `windowsKillArgs` 去掉 `/T` → 用例必失败                       |
| `tests/dev-launcher-downstream-exit.test.ts`        | 「下游先退出」四种成因的判决表与文案（`downstreamExitKind` / `describeDownstreamExit`），只认壳侧**正标记**                                                                                                                                                                                                       | 判决表退化成「壳退了就算放弃」 → 必失败                        |
| `tests/dev-launcher-port-reclaim.test.ts`           | 端口残留回收的两层判据：显式端口 + 应用服务自证才回收；缺省端口 / 只有检出根路径 / 命令行取不到一律不碰                                                                                                                                                                                                           | 去掉 `usesExplicitPort` 开关或去掉自证 → 必失败                |
| `tests/dist-artifact-hygiene.test.ts`               | `scripts/` 白名单**真删一次**：嵌套条目保留、未登记的新文件被剔；两侧清单集合相同；`RUNTIME_SCRIPTS` 覆盖 `dev-launcher.mjs` 的相对 import 闭包（新增内部分件漏登记即失败）                                                                                                                                       | 白名单改目录级放行、或从闭包里挑一个模块删掉登记 → 必失败      |
| `tests/command-echo.test.ts`                        | 命令行回显：格式化规则（引号 / 空参数 / 单行）、`COMFYAPP_ECHO_COMMANDS` 开关、以及 `shell.mjs` 三个执行出口真的接了回显（§4.4）                                                                                                                                                                                  | 删掉任一出入口的 `echoCommandLine(` → 必失败                   |

### 3.4 保活服务必须能逃出 Job Object（Windows，硬规则 3 的边界）

壳给编排器挂了 `KILL_ON_JOB_CLOSE` 的 Job Object（`shell_launch.rs` 的
`attach_kill_on_close_job`）：壳被硬杀时由 OS 兜底终止整棵树，不留孤儿。

代价是 **job 成员身份在进程创建时继承** —— 被保活的服务（`keepAlive` 的 ComfyUI）
即使经 powershell `Start-Process` 变成孤儿（树级 `taskkill /T` 已遍历不到它），
**仍在 job 里**：壳一退出、job 关闭，它当场终止，「应用退出后不关闭」名存实亡。

逃出去需要两半配合，缺一不可：

| 一半        | 在哪                                               | 做什么                                         |
| ----------- | -------------------------------------------------- | ---------------------------------------------- |
| 父 job 允许 | `shell_launch.rs` 的 `LimitFlags`                  | 加 `JOB_OBJECT_LIMIT_BREAKAWAY_OK`             |
| 创建时请求  | `src-tauri/src/detached_spawn.rs`（壳的 CLI 形态） | `CreateProcess` 带 `CREATE_BREAKAWAY_FROM_JOB` |

第二半只能由壳做：`child_process.spawn` 与 `Start-Process` 都传不了这个创建标志，
而服务是被 **Next server（Node）** 拉起的（Tauri 的命令面只有 webview 够得着，
服务端叫不到）。因此壳多一个入口：`{{shell.app.exe}} --spawn-detached --cmd <exe> --arg … --out … --err …`
—— 带该标志启动时不做 GUI，只当一次中介就退出（`run()` 最前面分叉，见
`detached_spawn` 模块头）。壳把自身路径经 `COMFYAPP_SHELL_EXE` 发布给下游
（编排器 → dev server），`process-launch.ts` 的 Windows keepAlive 分支据此优先走它，
拿不到时（例 `pnpm tauri dev`：那时没有 job 要逃）退回 `Start-Process` 中介。

**与硬规则 3 的边界**：那条规则约束的是**回收**（一律经 `kill-process-tree` 的平台
判据，禁止各自 `taskkill` / 单杀）；这里恰恰要的是「不被调用方的树回收带走」，那正是
`keepAlive` 的语义。回收路径一字未改，脱离只发生在「拉起」这一步。判据见
`src-tauri/src/detached_spawn.rs` 的 4 条单测（参数表解析 / 字面量取值 / 缺值与未知
参数 / GUI 启动不受影响）。

### 3.5 硬规则 3 的两类成文例外（回收补刀 / 保活拉起）

硬规则 3 的字面是「Rust 壳侧起子进程只能用 `tauri-plugin-shell` 的 `CommandChild`」。
按那条字面执行，有两类**按定义就不能**经插件；本节给它们成文例外，并各自钉住唯一实现
与边界。除此之外，`src-tauri/src/**` 的生产路径上不应再出现
`std::process::Command::new` —— 要加第三处，先改本节并写清「为什么插件做不到」。

| 例外                                                                   | 在哪                                                                                                                             | 为什么不能经插件                                                                                                                                                                    | 边界（不许扩）                                                                                                                                                                                           |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **回收补刀**：起 `node` 跑 `scripts/reap-process.mjs`                  | `shell_launch::reap_command`（唯一实现）；调用点 `shell_launch::spawn_reaper`（编排器）与 `lib.rs::reap_process_tree`（sidecar） | 插件管的是**它自己拉起的** `CommandChild`；补刀要收的树（`node → pnpm → next → turbopack worker`，或 sidecar 之下那几层）不在插件句柄里，插件也没有「跑一个脚本并等它结束」这个能力 | 命令构造只许经 `reap_command`；平台判据仍只在 `kill-process-tree.ts` / `reap-process.mjs`，Rust 侧不写 `taskkill` / `kill`。两处调用点的差异只允许是 `extra_args`（编排器那一路多 `--detach`）与日志角色 |
| **保活拉起**：`{{shell.app.exe}} --spawn-detached` 起 `keepAlive` 服务 | `src-tauri/src/detached_spawn.rs`（壳的 CLI 形态）                                                                               | 目标是**逃出**壳的 Job Object（`CREATE_BREAKAWAY_FROM_JOB`），而插件起的子进程会再挂进 job。机制与两半配合见 §3.4                                                                   | 只在 Windows keepAlive 分支、且 `COMFYAPP_SHELL_EXE` 在场时使用；回收仍按 pid 走 `kill-process-tree`，这里只管「起」                                                                                     |

判据：`shell_launch.rs` 的 `reap_command_shapes_node_invocation`（命令形状 + 「脚本不在场
⇒ 返回 `None`，由调用方按各自出口处理」），以及 §3.4 点名的 `detached_spawn.rs` 4 条单测。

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

| 决定                                              | 理由                                                                                                                                                                                                                                                                              |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `current/` 的路径**写死**，不在代码里拼时间戳目录 | 进程只持有一个文件句柄，日志库一旦初始化就不好重配；而退出时把目录改名/搬走，正在写的句柄（老进程、被缓存的 fd）会指向一个不存在的路径 —— 早期日志**静默丢失**。归档因此是「**复制**出去、再清空内容」，`current/` 这个目录本身永远在                                             |
| 目录名 `2026-09-30_193612-a1b2c3`（不含冒号）     | Windows 下 `:` 是非法文件名字符，带上它就是归档直接失败，而失败是静默的（用户只看到 `runs/` 空着）。这个格式同时保证字典序 = 时间序，`ls runs/` 直接就是时间线                                                                                                                    |
| 崩溃由**下次启动**补做                            | 正常退出时归档；进程崩了来不及，就在下次启动时把残留的 `current/` 收进 `runs/`，`run.json` 标 `crashed: true` / `exitCode: null`。顺序上 `recoverStaleCurrent()` 必须在 `startRun()` **之前** —— 反了本次的 `run.json` 会被当成「残留」一起收走                                   |
| 每行带 runId 前缀（`[INFO][a1b2c3][nextjs] …`）   | **跨运行分析靠这个字段**，别把查询能力绑死在目录结构上：`grep a1b2c3` 一把梭能拉出这一次运行在所有通道里写下的全部行，比按目录翻快得多。目录怎么分只影响人翻文件的手感。runId 由编排器经 `COMFYAPP_RUN_ID` 透传给被 spawn 的子进程                                                |
| `runs/` 留最近 20 次**或** 7 天内                 | 两条通道各管一头：只看次数时高频调试的机器能一天攒 20 包、把一周前的现场挤掉；只看天数时低频用户的开机日志会一直堆着。启动时**异步**清理（失败静默 —— 它是启动路径上的清理，绝不该把启动拖慢或弄挂），超 32MB 的单包先压 zip 再删                                                 |
| `run.json`                                        | **这套布局最大的增值点**：用户反馈 bug 时一眼看到环境（版本 / 分支 / commit / 参数 / 各 pid / 退出码 / 耗时）。其中 branch 与 commit **直接读 `.git/HEAD`，不 spawn git** —— 崩在 git 起不来 / 慢的时候，这条元信息恰恰最该有，而为它起子进程会把「写启动日志」变成可能挂住的路径 |
| 诊断包落在 `exports/` 而**不在** `current/` 下    | 否则下一次归档会把它一趟趟搬进 `runs/`，包越滚越大                                                                                                                                                                                                                                |

**诊断包**（日志面板的「打包诊断」按钮 → `POST /api/logs/diagnostics`）把
`current/` + 最近 3 次 `runs/` 打成一个 zip。用户报问题时直接把这个文件发过来，
比让他截图强太多 —— 截图**带不出 `run.json`**，而那一栏（版本 / 分支 / commit /
退出码）正是第一个要问的东西。打包逻辑只实现在 `scripts/launcher-core/run.mjs`
的 `exportDiagnostics()`（端点直接复用，不在路由里再写一遍压缩）。

| 文件                                                                                                                                | 写者                                                                                                                                       | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 轮转                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `log/current/launcher/dev-launcher.log`                                                                                             | dev-launcher.mjs                                                                                                                           | 本次启动全量：预检/启动步骤/清理                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 每次运行覆盖；退出时整目录进 `runs/`                                                                                                             |
| `log/current/launcher/dev-launcher-current.txt`                                                                                     | dev-launcher.mjs                                                                                                                           | 指向本次真实日志的 sentinel（log 被锁回退改名时靠它定位）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 同上（sentinel 也随包归档）                                                                                                                      |
| `log/current/nextjs/nextjs-stdout-<ts>.log` `log/current/nextjs/nextjs-stderr-<ts>.log`                                             | dev-launcher.mjs 重定向                                                                                                                    | Next dev server 原始输出；**启动失败先看 stderr**。这两份是**服务自己说的话**（`▲ Next.js` 横幅、编译与路由日志、首次编译的报错），重定向走的是文件描述符（`spawnInGroup` 给 fd，**没有 pipe、没有 tee**），因此它们既不进编排器 stdout、也不进 `[orchestrator] …` 那一路 —— 启动页靠单独一段读它们才看得到（见 §4.5）                                                                                                                                                                                                                                                                           | 按次命名，保留 5 份                                                                                                                              |
| `log/current/nextjs/nextjs-panel-<boot>.log`                                                                                        | Next server（`src/lib/log/capture-streams.server.ts`，进程启动时经 `src/instrumentation.ts` 安装）                                         | **应用服务输出转录**：本进程 stdout/stderr 的完整副本（首屏编译错误 / Turbopack FATAL / 未捕获的服务端异常 / pino 行）。「应用日志」面板经 `GET /api/logs/current?source=app` 轮询（规范 07 §7.18.2）——此前这些输出不在任何被轮询的文件里，应用服务起不来时面板一片空白                                                                                                                                                                                                                                                                                                                          | 按次命名（进程启动标识），保留 5 份；单段超 64MiB 即轮转出新段 `<boot>.<n>.log`（#4948，EPIPE 自激循环曾把单份刷到 4.5GB），单份不再可能无界增长 |
| `log/current/launcher/dev-launcher-stderr.log`                                                                                      | 壳（dev 下经 log:: → Stderr）                                                                                                              | 壳自己的 `[ComfyAPP]` 诊断行 + `[orchestrator] …`（壳转发的编排器 stdout/stderr，见 §1.5）。**双击链路的第一现场就是它**：`log/current/launcher/` 下按次命名，保留 5 份                                                                                                                                                                                                                                                                                                                                                                                                                          | 按次命名，保留 5 份                                                                                                                              |
| `log/current/shell/shell.log`                                                                                                       | Tauri 壳（tauri-plugin-log，release 构建）                                                                                                 | 壳自持日志：导航/看门狗/侧车/窗口交换等 `[ComfyAPP]` 诊断（standalone 双击无 launcher 重定向时的兜底落盘）；get_launch_log 启动面板尾部追加展示；**壳级 panic hook 直接把 panic 摘要按同一路径追加到这里，并把 `run/launch-status.json` 写成带 `panic: true` 的失败态**（不经过 logger，B7）。**按次开合写入**（历史单 3574）：`current/` 会被编排器归档清空，插件 Folder target 那种攥到进程退出的文件句柄会在清空后把所有写入静默丢进已解除链接的文件——改为每行按路径重开追加，目录被清了下一行自己重建                                                                                        | 超过 40MB 整份重建（丢旧保新）                                                                                                                   |
| `log/current/launcher/pnpm-install-stdout/stderr.log`                                                                               | dev-launcher.mjs（依赖预检）                                                                                                               | 自动补装依赖的原始输出                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 每次触发覆盖                                                                                                                                     |
| `log/current/launcher/drizzle-push-stdout/stderr.log`                                                                               | dev-launcher.mjs（schema 同步）                                                                                                            | drizzle-kit push / heal-db 的原始输出                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 每次启动覆盖                                                                                                                                     |
| `log/current/launcher/tauri-shell.pid`                                                                                              | dev-launcher.mjs 写                                                                                                                        | 本次拉起的壳 PID（**仅供排查与外部工具参考**：编排器就是壳的子进程，回收走父子链，不再有人靠这个 PID 补刀）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 每次启动覆盖                                                                                                                                     |
| `log/current/launcher/foreground-watch.log`                                                                                         | 交接复核进程（`scripts/devtools/win32-window-focus.py`，**当前无调用方**，见 §1.3）                                                        | 窗口交接时刻的前台归属裁定与执行结果（`give` / `restore` / `leave` + 句柄），排查「启动仍然抢前台」先看这里                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 追加写                                                                                                                                           |
| `log/current/launcher/shell-launch.log`                                                                                             | 壳（`src-tauri/src/shell_launch.rs` 的 `log_launch_line`；首行会话标记由 `log_session_start` 直接写，因为三份要共用一个时刻，见 §1.5.1.1） | **壳侧编排链路**：拉起编排器的完整命令与 cwd、启动报告（项目根 / 编排脚本 / 依赖门禁 / 端口 / 各日志路径）、编排器输出 `[orchestrator] …`、退出码。**启动期最先有内容的一份**（不依赖编排器起来），见 §1.5.1。开头那行**会话标记自带说明**（本次启动的会话边界 / 壳已接手 / 即将拉起编排器），且与另两份的副本逐字同形，见 §1.5.1.1                                                                                                                                                                                                                                                              | 追加不轮转                                                                                                                                       |
| `run/launch-status.json`                                                                                                            | dev-launcher.mjs（进度）+ 壳（常驻快照与失败出口，`write_idle_status` / `mark_launch_failed`）                                             | 结构化启动进度，splash 页展示。壳写两种：**常驻快照**（`fallback: true`，编排器写第一份之前的那 1~2 秒，见 §1.5.1）与**失败**（`phase=error` + 可行动作 + `diagnostics` 路径）；编排器写则权威，`ready === true` 才是就绪判据。编排器写的快照另带 `timings`（逐阶段耗时，启动页据此画逐行耗时分解，ISSUE #4185 立项、#4327 改逐行可读）；壳侧两种不带该字段，启动页按「字段缺席」跳过渲染                                                                                                                                                                                                        | —                                                                                                                                                |
| 启动页「查看日志」面板                                                                                                              | splash 前端轮询 `get_launch_log`                                                                                                           | 五段尾部（去 ANSI、限长）：dev-launcher.log（经 sentinel 定位）+ dev-launcher-stderr.log（含 `[orchestrator] …`）+ log/current/shell/shell.log（release）+ **服务自己那两份**（`log/current/nextjs/` 里 mtime 最新的 stdout/stderr，见 §4.5）+ log/current/launcher/shell-launch.log。启动页实时看执行到哪一步，以及**服务说了什么**                                                                                                                                                                                                                                                             | —                                                                                                                                                |
| `.next/dev/logs/next-development.log`                                                                                               | Next dev server                                                                                                                            | dev server 内部日志（含锁冲突提示）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Next 自管                                                                                                                                        |
| `log/current/services/comfyui-runtime-<YYYYMMDD>-<HHmmss>.log`                                                                      | Next server（src/lib/comfyui/lifecycle.ts）                                                                                                | ComfyUI 拉起/spawn 参数/等待与就绪结论 + 子进程 stdout/stderr（`[out]`/`[err]` 前缀），时间戳为本地时间。**一次启动一份文件**（ISSUE #1326）：`beginRuntimeSession()` 在拉起前换一份新的，因此「这个文件属于哪一次启动」由文件本身回答 —— 不再有会话横幅，也不再需要「跨运行累积」那套判据；侧栏「ComfyUI」页的「启动日志」面板经 `GET /api/logs/sessions?source=comfyui-runtime` 列出各份（**跨包**：本次运行在前、各历史包在后）并跟随最新那份。手动启动不设硬超时（冷加载慢不误报，可在侧栏「ComfyUI」页手动关闭中止）；任务自动启动保留 420s 上限（防止 reaper 启动窗口被无限拉长）          | 每个来源留最近 20 份（`pruneRuntimeLogFiles`，启动时静默清）；接口回正文时取尾部窗口（40 万字符，按行对齐，见 §4.1）                             |
| `log/current/services/comfyui-keepalive-<ts>.out/.err.log`                                                                          | dev-launcher 保活中介（Start-Process 重定向）                                                                                              | 保活模式下 ComfyUI 的完整原始输出，等待循环增量跟随进本次启动那一份 runtime 日志                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 按次命名，不自动清理                                                                                                                             |
| `log/current/services/drizzle-studio-runtime-<YYYYMMDD>-<HHmmss>.log` `log/current/services/ollama-runtime-<YYYYMMDD>-<HHmmss>.log` | Next server（对应 lifecycle / api 路由）                                                                                                   | Drizzle Studio / Ollama 拉起与子进程输出，设置页日志面板跟随（同 comfyui-runtime 模式，一次启动一份文件）。**关闭动作写进最近一次启动那一份**（`[action] 关闭 Ollama`）—— 它是另一个请求，没有「本次启动」的句柄，新开一份会产出一份只有两行的空文件                                                                                                                                                                                                                                                                                                                                             | 每个来源留最近 20 份                                                                                                                             |
| `log/current/services/app-runtime-<YYYYMMDD>-<HHmmss>.log`                                                                          | Next server（src/lib/log/app-runtime-log.ts）                                                                                              | **应用运行期业务操作日志**：tRPC 中间件每次调用（path+duration+type）+ 生成任务入队/完成/失败等里程碑，`[日期时间] [LEVEL] [ns] msg` 本地时区行格式；仅记事件/耗时/类型，不外泄 prompt/PII；应用内「应用日志」面板经 `GET /api/logs/current?source=app-runtime` 实时轮询（规范 07 §7.11）。**一次应用运行一份文件**：句柄在首次写入时按时刻定下来（应用运行日志的「一次运行」就是本进程的生命周期），**不再需要会话起点裁剪** —— 面板侧 `isSessionScopedOrigin` 的集合因此空了（机制保留，见 §4.1）                                                                                              | 每个来源留最近 20 份                                                                                                                             |
| `log/current/comfyui/comfyui-trace.log`                                                                                             | Next server（`src/lib/comfyui/trace.ts`）                                                                                                  | **ComfyUI 通信层原始回执**（诊断通道，ISSUE #216）：comfy-cli 全部 stdout 原始 chunk 与解析后的 JSON 事件、stderr 原始 chunk 与退出时的完整 errBuf、本任务的全部 WS 帧、`/history` 与 `/queue` 的原始 JSON、以及各终局结论（「未找到生成结果」时附带 promptId 与 /queue 快照）。行格式 `[本地时间] [INFO] [trace] <channel> [<taskId>] <内容>`，channel ∈ `cli`/`ws`/`http`/`history`/`session`；单行上限 8000 字符（超出标注 `…(truncated)`），写入失败静默跳过（诊断通道不得把生成带崩）。**只在应用内「创作后端 → 启动日志」之外单独查看**，不参与日志面板轮询（避免大体量原文刷屏，见 §4.2） | 追加不轮转                                                                                                                                       |
| `log/current/tools/*.log`                                                                                                           | tools/scripts（Log-Common.ps1）与 setup 脚本                                                                                               | 构建/打包/工具运行日志（build-tauri-release、build-standalone、build-launcher、rebuild-static、comfy-cli-setup 等）                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 每次运行覆盖                                                                                                                                     |
| `log/current/workshop/generation-<yyyy-mm-dd>.log`                                                                                  | Next server（`/api/workshop/logs`，工坊前端在日志追加时异步上报）                                                                          | **工坊生成执行日志**（JSONL，按天分文件）：角色卡提取 / 分镜提取与 AI 拆镜 / 定妆照生成的发起、模型输入输出、结果与错误。界面上各环节的「执行日志」面板即时展示本次会话，「历史」入口按需拉取落盘记录（跨刷新 / 重启可回看）；写入失败静默，绝不影响生成流程                                                                                                                                                                                                                                                                                                                                     | 按天分文件（自然轮转）                                                                                                                           |
| `log/runs/<日期>_<时分秒>-<runId>/`                                                                                                 | dev-launcher.mjs 收尾（`archiveCurrent`）                                                                                                  | **一次运行一个包**：退出时把整个 `current/` 复制过来，再清空 `current/` 的内容（目录本身留着 —— 进程手里的路径不能消失）。包内 `run.json` 是完整的（收尾补上 `endedAt` / `durationMs` / `exitCode` / `crashed`）。**包内结构与 `current/` 逐字同构** —— 「启动日志」的下拉据此跨包列各份（§4.1.1）                                                                                                                                                                                                                                                                                               | 留最近 20 次**或** 7 天内；超 32MB 的单包先压 zip 再删（启动时异步清）                                                                           |
| `log/latest.txt`                                                                                                                    | dev-launcher.mjs 收尾                                                                                                                      | 最近一次**正常完成**的运行目录名。崩溃补做**不覆盖**它 —— 这一栏的语义是「上一次好好结束的是哪一包」，改成崩溃那次的目录名反而让排障的人走错方向                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 每次正常退出覆盖                                                                                                                                 |
| `log/current/run.json`                                                                                                              | dev-launcher.mjs 启动写、各进程补字段                                                                                                      | 本次运行的环境快照：runId / 启动时刻 / 应用版本 / branch / commit（读 `.git/HEAD`，不 spawn git）/ 启动参数 / 各进程 pid / 结束时刻 / 耗时 / 退出码 / `crashed` / `timings`（逐阶段耗时，ISSUE #4185，跨运行对比基线）。**用户反馈 bug 时第一个要看的文件**（§4.0）                                                                                                                                                                                                                                                                                                                              | 每次运行覆盖                                                                                                                                     |

**开发侧两个统一入口**（ISSUE #5157）：`pnpm dev:log` 启动 dev server 并把
stdout/stderr 按次命名落到 `log/current/dev/dev-<时刻>-<pid>.log`（不固定名，
避免残留句柄锁死，见硬规则 4），退出时由 dev.mjs → dev-launcher 收整棵进程树；
`pnpm logs [分区] [-n N] [-f]` 从 `log/current/<分区>` 取最新一份日志的尾部，
分区就是上表的布局（缺省列出各分区）。**排查时不再手敲 `Tee-Object` /
`Get-Content -Tail`** —— 固定操作收成工具（硬规则 27）。

### 4.1 四份常驻服务日志：一次启动一份文件（ISSUE #1326）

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
| **会话横幅（`▶` / `■`）整条撤掉**                   | 横幅当初解决的是「一份文件里多次启动的行要能分清边界」（ISSUE #592）。边界现在由**文件名**承担，写它等于往没人读的地方写字（§12.15 第二条）。写侧 `session-banner.server.ts` 与色板 `BANNER_ANSI` 一并删除 —— 它们已零消费方   |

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

**端点接线**（ISSUE #1587 —— #1550 只落了这一层的纯判据与 IO，**端点当时还在只列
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
会把这些行当成历史丢掉，用户读到的就是「启动和启动器日志丢失」（ISSUE #262 复审）。

**行形态仍是契约**（ISSUE #262 六审）：面板把 `dev` / `launcher` 的行按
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
次（ISSUE #262），回归用例见 `src/app/api/logs/current/route.test.ts`。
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

**端口不靠「逐个试」反推，靠进程事实（ISSUE #449）**：`resolveComfyBase()` 的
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
两者不要互相当证据（ISSUE #449）。

### 4.3 「陈旧实例」：运行图落后于源码时的可观测性（ISSUE #389）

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

历史形态：ISSUE #389 报的 `ioApi.getState().purgeMachineNames is not a function`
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
看出来，不回显就只能靠猜（ISSUE #576 的四轮现场都是这么收敛的）。

**约定：每条会执行外部命令的出口，执行前先回显一行 `>>> <命令行>`。**

| 侧                     | 回显出口                                                                                                                                                                                                                                                                                                                                                                                       | 覆盖面                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Node（`.mjs`/`.cjs`）  | `scripts/launcher-core/command-echo.mjs` 的 `echoCommandLine()` —— **唯一出口**；`shell.mjs`（`spawnInGroup` / `runSync` / `runPnpmSync`）、`procs.mjs`（`runCapture` 探测）、`corepack.mjs`（工具链探测与重建）在出口处调用；其余入口里直连 spawn 的地方（`dev.mjs` / `start.mjs` / `build-desktop.mjs` / `db-schema-state.mjs` / `quality-gate.mjs` / `dev-launcher.mjs`）显式调用同一个出口 | 起服务 / 装依赖 / 跑门禁 / 构建 / 端口与进程探测 / 工具链探测 |
| Windows 入口（`.ps1`） | 同一 `>>> ` 前缀**手工回显**（`.ps1` 无法 import 上面的模块）：`dev-launcher.ps1`、`entry-common.ps1`、`sync-lint.ps1`、`generate-docs.ps1`、`prepare-local-run.ps1`；`quality-gate.ps1` / `run-tests.ps1` 原本就有                                                                                                                                                                            | 双击入口转交、`.ps1` 侧直接跑的 pnpm 子命令                   |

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

| 环节                 | 判据                                                                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 读哪些               | `log/current/nextjs/` 下**前缀匹配 + mtime 最新**的 `nextjs-stdout-*` 与 `nextjs-stderr-*` 两份，限长限行后各成一段                                                                                                                  |
| 为什么按 mtime       | 戳的历史形态（下划线）与现行形态（连字符）字典序与时间序**相反**，按名字取「最新」会拿到上一次运行的那份（ISSUE #576）。限定在 `log/current/nextjs/` 之内也是前提：`current/` 每次运行结束整目录归档清空（§4.0），里面都属于本次运行 |
| 路径的唯一出处       | Rust 侧 `shell_launch::nextjs_log_dir()` / `latest_prefixed_log()`；**不在别处拼 `log/nextjs` 字面量**（§4 路径来源那条）                                                                                                            |
| 回归判据             | Rust 侧 `launch_paths_match_node_side`（路径同形）+ `latest_prefixed_log_prefers_mtime_over_name_order`（ISSUE #576 回归）                                                                                                           |
| 编排期读它的既有出口 | 就绪超时与路由表异常的诊断尾（`readDiagnosticsTail`，`panelDir` 即 `log/nextjs`）——那条是**失败之后**才读的，本节是**启动中就在滚**                                                                                                  |

> 与应用内「日志面板 → 应用服务」那一路不是同一份东西：那一路读的是
> `nextjs-panel-<boot>.log`（Next **服务端进程内**的 stdout/stderr 转录，
> `src/lib/log/capture-streams.server.ts`），进程起来之后才有内容；而 CLI 横幅与
> 编译日志属于 Next 的**启动进程**，只有 `nextjs-stdout-*` 里有。

#### 4.5.1.1 启动页紧凑档也要看到「服务端在做什么」（ISSUE #4431）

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

| 环节     | 判据                                                                                                                                                                                                                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 单拍超时 | `PROBE_TIMEOUT_MS = 5000`（`use-dev-server-liveness`）——进程**真死**是 TCP 立即拒连（ECONNREFUSED），探测瞬间失败、不走这条超时；会走满超时的只有「进程活着但一时答不上」的重载窗口（ComfyUI 同进程启动 / 冷编译 / Turbopack 抢锁）。此前取 2.5s，连续两拍超时（≈4.5s）就把好好的服务翻成「已断开」（ISSUE #4140 现场：ComfyUI 启动的 70s 窗口内「莫名」断开） |
| 门槛     | `OFFLINE_CONFIRM_FAILURES = 2`（`use-dev-server-liveness`）——真死（立即拒连）两拍 ≈ 2~4 秒判出；纯超时（活着、无应答）配合 5s 单拍超时要连续约 7 秒。真实断开晚几秒出现可接受，抖动一次就写两条消息不可接受                                                                                                                                                    |
| 落点     | 过滤在**取事实那一层**（`reachable`），判据层（`deriveDevServerStatus`）只收这个事实。恢复侧不需要门槛：抖动期间离线边沿根本没成立                                                                                                                                                                                                                             |
| 回归判据 | `use-dev-server-liveness.test.ts`「单拍抖动不算断开」一组（含归零）与「单拍探活超时」一组（钉 `PROBE_TIMEOUT_MS`）                                                                                                                                                                                                                                             |

#### 4.5.2.1 双信号：「断开」的判定以进程外事实为准（ISSUE #4146）

抗抖动只滤掉了**单拍**抖动；连续约 7 秒的无应答仍会翻「已断开」，而那一刻进程可能
还活着（同步重活把单事件循环停走十几秒的现场实测存在，见 #3369）。根因是结构性的：
**「还能不能应答」只能问服务本身，这条信号永远带着被测进程的忙闲**。所以离线判定
补了第二个信号——**进程外**的「进程还在吗」：

| 环节       | 判据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 进程外信号 | 壳命令 `get_app_service_liveness`，**两档按序作答**，三态语义一致（`None` = 不知道，不是错误）。**第一档**（prebuilt）：读编排器落下的 `run/launcher-session.json`（`launcher_pid` + `child_pids`），逐个查 PID 存活（`shell_launch::read_app_service_liveness`）。**第二档**（standalone 分发形态，ISSUE #4151）：没有编排器与会话文件，壳用它**直接持有**的内嵌 server `CommandChild` 句柄直答（`shell_launch::liveness_from_sidecar`）——句柄在 → 查 PID 存活；壳在事件通道里亲眼看到 `Terminated` → 直接判死（句柄在壳的整个生命周期里指向同一 PID，判死从此不受 PID 复用影响；句柄仍留在槽位里，退出时 `kill_sidecar` 还要靠它回收作业内残留）。两档都答不上（手工 `pnpm dev` / 浏览器 / 旧壳）→ `None`。**不经过被测进程的任何线程**，不受它忙闲影响 |
| 前端判据   | 探活失败的每一拍问一次壳（`readAppServiceProcessAlive`，2.5s 超时防壳自身卡死）。`deriveDevServerStatus` 收 `processAlive`：不可达 + 进程在 → **`unresponsive` 软状态**（琥珀色「应用服务无响应」，不写消息中心的断开消息）；不可达 + 进程没了 / 没有信号（`null`，浏览器 / 旧壳）→ `offline`（原行为，**不编一个答案出来**）                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 边沿       | 进 / 出 `unresponsive` 消息中心**都静默**（状态栏自己显示；每次重载窗口写一条「无响应/恢复」是噪声）；`unresponsive → offline`（停走期间进程真没了）仍记断开                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 语义       | 「已断开」从「一时答不上」收紧为「**进程没了**」；CPU 阻塞最多产生一个软提示，翻不了红。standalone 形态（#3369 的原始现场就是桌包）同样吃这一语义：第二档判据只回答「进程在不在」，判不了假死，与第一档一致                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 回归判据   | `dev-server-status.test.ts`（unresponsive / processAlive=false / null 退回 / stale 优先）、`use-dev-server-liveness.test.ts`「双信号」一组、`app-service-message.test.ts`「unresponsive 的边沿」一组、壳侧 `shell_launch` 的会话解析与三态归并用例（含 `liveness_from_sidecar`：句柄不在 → None、句柄在 → PID 探测、`Terminated` 已见 → 判死压过探测）                                                                                                                                                                                                                                                                                                                                                                                                    |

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

#### 4.5.5 结束原因的**两条读取通道**：按「此刻谁还活着」选（ISSUE #1915）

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

| 阶段                      | 判据 / 动作                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动期（不变）            | `spawn_sidecar` 的 `SIDECAR_PORT_ATTEMPTS`（3 次换端口）只覆盖「拉起后 grace 窗口内就退」的端口抢占重试；它**不**与运行期重拉并行：启动成功（挺过 grace）后才 `arm_sidecar_supervisor`，监督线程挂上之前 `SIDECAR_EXIT_TX` 为空，启动期的退出不会进运行期通道。三连早退也改成 `mark_launch_failed`（启动页可见失败态，指向结束记录与 shell 日志），不再只写一行日志。                                                                                                                                                                                                                                                                                                                                         |
| 运行期崩溃（新）          | 第一次启动成功后挂上监督线程（`supervise_sidecar`）。`Terminated` 在落盘的同时把 `(代次, 退出码)` 发到 `SIDECAR_EXIT_TX`；监督线程只认当前代次，旧代次迟到的通知不会误伤刚起来的新实例。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 重拉编排                  | 退避与上限收在纯函数 `sidecar_restart_step`：最多 4 次，退避 1 / 2 / 4 / 8 秒（封顶 8 秒）。每次先 `release_dead_sidecar`（终止旧 job、经既有统一回收通道 `reap_process_tree` → `reap-process.mjs` 补刀、清掉槽位里的死句柄），再 `pick_free_port()` 换一个新端口并经**既有**单次拉起入口 `spawn_sidecar_attempt` 拉起 —— 不复用旧端口，因为 leader 崩溃后其 next-server / 执行宿主可能仍占着旧端口（旧 job 被终止后也会释放）。健康存活满 `SIDECAR_RESTART_STABLE_MS`（60 秒）才清零失败计数，避免「起来就崩」的无限重拉。拉起成功为止后更新 `AppState.app_url`，已显示的窗口走 `spawn_renavigate`、尚在启动页时走 `navigate_when_ready`，把主窗带到新地址（崩溃时在飞的页面状态随重载丢失，不做任务接管）。 |
| 重试耗尽（终端态 + 出口） | `report_sidecar_restart_exhausted`：① 把 `reason` 写进 `run/app-service-exit.json`（含退出码、尝试次数、累计退避，点名 `run/app-service-exit.json` 与 `log/current/shell/shell.log`）；② `mark_launch_failed` 写启动页失败态（启动页仍在时可见）；③ 向主窗发 `shell:sidecar-restart-exhausted`（`attempts` / `lastExitCode` / `totalBackoffMs` / `reason` / `exitRecord` / `shellLog`），前端 `app-service-exit` 的 `describeSidecarRestartExhausted` 写进消息中心「应用服务已断开（自动重启失败）」，状态栏同时经 `get_app_service_liveness` 答死翻「应用服务已断开」。日志每拍带 `[ComfyAPP] sidecar 自动重启第 N/4 次`、等待毫秒与最终原因读数。                                                           |
| 退出不误重拉              | `kill_sidecar`（壳退出 `RunEvent::Exit` 时调用）先置位 `SIDECAR_SHUTTING_DOWN`：关窗引发的正常 `Terminated` 不会触发重启；退避等待每 50ms 看该标记，关窗不必等满一个退避周期。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**边界（如实写）**：standalone 安装目录里没有检出 ⇒ `project_root` 为空，`run/app-service-exit.json` / 启动页状态文件本来就写不出去（既有边界，不是本次新增）。那种环境下终端态的可见通道仍是主窗 `shell:sidecar-restart-exhausted` 事件（消息中心可读原因与排障入口）与 `log/current/shell/shell.log` 的 `[sidecar]`/`[ComfyAPP]` 行。

**判据**：Rust `src-tauri/src/lib.rs` 的 `sidecar_restart_tests`（退避序列 / 上限 / 稳定期清零 / 终端文案 / 监督接线 / 终端态三写点 / 关窗防误拉）；TS `src/lib/shell/app-service-exit.test.ts`（耗尽事件载荷解析与文案）；继续沿用 `shell_launch::terminate_sidecar_job`（只收既有 job，不新增进程回收入口）。

### 4.6 「分块已被换掉」：懒加载撞上 dev server 重建时的两道口子（ISSUE #1900 / #1987）

dev server 一侧的固有事实：懒加载的 `import()` **不是**在页面首帧发出的，而是等用户
点开那一屏时才发；而首帧拿到的只是「该去哪个分块」的哈希。dev server 按需编译 / 整页
重建 / HMR 落盘之后，已渲染页面手里的哈希可能已指向**被换掉的旧分块** —— 请求到达时
文件已不在（404 / 内容不是 JS），`import()` 只能 reject。

**这一类故障一律按「分块加载失败」处理，且必须在两个位置都接上出口**（缺任何一处，
症状就是「点开某一屏 / 某一段，整屏变成『页面出错了』、刷新一下才好」）：

| 口子                                         | 判据 + 自愈                                                                                                                                                     | 用户可见出口                                                                                  |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `next/dynamic` 的 async loader               | `~/components/studio/WorkspaceViewStack.tsx` 的 `lazyView` —— 每一屏都经它，命中后 `reloadOnceForChunkError()` 整页刷一次（冷却窗口内不刷第二次，防刷新死循环） | 刷新的那一跳悬着（页面正在被换掉）；没刷则照常抛给边界                                        |
| `React.lazy`（工坊六段、工作流库画布预览等） | 边界内 `~/components/ui/use-lazy-chunk-fallback` 复判 `isChunkLoadFailure`（**不另写一套判据**），命中时给出降级 UI                                             | **每段各自一条** `ErrorBoundary`：说清哪一块没加载上 + 「重新加载页面」（「重试」没用，见下） |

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

## 5. 排障手册（症状 → 已知根因）

| 症状                                                                                                                                                                                                                                                                                                                | 根因（历史案例）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 对策                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **点开工坊某一段（现场是剧本工具）整屏变成「页面出错了」，控制台一条 `ChunkLoadError: Failed to load chunk /_next/static/chunks/src_xxxx._.js from module [project]/src/components/workshop/ScriptGenerator.tsx [app-client] (ecmascript, async loader)`**（ISSUE #1987）                                           | **懒加载撞上 dev server 重建，且这一类错误没有局部出口**：工坊六段是 `React.lazy` 懒加载的，首帧只拿到分块哈希，dev server 重建后哈希指向被换掉的旧文件 → `import()` reject（§4.6 的固有事实）。分块失败的自愈只有 `~/lib/shell/lazy-chunk-recovery` 一处实现，而它此前只接在 `WorkspaceViewStack` 的 `next/dynamic` 出口上 —— 工坊、工作流库那几条 `React.lazy` 一个都没接，错误只能一路冒到**路由级**边界，整屏崩                                                                                                                                                                                                                                                                                                                                                     | 已修（§4.6）：每段各自一条 `ErrorBoundary` + `~/components/ui/use-lazy-chunk-fallback`（降级 UI 给「重新加载页面」，因为边界自己的「重试」必然再撞同一堵墙）；`ErrorBoundary` 的 `fallback` 函数形态补「返回 `null` = 不接管」契约（此前会渲染成整块空白）。回归 `workshop-stage-chunk-recovery.test.ts` + `use-lazy-chunk-fallback.test.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **状态栏闪一下「应用服务已断开」，两秒后变回运行中，消息中心多了「已断开 + 已恢复」两条**（`run/app-service-exit.json` 不存在，恢复那条还说「没读到上一次结束的原因——纯手工 `pnpm dev` 起的服务」）                                                                                                                 | 探活打的是应用服务自己的 HTTP（`/api/dev/server-id`），**冷编译 / 按需编译 / Turbopack 抢锁**时那一拍会超过探活超时，而判据是「单拍失败即断开」。服务一直在应答，被当成没了；「原因」读不到是因为**根本没有进程退出过**，而那条兜底文案把成因猜成了「手工 pnpm dev」——用户恰恰是双击 exe 启动的（走启动编排，§1.5）。它还揭出第二个缺口：写侧原先只挂在**就绪等待期**，运行期退出（用户在界面上真正会看到的「断开」）一条记录都不写                                                                                                                                                                                                                                                                                                                                     | 已修（§4.5）：① 断开要**连续失败 `OFFLINE_CONFIRM_FAILURES`(2) 拍**才算，过滤落在取事实那一层；② 运行期退出也走写侧（`runtimeExitRecord`，只判「dev 先退出」，壳先走不算故障）；③ 读不到记录时文案只说**这一次是什么形态**（冷启动 / 恢复），不再断言成因，并指明服务自己的输出在 `log/current/nextjs/`。回归 `use-dev-server-liveness.test.ts` 与 `tests/app-service-exit-contract.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **「应用服务已断开」那条只说「原因等恢复再给」，而恢复那条又说「这次断开没有留下结束记录」——原因明明已经写在 `run/app-service-exit.json` 里，界面上却一个字都没有**（ISSUE #1915）                                                                                                                                  | **读记录用的通道选错了**：`GET /api/dev/last-exit` 由**应用服务自己**应答，而它正是断开这件事里没了的那一方——服务不在，端点必然不通，于是只有「等恢复再问」这一条读法（而恢复那条又常因各种原因拿不到）。记录其实早在断开那一刻就落盘了（写入排在回收整棵树之前）；壳进程一直活着（用户看到的就是「窗口还在、页面连不上」），读同一个文件根本不经过应用服务——这条存活通道此前只写在设计说明里，**代码从没实现过**                                                                                                                                                                                                                                                                                                                                                       | 已修（§4.5.5）：壳新增 `get_app_service_exit` → `shell_launch::read_app_service_exit`（回文件原文，形状只在 TS 一侧解析）；断开那条消息当场上原因（`fetchCurrentDisconnectExit`），判据换成 `isCurrentDisconnectExit`（runId 相等才算，拿不到 runId 时退回 10 分钟新鲜度窗口）；非壳环境没有这条通道，界面维持原样并说清「这一刻读不到」，**不编「未知原因」**。回归 `app-service-exit.test.ts` + `use-app-service-message-log.test.ts` + `shell_launch` 单测                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **启动日志里看不到服务在干什么**（面板只有 `[launcher]` / `[orchestrator]` 两段，没有 `▲ Next.js`、编译与路由日志）                                                                                                                                                                                                 | dev server 的 stdout/stderr 被 `spawnInGroup` **直接重定向成文件描述符**（没有 pipe、没有 tee），因此既不进编排器 stdout、也不在 `shell-launch.log` 的 `[orchestrator] …` 那一路；而 `get_launch_log` 只拼编排器的四段                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 已修（§4.5.1）：面板加两段服务自己的输出（`log/current/nextjs/` 下前缀匹配 + **mtime 最新**的 stdout / stderr；按 mtime 而非名字序是 ISSUE #576 的回归点）。路径收在 Rust 侧 `nextjs_log_dir()` / `latest_prefixed_log()`，不在别处拼字面量                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **启动日志里有一段没解释的 2~3 秒空档**（用户框出「端口检查」到「pnpm 版本匹配」之间，ISSUE #1516）                                                                                                                                                                                                                 | **同一次启动里 `pnpm -v` 被问了两遍**：§2.1 工具链门禁（`orchestratePnpm`）问过 pnpm 的版本，两秒后 §9.2 第 4 步的版本一致性对齐（`reconcilePnpmVersion`）又原样问一遍。两次都是 `spawnSync` 冷启 pnpm shim，Windows 上 corepack shim 要经 node 中转到 pnpm，单次 1~3s ⇒ 白付一遍                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 已修：`probePnpm()` 带进程内记忆化（`probeMemo`，键 = 平台 + root + PATH，见 §9.2 第 4 步）。唯一能让结论作废的 `preparePnpm()` 在 spawn 之前 `clearPnpmProbeCache()`。**新增任何「问 pnpm 版本」的步骤都走 `probePnpm()`，不要自己 `spawnSync`**。回归 `tests/dev-launcher-toolchain-gate.test.ts` 的「pnpm 探测的记忆化」一组                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **「配置了 ComfyUI 端口却像没配」**：设置里 `comfyuiPort` 留空 / 填了一个值，应用却连到了**另一个** ComfyUI 实例上——现象是上传素材失败、任务「未找到生成结果」、端口在日志里漂移，而地址栏/探测看起来一切正常（ISSUE #534 P1）                                                                                      | **同一个事实（默认端口）有多份实现**：连接侧 `resolveComfyBase()` 把 `comfyuiPort: 0` 判为「未配置」并用**硬编码**的 8188 作为探测起点；拉起侧 `resolveEffectiveLaunch()` → `buildSpawnArgs()` 同样把 `0` 当「未配置」，**不传 `--port`**，于是 ComfyUI 以它自己的默认端口启动；`lib/core/config.ts` 的 schema 默认值与错误文案里又各写了一遍 8188。四处都写 8188 看着一致，但**没有任何断言把它们绑在一起** —— 单独改一处不会有测试变红。「连错实例」比「连不上」难查得多：8188 上往往真有个别的实例在应答（Comfy Desktop 常驻），`client.ts` 的兜底探测链最后一项正是窗口地址 :8000                                                                                                                                                                                   | 已修（门禁 + 收口）：① 默认端口单点定义在 `src/lib/app-settings/index.ts` 的 `COMFYUI_DEFAULT_PORT`，连接侧与拉起侧一律 import；② `lib/core/config.ts` 的 ComfyUI 兜底地址改由 `endpoints.ts` 的 `comfyUiBaseUrl(COMFYUI_DEFAULT_PORT)` 拼出，不再写裸地址；③ 设置页 placeholder / 说明文案与错误建议里的端口改为运行时取值（不再各写一遍数字）；④ 新增可失败断言 `scripts/gates/check-comfyui-port-contract.cjs`（挂在 `.githooks/pre-commit`）+ `tests/comfyui-port-contract.test.ts`、`tests/check-comfyui-port-contract.test.ts`。口径见 §9.2 第 5 条                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Linux / macOS 上 `cargo build --release --features custom-protocol` 报 `error[E0425]: cannot find type IMarshal in module windows_core::imp`（×12）**                                                                                                                                                             | `Cargo.toml` 的 `windows` crate 是**无条件依赖**，`mod single_instance` 也没 `#[cfg(windows)]` 门控 —— 非 Windows 上整棵 windows 树都会参与编译，而 `windows-future` 子 crate 在那边没有该 COM 接口实现。跨平台构建立刻死在编译期，看不出与「壳的单实例保护」有关（ISSUE #489）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 已修：`windows` 挪进 `[target.'cfg(windows)'.dependencies]`；`single_instance.rs` 拆 `#[cfg(windows)]` / `#[cfg(not(windows))]` 双实现（POSIX 用检出内锁文件 + `kill(pid,0)` 存活探测 + `SIGUSR1` 唤起），模块声明不做 cfg、调用点因此不分叉。见 §9.3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Linux（含容器版 CI）上改 `src-tauri/src/*.rs` 提交被 `shell-gate` 拦下，提示写「找不到 cargo —— 装了 rustup」**（ISSUE #1555）                                                                                                                                                                                    | 门禁的探针是 `whichCommand("cargo")`，**只问 PATH**；而 CI / 容器镜像的 PATH 是**精修过**的，`~/.cargo/bin` 常常不在 —— 实测本仓开发容器里 `which cargo` 为空，同一台机器上 `~/.cargo/bin/cargo` 与 `~/.rustup/toolchains/<版本>/bin/cargo` 都在。表现是「编不了」，真因是「探针比 cargo 装得更苛刻」                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 已修（ISSUE #1555 / 后续 #2374 补齐候选来源）：`scripts/gates/shell-gate-cargo.mjs` 的 `findCargo()`（`shell-gate.mjs` re-export）**PATH 优先、工具链默认安装位兜底**（`CARGO_HOME/bin` → rustup `settings.toml` 记着的 `cargo_home/bin` → `~/.cargo/bin` → `~/.rustup/toolchains/`，多工具链取版本号最大的）；回退面刻意只收这几处、不许退化成递归磁盘，且「装在哪」不许只从环境变量推（`CARGO_HOME` 是用户级变量，服务账号会话里通常是空的）。文案补上「已装却探不到」的指路（PATH 里加上 `$CARGO_HOME/bin`）。见 11 §11.10.4 第 3 项，回归 `tests/shell-gate.test.ts` 的「cargo 寻址」一组                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **`cargo build` 报 ``resource path `binaries/node-x86_64-unknown-linux-gnu` doesn't exist``**                                                                                                                                                                                                                       | `bundle.externalBin` 声明的是「无后缀 basename」，打包器按目标三元组找 `node-<triple>[.exe]`，而 `build-desktop.mjs` 只产出 `.exe`（历史实现按 Windows 单一平台写的）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 已修：`scripts/build-desktop.mjs` 的 `sidecarFileName()` 与 Rust 侧 `sidecar_binary_name()` 同一平台判据（非 Windows 无后缀 + 补可执行位）。见 §9.3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **双击 `target\release\{{shell.app.exe}}`：启动页写着「项目根未推导出来（`COMFYAPP_PROJECT_ROOT` 为空）」、进度停在 0% 不动**（ISSUE #784 手验反馈·第二轮）                                                                                                                                                         | 项目根推导只查 `exe.parent()`（= `target\release`）一层，而唯一入口的落位让 `package.json` 在**上溯三级**的地方 → 「按文档落位双击」这条路径**永远**推不出项目根。它是壳内所有编排决策的锚点（编排器路径 / 状态文件 / `log/` / 端口推导），一处失败全部落空                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 已修（§1.5.2）：`find_project_root_from()` 从起点**逐级上溯**找检出根（认 `package.json` + `scripts/dev-launcher.mjs`），并在 `run()` 里把结果回填进 `COMFYAPP_PROJECT_ROOT`，让单实例与端口推导锚在同一份检出上。提示也改成可行动（附 exe 位置 / 当前目录 / 检出标志）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **启动页一直转圈、`log/current/shell/` 为空**                                                                                                                                                                                                                                                                       | `resolve_project_root()` 的判据绑在 Windows 专属文件（历史上的 `scripts/dev-launcher.ps1`）上 → POSIX 上恒返回空串。表现完全不像「路径判据错了」，像「启动页坏了」或「日志没写」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 已修：改判 `package.json` + **编排器的唯一实现** `scripts/dev-launcher.mjs`（`looks_like_project_root`）。见 §9.3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **POSIX 上编排器退出后 `pnpm` / `next-server` 仍在跑、端口不释放**                                                                                                                                                                                                                                                  | 回收是 `taskkill /T /F`（POSIX 上等于不执行）；或虽有 POSIX 分支但 `spawn` 未 `detached`，子进程与编排器**同组** → 命中 §3.1 的防自杀判据，退化成单杀 leader，其下三层（`pnpm` / `next` / `turbopack worker`）全部残留                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 已修：`scripts/dev-launcher.mjs` 用 `spawnInGroup`（`detached: true` 自建进程组）+ 整组回收；编排器被 SIGKILL 时留下的孤儿由 `run/launcher-session.json` + 心跳在下次启动回收。见 §3.3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **双击 `tools\start\run-local.ps1` 初始化时 `pnpm install` 必失败**：`Packages: +1` 之后紧跟 `postinstall: 'sh' is not recognized as an internal or external command` 与 `'true' is not recognized…`，最后 `Error: ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED`；提示却是「请检查网络后重新双击本脚本」（ISSUE #636） | **`postinstall` 写了一句只有 POSIX 能跑的 shell**：`sh scripts/install-git-hooks.sh \|\| true` 在 Windows 上由 **cmd.exe 语义**执行（npm / pnpm 的脚本都不是 POSIX shell），`sh` 与 `\|\| true` 两处都报「不是内部或外部命令」，postinstall 非零退出 → pnpm 以 `ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED` 收尾。CI 在 Linux 上跑（那里有 `sh`），所以这条**在流水线上永远不红**；而唯一会撞上它的正是面向非开发人员的一键入口。脚本里那句「任何一步失败都不阻断安装」也救不了自己 —— `\|\| true` 就是最先失败的那一步                                                                                                                                                                                                                                                  | 已修：接钩子的实现换成 `scripts/install-git-hooks.mjs`（纯 Node，两端同一入口；不在 git 检出 / 设置失败都只提示并 `exit 0`），`postinstall` 逐字改成 `node scripts/install-git-hooks.mjs`。判据机器化在 `launcher-core/node-runner.mjs::checkPostinstall()`（postinstall 必须逐字指向该入口，且不得出现 `sh x` / `bash` / `\|\|` / `&&` / `source` / `npm`），契约测试 `tests/postinstall-cross-platform.test.ts`（含真跑入口的宿主模拟）。见 §9.5 对照表                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **双击 exe：启动即报「pnpm 工具链不可用（exit=?）：未知错误」，`dev-launcher-stderr` 空、stdout 里也没有 pnpm 自己的报错**（ISSUE #576，用户现场 `F:\AI\Other\Comfy-APP-T3`）                                                                                                                                       | **PATH 上选中了一个「存在但跑不起来」的 pnpm 形态**：corepack 的 shim 在 Windows 上看起来是三个文件（无扩展名的 `pnpm`、`pnpm.cmd`、`pnpm.ps1`），其中**只有 `.ps1`（经 PowerShell 宿主）与「已关联 node 的无扩展名 shim」能跑**，`.cmd` 只有 cmd.exe；而 `whichCommand` 只按 `PATH × PATHEXT` 找**存在的文件**、PATHEXT 又把 `.CMD` 排在最前 → 选中必然 EACCES 的那个。三个观测点彼此吻合却被误读：① `spawnSync` 起不来 ⇒ `probe.error.code = EACCES`、`probe.status = null`、**stdout+stderr 都是空串** ⇒ `detail` 落到 `未知错误`；② `exit=?` 与「stderr 空」看着像「corepack 缓存损坏」（那条真故障会在 stderr 打印 `Failed to switch pnpm to ...`），于是提示把人引向「删缓存 / 重装 Node」；③ 修复文案里的版本号是 `<项目版本>` 占位符，没人会去翻 `package.json` | 已修（§2.1.1 / §2.1.2 / §2.1.3）：① `whichCommand` 改为**选第一个真的能跑的候选**（`executableExts()` 定顺序：无扩展名 / `.EXE` → `.PS1` → `.CMD`/`.BAT` 垫底；`usableCommand()` 用 `accessSync(X_OK)` + 对 shebang 形态**真起一次**确认，起不来则回退同目录 `<name>.ps1`）；② 探测结果结构化（`not-found` / `spawn-error` / `exit-nonzero` / `no-version`），把 `error.code` 与输出头几行一起带出来，**不再把「疑似缓存损坏」写成结论**；③ 提示中的版本号取自 `package.json` 的 `packageManager`，多行提示经 `stale_shell` 横幅进启动页（`white-space: pre-wrap`）；④ `spawn-error` 一类**自动 `corepack prepare` 重建并用同一条探测复核**，复核仍失败才落回提示；⑤ `spawnDevServer()` 复用同一个命令形态（`commandInvocation`），避免「探测过了、起服务又失败一次」。自查入口 `pnpm check:toolchain`。回归测试 `tests/dev-launcher-toolchain-gate.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **`pnpm check:toolchain` 只报 `[WARN] 版本与 package.json 要求不一致（本机 10.34.5，要求 12.4.1）` 就结束，而真启动时启动器自己会对齐**（ISSUE #576 第三轮，同一用户同一现场）                                                                                                                                      | **自检与启动器两套口径**：版本对齐动作只写在启动器（`reconcilePnpmVersion()` → `preparePnpm()` + 复核）与 `prepare-local-run.ps1` 第 3 步里，自查入口当时只打印一行 WARN、什么也不做，还以 0 退出 —— 用户于是以为「只能手动跑 corepack」，或者以为已经可以启动了（其实下一关还有 node_modules 门禁）                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 已修（§2.1.4）：自查入口**复用同一条对齐动作**（`preparePnpm()` + 同一条探测复核），复核通过报 `[OK] 已对齐（旧版本 → 新版本）`，仍不一致才 WARN + 手动命令；并补上 `node_modules` 检查（点出下一道门禁与 `pnpm install`）。判定「一致」的判据与启动器共用 `sameVersion` 语义。回归 3 例见 `tests/dev-launcher-toolchain-gate.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **同一窗口里 `pnpm --version` 是 12.4.1，`pnpm check:toolchain` 却报「pnpm 可用：10.34.5（…\pwsh.EXE）」，像是检测到了别的机器的版本**（ISSUE #576 第四轮，同一用户同一现场）                                                                                                                                       | **探测身份没打印出来，两句话各自为真却看着矛盾**：① 终端敲的 `pnpm` 由 shell 的 PATHEXT 解析（走 `.cmd` 交 cmd.exe），而 Node 侧 `whichCommand()` 只看「真的起得来」的形态，`.ps1` 经宿主执行 ⇒ 命令名变成 `pwsh.EXE`；② PATH 上并存多个 pnpm（独立安装 / 另一份 corepack 副本 / 另一个检出）时，被选中的那个就是另一个版本 —— 旧文案只给「版本号 + 命令名」，用户无从知道它指的是哪个文件，于是「本机版本为什么是 10.34.5」无解                                                                                                                                                                                                                                                                                                                                        | 已修（§2.1.5）：自检另打印**探测身份** —— `[INFO] 选中的 pnpm：<文件>`（PATH 上真正命中的那个）与经宿主时的 `[INFO] 经宿主执行：<宿主> … → <文件>`；版本漂移提示改为把方向指向「选中的 pnpm」（PATH 顺序问题），不再让人去翻项目文件。判据仍只在 `shell.mjs::commandInvocation()` 一处。回归 2 例见 `tests/dev-launcher-toolchain-gate.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **`pnpm check:toolchain` 报「命令起不来（可执行形态/权限不对） —— EINVAL（未发现可回退形态）」，命令是 `...\.tools\pnpm\<ver>\bin\pnpm.CMD`**（ISSUE #576 第二轮，同一用户同一现场）                                                                                                                                | **选中了批处理，而 Node 起不了批处理**：corepack 装到 `.tools\pnpm\<ver>\bin` 的 pnpm 是 `.CMD` + `.ps1` 并排（旁边并没有可用的无扩展名 shim）。此时两个缺陷叠加：① `executableKind()` 把 `.cmd` / `.bat` 与 `.ps1` **同判为通用 `script`**，`usableCommand()` 又对「非 shebang」直接 `ok: true`（没真起一次）—— 于是 `.CMD` 一路通过候选确认被选中；② 真跑起来是 `EINVAL`（批处理既不是 PE 镜像、也没有 Node 认的 shebang），而 `shebangFallback()` **只服务 shebang**，`.CMD` 走到这里没有回退，提示于是说「未发现可回退形态」—— 而 `pnpm.ps1` 就摆在同一个目录里。表现是探测失败、命令完全不可用                                                                                                                                                                     | 已修（§2.1.1）：① `executableKind()` 把**批处理单列一类 `batch`**（`@echo` / `@setlocal` 起头判形态，不看扩展名），不再与 `.ps1` 混；② `usableCommand()` 对 **Windows 上的 `batch` 直接走回退、不真起**（真起必 `EINVAL`，白搭一次进程创建），`shebangFallback()` 改名 `siblingFallback()` 并为**所有**「Node 起不来」的形态服务；③ 回退同胞名按**「去掉自身扩展名再拼 `.ps1`」**求（`pnpm.CMD` → `pnpm.ps1`，不是 `pnpm.CMD.ps1`）；④ `commandInvocation()` / `usableCommand()` / `probeCommand()` / `preparePnpm()` 统一接受可注入的 `{ env, platform }`，让「模拟另一平台」的被测路径与真实路径同一条。shebang **不按形态一刀切**（机器上真配好文件关联时仍可用），POSIX 不受批处理短路影响。回归 5 例见 `tests/dev-launcher-toolchain-gate.test.ts`（还原修复后 4 例立即失败）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 双击 exe：启动即报「pnpm 工具链不可用 / 无法获取 pnpm 版本」并弹窗                                                                                                                                                                                                                                                  | corepack 管理的 pnpm 在切换版本时本地缓存损坏：`.tools\pnpm\<ver>\bin` 缺失 → `pnpm -v` 报 `Failed to switch pnpm to pnpm@<ver> ... ENOENT`，命令完全不可用（install/dev 全依赖 pnpm）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 已由 `launcher-core/preflight.mjs` 的 `runToolchainGate`（弹壳之前）拦下：探测走 `corepack.mjs` 的 `probePnpm`，判到可修就 `preparePnpm` 重建缓存（`corepack prepare pnpm@<项目版本> --activate`，需联网一次）**并复核**（`shouldRepair` / 复核不过不算修好），修不动才把修复话术给出去；人要自己问同一份判据走 `pnpm check:toolchain`（`scripts/gates/check-pnpm-available.mjs`，与启动器同一个实现）。旧的「弹 MessageBox」形态已随硬规则 12（`.ps1` 只做入口）撤掉，别照那句话去找代码                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 启动后 splash 停在依赖预检报「关键依赖目录 typescript / @typescript/native / next 为空或缺失」                                                                                                                                                                                                                      | pnpm 中断安装/拒装留下「目录在但内容空」的残缺（如 typescript 与 @typescript/native 空目录 → tsc 垫片找不到入口），旧版只查 `.modules.yaml` / `.bin/next` 查不出                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 由**同一份**判据覆盖：`launcher-core/worktree.mjs` 的 `verifyInstall()`（`.modules.yaml` + `.bin/next` + 关键依赖目录非空），人不经过编排器那条路走 `pnpm check:toolchain`（`scripts/gates/check-pnpm-available.mjs`，它明写「不再在本文件里维护一份弱化副本」，与启动器同一个实现）。残缺时编排器自动补装（`launcher-core/downstream.mjs` 的 `syncDependencies`），**复核看的是 `verifyInstall()` 的结果而不是 `pnpm install` 的退出码**（§9.2 第 4 条）；仍残缺就明确报错，报错与 install 的输出尾部都由 `ctx.log` 落进编排日志 `log/current/launcher/dev-launcher.log`（双击那档另有一路 `dev-launcher-stderr.log`；**没有** `pnpm-install-stderr.log` 这个文件，别去找）。旁路入口：`pnpm deps:guard`（`scripts/devtools/deps-install-guard.mjs`，本检出有在跑的应用服务时它先停下来，避免 `.node` 被锁导致的 EPERM 连锁）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm install` 已成功（exit 0）但仍报「node_modules/…为空或缺失」启动失败；同机跑 `sync-lint.ps1`/`run-local.ps1` 却正常                                                                                                                                                                                            | 假阳性：`Get-BrokenKeyDeps` 用 `Get-ChildItem -LiteralPath` 枚举顶层 junction/symlink 判空，pwsh（7.6.5 实测）对这类 reparse point 的枚举可能返回 0 项 → 健康安装被误判残缺，触发 install 后因 `.modules.yaml`/lockfile 已一致而“Already up to date”无法自愈，二次复查仍误报                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 已修：先 `Resolve-Path` 解析到链接目标真实绝对路径，再用 .NET `Directory.EnumerateFileSystemEntries` 对真实目录判非空（见 §2.2 step 5）。同步/自检脚本（sync-lint/run-local）本就只查 `.modules.yaml`+`.bin`+lockfile，故不受影响                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| junction 枚举已修（见上）后仍报「node_modules/ 仍为空或缺失」且 `pnpm install` 显示 “Already up to date”；报错串中目录名后为空                                                                                                                                                                                      | 第二处假阳性：`Get-BrokenKeyDeps` 结尾 `return ,$broken`（unary comma 防外层展开）。当依赖健康、`$broken` 为空数组 `@()` 时，`,@()` 向外输出「一个空数组」单对象，调用方 `@(Get-BrokenKeyDeps)` 收集成 `@(@())`——`.Count` 恒为 1 而非 0 → 健康环境永远被判有坏依赖，install 因依赖本就完好返回 exit 0 无法自愈，二次复查 `foreach ($d in …)` 取出空数组元素（`"$d"` 为空）再误报抛错                                                                                                                                                                                                                                                                                                                                                                                    | 已修：函数改 `return $broken`——空数组不产生输出，`@(...)` 得 0 项；非空正常展开，`foreach`/`.Count` 语义正确（见 §2.2 step 5）。勿再加 unary comma                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **双击 `target\release\{{shell.app.exe}}`：窗口出来了，但主窗一直不显示、启动页永远停在「正在等待本地服务就绪」**（ISSUE #784 之前的现场是内嵌 Edge 错误页）                                                                                                                                                        | 壳自编排的编排器起不来，而主窗又等不到就绪信号。常见成因：`node_modules` 被删/残缺（`can_self_launch` 直接放弃自编排，退回静态 `devUrl`）、PATH 上没有 `node`、`pnpm` 形态不可用（工具链门禁 fail）。**关键差别**：旧行为会把主窗导航到一个必然连不上的地址（用户看到「坏了」），现在主窗停在 `about:blank`，用户看到的是「还在启动」                                                                                                                                                                                                                                                                                                                                                                                                                                   | 先点启动页「查看日志」：壳把编排器的 stdout/stderr 原样转发成 `[orchestrator] …`。日志里会直接写「本检出还不能自编排（缺 scripts/dev-launcher.mjs 或 node_modules）」「壳自编排未能启动（…）」或编排器的工具链门禁结论（`pnpm check:toolchain` 是它的自查入口）。修完依赖重新双击即可                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **双击 `target\release\{{shell.app.exe}}`：什么都没发生，也没有第二个窗口**                                                                                                                                                                                                                                         | 壳的单实例保护在 setup 之前就把本次启动退掉了（同一检出的壳已在跑）——这是**设计内**行为：二次启动只把已有窗口唤到前台，不新开窗口。日志里是 `another instance of this checkout is running, focus requested and exiting`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 找已经开着的那个窗口（任务栏 / 托盘「打开主界面」）。要同时跑两份（比如对比两个分支）就用两份**检出**，不要复制 exe：身份锚点是检出路径，复制出去的 exe 仍认同一个检出（§1.4）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **双击 exe 后任务栏没有图标；从托盘「打开主界面」得到的是白屏**（`log/current/nextjs/` 里能看到 `✓ Ready`，但**没有任何页面请求**）                                                                                                                                                                                 | **启动页（splash）的 WebView2 建窗失败**：现场日志是 `tauri_runtime_wry … failed to create webview: WebView2 error: WindowsError(HRESULT(0x80070057)「参数错误」)`，紧接着 `{{shell.splash}} embedded: true` 与 `splash watchdog: base url not seen in 5s`。窗口对象与内嵌资源都在，但启动页的页面 JS 从不执行 → 没人调 `navigate_to_app` → 隐藏的主窗一直停在 `about:blank`（主窗建窗即 `visible(false)`，从未显示过就没有任务栏图标；托盘唤起显示的就是这个空白页）。**兜底判据当时只看「`{{shell.splash}}` 有没有嵌进二进制」（`has_splash`）**，因此「资源在、WebView 没起来」这一形态没有出口，看门狗也只是 `giving up` 返回                                                                                                                                       | 已修（§1.4）：把「启动页不可用」的判据从「资源是否存在」扩到「**启动页能不能真的跑起来**」——新增唯一兜底 `fallback_without_splash()`，`spawn_splash_watchdog` 拿不到启动页基准 URL 时不再干等，改走与「资源缺失」同一条路（等应用端口就绪 → 导航主窗 → 显示主窗 → 关掉启动页）。判据 `window_startup_tests::unavailable_splash_falls_back_to_navigate_when_ready`；改 `src-tauri/src/**` 后必须重编壳（`cd src-tauri && cargo build --release --features custom-protocol`）。快速重启（上一次实例刚退出几秒内又启动）是 WebView2 建窗失败的高发窗口，遇到时按 §1.5 的唯一入口重来一次                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 双击 exe 完全无窗口、无报错                                                                                                                                                                                                                                                                                         | ① dev-launcher 静默失败（旧版无弹窗）② 日志文件被残留进程锁死                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 已修复：失败出口（启动页面板 + `run/launch-status.json`）+ 日志按次命名。若复现，看 `log/current/launcher/dev-launcher-stderr.log` 与 `log/current/shell/shell.log`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 窗口黑屏，左上角 `asset not found: {{shell.splash}}`                                                                                                                                                                                                                                                                | splash 窗口 URL 用了 macOS/Linux 形式的 `tauri://localhost`，Windows 资源源是 `http(s)://tauri.localhost`；或改了 splash-assets 但没重编壳                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | tauri.conf.json 用相对路径 `{{shell.splash}}`；重编壳                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **启动页的最小化 / 关闭点了没反应**（#412 二次回报；按钮画在右上角、能悬停高亮，就是点下去什么都不发生）                                                                                                                                                                                                            | 按钮「画出来」与「调得动窗口」是两件事：①`decorations: false` 之后窗口唯一的出口就是这两个按钮，而它们此前只挂在**一条** `addEventListener` 上——脚本没跑到绑定、监听被顶掉，点击就没人接；②兜底要靠新壳命令，而改了 `src-tauri/**` / `public/{{shell.splash}}` 不重编壳时跑的是旧壳（新命令不存在），症状同样是「点了没反应」；③`--splash` 那张启动器自绘画面用的是 `ShowWindow(SW_MINIMIZE)`——`WS_EX_TOPMOST` 的无主弹窗**不会被它最小化**（系统去找可最小化的父窗口组，找不到就什么都不做）                                                                                                                                                                                                                                                                           | 已修：启动页的窗口按钮改为「三条互补路径 + 失败可见」（事件监听 / 按钮内联 `onclick` → `window.__splashWinAction` / 应用自建命令 `win_minimize`·`win_close`，三条都失败时消息区写「当前壳缺少窗口命令，请更新」）；新命令按规范三处同步（`build.rs` AppManifest / `capabilities/splash.json`），壳侧直接操作 splash 窗口、不额外授权 `core:window` 命令面；启动器自绘画面的最小化改为「隐藏 + 撤置顶 + 交还前台」并由 40ms 定时器维持，尺寸同步到 744×216（与启动页一致）；另启动器启动前比一次壳文件时间戳，过期时在画面/日志里钉一条「请重编壳」。判据见 `tests/check-file-structure.test.ts`，规范 07 §7.18.7                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **启动页窗口一大块没用的空白**，只有中间一张小卡片有内容；右上角只有一个 ✕、没有最小化（ISSUE #412）                                                                                                                                                                                                                | **窗口尺寸与内容尺寸脱钩**：splash 窗口按「窗口越大、日志一行越能放全」给了 1680×1000 并带原生标题栏，而内容卡片只有 720（收起日志）/1400（展开）宽——2K/4K 屏上于是大半块是空白，观感像「弹了个空窗口」。同时原生标题栏只为三个系统按钮多占一条，且窗口本身没有「跟内容一起长」的能力                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 已改为**窗口即内容 + 无边框**：①`decorations: false`（无原生标题栏），最小化/关闭由启动页右上角自绘（`-webkit-app-region: drag` 铺满标题行、按钮 `no-drag` 排除，否则点击被拖拽吞掉）；②开窗 = 紧凑档 `SPLASH_WINDOW_SIZE`（744×264，`tauri.conf.json` 同值，高度贴着收起日志时的内容——逐行耗时分解铺开后约 247px，#4327），展开日志时页面调应用命令 `set_splash_compact(false)` 由壳调到 `SPLASH_WINDOW_SIZE_EXPANDED`（1424×788）并居中——**两档常量只在壳里一份**，页面不自己拼尺寸；③两档都过 `clamp_to_monitor` 收敛（小屏不越界）；④面板不再写死 320px 高度，改 `flex: 1` 吃掉窗口剩余高度，展开后既不是窄缝、下方也不留空白。新增命令已三处同步（`build.rs` AppManifest / `capabilities/splash.json`），改动 splash-assets 与 tauri.conf.json 后**必须重编壳**：`cd src-tauri; cargo build --release --features custom-protocol`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **双击启动弹红色「启动失败：Next.js dev server 提前退出（exit=0）」，但两个 nextjs 日志都只有一行、完全看不出原因**（stderr 里那句 `$ node scripts/dev.mjs "-p" … "-H" …` 只是 pnpm 回显的启动命令行，不是报错）                                                                                                    | **把设计内的收尾路径报成了失败**：Prebuilt 链路的生命周期是「壳在，dev server 才在」——壳一退出，dev-launcher 就 `taskkill /PID <dev> /T /F` 回收整棵树（见 §3.2），而 `/F` 走的 TerminateProcess 不给进程收尾机会，dev server 于是表现成「exit=0 且几乎无输出」（启动 17s，连 `Ready in xxs` 都没来得及 flush）。触发这条路径的常见成因是**用户关掉启动页 = 放弃本次启动**（壳按约定 `exit(0)`，见 §1 链路图的 splash 分支），也可能是壳被另一次启动顶掉 / 任务管理器结束 / 壳崩溃——三种成因的退出码一样，旧文案只写 exit=0，用户只能照「dev server 编译失败」的方向查，而现场根本不在 dev server 侧                                                                                                                                                                    | 已修：dev-launcher 判定 dev server 退出时带上壳侧证据再定性——壳 stderr 含 `launch abandoned` 标记（`Test-ShellLaunchAbandoned`）+ 壳是否已退出 → `Get-DownstreamExitKind` 给出三种分支：① 用户放弃 → 写 info、按**正常退出码**收尾，不再弹失败框（与 python 启动器的 `cancelled` 语义一致）；② 壳被外部终止 → 提示明确指向 `log/current/shell/shell.log` 与 `log/current/launcher/dev-launcher-stderr.log`，不再让人去查 dev server 编译错；③ 壳仍在 → 保持原有「dev server 自身退出」提示与 stderr/stdout 现场（编译失败 / 端口占用 / pnpm 异常）。回归测试 `tests/dev-launcher-downstream-exit.test.ts` ；**后续（同 ISSUE）**：① 壳侧补「异常退出码」出口——`RunEvent::ExitRequested` 收到非 0 码时写 `exiting with non-zero code <N>`（`log/current/shell/shell.log` 与 launcher 重定向的 stderr 都有），单实例早退（`another instance of this checkout is running`）补一句「本次没有开窗口」；dev-launcher 据此新增第四分支 `shell-self-exited`（壳主动以异常码结束，文案不带结论但点明「若日志里还有 another instance… 说明这次双击只是把已在运行的窗口唤到前台」）；② `comfyui/status.ts` 在进程表判据链**之前**先探配置端口：有人应答即判「在跑」（`source=port`、`didQueryProcTable=true`）并跳过三次 `Win32_Process` 枚举，没人应答才照跑完整条链（端口偏移的实例不受影响），把设置页「打开就等十几秒」里最不该付的那一段去掉。回归测试见 `tests/dev-launcher-downstream-exit.test.ts` 与 `src/lib/comfyui/status.test.ts` |
| **只报「依赖与 lockfile 不一致」，却看不出哪里不一致**（ISSUE #550）                                                                                                                                                                                                                                                | 漂移判定只用 SHA256 比对两份 lockfile，答案只有布尔值：「拉取更新后未重装」成了唯一解释，用户既不知道是新增依赖、版本变更还是配置项变动，也没法判断该不该删 `node_modules` 重来                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 已修：差异定位收口在 `scripts/lockfile/lock-diff.mjs`（解析 + 比对，纯函数可单测），`diff-cli.mjs` 负责输出；`prepare-local-run.ps1`（双击入口）与 `quality-gate.ps1`（依赖预检）都调用它逐项打印差异，见 §2.2 第 6 条。回归测试 `tests/lockfile-diff.test.ts`（含「拿真仓库 lockfile 比对」的真实形态用例）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| dev server「提前退出 exit=1」且无输出                                                                                                                                                                                                                                                                               | cmd 重定向目标文件被残留进程锁定，打开即失败                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 已修复：nextjs 日志按次命名。残留进程见 §3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `pnpm install` 被拒：`minimumReleaseAge` / `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`                                                                                                                                                                                                                                 | pnpm 默认拒绝发布不足 24h 的包                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 已在 pnpm-workspace.yaml 关闭；新包确认可信后可按需放开                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pnpm install` exit 1：`ERR_PNPM_IGNORED_BUILDS`                                                                                                                                                                                                                                                                    | pnpm 默认不批准第三方 postinstall                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 已在 pnpm-workspace.yaml `allowBuilds` 逐条登记（`true` 批准 / `false` 显式拒绝；条数以该文件为准）；新增含构建脚本的依赖需补充                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 任何 pnpm 命令连锁失败：`EPERM rename …\index.node`（**锁着的是运行时驱动那份** `@libsql/win32-x64-msvc/index.node`；旧版这一格举例写 `better-sqlite3`，它早已退成 dev-only 测试基建、只有跑测试的 worker 会锁它 —— 见 §6.1）                                                                                       | dev server 运行中锁着原生模块 + pnpm 隐式依赖检查触发 install                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 已关闭 `verifyDepsBeforeRun`；关 dev server 再装依赖                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `next dev` 报 `Invalid project directory ... \-p`                                                                                                                                                                                                                                                                   | pnpm 11 起不再剥离 `--`，字面量传给了 next                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 已修复：`pnpm dev -p 3100 -H 127.0.0.1`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 所有请求挂死、`tsc` 报 typescript 缺失                                                                                                                                                                                                                                                                              | Next 16.3.2 默认 `useTypeScriptCli: true`，且当时 CLI 入口只认 `bin/tsc`，与 typescript6 别名（bin 只有 `tsc6`）不兼容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 16.4.x 起上游按 bin 元数据解析 CLI 入口并对 `tsc<N>` 兜底，本仓已回到默认 `true` 并实测 dev server 正常（#4905）；若降回 Next 16.3.x 需重新钉 `false`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 提交时钩子报 `Class extends value undefined`                                                                                                                                                                                                                                                                        | npm 11.19 在本机解析 .bin 别名链崩溃                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 钩子已改 `pnpm exec`；勿把钩子改回 npx                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 构建 release 壳在编译收尾报 `error: failed to remove file ...\target\release\{{shell.app.exe}}` / `Caused by: 拒绝访问。 (os error 5)`                                                                                                                                                                              | 上一次启动的桌面壳（{{shell.app.exe}}）还开着：cargo 覆盖产物前会先删除旧 exe，Windows 不允许替换运行中进程的可执行文件。等待整个 Rust 编译（可能十几分钟）走完才失败，报错本身也看不出「壳还在跑」（2026-09-06 定位）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 不要用任务管理器单杀壳（其 Next dev server 子进程会残留占端口，见 §3）：正常关闭桌面窗口即可（壳退出时会自行 `taskkill /T` 回收 sidecar 进程树），无响应时用 `taskkill /IM {{shell.app.exe}} /T /F`。已由 `tools/scripts/Build-Guard.ps1` 把这类占用提到编译**之前**拦截，并在失败时追加提示（见 §7）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 双击 `tools\build\build-all.ps1`，一上来就在前置检查里报「目标文件被占用，无法覆盖：src-tauri\target\release\`{{shell.app.exe}}`」，构建连编译都没开始（ISSUE #412）                                                                                                                                                | **前置守卫把「陈旧壳」也当成了「用户正在用应用」**：用户的实际动作是「启动应用 → 关掉窗口 → 重新构建」，而关窗后壳常常已无人使用（只剩命令行残留 / 取不到 exe 路径），守卫却一律中止构建，要求用户「先去关桌面窗口」——用户照做也关不掉（窗口早就没了），卡成死循环。而且 `Assert-ShellNotRunning` 的 `-AutoCloseShell` 开关**从来没有调用方传过**，双击构建又没人能按任意键确认，等于自动回收这条路谁都没走                                                                                                                                                                                                                                                                                                                                                             | 已修（`tools/scripts/Build-Guard.ps1`）：① 命中占用先分类，**陈旧壳**（exe 路径指不到本仓库的老式残留）直接 `taskkill /PID <pid> /T /F` 回收后**继续构建**；② 双击构建（父进程是 `explorer.exe`）**非交互**，同样自动回收，不留「按任意键」死胡同；③ 判据是进程可执行文件的**真实路径**，别处的同名进程不算。见 §7.1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 构建 release 壳在编译**开局**（依赖全部编完、轮到 `app v0.1.0` 的 build script 时）报 `failed to run custom build command for app v0.1.0` + `resource path binaries\node-x86_64-pc-windows-msvc.exe doesn't exist`（2026-09-13 定位）                                                                               | `tauri.conf.json` 声明 `bundle.externalBin = ["binaries/node"]`，tauri-build 在**每次 cargo build 的编译期**都校验 `src-tauri\binaries\node-<target-triple>.exe` 存在——即便 prebuilt 壳运行时用不到 sidecar 也绕不开。而 `binaries/` 被 `src-tauri/.gitignore` 忽略不入库，`build-tauri-release.ps1` 又刻意不跑 `build-desktop.mjs`（防 8GB static 污染，只增量同步 splash），于是全新克隆 / 清理过 `binaries/` 的机器必然开局即败；此前只有 `build-standalone.ps1`（经 build-desktop.mjs 第 3/4 步）这条路会顺带生成 sidecar                                                                                                                                                                                                                                           | 已修（`tools/scripts/build-tauri-release.ps1` 第 3/4 步）：编译前检测 sidecar 缺失即从当前 Node 运行时复制补齐（与 build-desktop.mjs 同源逻辑，仅缺失时复制；PATH 无 node 时给明确报错并退出）。手动救急：把 `{{shell.node.sidecar}}` 复制为报错所指路径后重跑                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 构建 release 壳在编译**开局**（`app v0.1.0` 的 build script）报 `failed to run custom build command for app v0.1.0` + ``tauri build failed: resource path `static` doesn't exist``（ISSUE #1247 定位）                                                                                                              | **与上一条同一条判据、只是晚一步暴露**：`tauri.conf.json` 还声明了 `bundle.resources = ["static/"]`（ISSUE #1216 为桌包 standalone 载荷加的），tauri-build 同样在每次编译校验它存在；而 `src-tauri/static` 是**构建产物**（`src-tauri/.gitignore` 忽略，只手工入库 `static/scripts/dev-launcher.ps1` 一份源脚本），`build-tauri-release.ps1` 刻意不跑 `build-desktop.mjs` ⇒ 全新克隆 / 清理过 static 的机器上 sidecar 那关过了、这一关必挂。用户看到的形态就是「一键发布构建」跑 34 秒后死在 build script 里                                                                                                                                                                                                                                                            | 已修（`tools/scripts/build-tauri-release.ps1` 第 3/4 步，与 sidecar 补齐相邻）：`static/` 不存在时建一个**空占位目录**过闸，并明确提示「这不是可运行载荷，要桌包请跑 `tools\build\build-standalone.ps1`」；已存在则原样不动（不覆盖真装配的载荷）。**为什么不入库一份 `static/.gitkeep`**：`.gitignore` 里 `/static/*` 是「默认拒绝」的白名单口径（§7.6），`static/` 顶层一旦有入库条目，`pruneStaticToAllowList` 的判据与「顶层全是构建产物」的假设就要重写一遍，而收益只是省一次 `mkdir`。回归测试见 `tests/standalone-runtime.test.ts` 的「只编壳的那条路也补齐 static 占位」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 桌面窗口已经关了，`{{shell.app.exe}}` 进程还在（只能手工 `taskkill /IM {{shell.app.exe}} /T /F`）                                                                                                                                                                                                                   | **壳脱离了它的编排器**（历史成因是「启动器先于壳退出，壳成了无主进程」；那条链已随 ISSUE #784 删除）。现在编排器是壳的**子进程**，「壳退出 → 回收编排器 → 编排器回收它那棵树」是一条没有中断的链，正常关窗不会再留下壳。残留壳的判据是 **exe 真实路径**落在本仓库 `src-tauri/target/{release,debug}`（**不要**按 `CommandLine -like` 判断：编排器用 `spawnInGroup` 起壳，命令行里不含项目根路径），清除即可：`taskkill /IM {{shell.app.exe}} /T /F`。                                                                                                                                                                                                                                                                                                                   | 先按上面一条命令清理；若反复出现，看 `log/current/launcher/dev-launcher-stderr.log`（壳层报错 + `[orchestrator] …`）与 `log/current/shell/shell.log`。清理时别用任务管理器单杀壳：它的 Next dev server 子进程会残留占端口，`/T` 就是连带整棵子树。见 §3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **构建 release 壳时报「产物目录被占用」**（历史形态：`无法清理 start-tauri，可能被其他程序占用（如 start-tauri.exe 仍在运行）`，ISSUE #621）                                                                                                                                                                        | **旧形态里「产物」是一个 onedir 目录**（`start-tauri\`），运行中的启动器把 `_internal\*.dll` 映射在内存里 → 整个目录删不掉；而启动器是独立 exe，**关掉它的启动画面 / 桌面窗口并不会让它自己退出**，旧提示只把根因写成一句猜出来的话、也没查任何进程表                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | **该形态随 Python 启动器一起消失**：现在产物是单个 `target\release\{{shell.app.exe}}`，由 `Assert-ShellNotRunning` 在编译前拦住（陈旧壳自动回收、启动器在跑才中止），不需要「打包前查谁锁着目录」。排查产物目录占用的通用出口仍保留：`Get-ProductDirHolder` + `Write-ProductDirLockHint`（按「哪些进程把这些文件映射进了地址空间」点名占用者 + 给 `taskkill /PID <pid> /T /F`，查不到人才是「杀毒 / 索引 / 权限」分流）。见 §7.1，回归测试见 `tests/check-file-structure.test.ts` 的 Build-Guard 用例组                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 启动时先看到 Edge「无法访问此页面 / ERR_CONNECTION_REFUSED」（localhost 拒绝连接），之后才出现启动进度或直接黑等                                                                                                                                                                                                    | **壳编译时没带 `custom-protocol` feature**（裸 `cargo build --release`）：tauri 的 `cfg(dev)` 由该 feature 决定，不带它 = dev 模式行为——①启动页相对 URL 解析到 `build.devUrl`（http://localhost:3100/{{shell.splash}}），dev server 未就绪时 WebView2 渲染错误页且永不重试（2026-09-02 定位，冷启动必现；官方 `pnpm tauri build` 会自动带该 feature，所以生产包没这问题）②资源根本没内嵌进二进制（启动页由 dev server 提供）。叠加因素：壳二进制过期（改了 src-tauri 后未重编，旧版 splash 的 `window.location.replace` 兜底把错误页顶上来）；WebView2 对导航失败也触发 on_page_load Finished，交换窗口前不校验可达性会把错误页当应用显示                                                                                                                               | 重编壳必须带 feature：`cd src-tauri; cargo build --release --features custom-protocol`。现版壳已四重防护：splash 不再自导航、交换前 TCP 可达性校验、main 加载失败重导航循环、启动页看门狗（URL 被带走 1s 内恢复进度页）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **应用启动后有一段「未连接」状态**：窗口先显示 Edge「无法访问此页面 / **127.0.0.1 拒绝连接**」（或纯白空白），几秒后才变成 workspace；这段时间主窗**看不到关闭按钮**（ISSUE #730）                                                                                                                                  | **「端口可连」与「首帧画出来」之间那段等待没人接管**：启动页探测到应用端口可响应就调 `navigate_to_app`，而 navigate 一发起主窗画面就离开启动页；dev 模式下要等 next dev 首次编译（冷启动十几秒），这段等待里 WebView2 先给空白、连接被拒时给内嵌 Edge 错误页。**已有的 TCP 可达性校验防不住它**——连接被接受而首编译未完成时 `on_page_load(Finished)` 照样触发，交接就把错误页/空白顶出来；而主窗 `decorations: false`（标题行前端接管），页面没画出来时连右上角的关闭按钮都不存在，用户看到的是「窗口没有关闭按钮」。**别把它读成「壳没带 custom-protocol」**（那条起始画面就是错误页、且错误页永不消失）                                                                                                                                                               | 已修：新增**主窗首帧看护** `watch_main_first_paint()`（壳侧每 250ms 探测主窗 URL/DOM，应用文档还没渲染出来就 `eval` 注入加载占位 `MAIN_LOADING_STUB_JS`），启动页（进度 / 日志 / 关闭按钮）在首帧之前保持可见；占位自带重贴定时器（对抗错误页换 DOM），由应用根布局挂载时经 `clearLaunchLoadingStub()` 收尾，交接时壳再清一次。`standalone` 模式不注入（内嵌 server 随壳就绪）。见 §1.4，回归测试见 `tests/check-file-structure.test.ts` 的 ISSUE #730 用例                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **启动完成之后**（启动页早已关闭）本地服务中途死掉，用户刷新（F5）后主窗停在 Edge「无法访问此页面 / ERR_CONNECTION_REFUSED」错误页上，**右上角连关闭按钮都没有**，只能去任务栏杀进程（ISSUE #4696）                                                                                                                 | **关闭按钮长在前端标题行里**：主窗 `decorations: false`，最小化 / 关闭由 `TitleBar` → `window-controls-client` 调 Tauri API 提供；错误页把前端内容整个换掉，按钮就没了。#730 的首帧看护只管**启动期**（启动页还在场的那段），交接完成后的再次加载没有任何出口                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 已修（ISSUE #4696）：`on_main_page_finished` 对**交接后**的再次加载按 TCP 可达性二选一——不可达（眼前即错误页）临时 `set_decorations(true)` 把原生标题栏借给主窗（原生条自带最小化 / 关闭，关窗仍走 `CloseRequested` → `closeKeepTray` 同一出口）；可达（应用恢复）`set_decorations(false)` 交还前端标题行，原生条不常驻。`navigate_to_app` 的 150s 安全网强制交换（主窗可能停在错误页）显示前同样先借。回归测试：`src-tauri/src/lib.rs` `window_startup_tests::error_page_always_leaves_a_visible_close_button`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **release 壳编译失败**：`cargo build --release --features custom-protocol` 报 `error: proc macro panicked` → `failed to parse plugin global API script paths: Error("trailing comma", line: 8, column: 1)`，报错位置指向 `src-tauri/src/lib.rs` 的 `generate_context!()`                                            | **报错位置指向的那一行是无关的**——真正被改坏的是 `tauri-build` 生成在 `src-tauri/target/` 下的 `out/__global-api-script.js`：插件全局 API 脚本清单由 `serde_json::to_string` 写成**紧凑单行** JSON（自身不可能带换行/尾逗号），而它后缀是 `.js`，于是 `pnpm format:write` 或编辑器保存时被 prettier 按 print-width **折成多行并补上尾逗号**，`generate_context!` 再用 serde_json 读就炸。6 个插件 → 6 项 + 首尾两行 = 8 行，「line: 8」正是折行后的最后一项。`ls -l` 看该文件 mtime 与形状（多行 = 被格式化过）即可确认                                                                                                                                                                                                                                                 | 已修：根级 `.oxfmtrc.json` 的 `ignorePatterns` 忽略 `src-tauri/target/`（oxfmt 不给 `--ignore-path` 时**只读 cwd 的** `.gitignore` / `.prettierignore`，同样看不到 `src-tauri/.gitignore` 里的 `/target/`，必须由根级配置兜。prettier 时代那份是根级 `.prettierignore`，它随 #2541 一起被删 ⇒ 忽略面迁到 `.oxfmtrc.json`，而引用它的那条用例当时没同批改、在主干上 ENOENT 崩了两天 —— ISSUE #2603）。已经踩中的检出：`rm -rf src-tauri/target` 重编，或把该 JSON 还原成单行。回归测试见 `tests/check-file-structure.test.ts` 的 ISSUE #730 用例：它现在**两侧同批跑** —— 仓库内那份未格式化的探针必须**不被点名**，同一份内容放在**仓库外**的对照组必须被点名且退 1；少了对照那一侧，「没点名」与「工具根本没跑起来」是同一个读数                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **release 壳编译失败**：`error[E0308]: expected u32, found u64` + `cannot multiply u32 by u64`（指向首帧看护的超时日志 `(PROBE_ATTEMPTS * PROBE_INTERVAL_MS) / 1000`）                                                                                                                                              | **两个常量类型不同档**：`PROBE_INTERVAL_MS: u64` 而 `PROBE_ATTEMPTS: u32`，相乘时 Rust 没有 `Mul<u64> for u32` 实现。同族还有一条：`setup` 闭包要求 `'static`，按值引用局部变量时借用检查报 E0373（`closure may outlive the current function`），闭包需 `move`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 已修（ISSUE #730）：两常量统一为 `u64`；`setup` 闭包改 `move`。**这两条与 lint / tsc / 单测全绿并不矛盾**——它们只在真编 Rust 时暴露，所以另有门禁把「类型同档」钉住（同上回归测试）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 应用启动完成瞬间把窗口弹到最前面，打断用户正在看的别的内容（启动期间切出去干别的了）                                                                                                                                                                                                                                | **窗口交换只做 `show()` + `set_focus()`**：启动耗时期间用户可能已切走，加载完成照样抢前台（ISSUE #359）。判据缺失——「用户刚点的启动」与「用户早就切走了」在旧实现里没被区分                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 已修：启动完成默认只 `show()`（窗口进任务栏）并 `request_user_attention` 请求任务栏闪烁提醒；是否给前台由启动器 `decide_foreground()` 判决并经 `COMFYAPP_FOREGROUND` 注入（见 §1.3），只有「前台本来就是本应用 / 显式冷启动 / 唤起已有实例」才给（双击启动同样不给，见下一行）。改的是 `src-tauri/src/**`、`Cargo.toml`（`tray-icon`）与 capabilities，**必须重编壳**：`cd src-tauri; cargo build --release --features custom-protocol`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **`.env` 里写了 `COMFYAPP_PORT`，双击 `{{shell.app.exe}}` 后启动页永远停在「正在等待本地服务就绪」，但 dev server 其实已经在另一个端口上跑着**（ISSUE #821）                                                                                                                                                        | **壳没读 `.env`**：壳只看 OS 环境变量，于是按检出路径推导出另一个端口（如 3809）并**死等**，而编排器读 `.env` 在 3100 起 dev server —— 两边永远对不上。若 3100 又被另一份检出占着，还会叠一个 `EADDRINUSE`（两份现象混在一起更难归因）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 已修：取值优先级四侧对齐（环境变量 → 检出 `.env` → 路径推导），壳侧收口到唯一出口 `single_instance::resolve_app_port_for_root()`，注入给编排器的 `COMFYAPP_PORT` 与壳自己导航用的端口同源；且**端口来源**（环境变量 / `.env` / 路径推导）落进编排日志与启动报告 —— 两侧对不上时能一眼看出该改哪一处。排查：看 `log/current/launcher/shell-launch.log` 的「拉起编排器…（端口 N，来源：…）」一行与启动报告的「应用端口」行；两侧来源不一致就是口径分家。见 §1.1.1，回归测试 `tests/shell-self-launch.test.ts` 的「端口解析：.env 必须对壳可见」用例组                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **启动/构建卡在「端口被别的进程占用」上，改端口只能绕开、查不到是谁占着**；`.env` 里把 `COMFYAPP_PORT` 写成了用户固定的端口，而该端口上前一次的 dev server 并未干净退出（ISSUE #621）                                                                                                                               | **兜底回收一条都没跑**：会话锚点（`run/launcher-session.json`）在正常收尾时已清掉，而 `pidBelongsToRoot` 按「命令行里有没有出现过检出根路径」判定——`pnpm dev -p N`（缺省端口链路）与 `pnpm exec next dev --turbopack` 两条命令行里都没有检出根路径，于是本检出自己的残留被判成「别的检出 / 别的程序」，按 §1.4 只提示不回收                                                                                                                                                                                                                                                                                                                                                                                                                                             | 已修：端口归属补第 ② 层**应用服务自证**（`portOwnershipVerdict`，`launcher-core/orchestrator.mjs`）——命令行跑的是本仓库的 `scripts/dev.mjs` / `scripts/start.mjs` 或 `next dev` / `next start` CLI 即认定为本检出残留；并由 `usesExplicitPort()` 收窄到**显式端口**（缺省解析链无法与别的检出区分，一律不碰）。见 §3.3，回归测试 `tests/dev-launcher-port-reclaim.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 上面这条修完、重编壳后**启动仍然抢前台**（ISSUE #359 回归）                                                                                                                                                                                                                                                         | **交接瞬间 Windows 自己把前台放行给了主窗**，壳里那条「不抢前台」根本管不到：①启动页窗口是 `WS_EX_TOOLWINDOW`，不产生任务栏按钮；主窗 `show()` 时任务栏按钮首次创建，Windows 按「新窗口 + 用户刚启动」放行前台（实测日志就是 `show_main_window_without_focus` 里 `is_focused()` 一开始就为 true）；②旧实现「无条件调一次 `set_focus()` 再看结果」——窗口已被系统放行，这次调用必然「成功」，反而把「不抢前台」演成了「一定给前台」；③启动期的 `decide_foreground()` 只判一次，用户切去干别的几分钟后「双击入口还在前台」这条早已失真                                                                                                                                                                                                                                     | 已修（两段）：①壳侧只在 `request_focus` / `COMFYAPP_FOREGROUND=1` 时才调 `set_focus()`，不再无条件试探；②新增交接复核进程（`scripts/devtools/win32-window-focus.py`，由 `spawn_foreground_watch()` 在主窗口可见时拉起）：不该给就给前台**还回去**（`SendInput` 无副作用 Alt + `SetForegroundWindow`），该给就拿到手（含键盘焦点）。判决表与结论见 §1.3，回归测试见 `tests/check-file-structure.test.ts`。诊断入口：`log/current/launcher/foreground-watch.log`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **双击启动完成后主窗弹到最前；点回别处遮盖它，马上又被强拉到最前（同一此启动被打断两次）**                                                                                                                                                                                                                          | **启动期判决把「前台是双击入口」放行了**：`decide_foreground()` 曾把「前台是 explorer / 启动器自身」判为允许（理由是「用户刚点过启动」），双击启动因此恒得 `COMFYAPP_FOREGROUND=1`——壳在交换窗口时 `set_focus()` 弹到最前（第一次）；用户点回别处后，交接复核进程按「启动期判决允许 = 用户就在等」执行 `give` 又把前台强拉回来（第二次）。而「双击之后切去干别的」正是常态：等几十秒后正式窗口冒出来时，「双击入口还在前台」这条判据早已失真                                                                                                                                                                                                                                                                                                                            | 已修：①判决表删去「双击入口」分支——双击启动一律 `COMFYAPP_FOREGROUND=0`，窗口进任务栏 + 闪烁提醒；显式给前台只剩 `--foreground` / `--cold-start` / 唤起已有实例；②主窗 builder 加 `focused(false)`：tao 据此把首次 `show()` 走 `SW_SHOWNOACTIVATE`，从源头掐掉「`show()` 自带激活语义被 Windows 当新窗口放行前台」的路径（无激活就无需复核进程去「还」）。改了壳（`src-tauri/src/**`）必须重编壳才对双击 exe 生效（当时另有一层 Python 启动器要单独打包，那条链连同 `build-launcher*.ps1` 已全部移除）；回归测试见 `tests/check-file-structure.test.ts` 的「启动链路『不抢前台』判据」用例组（**该「双击启动一律不抢」已被现行判据反转**：用户没让出前台就给前台，见本表末行与 §1.3）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **双击后启动页被文件资源管理器等窗口压在后面**（用户看得到启动页露出的一个角，但不在最前面）；用户反馈「这不正常，应该显示在前面才对」（ISSUE #576）                                                                                                                                                                | **把「应用窗口」的「不抢前台」策略套在了启动页上**：启动期判决为防打断用户，双击启动一律不给前台，壳侧 `show_main_window_without_focus()` 于是只 `show()` + 任务栏闪烁。这条对**几十秒后才冒出来**的应用窗口是对的（用户可能早已切走），但启动页是用户**刚刚双击下去**的直接反馈——不给前台的结果就是启动页出现在 Explorer 后面                                                                                                                                                                                                                                                                                                                                                                                                                                          | 已修（启动页单独一套判据，与主窗那套**不合并**）：① 判定收在纯函数 `should_front_splash()`（`scripts/devtools/win32-window-focus.py`）——只抢**首次可见**那一下，one-shot，复用已验证可靠的 `focus_window()`（Alt + `AttachThreadInput`）；② 壳侧 `bring_splash_to_front()` 在 `setup_splash_window` 里做一次本地 `set_focus()`（启动页建出来时壳本就是前台进程，无须等其它进程）。改的是 `src-tauri/src/**` 与判据脚本：**必须重编壳**（`cargo build --release --features custom-protocol`）；回归测试见 `tests/check-file-structure.test.ts` 的「启动页首次可见时被带到前台」用例                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **启动失败但「看不出哪有问题」**：启动页弹「启动进程 dev-launcher.mjs 提前退出（exit=1）」，`dev-launcher.log` 里 `dev server 已启动（PID …）` 后**两秒**就是 `dev server 自身退出（exit=0）`，`最近 stdout` 只有一行 `[dev.mjs] COMFYAPP_PORT=…`、stderr 全空（ISSUE #576 第五轮）                                 | **两个缺陷叠加**：① `scripts/dev.mjs` 写死 `spawnSync("pnpm.cmd", …)`，Windows 上批处理只有 cmd.exe 会解释、Node 起它必失败（`EINVAL`），于是 `result.status === null`，旧代码 `process.exit(result.status ?? 0)` 把它读成**成功退出 0** —— dev server 静默消失，Next 一行输出都没有（判据见 §2.1.1，只是「起服务那一层」没复用）；② 收尾函数还按文件名字典序重找「最近一份」nextjs 日志（历史 `_` 命名排在现 `T` 命名之后），弹窗给的路径恒定指向**上一次运行**的文件，用户照过去看自然是别的现场                                                                                                                                                                                                                                                                      | 已修：① 内层 spawn 一律经 `shell.mjs` 的 `pnpmInvocation()`（形态判据唯一出口），并把「命令没起来」（`result.error`）与「跑完非零退出」分开报、打印真实命令；② 本次运行的 `nextOut` / `nextErr` **直接传入**收尾函数（`lastNextLog` 删除），失败弹窗再补一段 **dev server 自己的输出尾部**（取 `log/current/nextjs/nextjs-stderr-*.log` 里 **mtime 最新**的一份）与自查入口 `pnpm check:toolchain`。见 §2.1.6；回归测试见 `tests/dev-launcher-toolchain-gate.test.ts` 与 `tests/dev-launcher-downstream-exit.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Windows 上 `pnpm format:ratchet` / `pnpm check:all` 直接崩：`[format] 无法执行 prettier:spawnSync pnpm.cmd EINVAL`**（ISSUE #638）                                                                                                                                                                                | **门禁脚本自己拼了 pnpm 可执行名**：`scripts/gates/check-format.cjs` 写着 `process.platform === "win32" ? "pnpm.cmd" : "pnpm"`，而那正是 §2.1.1 早已判定「Node 起不来」的批处理形态（只有 cmd.exe 解释批处理，实测 `EINVAL`）。第五轮只修了「起**服务**」那一层（`dev.mjs` / `start.mjs` / `analyze-bundle.mjs`），门禁与工具脚本没进那份清单，于是同一个坑换了地方复发 —— 且同族脚本（`check-reformat-only.cjs`）的失败形态是**静默**的（每个文件都退回「无法判定」，门禁一声不吭地失效）                                                                                                                                                                                                                                                                              | 已修（§2.1.7）：`shell.mjs` 新增 `runPnpmSync()`，与 `pnpmInvocation()` 一起构成「Node 起 pnpm」的唯一出口；`check-format.cjs` / `check-reformat-only.cjs` / `check-app-port-vectors.cjs` / `repair-imports.cjs` / `heal-db.cjs` / `db-push.mjs` / `quality-gate.mjs` / `run-tests.mjs` / `generate-docs.mjs` / `build-desktop.mjs` 全部改走它，失败时打印 `error.code` + **实际命令** + 自查入口；回归护栏改为**按形态全仓扫描**（`tests/dev-launcher-toolchain-gate.test.ts`：出现 `pnpm.cmd` 字面量 / 平台三元 / 裸起 pnpm 即失败），新增脚本自动落在判据内（它当场抓出了漏改的 `repair-imports.cjs` 与 `heal-db.cjs`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **启动页一出现就自己最小化进任务栏**（用户没点任何按钮，只能从任务栏还原回来看进度）                                                                                                                                                                                                                                | **把「探测」写成了「执行」**：splash 页脚本加载即调 `probeWindowCommands()`，用 `invoke('win_minimize')` 探壳兜底命令是否就位——但 IPC 命令没有 dry-run，`invoke` 就是**真的执行**，启动页刚显示就把自己最小化了                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 已修：删除启动期探测（对有副作用的命令无法无损探测）；「壳过期」的判定改由用户真正点最小化/关闭按钮时的三条互补路径承担（窗口 API / 内联 onclick / 壳命令 `win_minimize`·`win_close`，全失败时消息区给可见提示，见 07 §7.18.7）。改的是 `splash-assets/**`（编译期内嵌），**必须重编壳**：`cd src-tauri; cargo build --release --features custom-protocol`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **双击启动后正式窗口一直待在后台 / 任务栏**（用户就守在启动页前面、什么也没做也一样；窗口只在任务栏闪烁）                                                                                                                                                                                                           | **执行段缺「用户有没有让出前台」这条判据**：启动期判决只看「双击入口还在不在前台」——那是一条几十秒后必然失真的判据，于是双击启动恒得「不给前台」；交接时窗口一律只 `show()` + 闪烁提醒，用户「一直等在启动页前面」与「切去干别的了」被当成同一回事                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 已修（§1.3）：执行段（`show_main_window_without_focus()`）在**任何窗口动作之前**采样 `shell_owns_foreground()`（本壳的任一窗口此刻是否 `focused`）——前台还在本壳的窗口上 = 用户没让出前台 = 他还在等，就 `set_focus()` 把前台给他；只有前台已换成别人的窗口才「只显示、不激活 + 任务栏闪烁提醒」。采样必须早于 `show()`：交接时 Windows 会把刚显示的主窗当「新窗口」放行前台，显示之后再问就分不清「用户还在等」与「系统自己给的」。改的是 `src-tauri/src/**`，**必须重编壳**（`cd src-tauri; cargo build --release --features custom-protocol`）；回归测试见 `src-tauri/src/lib.rs` 的 `foreground_is_granted_unless_the_user_yielded_it`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **启动页「查看日志」往上翻看早期编排输出，每 1.5 秒就被拽回最新一行**（读不下去，也选不中要复制的那几行）                                                                                                                                                                                                           | **刷新时没有「用户有没有接管滚动」这个判据**：`renderLog` 无条件 `logPanel.scrollTop = logPanel.scrollHeight`，而面板每 1.5s 轮询一次 `get_launch_log` —— 用户上翻的那一刻起，每次轮询都把他正在读的那几行抽走。启动页是**编译期内嵌的独立页面**，既不在 `src/**` 的 P21 硬闸（「视图里自写滚动贴底」）扫描面里，也没有任何用例跑过它的脚本，所以这条一直没被判据拦下                                                                                                                                                                                                                                                                                                                                                                                                   | 已修（07 §7.18.6）：贴底判据与全库其余日志面板同源——距底 < 32px（`NEAR_BOTTOM_PX`）才算仍跟随，上翻后刷新**一个像素都不动**，并在面板右下角浮出「↓ 回到最新」（硬规则 4 的可见出口；按钮常驻 DOM 只切 `data-visible`，定位上下文在外层 `.log-panel`、滚动容器是内层 `.log-scroll`）。改的是 `public/{{shell.splash}}`（源）与两份副本（编译期内嵌），**必须重编壳**：`cd src-tauri; cargo build --release --features custom-protocol`。回归用例 `tests/splash-log-scroll-follow.test.ts`（在 jsdom 里真跑内联 `<script>`，反向验证：改回无条件贴底即红）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

| 关掉应用、马上重新双击桌面壳，再进工作流库看到「未找到匹配的工作流 / 共 0 个工作流」——像是工作流被清空了（ISSUE #369） | **「还没加载出来」与「真的没有」在界面上长得一样**：`workflow.list` 是服务端较慢的一跳，而服务启动期要经过依赖预检（可能触发一次 `pnpm install`）→ next dev 首屏编译 → Drizzle `push` 同步表结构，这段时间里查询一直没 resolve；列表组件只有「有数据 / 无数据」两种呈现，于是空态文案（「未找到匹配的工作流」）被当成结论显示出来。这与「数据库真的空 / 目录里真的没有工作流」逐字相同，用户无从区分 | 已修：列表三态明确分开——`loading`（正在加载）/ `loadStalled`（超过 8s 未返回 → 可重试 + 引导打开日志面板看原因）/ 真为空（区分「搜索无结果」与「还没有工作流」，给导入或配置本地目录的引导）。判据在 `use-workflow-library.ts` 的 controller，形态在 `workflow-library-config` 与 `WorkflowLibraryList`。**注意**：这类「慢一跳」的界面不能只在快路径上测；新增列表/详情页时默认要有加载态，否则同一症状会在别处再现 |

| **同一次失败，执行日志与应用日志给出的原因不一样**：工作流执行日志写着「任务卡在队列超过 32s（dev server 重启后 in-memory 队列清空，无人 re-claim）— 请重新执行」，而应用日志里同一任务的原因是「未找到生成结果」（ISSUE #378） | **同一个 taskId 有两个独立写入者，且没有共享的终态锁**：reaper（孤儿回收）与正常 executor（complete / fail / 看门狗）各自把终态写进 DB 与日志。reaper 先经 `emitter` 把「卡在队列」推给 SSE 订阅者（执行日志弹窗读到的就是这条），随后 executor 又把 DB / 应用日志覆盖成真实原因（「未找到生成结果」）；`claimSettle` 只管 executor 内部，reaper 完全不参与 | 已修（两层锁）：① reaper 与 executor 共享「终态已认领」集合 `s.settled`（reaper 侧 `claimTerminal()` 语义对齐 `claimSettle()`），谁先认领谁赢，另一方跳过；② 新增「DB 终态一次写入」锁 `s.finalized`（`claimFinalize()`），`finalizeFailure` / `finalizeSuccess` 与两条 reaper 都先抢锁再落库，重复收口只写一行 warn。这样执行日志（SSE）与 DB / 应用日志永远出自同一次收口。回归测试见 `src/lib/comfyui/reaper-decisions.test.ts` |
| **失败原因只有一句「未找到生成结果」，ComfyUI 到底回了什么完全查不到**（ISSUE #216） | **结论有出口、现场没有**：`completeInner` 在 `fetchHistoryEntry` 返回 null 时只写一句收口原因；而原始证据全在内存里即用即弃——comfy-cli 的 stdout 只在面板显示前 20 行（非 JSON）/ 只展示解析后事件，stderr 只显示前 60 行且过滤 Python 警告，`/history` 与 `/queue` 的 JSON 只在当次函数内，WS 帧解析失败静默 return。于是「CLI 没回传 prompt_id」「history 是空对象」「history 有条目但 outputs 空」「有 outputs 但收集不到产物」四种完全不同的成因在日志里长得一模一样 | 已修：新增 ComfyUI 原始回执通道 `src/lib/comfyui/trace.ts`（`trace(channel, taskId, message, meta?)`），原文追加写 `log/current/comfyui/comfyui-trace.log`；接入 `executor-cli`（命令行/每个 stdout chunk 与解析事件/非 JSON 行/stderr chunk/未收到 envelope 退出时的完整 errBuf）、`executor-ws`（全部 WS 帧、非法帧、history 三种终局原文、失败时额外探测 `/queue`）、`executor-finalize`（收口结论带成因、execution_error 完整 `status.messages`、有 outputs 未识别产物的原文）。面板侧同步给出摘要（history status/completed/输出节点明细），收口原因从「未找到生成结果」细化为「promptId=? + /history 无有效条目 + 原文路径」。排查路径见 §4.2，纯函数回归测试见 `src/lib/comfyui/trace.test.ts` |
| **失败原因只在弹窗顶部横幅里，日志行/时间线里找不到**（用户按「错误」筛选时一片空白）（ISSUE #378） | 面板把失败原因只渲染成横幅（`run.errorMessage` / `error`），而 SSE 的 `state`/`error` 帧可能不带对应的 `log` 帧（reaper 收口、DB 轮询补发终态、连接中断等），于是筛选视图与回放时间线里都看不到失败原因 | 已修：收口失败时**同时**补一条 error 日志行——工作流库运行记录走 `failWorkflowRun()`（`src/lib/workflow/workflow-run-store.ts`），画布面板走 `appendFailureLogLine()`（`GlobalStepLogPanel.tsx`），并做「末行同因」去重避免与服务端已有的 `✗ 生成失败` 重复。回归测试见 `src/lib/workflow/workflow-run-store.test.ts` |
| 打开设置失败，页面只剩一句「配置数据未就绪」（没有原因、没有重试、日志面板里也找不到对应失败） | **判据取错**（ISSUE #304）：设置页有两个查询（`setting.get` / `llm.configGet`），降级视图此前只在「两份数据都没拿到」时才触发。当一份成功、一份失败（如 `llm` 相关表缺失 → `no such table: llmConfig`）时，草稿两份都不齐却又不满足该条件，容器一路落到兜底文案。叠加两个观测缺陷：①补记日志的 `query` 字段写死成 `setting.get`，与实际失败的查询对不上；②只记翻译后的可读文案（`signal is aborted without reason` 被译成「请求被中断，请稍候重试」），服务端原文丢失，用户按提示反复等重启永远修不好 | 已修：`hasError = 任一查询失败 且 草稿未就绪`（一份成功一份失败也落错误视图）；日志按实际失败查询记全名称，并把原始报错（tRPC `code` / 服务端 `message` / `cause` / 堆栈首行）写入 `raw` 字段；`errorMessage` 优先取 `shape.message` 的服务端原文，不让传输层包装文案盖掉根因。见 07 §7.12.1 |
| 工作流库/项目列表整页空数据，tRPC 查询 500（console 报 no such table / Could not locate bindings） | **Drizzle 迁移三重遗漏**（2026-09-03 定位）：① better-sqlite3@11 无 Node 24 预编译包、本机无 MSVC → 原生绑定缺失，所有 DB 查询崩（升级到 v12，prebuild 下载即可）② `resolveDbPath` 用 `new URL("file:./db.sqlite")` 解析 → Windows 落到盘符根 `F:\db.sqlite` 空库（真实数据在 `prisma/db.sqlite`）③ schema.ts 表名 camelCase 与 Prisma 建的 PascalCase 表不一致 | ① better-sqlite3 钉在 v12（v13 移除预编译包，本机无编译链不能升）② 路径解析统一走 `path.resolve(process.cwd(), …)`（与 drizzle-kit 同锚点）③ 表名已重命名对齐 schema.ts；**换 Node 版本或重装依赖后先跑一次 `pnpm db:studio` 确认表与数据都在** |
| **ComfyUI 莫名退出**（跑着跑着就没了，日志里只有一句 `code=null`，看不出原因） | 旧实现缺三样：① `exit` 事件的 `signal` 参数被丢弃 —— 「被 SIGKILL 强杀」（外部动作：任务管理器 / Job Object 连带杀树 / OOM 杀手）与「自己 exit 1」在日志里长得一模一样，而两者排查方向完全相反；② **保活模式（双击启动的主路径）完全没有退出事件**（进程是 `Start-Process` 的孙进程 / 已 `unref`），「它什么时候没的」根本不知道，只能等下一次状态轮询发现「不在了」；③ 「用户主动关」与「自己挂了」不区分（`stopRequested` 只喂给启动等待循环，不喂给退出回调） | 已修：判据收在 `src/lib/comfyui/lifecycle-exit.ts` 的 `describeComfyExit`（**信号优先于退出码**、用户主动关最先判、拿不到就说拿不到而不编一个 `code=0`），会话横幅直接写结论、`[exit]` 行带 `pid` / 存活时长 / `code` / `signal` / 模式 + 可行动作；保活模式加**退出监督**（`startComfyExitWatcher` 轮询进程表，进程消失即报「什么时候没的、活了多久」）；再加**跨会话对账**（`log/current/services/comfyui-last-session.json` 有开始没结束 → 下次启动提示「应用或系统在它之前就结束了」—— 覆盖 Job Object 连带杀树 / 强制关机 / 任务管理器结束进程那一档，那些情况下没有任何活着的进程能写日志）。Drizzle Studio 复用同一套原语，一并受益。**但「一并受益」当时只到判据为止，没到主语**（ISSUE #2435）：原语里那句进 pino 的话写死了 `ComfyUI 进程退出：…`，非零码的可行动作也只给了 Python 那一套，于是点一下设置页的「关闭 Drizzle Studio」会在它自己的日志文件里读出一次 ComfyUI 崩溃 + 一句「显存不足」；而 Studio 的关闭路径从不落 `stopRequested`（全仓唯一置位点在 ComfyUI 侧），主动关闭因此恒被读成「异常退出（exit 1）」—— Windows 上 `taskkill` 杀树给出的正是 `code=1 signal=null`，与它自己崩溃逐字同形。现在 `createChildExitHandler` 由宿主给 `subject`（横幅与 pino 那行同一个来源，不再两处各写一次名字），建议按 `mode` 分，`stopDrizzleStudio()` 杀树前置标记、`ensureDrizzleStudioUp()` 起新会话时复位（**只置不复位会把下一次真崩溃读成「用户主动关闭」**，那是抹掉线索而非改掉假红） |
| **启动时提示「上一次 ComfyUI 会话（pid=未知）开始于 …，却没有退出记录」，但没人关过 ComfyUI**（紧接着又按配置路径把它拉起来，用户读成「ComfyUI 莫名退出」） | **单元测试把夹具会话写进了真实 `log/current/services/`**：`src/lib/comfyui/lifecycle.test.ts` 的 mock 说明符写成 `vi.mock("../log-paths", …)`，而真实模块在 `src/lib/log/log-paths.ts` —— 该说明符解析不到任何文件。`vi.mock` 对**解析不到的路径不报错**（工厂被注册在一个无人 import 的路径上），于是 mock 静默失效、真实模块照用：夹具的 `/x/main.py` 会话被写进真实的 `comfyui-runtime.log` 与 `comfyui-last-session.json`，留下一条「有开始、没结束」的记录。跨会话对账（`describeStaleSession`）据此报出那句告警，而那个会话**根本没被拉起过**（它没有任何 `comfyui-keepalive-*.log` 输出文件）。这类缺陷测试自身全绿，只有下一次真机启动才露出来。**与上面「ComfyUI 莫名退出」那条要分开看**：那条是真被关掉（应用先没了），这条是记录被测试污染的假阳性 | 已修：mock 说明符改为真实模块 `~/lib/log/log-paths`，落盘目录改指系统临时目录（`%TEMP%/comfyapp-lifecycle-test`），测试不再触碰仓库 `log/`（AGENTS 硬规则 17）。新增机器判据 `tests/test-mock-targets.test.ts`：剥注释后扫描全仓 `vi.mock` / `vi.doMock`，**可解析的说明符必须命中真实文件**（死 mock 直接红，判据自身也断言「扫描到了东西」以防范围写错） |
| **勾了「保活（应用退出后不关闭）」，一关应用 ComfyUI 就跟着没了**（`log/current/services/comfyui-last-session.json` 里那条会话因此「有开始、没结束」） | **被保活的服务仍在壳的 Job Object 里**：壳给编排器挂了 `KILL_ON_JOB_CLOSE` 的 job，而 job 成员身份在**进程创建时继承**。`Start-Process` 中介只解决了「树级 `taskkill /T` 遍历不到」，job 这一层没解决 —— 壳退出一关 job，整棵树（含 ComfyUI）当场终止。逃出去要两半配合：父 job 允许（`JOB_OBJECT_LIMIT_BREAKAWAY_OK`）+ 创建时请求（`CREATE_BREAKAWAY_FROM_JOB`），而后者 `child_process.spawn` 与 `Start-Process` 都传不了 | 已修（见 §3.4）：壳侧加 `BREAKAWAY_OK`，并新增壳的 CLI 形态 `{{shell.app.exe}} --spawn-detached …` 当脱离 job 的中介（`src-tauri/src/detached_spawn.rs`）；`process-launch.ts` 的 Windows keepAlive 分支优先走它（壳经 `COMFYAPP_SHELL_EXE` 发布自身路径），拿不到时退回 `Start-Process`。**需重编壳**（`cargo build --release --features custom-protocol`） |
| **执行工作流报「工作流校验未通过（comfy-cli 对照服务端校验）」，错误里带 `class_type 'Bookmark (rgthree)' not found in object_info`**（同一条 envelope 的 warnings 里还有一批 `node_not_reachable_from_output`） | **工作流里带了 rgthree 的纯 UI 虚拟节点**（`Bookmark` / `Label` / `Reroute` / `Fast Groups` 三件套）：它们只有前端实现、object_info 里没有。comfy-cli 的 UI→API 转换会保留它们并向 `/prompt` 校验，于是**整单失败**——而服务端本来会按「不可达」把它们剪掉（warnings 里就是这句话）。原先的剔除名单只列了 Fast Groups 三件套，**且只扫顶层 `nodes`**：子图（`definitions.subgraphs`）里的批注节点（现场 `1512:1675` / `1512:1728`）因此漏网 | 已修：名单补 `Bookmark` / `Label` / `Reroute`；剔除逻辑抽到 `src/lib/comfyui/raw-ui-only-nodes.ts` 并**同时扫 `definitions.subgraphs[*]`**（对象 / 数组两种定义形态、六元组 / 对象两种 links 形态），原对象就地改、返回删掉的条数。单测 `raw-ui-only-nodes.test.ts` 钉住名单与两种形态。**范围**：本条只解决「服务端不认识的 UI 节点」；同一份 envelope 里的 `shape_mismatch`（`shift: expected FLOAT, got bool` / `steps_total: expected INT, got str 'euler'` / `clip_name: 5 not in …`）是 comfy-cli 1.20.0 自身 UI→API 的控件值错位，不在本条范围 |
| `pnpm build` 报 **`Dynamic filesystem access causes tracing of the whole project`**（若干条，围绕 `db.ts` / `lifecycle.ts` / `api/dev/build-id` / `api/update-check` 等动态路径访问点） | **动态路径访问让 Turbopack 放弃静态追踪、退化为「整个项目全量追踪」**：`fs.*` / `path.resolve` / `path.join` 的参数只要依赖 `process.cwd()`、`process.env`、目录项或 HTTP 入参，它就无法把路径静态收敛到某个子目录，于是把**整个项目**（含 `public/`）都算作 server code 的依赖。判据是**高亮行正好落在那条「算出路径」的表达式上**（`path.join(...)` / `path.resolve(...)` 那一行），而不是消费它的 `fs.statSync`。后果是 `.next/standalone` 被撑大（本仓库实测修复前 62MB、`standalone/src` 里 143 个 `*.test.ts` 与 89 份 `changelog.d/*.md` 都在里面；补上 exclude 后产物干净、测试文件归零） | **已纠正口径（实测）**：`/*turbopackIgnore: true*/` 对 `fs.*` **一概无效**——它只作用于动态 `import()` / `require()`（Next 文档里这类注解的语义是 "skip bundling"）。仓库里那些存量注解（`envfile.ts` / `debug/source/route.ts` / `local-workflows.ts` / `db.ts`）**从未真正生效**，告警一直在；把它们换位置、做常量、写进 `path.join` 参数里都试过，5 条告警一条不少。**真正的防线是 `next.config.js` 的 `outputFileTracingExcludes`**（体积护栏 1.5GB 也靠它）：它按**最终产物路径**排除，不依赖 Turbopack 的静态分析。**不要**用 `turbopack.ignoreIssue` 去「消警」：实测它只关消息、不改行为（配了它，把哨兵目录从 `outputFileTracingExcludes` 里摘掉后，哨兵**照样**回到 `standalone`）——那是把唯一的可见信号关掉而产物照旧被放大（反模式 E9）。详见 §7.2 |
| **`pnpm build` 在 master / CI / 干净检出上必失败**（`next build` 挂在 `Collecting page data` 阶段，报错 import trace 指向 `/api/logs/history` 一类与库无关的路由） | **模块级副作用在「表还没建好」时读库**：ComfyUI 孤儿任务回收（`src/lib/comfyui/reaper.ts`）是模块级副作用（当时由 `enqueue.ts` 用裸 `import "./reaper"` 把它挂上启动路径；P3 §5 ADR §14 D3 起该模块加载零副作用、改由宿主显式启动，本条事故记录照旧成立），build 期 worker 加载模块图时同样会执行它；而干净检出只跑 `pnpm install`、没跑 `pnpm db:push`，于是 `no such table: task` / `no such table: user` 以未捕获异常浮出 worker，被 Next 聚合进 collect-page-data 阶段错误——报错行号落在无关路由上，把人引向错误方向 | 已修：新增 `src/lib/db-schema-ready.ts`（只读探 `sqlite_master` 的哨兵表，三态 ready / missing / unknown，同进程只探一次；对外导出判据函数 `isSchemaReady()`），reaper 每轮 sweep 先判就绪、未就绪整轮跳过（回收幂等且每 30s 重跑，只推迟一轮）；**不吞真故障**——「表存在但查询失败」仍照原路径暴露。该模块必须保持纯 ASCII，见下一条 |
| **CI 的 `Test` 步骤在 master 上一直红**（`pnpm test` 报 `MissingEnvFileError: 缺少 .env 环境配置文件`；本机有 `.env` 的人跑同一个用例是绿的） | **用例的 `process.cwd` 替身泄漏到了别的 `describe`，把 `src/env.js` 的 `.env` 探测带偏**（ISSUE #489）：`src/lib/db-schema-ready.test.ts` 的文件级 `beforeEach` 对文件内**所有** `describe` 都生效，而末尾「reaper 模块级副作用」那组要 `import` 真实的 `~/server/db` → `~/env`，`env.js` 拿 `<cwd>/../.env` 探测配置文件；cwd 被留在临时目录时探测必然落空。**注意只设 `BETTER_AUTH_GITHUB_CLIENT_ID` 两个变量是不够的**（实测仍然红）——校验有两层：`.env` 文件存在性 + 必填项，两层都要满足。CI 的 `Test` 是裸 `pnpm run test`（不注入 `SKIP_ENV_VALIDATION`），所以每次必挂；而 `test:coverage` 走另一条链路能过，于是呈现成「Coverage 绿、Test 红」这种最容易被忽略的形态 | 已修：cwd 替身改为**按 `describe` 建立、退出即还原**（`useTempCwd()` + 各自 `afterEach`），不再放进文件级钩子；该组自己 `vi.stubEnv` 补齐 `SKIP_ENV_VALIDATION` 与两处占位密钥，**不去读开发者本机的 `.env`**——用例的可通过性只能取决于用例自己造的东西 |
| **`pnpm build` 在 CI 上必挂**，`Collecting page data` 阶段报 `TypeError: Cannot read properties of undefined (reading 'startsWith')`（行号落在 `src/server/db.ts::resolveDbPath`，但触发路由是 `/api/debug/source`、`/api/logs/history` 一类无关路由） | **`SKIP_ENV_VALIDATION=1` 放行了校验，却没给 `DATABASE_URL` 兜底**（ISSUE #489）：CI 的 Build 步骤只设 `SKIP_ENV_VALIDATION`、不注入 `DATABASE_URL`，于是 `env.DATABASE_URL` 是 `undefined`，`db.ts` 里直接 `url.startsWith("file:")` 抛错；`db.ts` 被每条路由的模块图拉到，异常浮出 worker 后聚合进 collect-page-data 阶段。与上一行「模块级副作用读库」**同族但不同档**：那条是「表还没建」，这条是「连库路径都没有」 | 已修：`resolveDbPath` 先兜 `url || "./db.sqlite"`（`src/server/workshop/db.ts` 一直是这么写的，`src/server/db.ts` 漏了），缺值时退到与 drizzle-kit 同一锚点的默认库文件，「表可能还没建」交给运行期的可读出口（`/api/health` 的 503 + `db: empty`）而不是构建期崩溃。**`src/server/db.ts` 顺带转为纯 ASCII**（它在构建期模块图上且实测会被 code frame 渲染，见下一行的 panic 风险） |
| **干净检出上第一次 `pnpm build` 必失败**（`Collecting page data` 阶段报 `Failed to collect page data for /api/trpc/[trpc]` 或 `/api/comfy/queue`，`cause` 是 `SQLITE_BUSY: database is locked`，行号落在 `src/server/db.ts` 的开机 PRAGMA 循环上；**同一条命令再跑一次就好**，CI 于是呈现成「每次都是第一次」） | **多个 build worker 抢同一份新库的 WAL 切换**（ISSUE #1282）：「Collecting page data using N workers」会起 N 个**独立进程**，每个都 import `src/server/db.ts`、于是每个都跑一遍 `PRAGMA journal_mode = WAL`。在一份**还没切到 WAL** 的库上，这条 PRAGMA 要**独占锁**，而那一刻别人不是「正在写」、只是「正在开」——同进程内的多条连接会被驱动自己串行化（实测 7 条连接跑同一循环全绿），只有独立进程才复现：**实测几个进程同时打一份刚建的空库会抛 `SQLITE_BUSY`**（#1282 那一轮记的是 3/8；后来为 ISSUE #1337 连跑 5 轮，每轮抛 0 / 1 / 2 / 3 / 4 次 —— **这个窗口是亚毫秒级的概率事件，单轮「一次都没抛」不指示任何回归**，所以判据不能拿单轮当判决，见下面那句）。异常从模块顶层 await 浮出 worker，被 Next 聚合进 collect-page-data 阶段错误，报错行还指向无关路由。与上面两条「读库」事故**同族但不同档**：那两条是「表还没建 / 连库路径都没有」，这条是**库刚建出来、没人建表也会中**——只跑 `pnpm install` 的干净检出（CI）100% 命中 | 已修：PRAGMA 的应用收成 **`src/lib/sqlite-pragmas.ts::applySqlitePragmas()`** 一个出口（三处站点：Next 主库 / 工坊库 / 执行宿主），**撞锁按 `SQLITE_PRAGMA_BOOT`（5 次、指数退避基数 25ms、封顶 200ms）有界重试**；只认锁族错误（复用 `isSqliteBusyError`），「切 WAL 切不掉」这类真故障仍如实抛出（不吞）。修复前会中、修复后同一形状全绿，两半各归其位（`tests/sqlite-pragma-sites.test.ts`，形状在 ISSUE #1337 重定过）：**因果交给单元层**（注入 `SQLITE_BUSY`，确定性地量「裸循环第一次就抛 / 出口重试到成功 / 非锁族一次都不重试 / 穷尽照样抛 / 只给 message 不给 code 也认锁族」），**现场保真留在进程层**（真起 N 个独立进程互撞，但改成多轮、见一次抛就停，并把「到位数不足」本身判红 —— 上一版单轮判决 + 「没齐也发令」会在什么都没坏的时候红，而红不可归因的判据久了就没人看，见 ISSUE #1179）。**跨进程是这条现场的前提**：同进程量不出这一档；另外「拿 `BEGIN EXCLUSIVE` 造确定性撞锁」这条路**实测不成立**（持锁方在场时攻方那条 PRAGMA 直接返回 `wal`，不抛也不静默 no-op），别再往那个方向试 |
| **`pnpm db:push` 在无 TTY 环境「成功」了，但应用起来只有真实业务页面 500**（`/`、`/api/health`、`/settings` 都 200，`/api/logs/list` 报 `SqliteError: no such table: user`） | **交互提示被静默吞掉**（ISSUE #489）：`drizzle-kit push` 需要交互确认时报 `Interactive prompts require a TTY terminal` 后 **exit 0**，并把 `db.sqlite` 留成 **0 字节**。管道输入、脚本、CI、远程会话、容器都是这个条件；文档 §9.1 的第一步就把它写成了 `pnpm db:push`。「只探首页会误判成 Linux 完全通了」是它最难查的地方——`SELECT 1` 在空库上也成功，所以 `/api/health` 照样回 `db: up` | 已修（§9.1「建库」）：`pnpm db:push` 改走 `scripts/db/db-push.mjs`——以 `--force` 运行（无交互、幂等），**复核库里到底有没有表**（不看退出码：无 TTY 上正是「报错但 exit 0」），复核失败即非零退出 + 可行动提示。另加两道出口：`dev.mjs` / `start.mjs` 启动即探哨兵表并警告（只警告不退出），`GET /api/health` 一并探 schema 就绪度（空库 → 503 + `db: "empty"`） |
| **绝对 `DATABASE_URL` 下 `pnpm db:push` / `pnpm db:migrate`「跑成功了」，库里却一张表都没有**（临时库、standalone 运行期装配的地址、任何写绝对路径的 `.env` 都命中；测试侧的表现是 `tests/db-migrate-equivalence.test.ts` 恒红，而 `db-migrate-noninteractive` 那两条「建不出库」的用例一直是**为了错误的原因绿**） | **地址被自家配置剥坏**：`drizzle.config.ts` 原先无条件 `.replace(/^file:/, "")`，注释写着「drizzle-kit 需要纯路径」。实测 drizzle-kit@0.31.11 的 sqlite 驱动就是 `@libsql/client`（`connectToSQLite` 调 `createClient`），而 libsql 把裸字符串也按 URL 解析 —— 绝对 Windows 路径 `C:\…\db.sqlite` 被读成 scheme 等于 "C:"，当场抛 `URL_SCHEME_NOT_SUPPORTED`，**并且它报错后仍然 exit 0**（上面那条 §489 的「退出码不是事实来源」在这一档第二次兑现）。日常 `.env` 是 `file:./db.sqlite`，剥完是 `./db.sqlite`、里面没有冒号，所以这个 bug 在相对路径上从不暴露；被暴露的是运行期那一份绝对地址（`scripts/launcher-core/standalone-runtime-env.mjs` 给 `DATABASE_URL` 拼的就是绝对路径，因为 standalone 的 `server.js` 启动即 chdir） | 已修：`drizzle.config.ts` **不再剥 `file:`**，改成「没有 scheme 才补 `file:`」，而 scheme 判定要求至少两个字符再加冒号（单字母盘符不许被认成 scheme，否则原样放过又回到被拒那一形）；空串兜底与 `src/server/db.ts::resolveDbPath` 逐字同形（用「或」运算而不是空值合并，并在剥完前缀为空时兜回默认库文件），`scripts/db/db-schema-state.mjs` 的 `resolveSqlitePath` 一并跟上，两侧锚点同源由用例核对。两个入口的失败话术现在把 drizzle 自己的 stdout 与 stderr 一起打出来（原先只转发 stdout，那句「输出见上」指的是上面**没有**的另一半）。执行者：`tests/db-migrate-noninteractive.test.ts` 的「库地址形态」那一组（五种 `DATABASE_URL` 形态的地址与锚点、绝对临时库真的落表、失败话术里必须带真输出），以及转绿的 `tests/db-migrate-equivalence.test.ts` |
| **双击 `{{shell.app.exe}}` 后卡满三分钟、应用自己消失**（splash 只写「服务未在超时内就绪，见 log/current/nextjs/」，而那两份 `nextjs-stdout|stderr-*.log` 看起来是空的；`log/current/services/app-runtime.log` 里每秒一条 `health_check_schema_not_ready`） | **「库在、一张表都没有」这一档过去没有任何自动出口，而就绪判据只认 2xx**（2026-09-22 定位）：`ensureSchemaCurrent` 在「库文件缺失 / 哨兵表不在」时**提前 `return missing`**（自动同步只覆盖「指纹不一致」），于是 `/api/health` 恒返回 503（`db: "empty"` + `hint: 跑 pnpm db:push`），而 `classifyProbe` 把 503 归进「普通未就绪」→ 空等满 `READY_TIMEOUT_MS` 后回收整棵树。§9.1 那条给用户的提示写在**页面状态栏**上，页面却要等就绪判定通过才打开——提示与用户之间隔着一个「先就绪」的前置条件，绕回原点。取证侧另有一个坑：超时分支只读 `readTail(nextErr, 20)`，而 Next 的横幅与请求日志走 **stdout**（同一现场 `nextjs-stdout-*.log` 事后是 31KB / 485 行 / 157 条 503），且重定向文件在进程仍在写时可能读到 0 字节——「最近输出」于是永远为空 | 已修（§9.1）：① `ensureSchemaCurrent` 不再对「没表」提前返回，空库 / 缺库文件与「指纹不一致」走同一条「dry-run → 白名单 → 自动应用」（首次建表只有 `CREATE TABLE` / `CREATE INDEX`，全在安全白名单里；建不起来才如实报 `missing`）；② `classifyProbe` 新增 `schema-not-ready` 档（503 + `db ∈ {empty, unknown}`），启动器连中 8 次即**在超时之前**写下「后台正在建表 / 必要时跑 `pnpm db:push`」并把状态推到启动页；③ 超时出口改走 `readDiagnosticsTail`（stderr → stdout → 应用服务转录 `nextjs-panel-*.log`，用 `startedAt` 排除上一次运行），并把「最后一次探测是哪一档」写进日志与状态。回归见 `tests/db-schema-current.test.ts` 与 `tests/cross-platform-launcher.test.ts` |
| **启动页刚出现就自己挪一下位置（约 1 秒后位移十几个像素），紧接着整屏闪一下**（之后一切正常，「黑框内开始出现文字」） | 两个互不相干的成因叠在同一秒里：① `setup_splash_window` 在声明式窗口已按 `tauri.conf.json` 建好并居中之后，又无条件 `set_size` + `center()` 一次 —— 而配置那条按**客户区**居中、`center()` 按**外框**居中，边框宽度就是位移量（实测 2560x1600/150%：(722,602) → (711,595)）；② 窗口状态插件在「窗口就绪」时还原 `main` 的几何，`maximized: true` 的分支是 `window.maximize()`，而 Windows 上它**自带显示语义**：一个还该隐藏的主窗被显示出来（实测 t=+2.7s 铺满屏幕、95ms 后被建窗流程重新隐藏）。取证方式：`GetWindowRect` + `IsWindowVisible` 每 20ms 采一次，把「挪一下 / 闪一下」变成一条窗口时间线 —— 这类「瞬间的观感」不落到数字上就只能靠猜 | 已修（§1.3「窗口几何」）：① 只在显示器上限真的把尺寸收窄了时才动启动页窗口；② `main` 改用 `skip_initial_state("main")`，几何改到**首次显示那一刻**套用。回归判据 `window_startup_tests`（源码形态：位移不许无条件发生、几何不许在窗口还该隐藏时套用、「提前套用再 hide 回去」这条实测更差（可见 379ms）的绕法被显式禁止） |
| **新建工作流报 `NOT NULL constraint failed: workflowTemplate.graph`**（或任何「库里留着一个 schema 里早就没有的列」的报错），而 `pnpm db:push` 与启动自检都说「已就绪」 | **库结构与 schema 漂移**：schema 里早已删掉的列（实测 `workflowTemplate.graph` / `apiSource`、`workshopDraft.checkpoint`）仍留在表上，`INSERT` 不提供它就撞 `NOT NULL`。当时两条复核都只看「有没有表」（`pnpm db:push` 数用户表数、启动探针找哨兵表 `task`），**一条都不涉及列**，于是整档消失 | 已修（§9.1）：`db:push` 复核结构（「再跑一次必须说 `No changes detected`」）并登记 schema 指纹；启动链路改走 `ensureSchemaCurrent` —— 指纹 + dry-run 白名单，一致则毫秒通过、只有安全变更则自动同步、含丢数据语句则交人工。存量库跑一次 `pnpm db:push` 即可自愈（**不会**丢数据：删列会打印语句，`--force` 才执行） |
| **给构建期模块图上的文件加中文注释后，`next build` 报的不是业务错，而是整个构建被一个 Rust panic 带走**：`thread 'tokio-rt-worker' panicked at crates/next-code-frame/src/highlight.rs:1021:45: end byte index N is not a char boundary` + `Build error occurred [Error: Panic in async function]` | **Next 的 code frame 高亮按字节偏移切串，落在多字节字符中间就 panic**（Next 16.3.2 实测）：`next-code-frame` 渲染错误现场时按**字节**取「该行的第 a..b 字节」，而一个中文字符占 3 字节；只要某个高亮区间的 `end` 落在中文字符内部，Rust 侧切片直接 panic 把 build 打死。触发条件是**组合**而非内容：某模块既在构建期被加载、又成为错误现场被渲染成 code frame，且其注释/字符串含多字节字符、偏移恰好落在字符中间——同一文件删掉中文能过、换成不同长度的中文又能复现，属偏移敏感的脆弱路径 | 规避（本仓库口径）：**会被 `next-code-frame` 渲染到的模块一律保持纯 ASCII 源码**。实践上指「new / 改动了构建期模块图上的模块」（被 `next build` worker 加载、且可能成为报错现场的那个）：注释与字符串写英文；其余文档与业务模块不受影响，中文注释照常。**排查手法**：build 报上面这段 panic 时不要去找业务 bug，先把最近新增/改动、且位于构建期模块图上的文件临时改 ASCII 再跑一次，能过即命中本条；用 `node -e 'const s=require("fs").readFileSync("f.ts","utf8");console.log([...s].filter(c=>c.charCodeAt(0)>127).length)'` 数非 ASCII 字符定位 |
| drizzle-kit push 非交互环境报 "Interactive prompts require a TTY"，或重建表时 "index xxx already exists" | push 遇到表重命名/重建差异需要交互确认；其重建路径在多次部分执行后有索引名冲突的已知缺陷 | 启动器用 `push --force`（非致命，失败仅 WARN）；手动收敛时按「清理 `__new_*` 残留表与同名索引 → 重试 push」循环；索引可安全 DROP 后由 push/schema 重建 |
| **应用服务（dev server）没起来 / 起来了但页面拿不到数据，日志面板同时是空的**——用户无从判断是「真的没日志」还是「观测链路断了」（ISSUE #360） | **失败落在面板的轮询通道之外**：面板只读 launcher / dev / app-runtime 三路，而 Next dev server 的首屏编译错误、`FATAL: An unexpected Turbopack error`、未捕获的服务端异常、pino 的 ERROR 行都落在 `log/current/nextjs/nextjs-stdout|stderr-*.log`（不在三路里）；面板拉不到日志时的 `catch` 又是静默的（「静默忽略」在启动阶段成立、运行阶段就是藏问题）；服务端重启前后也没有任何标识能把两个进程的输出分开 | 已修（规范 07 §7.18）：① 进程启动时把 stdout/stderr **额外**转录到 `log/current/nextjs/nextjs-panel-<boot>.log`，面板新增第 4 路来源「应用服务」（`capture-streams.server.ts` + `source=app`）；② pino 的 ERROR 镜像进 app-runtime（面板可见），INFO 不镜像；③ 面板拉不到日志时给一条**只说一次**的 warn（应用服务不可达 + 常见原因），恢复时补一条 info；④ 每个响应带 `bootId`，进程变化即清空时间线并重读（避免重启前后混成一条线），页脚常驻「服务 <标识>」徽标 |
| **应用服务莫名断开，前端只会说一句「应用服务已断开」、说不出原因**（ISSUE #1692；用户原话「前端需要能知道原因」） | **探活通道随被探的进程一起没了**：状态栏那一格打的是 `GET /api/dev/server-id`——由应用服务**自己**应答，它一旦不在这条通道必然不通，于是「为什么没了」在事后**根本问不到**；而原因其实一直是可知的（启动编排的 `concludeDownstreamExit` 早就判出了 `downstreamExitKind` 与 dev 的 `exitCode` / `signalCode`），只是只在启动失败弹窗里讲一次、没落盘 | 已修：原因交给**死的那一刻还活着的旁证人**写下，落 `run/app-service-exit.json`（`scripts/app-service-exit.mjs` 的 `writeAppServiceExit`，**排在回收整棵进程树之前**——顺序是语义的一部分）。读取只能发生在**服务恢复应答之后**，所以这份记录**刻意不在启动时清掉**（清了恰好把恢复后要读的东西清没）；陈旧记录不会误报——它带着结束那一次的 `runId`，与当前进程的 `runId`（`COMFYAPP_RUN_ID` 透传）一比即知（`~/lib/shell/app-service-exit` 的 `isPreviousRunExit`）。端点 `GET /api/dev/last-exit` 回「记了什么 + 当前 runId」，读不到 / 坏 JSON 一律 `{ record: null }` 而不是 404（「没有原因可讲」是正常状态）。界面按 §10.3.1 的两问说话：状态栏第 2 区把**一句原因**摆成可见文字，完整三句（为什么 / 这一次具体是什么结束的 / 现在该做什么）在该格 `title` 里；「刚重启」档把「后果」与「为什么」接成一句。退出事实**信号优先于退出码**、两者都拿不到就说拿不到（不编「退出码 0」，「用户放弃启动」也不许被说成故障）。**旁证人有两处**：启动编排（dev / prebuilt 链路，`scripts/app-service-exit.mjs` 的 `writeAppServiceExit`）与**桌面壳**（standalone sidecar 档——壳活着、内嵌服务没了，正是「窗口还在、页面全连不上」，写入方 `shell_launch::write_sidecar_exit_record`，落在 `CommandEvent::Terminated` 那一支里，字段名 / 成因取值与 Node 侧逐字同源）。回归见 `src/lib/shell/app-service-exit.test.ts`、`tests/app-service-exit-contract.test.ts`（跨侧同源两侧都核：启动编排那条链 + Rust 壳的文件名 / 字段 / 成因取值，含「启动编排里不许出现 clear」）、`tests/app-service-exit-writer.test.ts`、`src/app/api/dev/last-exit/route.test.ts`、`src/components/studio/hooks/use-dev-server-liveness.test.ts`；Rust 侧另有 `shell_launch` 的 5 条单测（`cargo test`，由提交门禁的 `shell-gate` 在改了壳输入时执行） |
| **应用服务「断开约 20 秒后自行恢复」，无结束记录（run/app-service-exit.json 不在），服务端日志一个字不留，恢复消息只能说「多半是短暂无响应」**（ISSUE #3369；免安装包现场，跑约一小时后反复出现） | **进程没死（bootId 不变）、无异常、无慢查询——服务端对「事件循环停走了多久」没有任何观测，而任何一段同步重活的共同签名恰恰只有这一个。被坐实的一个：面板「打包诊断」把整棵日志树复制进暂存目录、再逐文件 readFileSync + deflateRawSync + 同步写盘（无大小上限），全部发生在 Next 服务进程的事件循环里——跑一小时后日志几十 MB 起，点一次按钮就是十几秒冻结，探活全部超时 | 已修（两件同批）：① 打包链路异步化——zipDirectory / zipSources 走 promises IO + zlib 线程池压缩 + zlib.crc32（C 实现），exportDiagnostics 多源直打、不再先复制整棵暂存（解压布局不变）；② 事件循环阻塞观测 src/lib/log/event-loop-watch.server.ts（心跳漂移 ≥3s 记一条 + pino warn，instrumentation 唯一启动点），GET /api/dev/loop-blocks 读回，「应用服务已恢复」消息把「多半是抖动」换成事实读数（时长为下界、写「约」）。回归 tests/event-loop-watch.test.ts、src/app/api/dev/loop-blocks/route.test.ts、src/lib/shell/app-service-loop-blocks.test.ts、app-service-message.test.ts（loopBlock 分支）、tests/log-run-layout.test.ts（zip 异步化适配）。**复审（ISSUE #4140 连带）**：观测状态原是模块级变量，dev 下运行期源码写入（如侧栏偏好落盘）触发 Turbopack 重新实例化本模块，而 `instrumentation.register()` 每进程只跑一次——旧实例的 `timer`/`blocks` 变孤儿，`/api/dev/loop-blocks` 从此永远 `running:false, blocks:[]`，恢复消息读不到阻塞事实（本条在 dev 里静默失效）。已修：状态改挂 `globalThis` 单例，新旧实例共享同一份心跳与记录；回归见 `tests/event-loop-watch.test.ts`「状态跨模块实例存活」一组 |
| **设置页「经常出现」打开即整页「加载设置失败」**（用户以为应用服务没启动） | **把「一次读失败」当成了「界面不可用」**（ISSUE #360）：`setting.get`（SQLite）与 `llm.configGet`（还要先跑 remote storage 迁移）是服务端最脆弱的两跳，应用服务刚重启 / 编译中 / 数据库迁移的那几秒里失败是常态；而设置页只有 加载中 / 失败（整页错误视图）/ 就绪 三态，失败即把整个界面换掉 | 已修：新增「最后一次成功配置」兜底（渲染期 derived state，首值取 sessionStorage 快照），失败且草稿为空时用它播种，界面照常渲染；失败原因走**非阻塞**提示条 `serveState`（含「重新读取」）；`hasError` 收窄为「失败且连兜底都没有」。见规范 07 §7.18.5 |
| 设置/工坊/模型等 `(main)` 路由组页面整组 404（应用内「页面走丢了」），应用日志面板恒为空（全部 0 条）；同会话根级路由 `/workspace`、`/login` 正常且该坏状态持续整场 | Turbopack dev 会话级路由组失效（上游 vercel/next.js#97897 同类，偶发于某次 `next dev` 启动，2026-09-06 定位，Next 16.3.2）：坏会话内 `(main)` 组路由不进编译直接 404；日志面板轮询的 `/api/logs/current` 在同会话同样拿不到数据 → 面板全空。与代码无关（源码与 `.next` 编译产物均完好）。**同一次坏会话还有第二个面孔**（ISSUE #1918）：探活端点 `/api/dev/server-id` 也落在没进编译图的那一批里，于是底部状态栏**永久**停在「应用服务连接中」——而页面本身正被同一个进程正常渲染，用户读到的那句话是谎话 | 关闭桌面窗口重启应用即恢复（dev server 重建路由表）；重启无效再删 `.next` 重启。持续跟进上游修复，修复后可移除本条。**应用内现在会自己说这件事**（ISSUE #1918）：探活拿到 404 时状态栏那一格转而显示「应用服务路由异常」（`DevServerState` 的 `stale` 档），tooltip 与消息中心里各写着「重启应用 → 仍不行则删 `.next`」这两步 —— 此前它被并进 `starting`，唯一的出口被藏在一句「连接中」后面 |

| `nextjs-stderr-<ts>.log` 被同一条 **Edge 编译噪声刷屏**（同一段文本重复数万行、可到数十 MB，去重后仅几十行唯一内容），真实的运行报错（Failed to fetch / ECONNREFUSED / JSON 解析错等）全被淹没看不见 | **Edge instrumentation 包被静态拉进 Node-only 模块**：`src/sentry.edge.config.ts` 顶层 `import { env } from "~/env"` 把整个 `src/env.js` 并进 Edge 包。env.js 虽已用 `NEXT_RUNTIME !== "edge"` 做了**运行期**守卫，但 Turbopack 编译 Edge 包时是静态把整个模块图并进去，`node:fs` / `node:path` / `node:url` 仍被静态分析识别为「Edge 不支持的内置模块」→ 每次编译都报 `⚠ ./src/env.js … not supported in the Edge Runtime` + `Ecmascript file had an error`，import trace `src/env.js → src/sentry.edge.config.ts → src/instrumentation.ts`，Edge instrumentation 编译卡进无限重试/重编循环把 stderr 刷满（2026-09-08 定位）。只加运行守卫挡不住静态打包追踪 | 已修：`src/sentry.edge.config.ts` 不再 import `~/env`，Edge 只需要 `SENTRY_DSN` 与 `NODE_ENV`，直接读 `process.env.SENTRY_DSN` / `process.env.NODE_ENV`（沿用该文件「未配置即 no-op」风格），env.js 彻底不进 Edge 包，噪声消失。server 端 config（sentry.server.config.ts）仍可用 `~/env`。**#6332 起本仓没有 Edge runtime**（Next 16 proxy 默认 Node、零 `runtime = "edge"` 路由）⇒ `sentry.edge.config.ts` 与 instrumentation 的 edge 分支已删除；未来真加 Edge 路由时再重新评估 Sentry edge 配置 |
| **`/login` 与 `/workspace` 打开即 500、应用完全打不开**（`pnpm build` 也失败），`next dev` 终端输出 `FATAL: An unexpected Turbopack error occurred: Failed to write app endpoint /login/page`，`Caused by: the chunking context does not support external modules (request: node:fs)` | **纯逻辑模块混进了 Node-only IO**（2026-09-10 定位，ISSUE #317）：`src/lib/log/log-session-scope.ts` 顶层 `import fs from "node:fs"`，而客户端组件 `LogProvider.tsx`（`"use client"`）只需要它的纯函数 `clampLogTime`。Turbopack 编译**浏览器** chunk 时把该模块整图形入，`node:fs` 被视为「浏览器不支持的 external module」→ 该 endpoint 编译失败、页面 500。与下方 #282 那条**同源**（Node-only 模块被静态打包进浏览器图），区别是这次走的是「本该纯逻辑的模块里放了 IO」，更隐蔽：模块名和注释都写着「逻辑层」，只有第一行是 IO | 已修：按「纯逻辑 / IO」分层——`log-session-scope.ts` 只留纯函数（`resolveSessionStart` / `clampLogTime`，客户端与服务端共用），读文件 mtime 的 `fileMtimeMs` 移入 `.server.ts`（Node-only），仅服务端路由 `GET /api/logs/current` 引用。**新增静态门禁** `tests/client-bundle-node-builtins.test.ts`：从所有 `"use client"` 入口遍历 import 图（`import type` 编译期擦除，不计），命中「客户端可达且顶层 import Node 内建」即失败并打印完整引用链。同类排查手法：`rg "^import .*from \"node:(fs|path|child_process)\"" src/lib` 后反查谁在客户端 import 它 |
| 设置页 / 工作区等页面打开即报 **“An unexpected Turbopack error occurred”**（浏览器 overlay），`next dev` 终端输出 `FATAL: An unexpected Turbopack error occurred: Failed to write app endpoint /(main)/settings/page`，`Caused by: the chunking context … does not support external modules (request: node:fs)`，且非编译型报错而是整页 500 | **客户端组件链顶层 import 了 Node-only 模块**：`app-runtime-log.ts` 顶层 `import fs from "node:fs"` / `node:path`（Node 专用），却被客户端 hook `use-settings-page.ts`（`"use client"`）顶层 `import { createAppRuntimeLogger }` 引用。Turbopack 编译**浏览器** chunk 时把该模块整图形入，`node:fs` 被识别为「浏览器不支持的 external module」→ 编译该 endpoint 失败，页面 500（2026-09-09 定位，ISSUE #282 回归，由提交 29d8b1d 引入——客户端为补记 `app-runtime` 日志直接 import 了 Node 日志模块）。与 §5 上一条 Edge 噪声同源：都是「Node-only 模块被错误打包进非 Node 运行时图形」。`/*turbopackIgnore*/` 只能豁免动态访问点，**挡不住顶层 `import` 的静态打包** | 已修：客户端逻辑层不得直接 import `app-runtime-log`（Node-only）。改为经服务端写入通道——新增 `POST /api/logs/app-runtime`（route.ts 用 `createAppRuntimeLogger` 落 `log/current/services/app-runtime.log`，白名单 ns 与 level、截断超长消息），客户端网络层 `src/lib/log/log-file-client.ts` 新增 `postAppRuntimeLog()`，`use-settings-page.ts` 在 `hasError` 分支 `void postAppRuntimeLog("settings","error",msg,fields)` 取代直接 logger 调用。规范 07 §7.12 新增「客户端补记 app-runtime 必须走服务端通道」的约定 |
| 在工作流库/画布节点**上传素材**时只报一句「Configured ComfyUI instance is not running」（上传位没有提示、也没自动启动） | **上传链路没接上自动启动**（ISSUE #345）：任务提交路径（`executor-ws`）在 WS 连不上时会 `ensureComfyUiReady` 拉起实例并等就绪，而上传走的是另一条路——`/api/upload` → `uploadImage` → `resolveComfyBase()`，配置了路径且该实例没在跑时这里直接抛错，503 只带一句原始文案，前端上传位也没有错误区（失败只进 console） | 已修：新增 `POST /api/comfy/ensure`（短等 + 按配置拉起，202 = 正在启动）、客户端 `src/lib/comfy/comfy-readiness-client.ts`（`waitForComfyReady` 轮询 + 退避 + 可读文案）、`uploadImageFile` 就绪后自动重传一次；`/api/upload` 命中「不可达」时 fire-and-forget 踢一次自动启动；表单新增 `onUploadError/onUploadProgress`，工作流库节点与画布节点把「正在启动…」「启动超时，去设置页手动启动」渲染成提示条 |
| 任务报「任务卡在队列超过 Ns（…无人 re-claim）」 | ComfyUI 未运行：WS 连不上 → `processQueue` 不出队 → reaper 30s 判死 | 已加自动启动：配置 `comfyuiPath`（设置 → 创作后端）后任务执行前自动拉起 ComfyUI 并等待就绪；reaper 在启动窗口期跳过回收。也可在侧栏「ComfyUI」页手动点「启动 ComfyUI」（ISSUE #1900 起启动 / 关闭 / 日志都在那一页；设置 → 创作后端只管路径）。启动日志：`log/current/services/comfyui-runtime.log`。**现状（ISSUE #1204）**：这一格的症状已不会再出现——`processQueue` 随 ADR §14 D1 第二刀删除，且回收器不再按 30s 判本片的排队行；现在的表现是「行一直留在 `QUEUED`、状态栏排队数上涨、日志有「⏳ 等待 ComfyUI WebSocket 连接就绪…」」，宿主一起来就自动领走 |
| 子图（liblib）工作流每次生成的都是同一张图，且与提示词无关；日志里「真实执行 seed」恒等于工作流里存的那个默认值 | **覆盖只写到了子图 wrapper，没写进内层节点**：raw 子图 wrapper 的 `widgets_values` 只是**宿主值**；comfy-cli 把子图展开成 `wrapperId:innerId` 后，UI→API 转换读的是**内层节点**的 `widgets_values`。而「把宿主值回写进内层」（promoted-widget overlay）是 comfy-cli **1.20** 才有的逻辑，1.17~1.19 会用内层默认值整段盖掉 → 提示词/种子/步数全部失效。日志特征：`输入参数（workflowInputs，N 项）` 里值正确，但 `真实执行 seed = <工作流默认值>` 恒定不变；把临时工作流文件直接拖进 ComfyUI 跑也是同一张图 | 已修：`applyRawOverrides` 对子图 wrapper 的覆盖项按 ComfyUI 前端的映射规则（`sub.inputs[i].linkIds` → 起点为 `-10` 的边界连线 → 内层 `target_id` / `target_slot`）同步写进内层节点，seed 的 `control_after_generate` 哨兵槽与「随机值」兜底生成的随机种子同样同步。回归测试见 `src/lib/comfyui/executor-cli.test.ts`（`applyRawOverrides — 子图 wrapper 覆盖同步到内层节点`）。另注：comfy-cli 版本可用 `python-venv/comfy-cli/Scripts/python.exe -m comfy_cli --version` 确认，1.20 起两条路径都生效；版本比对与升级已由启动时后台的 `scripts/devtools/setup-comfy-cli-venv.ps1` 自动完成（见 §1.2），仍停在旧版时查 `log/current/tools/comfy-cli-setup.log`（离线 / PyPI 不可达会跳过升级，需手工 `-Force` 重试） |

| **卡片永远停在「● 生成中…」，刷新才回到真实结论**（任务其实早已终态；`/api/tasks/[id]/stream` 反复连断、日志面板看不到失败原因；ISSUE #733） | **终态被迟到的事件打回了在跑状态**：执行链是异步的，`claimFinalize` 那把「DB 终态只写一次」的锁是**进程内**记忆 —— reaper 判孤儿、用户取消这类收口之后，在途的异步写入仍会到达，而它们此前是**无条件 UPDATE**：① ComfyUI 的 WS `progress` 帧 → `updateProgress`（SQL 里写死 `set({ progress, status: "RUNNING" })`）；② comfy-cli 回传的 `prompt_id` → `markRunning`（同样写死 `status: "RUNNING"`）。于是 DB 行从 `SUCCEEDED` / `FAILED` / `CANCELLED` **被打回 RUNNING**，而 `finishedAt` 还在、status 与它自相矛盾。叠加前端一处误判：日志面板把 SSE 的 `done` / `error` 帧**当成结论**，直接 `setStatus("SUCCEEDED")` / `("FAILED")` 并关流 —— 「后端判失败、界面显示完成」就是这么来的。致命组合是关流顺序：SSE 路由的 3s「数据库实情」轮询一旦先看到终态就 `close()`，之后即使再读到 RUNNING 也不会重开流，前端永远收不到终态，卡片就停在「生成中…」 | 已修：① `updateProgress` / `markRunning` 改为**只在非终态行生效**的 compare-and-set（`notInArray(status, TERMINAL_STATES)`），并**返回是否真的更新了** —— 执行器拿到 `false` 即丢弃这次回写并落一条「本任务已由其它路径收口」的 warn；② 面板收到 `done` / `error` 帧时不再把帧当结论，帧只作触发器，终态与失败原因一律回 DB 取权威值（帧里没有 `status` 时也不再被误判成 FAILED）；③ 终态判据收口到 `src/lib/task-state.ts` 一处（执行器 / SSE 关流 / 仓储 SQL 条件 / 面板分支共用），仓储那份 SQL 数组改为该常量的派生值，不再各写一份字面量。回归测试：`src/lib/core/repository-task-finalize-guard.test.ts`（真 SQL，三种终态各自的进度 / prompt_id 回写均被丢弃）、`src/lib/task-state.test.ts` |
| 任务报「任务卡在队列超过 Ns（…无人 re-claim）」——但这次 ComfyUI 明明在运行、comfy-cli 进程已启动 | **raw UI-format（liblib 子图）路径的误判**：任务经 `executeViaComfyCli` 提交，但直到 comfy-cli 子进程回传 `prompt_id` 前，DB 行保持 `QUEUED / promptId=null`。comfy-cli 的 Python 启动 + 工作流转换 + POST /prompt 可能超过 reaper 的 30s 阈值（STALE_MS），于是 `reapStaleQueuedTasks` 把这个健康在飞的任务误判为孤儿并标记 FAILED。日志特征：`✓ comfy-cli 进程已启动` 之后立刻出现 `任务卡在队列超过 Ns` | 已修：`reapStaleQueuedTasks` 增加 in-memory 认领保护 `isTaskClaimedInProcess`——任务若仍被当前进程认领（还在 `s.queue` / 有 comfy-cli 子进程 `cliProcs` / `executedWorkflow` 已记录），则不回收，交给正常执行路径收口；只有 cold restart 后无任何 in-memory 足迹的才判孤儿。回归测试见 `src/lib/comfyui/reaper.test.ts`。**现状（ISSUE #1204）**：这条误判的**前提**已消失——唯一提交实现是 comfy-cli、领取是单语句原子翻 `RUNNING`，所以「`QUEUED` 且 `promptId=null`」不再是在飞形状；`isTaskClaimedInProcess` 守卫保留（它现在只作用在无主行上，成本一行判断） |
| 同上症状**在该修复之后仍复现**（日志里明明有 `▶ comfy-cli 节点 [N] 开始执行` 在持续刷，任务却仍被判死；ISSUE #378） | **认领判据全是「进程内记忆」，而 raw 路径的驱动者是独立进程**：`comfy-cli` 是 `spawn` 出来的独立进程，应用服务重启后它仍在往 ComfyUI 提交/推进工作流，但新进程里 `s.queue` 空、`cliProcs` 空、`executedWorkflow` 也随内存丢了——三个信号同时落空，reaper 于是把仍在执行的任务当孤儿。两处具体缺口：① `cliProcs` 是**模块级 `Map`**（不是 globalThis 单例），Turbopack 热重载重新求值 `executor-cli.ts` 时会造出一张空表，正在跑的句柄留在旧表上——同族单例（`runner-state` / reaper 定时器 / lifecycle 启动锁）都挂了 globalThis，只有它漏了；② 判死**没有任何外部证据**，失败文案「dev server 重启后…无人 re-claim」是硬编码模板，属猜测而非事实（用户实际没重启也会看到这句）。 | 已修（ISSUE #378）：① `cliProcs` 改挂 globalThis 进程级单例（`__comfyCliProcs_v1`），与同族单例口径一致，回归测试 `src/lib/comfyui/cli-procs-singleton.test.ts` 在旧实现下会失败；② `reapStaleQueuedTasks` 判死前新增外部证据探针 `comfyHasActiveWorkflow()`（每 tick 只探一次，不按行重复请求）——问 ComfyUI `/queue`，**队列非空或探测失败（不可达）都不回收**，本轮跳过等下一 tick 对账，只有「队列空且无本次执行的 prompt_id 线索」才判孤儿（注意：`/history` 保留全部历史、无时间过滤，**不能**拿「历史非空」当在飞证据，否则孤儿会永久卡在 QUEUED）；③ 失败文案改为陈述实际判据，不再把「疑似重启」写成结论。判决矩阵回归见 `src/lib/comfyui/reaper-decisions.test.ts` |

| **ComfyUI 崩了要等下一拍才发现**（状态栏红点最多延迟一个轮询间隔才出现）；或**出图高峰期状态被误判成「未运行」**、出图也跟着变慢 | **存活判断只有「轮询」一个判据**（ISSUE #1351）：此前整条链就是客户端按固定间隔打 `/api/comfy/stats`（4s）——进程死了要等下一拍；而 `/system_stats` 内部会调 `torch.cuda.mem_get_info`，生成高峰期高频打它等于往已经排队的 aiohttp 里再插请求，既拖慢出图又更容易触发超时假阳性（越担心它死了，越可能把它测死） | 已修：改成**事件驱动为主、轮询兜底**——① 服务端 `child.on("exit")` 那条退出路径（bound 的退出回调与保活的窗口监督器都汇到 `markComfySessionEnd`）记下事件并经 SSE（`GET /api/comfy/liveness`）**立刻推给浏览器**，客户端收到后**先做一次 HTTP 复核**再切状态（信号只说那个子进程退了，这一拍 HTTP 仍可能通）；② **连续 3 次失败才判 crash**（`createCrashLatch`，与既有 `offline-gate` 各持一台计数机）；③ **轮询间隔按阶段给**（`src/lib/comfyui/liveness`）：启动等待 400ms（10s 后 1s）/ 空闲 15s / **出图 30s** / 隐藏 60s / 收到崩溃信号后立刻单次复核。回归测试见 `src/lib/comfyui/liveness.test.ts`、`src/lib/comfyui/liveness-signal.test.ts`、`src/lib/comfy/comfy-stats-store.test.ts`、`src/app/api/comfy/liveness/route.test.ts` |
| **侧栏「ComfyUI」页的状态更新慢**：外部（桌面版 / 自己的终端）拉起的实例要等好几秒才被认出来；点了「启动 / 关闭」之后状态行也不立刻动 | **状态只靠单一轮询判据**（台账 S13）：`comfyStatus` 每 5s 一拍 —— 事实在两次采样之间变化时，界面最多晚一个间隔才追上（「外部刚起的实例」与「用户刚点的动作」都在这条路上） | 已修：改成**事件驱动为主、低频兜底**。服务端一发现运行态变化就经 `GET /api/comfy/state`（长轮询，`?since=` 增量）**推**给那一页，收到立刻重问一次状态；兜底那一拍从 5s 放到 30s，身份从「追事实的主判据」变成「通道自己坏了时的后备」（长轮询断开 / 服务重启 / 事件没送到）。五个变化源：用户点启动 / 拉起流程落定（就绪或等待结束）/ 用户点关闭 / 子进程退出 / ComfyUI 配置写入（路径·端口·启动参数·解释器）。两条口径刻意保留：① **只推「变了」，不推「变成了什么」** —— 四态仍由 `setting.comfyStatus` 给出，视图契约不变；② 通知挂在「先失效旧结论」之后、单飞锁放开之前（顺序反了会让收到通知的那一问读到关闭前的缓存，或落在「锁没了、还没探到就绪」的空窗上 —— ISSUE #442）。回归测试见 `src/lib/comfyui/state-watch.test.ts`、`src/app/api/comfy/state/route.test.ts`、`src/lib/comfy/comfy-state-client.test.ts` 与 `use-settings-page.test.ts`（事件到了必须重问一次） |
| ComfyUI 启动失败（如「保活进程已退出」）后仍被一直自动重试，执行日志与 `comfyui-runtime.log` 里同一条失败被反复刷、进程被无谓地重复拉起 | **自动启动没有「失败即停」的出口**（ISSUE #335）：`ensureComfyUiReady` 只把失败返回给这一次调用方，WS 重连循环（退避到 15s）仍每轮重新讨要启动；路径没配好 / 环境缺依赖 / 保活进程拉起来就退这类失败重试并不能自愈 | 已修：一次自动启动以**明确失败**收尾即落 `autoStartFailed` 闩锁，非手动来源（WS 重连 / 状态轮询）后续直接回报上次失败详情并跳过重试，不再 spawn、不再刷日志；被闩锁抑制时 WS 层也不再安排重连（否则只是每 15s 空转一轮）。清闩锁的出口：手动点「启动 ComfyUI」（`manual:true`）、重新开启自动启动（`clearComfyManualStop`）、或修改「安装路径 / 启动参数」（`setting.save`） |
| 侧栏「ComfyUI」页的状态更新不及时 / 误报：外部（Comfy 桌面版、自己的终端）已经启动了 ComfyUI，那一页仍显示「未运行」；或打开它要等几秒才跳到「运行中」；点「打开查看」报未运行 | 三处判据缺陷叠加（2026-09-10 定位，ISSUE #339）：① **只看 HTTP 探测**——`comfyStatus` 直接调 `probeComfyUi()`，而它底层 `resolveComfyBase()` 在配置路径下会先要求「命令行含 `main.py` 的进程」存在；Comfy Desktop 的 standalone-env 由 `uv` 启动，命令行里没有 `main.py`，于是外部实例明明在跑也**直接抛错**判未运行。② **无缓存**——每次查询都重新付一遍 PowerShell 进程表查询（冷启动高负载下可到 10s 超时）+ 6 次端口扫描，状态行先渲染「未运行」再跳。③ **前端 15s 轮询**——外部刚起来的实例最多要等一个轮询周期才被认出来。另外 `client.ts` 的 `_resolvedBase` 一记住就永不复查 | 已修：新增 `src/lib/comfyui/status.ts` 运行态快照——进程级判据（bound 子进程 → 配置路径 `main.py` → `comfy-cli` setup 登记的启动器 / `pythonw`/`python` 候选 → 任意解释器起的 ComfyUI），命中即「在跑」不等 HTTP；带 1.5s TTL 缓存 + 在途去重（并发查询只走一次 IO）；探测失败（进程表超时）标 `unverified`，**绝不当成「没在跑」**。`getComfyUiStatus()` 合并快照与 HTTP 探测给出四态：运行中（含端口偏移推导出的 base）→ 进程在但接口未就绪 =「启动中」→ 事实不可信 =「检测中…」→ 未运行。`comfyStatus` 改走该函数并透出 `probing`/`port`/`via`；状态查询 15s → 5s 且不在后台轮询（ISSUE #1900 之后改成事件驱动 + 30s 兜底，消费方是侧栏「ComfyUI」页），「打开查看」先取一份新鲜状态再打开，按钮只在「明确未运行」时禁用。回归测试见 `src/lib/comfyui/status.test.ts`。**复审（ISSUE #339 残留延迟）**：误报修掉后仍剩「打开状态页要等一会才显示运行中」，因为判定路径在排队——① 快照候选判据串行 await（每个一次 PowerShell 枚举 `Win32_Process`，~2.5s，三个就 7s+）；② `probeComfyUi()` 底下的 `resolveComfyBase()` 在配置路径时会**再查一遍进程表**才决定探哪个地址（同一件事问两遍）；③ 定位端口又要一次 `Get-NetTCPConnection`（~2.5s）。已修：候选判据**并发**查（几路同中仍按声明顺序取第一个）；快照已定位「进程 + 端口」时**直连该端口探测**，不再绕经会重查进程表的通用探测；定位端口用「配置端口是否应答」**抢跑**权威查询（没应答才回落，不用猜的端口覆盖查出来的端口）。回归测试见 `src/lib/comfyui/status.test.ts` 与 `src/lib/comfyui/lifecycle.test.ts`。**再复审（同 Issue 的第二轮：把「查询本身」变便宜）**：前面几轮都在减少**次数**（并发 / 直连 / 抢跑），两条系统查询单次的**成本**没动过——① 找 `main.py` 的 `Get-CimInstance Win32_Process` 不带 `-Filter`，把系统上每个进程的整份属性（含几 KB 的 `CommandLine`）拉过来再让 `Where-Object` 在 PowerShell 侧挑（~2.5s）；② 查 PID 监听端口的 `Get-NetTCPConnection -OwningProcess` 同样不是服务端过滤，也要枚举全部 TCP 连接（~2.5s），且要另起一个 PowerShell。已修：① 进程名过滤**下推到 WMI**（`-Filter` 只物化 `Name LIKE 'python%'` 的少数进程）；② 端口改用系统自带的 `netstat -ano -p TCP`（原生程序，毫秒级，不再起第二个 PowerShell），与启动器侧 `scripts/launcher-core/procs.mjs` 同口径；③ 「配置端口是否应答」的结论在快照内部传递，失败路径不再把同一次探测重做一遍（探失败要等满 1.5s 超时）。回归测试见 `src/lib/comfyui/proc-detect.test.ts`（解析器 + 命令口径）与 `src/lib/comfyui/status.test.ts`（不重探）。**未做**：把 `comfyStart` 改成「提交即返回 + 前端轮询」——那会改变动作失败反馈的语义（现在靠返回的 `ok` / `detail` 弹提示），属独立改动，见 ISSUE #719 的讨论 |
| 应用日志面板「很慢、一直刷屏」：满屏同一条 `[trpc] setting.comfyStatus 10457ms`，警告计数一直涨却看不到新内容；设置页状态行也像冻住 | 三处独立缺陷叠加（2026-09-11 定位，ISSUE #346）：① **状态结论无缓存**——`setting.comfyStatus` 每轮轮询都重付一遍「PowerShell 进程表查询（10s 上限）+ HTTP 探测（1.5s）」；② **慢查询 warn 每次原样重写**——同一路径持续慢就每轮写一条内容完全相同的行，把真正新增的日志挤出视野；③ **面板按到达顺序堆叠**——三路轮询并发到达，`app-runtime` 那一路要多等两个 IO 响应，它的**旧时刻行会晚于** dev 的**新时刻行**入库，于是新增行被插进中间（滚动位置之外），看起来就是「只有计数在涨」 | 已修（见 07 §7.14）：① `getComfyUiStatus()` 对合并结论做 10s TTL + 在途去重（`starting`/`stopping` 瞬时态不缓存，启动/关闭动作显式 `resetComfyUiStatus()`）；② `recordSlowQuery` 按 `(type, path)` + 60s 时间桶聚合，同桶只写首条、桶满写一条带累计次数的汇总；③ `LogEntry.seq` 记录**入库顺序**，`appendSorted` 按它合并批次，面板用它做自动滚动与「有新内容」判定，停在历史页时页脚显示「有新的日志 · 回到最新」；顺带把会话横幅里与相邻行只差 1 秒的重复时刻去掉 |
| 状态行**来回跳**：点「启动 ComfyUI」后先显示「正在启动…」，`comfyui-runtime.log` 里已经打出「ComfyUI 已就绪」，上面那格却**闪回「未运行」**，几秒后才变回「运行中」 | **空窗期的瞬时结论没人兜住**（2026-09-12 定位，ISSUE #442）：拉起动作与「确认到运行中」之间有一段空窗（拉起 → 端口绑定 → `/system_stats` 就绪），而 `comfyStatus` 每 5s 轮询一次。空窗里的那一问恰好会得到「进程表还没命中 + HTTP 也没通」——`st.starting`（进程内单飞锁）在「保存配置 → 拉起 → 探测确认」这段里并不总为真，`startComfy` 的本地 `comfyStarting` 也**没进状态行的判据**；`probing` 只在「查询失败」时为真，一旦某轮查询**成功但没命中**（Comfy Desktop 由 uv 起、命令行里没有 `main.py`）就直接落「未运行」。相邻轮次反复给出相反答案，状态行就在三句话之间跳 | 已修：判定层补两条判据（收在新增纯函数 `deriveComfyUiStatus`，见 `src/lib/comfyui/lifecycle-derive.ts`）——① **「启动中」有计时窗口** `COMFY_STARTING_WINDOW_MS = 12s`：从最近一次得出「正在启动」起算，窗口内不落「未运行」，覆盖单飞锁覆盖不到的空窗；② **「探明没在跑」的结论有黏滞期** `COMFY_NOT_RUNNING_HOLD_MS = 10s`：只有「真的查过进程表且没有任何查询失败、又一条都没命中」才算探明，相邻一轮的探针抖动（查询超时、环境反查没认出 uv 实例）证据更弱，不许改口。快照层新增 `didQueryProcTable` 字段把「查过没命中」（可信的「不在跑」）与「0 条候选、根本没查」（什么都不代表）分开——后者一律显示「检测中…」而不是「未运行」。启动 / 关闭动作与 `resetComfyUiStatus()` 会显式清掉两把标记（ISSUE #344 的「已经起来了还压着启动中」正是旧结论挡新事实）。回归测试见 `src/lib/comfyui/lifecycle.test.ts`（「启动等待期不闪回未运行」一组）与 `src/lib/comfyui/lifecycle-derive.test.ts` |
| 侧栏「ComfyUI」页的状态**没配路径就说「正在启动…」**：`ComfyUI 路径` 是空的，点一下「启动 ComfyUI」就得到状态行「ComfyUI 正在启动…」+ 锁死的「启动中…」按钮，而同一屏里那句提示正写着「还没配置 ComfyUI 路径 —— 在「设置 → 创作后端」里填源码根或桌面实例根，再回来启动」；没有任何进程被拉起 | **启动窗口被点在了判决表之前**（ISSUE #1899，`markComfyStarting()` 的位置是判据本身）：窗口的语义是「有启动在推进」，而它此前落在 `decideEnsureLaunch` **之前**，于是 `skip-no-path` / `skip-autostart-off` / `skip-manual-stop` / 「上次自动启动已失败」这些**根本不打算拉起**的分支也把 `COMFY_STARTING_WINDOW_MS` 点亮了。判决本身是对的（返回值就是「请填写 ComfyUI 路径」），错的是同时还在说「启动中」；且窗口期内没有任何新事件来纠正，状态行就一直停在这句错的话上（前端 `comfyStatus` 走事件驱动 + 30s 兜底轮询，窗口 12s 过期时没有人重问） | 已修：把 `markComfyStarting()` 从判决表之前挪到**判决之后**——判决表把 `already-up` / 全部 `skip-*` 摘掉、剩下的只有「等已有实例就绪」与「按路径拉起」两条真会推进的路，窗口在那里落位才有意义。同族分支（`skip-autostart-off` / `skip-manual-stop` / 上次失败早退）一并修好。回归测试见 `src/lib/comfyui/lifecycle.test.ts` 的「未配路径点启动 ComfyUI」两条 + 「真会拉起时窗口照旧落位」（后者保证这条改的是位置、不是把 ISSUE #442 的窗口删掉）。**未做**：拉起快速失败（如路径不存在）时窗口仍会亮满 12s —— 那与「拉起后慢慢才就绪」在时间上无法区分，#442 的闪回正是由这种区分不可靠造成的，不属本改动 |
| 侧栏「ComfyUI」页的状态**一直停在「正在启动…」**：ComfyUI 早就起来了（`127.0.0.1:8188` 在浏览器里能正常打开），那一页的状态行却永远显示「ComfyUI 正在启动…」，启动日志里明确有「ComfyUI 已就绪（保活）：http://127.0.0.1:8188」 | **状态判定被「查不到进程」与「粘性缓存」两头堵死**（2026-09-11 定位，ISSUE #344）：① `resolveComfyBase()` 在**配置了 `comfyuiPath`** 且进程表里查不到该路径 `main.py` 时会**直接抛错**（`Configured ComfyUI instance is not running`），而 Comfy Desktop 的实例由 `standalone-env` 启动、命令行里没有 `main.py`，于是进程在跑也查不到 —— `probeComfyUi()` 被 catch 成「不可达」，**一次 HTTP 都没发出去**；② 同函数里「进程在、端口未绑定」的分支会把**配置地址写进 `_resolvedBase` 会话缓存**，ComfyUI 随后就绪（或落在偏移端口）时本进程仍沿用这个连不上的地址；③ 快照层把「进程在、端口未绑定」当成普通结论缓存 1.5s，叠加设置页 5s 轮询，两次采样很容易都命中同一份陈旧快照 | 已修：①`client.ts` 进程表未命中**不再抛错**，只记日志退回端口探测（「实例在不在」归 `status.ts` 的快照负责，`resolveComfyBase` 只回答「连得上哪个地址」）；②新增 `probeComfyBase()` **按次探测**（探测后还原会话缓存），`probeComfyUi()` 改走它，状态判定不再被粘性结论污染；③新增 `COMFY_UNBOUND_PORT_TTL_MS = 0`，「进程在、端口未绑定」的快照不缓存，端口一出现立刻翻页；④`getComfyUiStatus()` 拿到「启动中」结论时当场 `force` 复核一次快照再判；⑤判据链补第 5 级**环境反查**——Comfy Desktop 的 `standalone-env` 解释器常由 `uv` 托管（`%LOCALAPPDATA%\uv\python\cpython-*`），不在实例根下，「按实例根解释器路径查进程表」必然落空，现在顺 `<实例根>\standalone-env\pyvenv.cfg` 的 `home`/`executable` 反查真正在跑的解释器，并补一遍 `uv` 托管目录（认 `UV_PYTHON_INSTALL_DIR` 与平台默认位置，兼容 `<env>\python.exe`、`<env>\install\python.exe`），命中即判「在跑」；同时「配置路径 `main.py` 查询失败」不再提前终止判据链（只记 `unverified` 继续放宽），避免高负载下进程表超时把 Desktop 实例误报成「未运行」。回归测试见 `src/lib/comfyui/client.test.ts`、`src/lib/comfyui/status.test.ts`、`src/lib/comfyui/env-python.test.ts`、`src/lib/comfyui/lifecycle.test.ts` |
| 侧栏「ComfyUI」页的状态**没配路径却一直显示「ComfyUI 状态检测中…」**：`ComfyUI 路径` 从来没填过，那一页的状态行与圆点**永远**停在「状态检测中…」，既不报「未运行」也不报错；同一屏已被「还没配置 ComfyUI 路径」那条提示说着该去哪配 | **「没配路径」被当成了「事实不可信」**（ISSUE #1900，快照层把一条**完整事实**错标成「没得查」）：`status.ts` 的 `snapshotOnce()` 在 `comfyuiPath` 为空时提前 `return emptySnapshot()`，而空快照的 `didQueryProcTable` 是 `false`；上层 `deriveComfyUiStatus()` 把 `!didQueryProcTable` 读作「一条进程表查询都没发出 ⇒ 证据不足以报故障」并把 `probing` 置真（那条判据本身是为 ISSUE #442 的启动空窗写的）。于是「没有路径可查」这种**事实齐备**的情形被套上了「什么都还没查」的语义，状态行永远不会落到「未运行」——因为没有任何新事件会来纠正一个本来就该是终态的结论。附带一处漏判：早退落在「配置端口是否应答」探测**之前**，连「用户自己开了桌面版、恰好监听在默认/配置端口」这种本该认出的情形也一并跳过了 | 已修：`snapshotOnce()` 里路径为空的早退挪到**配置端口探测之后**——路径没配不等于本机没人在跑 ComfyUI，端口先探一次（认得下外部实例）；端口也没人应答才算事实齐备，那时返回 `didQueryProcTable: true`（没有路径 ⇒ 没有 `main.py` / 解释器候选可枚举，这就是「查完了」）。回归测试见 `src/lib/comfyui/status.test.ts`（「未配置路径且无 bound 子进程 → 未运行」补 `didQueryProcTable===true`、「未配路径时仍探一次配置端口」）与 `src/lib/comfyui/lifecycle-derive.test.ts`（「没配路径 → 未运行，不是『检测中』」）。**未做**：路径存在但连一条解释器候选都组不出来时仍维持「检测中…」——那一格是**真的**没得查（有路径却认不出实例），与「没配路径」是两件事 |
| **模型库的「模型目录配置」弹层：没配 ComfyUI 路径却显示「● ComfyUI 已连接 · 共 0 个目录」**，同一屏空列表还写着「ComfyUI 中没有可识别的模型目录。」，而 `127.0.0.1:8188` 上实测无人监听 | **客户端把「没拿到答案」显示成了结论**：`use-model-folder-config.ts` 里 `comfyReachable` 的初值是乐观的 `useState(true)`，而它落回真值靠一段「渲染期同步」`if (configQ.data && configQ.data !== prevCfgData)`。弹层随开随卸载（`{c.configOpen && <ModelConfigModal/>}`）、QueryClient 是模块级单例（`src/trpc/query-client.ts`：staleTime 30s、gcTime 默认 5min）⇒ **第二次挂载的首帧就带着缓存数据**，`prevCfgData` 的初值即那份数据 ⇒ 同步永不发生；随后 `refetch()` 拿回逐字相同的载荷，react-query 的结构共享（`replaceEqualDeep`）连引用都不换 ⇒ 仍然不同步。同一格把 `folders` 也冻在 `[]`，于是「已连接 · 共 0 个目录」两件事同时成立。第二格：`load()` 用 `try { await refetch() } catch` 判成败，而 v5 的 `refetch()` 失败时**不 reject**（它 resolve 一个带 `isError` 的结果）⇒ 那句「网络错误」是死代码，查询失败既不报错也不改状态。服务端另有一处同族：`model.ts` 的 `configList` 手搓 `fetch(comfyBase()).then(res => res.ok)` —— 探的是根路径、把 HTTP 500 判成「没起」，正是 #685 收口掉的形态（显存爆掉的实例会被这里假报「未连接」，与设置页状态行互相矛盾） | 已修：客户端不再镜像进 local state，`folders` / `comfyReachable` **直接从查询派生**（没答案时 `comfyReachable` 为假，视图用 `loading` 那一档单说「正在检测 ComfyUI…」，「已连接 / 未连接 / 没测到」三种情形不再同形）；`load()` 改看 `refetch()` 的返回值落 `err`；服务端可达性改走全库唯一口径 `probeBaseOnce(comfyBase())`（**连上即存活**），地址与 `listModelFolders()` 取同一个 ⇒ 两个答案不可能指向不同端口。回归测试见 `src/components/studio/hooks/use-model-folder-config.test.ts`（「缓存已热的第二次挂载」+「configList 失败必须可见」）、`src/components/studio/ModelLibrary.integration.test.tsx`（不可达时不许出现「已连接」）与 `src/server/api/routers/model.test.ts`（500 判活 + 探的是 `/system_stats`） |
| **任务执行日志先报「ComfyUI 已就绪（保活）」、几分钟后又报「保活进程已退出：进程消失」**，且 `comfyui-keepalive-*.err.log` 里有 `Port 8188 is already in use`（应用每次自动拉起都这样） | **上一会话遗留的保活实例还占着配置端口，应用却按「HTTP 没探到 = 没在跑」又拉了一个**（2026-09-28 定位）：入口探测只认一次 `/system_stats` fetch（1.5s），旧实例正忙（出图）时超时 → 走「新拉起」→ 新进程绑端口失败秒退（发生在脱离的孙进程里，中介照样 exit 0，等待循环看不见）→ 就绪判定被旧实例的应答「冒领」→ 退出监督器盯到的其实是「从未活过的新进程」，横幅把「没起来」说成「退出了」。 | 已修（三处合流到「接管已有实例」）：① `ensureComfyUiReady` 入口探测 null 后先问进程级快照（`status.ts`），进程在跑就转 `waitForExistingInstanceReady` —— 等已有实例就绪并接管（**不 spawn**），判死用快照连续 2 次确认「查过进程表且无进程」；② 保活等待循环逐行识别重定向 stderr 的 `Port <n> is already in use`（`isPortConflictLine`，`lifecycle-derive.ts`），命中立即中止并带 `portConflict` 标记；③ `runEnsureLaunch` 见标记转同一条接管等待。回归测试见 `lifecycle.test.ts`（接管等待三例）、`lifecycle-launch.test.ts`（端口冲突转接管）与 `lifecycle-derive.test.ts`（报错行识别）。 |
| **ComfyUI 已经在别的端口跑着（桌面里正开着，设置里的「端口」还是 8188），启动后日志仍报 error**：`[app] [comfyui] Cannot reach ComfyUI on :8188 or any of [8189, 8190, 8191, 8192, 8193]`。症状是「要 8188..8193 全检测一遍才能知道有没有在运行」（ISSUE #449） | **一句「没探到」被写成了「故障」**：`resolveComfyBase()` 把所有候选地址依次探完仍无人应答时记一条 `error`，而这条链路只认识「配置地址 + 就近偏移（+1..+5）」——实例落在别的端口（用户在 ComfyUI 侧自定义端口、另有一套启动方式、或配置里的端口与实例实际监听的不一致）时同样落空，「端口上有实例在应答」这个事实并不会让它提前返回（那是 `comfyui/status.ts` 进程级快照的职责）。叠加两个观测缺陷：① 文案只有一句「连不上」，既没写清**问过哪些地址**、也没说「这不代表实例没在运行」，用户无从判断该改端口还是该查进程；② 结果**不缓存**（这是对的——实例随时可能起来）却导致运行期每次提交 / 上传 / 状态轮询都重扫一遍并各写一条**内容完全相同**的日志，把面板刷屏淹没真正的现场 | 已修：① 该汇总行 `logger.error` → **`logger.warn`**，把「运行判据在状态行、本函数只回答这一批地址哪个能连」写进文案，并给出可行动作（实例落在其它端口就去 设置 → 创作后端 改「端口」）；② 候选清单显式化（`probeTargets` 出 URL）+ **补上 ComfyUI 窗口端口 :8000**（Comfy Desktop 同机常驻，命中时记一条「回落到窗口地址」的 warn），汇总行里逐个列出问过的地址；③ 同一批地址按**地址清单 + 协议**静默 60s（`shouldLogProbeMiss`，globalThis 单例，dev server 重启即自然重置），单次探测的判定逻辑不变。**复审（同 issue 追加：端口不该靠试）**：探测链路只认识那一批地址，配了实例路径也照样要一路试过去——端口本是「进程监听出来的」事实。已修：`resolveComfyBase()` 配了 `comfyuiPath` 时**先问进程**（新模块 `src/lib/comfyui/instance-port.ts`，判据链与 `status.ts` 同口径：`main.py` → 解释器候选 → setup 登记的启动器 → 环境反查），一次进程表查询 + 一次端口查询即得到「在不在跑」与「在哪个端口」，命中直连；查不到（未配路径 / 查询失败 / 未命中）才退回端口探测，缓存语义不变。设置页「ComfyUI 端口」文案改口径为「默认端口（启动时按它传 --port），实例已由别的方式跑起来时按进程实际端口连」。回归测试见 `src/lib/comfyui/instance-port.test.ts` 与 `src/lib/comfyui/client.test.ts`「先问进程事实」一组 |

| 保活（keepAlive）模式下 ComfyUI 启动日志面板空白（只有 spawn 行）；或启动中报「保活进程已退出」但 ComfyUI 后来其实起来了 | 四个因素叠加（2026-09-06 定位）：① Start-Process 拉起的进程没有 stdio 管道，日志无处可去；② 进程存在性查询（Get-CimInstance 全量枚举 ~3.4s，贴近 4s 超时）在冷启动高负载下超时被当「进程不在」；③ 查询里内嵌双引号（-Filter "Name LIKE…"）经 execFile argv → PS -Command 的引号转义链路变形，恒空匹配（进程活着也查不到）；④ 字面反斜杠 Replace 在同一链路里被吞，路径分隔符归一失效 | 已修：Start-Process 把 stdout/stderr 重定向到按次命名的 `log/current/services/comfyui-keepalive-<时间>.out/.err.log`，等待循环增量跟随进 runtime.log；进程查询改纯单引号 + `[char]92` 运行时构造反斜杠 + Where 内 Name 过滤 + 10s 超时；判死需**连续 2 次**查询都找不到进程 | 重启应用生效；完整启动输出在重定向文件里可整段查看 |

| 启动时 `dev-launcher.legacy.ps1` 报 `ParserError: Unexpected token '-Level'`（定位到 corepack prepare 分支的 Write-Log 行），启动中断 | Write-Log 调用里把命名参数 `-Level WARN` 误写进了字符串括号内：`Write-Log ("…" -Level WARN)`，PowerShell 把它解析成对字符串的无效操作符而报语法错（2026-09-07 定位，仅当 pnpm 版本不一致且 corepack prepare 失败触发） | 已修：右括号移到字符串后：`Write-Log ("…") -Level WARN`，让 `-Level` 成为命名参数。排查同类错误：`grep -nE '\("[^"]*" -Level' *.ps1` |
| 壳内打开 ComfyUI 报「Command open_comfyui_window not allowed by ACL」（壳已重编、命令已注册、`remote.json` 已加 `core:default` 仍如此） | 根因在 Tauri 2.11 起的安全变更（tauri fix#15266，随 2.11.0 合入）：远程源调用**应用自建命令**一律强制走 ACL，**必须先在 build.rs 用 `AppManifest::commands` 声明命令**（生成 `allow-<command>` 权限条目），否则即便 `remote.json` 的 permissions 有 `core:default` 也无法命中应用命令 → 无授权被拒。`core:default` 只放行 core 插件命令，不含应用自建命令。附带影响：一旦启用 AppManifest，本地 splash 的自建命令（get_launch_status/get_app_url/get_launch_log/navigate_to_app）也随之受 ACL 管控，需补 splash 的本地授权能力 | 三处配合：①`build.rs` 改 `tauri_build::try_build(Attributes::new().app_manifest(AppManifest::new().commands(&[...全部命令])))`；②`capabilities/remote.json` permissions 追加应用命令授权 `allow-open-comfyui-window` / `allow-activate-main-window` / `allow-should-activate-on-launch`（main 远程窗）；③新增 `capabilities/splash.json` 给 splash 窗授 `allow-get-launch-status`/`allow-get-app-url`/`allow-get-launch-log`/`allow-navigate-to-app`（本地命令，防 AppManifest 打开后 splash 也被拦）。**新增应用命令要三处同步**：`build.rs` 的 AppManifest 列表、`capabilities/default.json`（main 本地源）、`capabilities/remote.json`（main 远程源）——少一处就是运行期「not allowed by ACL」。改壳层配置/构建脚本，须重编：`cd src-tauri; cargo build --release --features custom-protocol` |
| **ComfyUI 页签打开了，里面却是一片空白**（地址栏/CSP 都正常、日志无报错、看不出任何失败原因） | **未开 CORS 的 ComfyUI 对跨源请求返回 403，而宿主页判不出来**（ISSUE #310；成因在 2026-09-12 更正）：ComfyUI 未开 CORS 时挂 `create_origin_only_middleware()`，对 `Sec-Fetch-Site: cross-site` 或「回环地址下 Host 域名 ≠ Origin 域名」的请求**直接 403**（反 CSRF）——iframe 内嵌正是跨源请求，403 响应体为空所以一片白。**注意：成因不是 `X-Frame-Options: DENY`**（ComfyUI 与 aiohttp 都不发这个头，上一轮记错方向，导致绕道去另开窗口）。宿主页跨源读不到响应头、iframe 事件也不带原因，所以必须由服务端探 | 已修（判据见 12 §12.8.2）：① **开关握在自己手里** —— ComfyUI 由本应用 spawn，`buildSpawnArgs` 统一注入 `--enable-cors-header`（`withEmbedClearanceFlag`，幂等），跨源不再 403 并回 `Access-Control-Allow-Origin`，正常路径下必然可嵌；② 探测模拟 iframe 视角（**带 `Origin`**），按 `403` / `Access-Control-Allow-Origin` / CSP / XFO 判读，拿不到放行证据时按不可嵌处理；③ **打开方式只剩两档且都在同一窗口**：可嵌 → 内嵌页签；不可嵌 → 仍在页签里渲染可读说明（`ShellTab.blockedReason` + `TabBlockedNotice`），**不再另开独立窗口、也不跳系统浏览器**（用户要求「只要多页签」）。回归：`src/lib/comfy/comfy-embed.test.ts`、`src/lib/comfyui/lifecycle-derive.test.ts`、`src/app/(main)/settings/hooks/use-settings-page.test.ts`、`e2e/critical-flows.spec.ts`（两条都断言不弹窗） |
| ComfyUI 页签打开了，但里面是 Edge 的 **「已阻止此内容。请与网站所有者联系以解决此问题。」**（探测判「可嵌」、地址也对、日志无报错；同一地址在浏览器里能正常打开） | **拦下它的是嵌入方页面自己的 CSP**（ISSUE #310）：应用级页签把 ComfyUI 内嵌进主窗页面，而 `next.config.js` 的 CSP **没有 `frame-src`**——回退到 `default-src 'self'` 后，跨端口（127.0.0.1:3100 → :8188）即跨源被拒。与上一行（403/XFO/CSP frame-ancestors）的区别：那些由**被嵌方**响应头执行、服务端探得到；这一条由**嵌入方页面**执行，探测侧永远「一切正常」 | 已修（见 12 §12.8.4）：`next.config.js` 的 CSP 加 `frame-src 'self' http://127.0.0.1:* http://localhost:*`（应用页放行内嵌本地 ComfyUI；`frame-ancestors 'none'` 反点击劫持不变）。**两条死路勿再走**：①exe 同级 `{{shell.app.exe}}.manifest` 的 `per_app_arguments`（#445）——非 WebView2 官方机制，参数实测到不了浏览器进程，且 `build-launcher` 清空重建 `start-tauri/` 还会抹掉该文件，已移除；②`--disable-web-security`——只关同源策略、豁免不了嵌入方 CSP，实证无效，已放弃。改 CSP 后 dev server 需重启才生效（改 `next.config.js` 属「改了配置」，双击启动链路会自动重启 dev server）。门禁见 `tests/comfyui-embed-csp.test.ts`；不可嵌时页签说明里带地址供用户自查（`ShellTab.blockedUrl`） |
| **应用内的 ComfyUI 拖不进图片 / 工作流**（拖进去毫无反应；同一个 ComfyUI 在浏览器里整窗打开却可以；页签本身显示正常、日志无报错） | **宿主窗口的原生拖放处理器把 DOM 拖放事件吃掉了**（ISSUE #616）：宿主窗口默认挂 WebView2 的原生拖放处理器（wry 的 `drag_drop_handler_enabled` 默认 true）——Tauri 的 `disable_drag_drop_handler` 文档原文就是「This is required to use HTML5 drag and drop APIs on the frontend on Windows」。处理器一接手，Chromium 不再走自己的拖放路径，`dragover` / `drop` 不派发到 DOM，文件被换成 wry 的 `on_drag_drop` 回调，而本应用没有注册它。页签里的 ComfyUI 完全靠 `drop` 的 `dataTransfer.files`，所以「一点反应都没有」；**同一地址在浏览器里没有这层壳，所以拖放照常**——这条对照就是最快的判据 | 已修（见 12 §12.8.5）：主窗 builder 显式 `.disable_drag_drop_handler()`，把拖放交回 DOM。本应用**不消费**原生文件拖放（项目画布 / 工作流库的拖放都是页内拖元素的自定义 dataTransfer，壳侧也没有注册 `on_drag_drop`、没人监听 `tauri://drag-drop`），关掉是纯收益。**需重编 Rust 壳**（`cargo build --release --features custom-protocol`），只改前端跑旧二进制等于没改。门禁：`tests/comfyui-embed-csp.test.ts`。 |
| **工作流编辑器 / 画布整块白屏**，console 报 `ioApi.getState().xxx is not a function`（ISSUE #389） | **运行图落后于源码**：桌面壳长开时拉了新提交，页面没重载；store 实例在挂载时创建一次、其动作集合也随之定格，而动作本身会随热更新整体替换——旧实例缺少新声明的动作，直接调用抛错被 ErrorBoundary 接住。**注意**：源码里该动作是存在的（`tsc` 干净、单测通过），报错的是运行中的旧实例，不是代码缺陷 | 已修（两层）：① `callStoreAction` 把「能力不存在」当 L1 降级——跳过本次调用 + 一条可诊断告警，不再让一次时序问题把整块画布打白；② 新增「页面是否还跑着旧代码」的判据（`/api/dev/build-id`）与应用内通知（toast + 消息中心），把「重载一次即恢复」和「重载不会丢工作」直接讲给用户。见 §4.3 |
| **CI 的 E2E 起不来**：`Timed out waiting 180000ms from config.webServer`（本地 `pnpm start` 却像没事） | **`next start` 不认 `COMFYAPP_PORT`**：默认端口由 3000 改 3100 那次只改了 config/文档，`pnpm start` 仍回落 Next 默认的 **3000**，而 `webServer.url` 与 `baseURL` 都按 3100 等 —— 等满 180s 超时（2026-09-12 定位；同一处遗漏还让「本地手起生产服务」与配置对不上） | 已修：`pnpm start` 改为 `node scripts/start.mjs`，与 `scripts/dev.mjs` 对称（读 `.env` 的 `COMFYAPP_PORT`，再显式 `next start -p`）。**不要**把 `start` 改回裸 `next start`。参见 11 章 §11.3.1 |
| 设置页「打开查看 ComfyUI」弹出独立第 2 窗口且空白、无法关闭 | 旧方案用 Rust `open_comfyui_window` 在壳内另开一个 `comfyui` WebviewWindow；用户反馈这违背「像文件管理器多页签」的预期，且独立窗口可能空白/难关闭 | 已改为**同一主窗口内的应用级页签**（ISSUE #310/#200 又把页签搬到窗口标题行）：`shell-tabs-store` 管理页签，`ShellTabs` 在窗口顶部渲染页签栏，ComfyUI 以 iframe 内嵌。**「壳内独立窗口」兜底档此后已彻底移除**——用户明确要求「不要打开另一个窗口，我只要多页签的形式」；内嵌放行由启动参数 `--enable-cors-header` 保证（见上一行），判到不可嵌时也在**同一个页签**里给可读说明，不再弹窗。Rust `open_comfyui_window` 命令保留未删（无 UI 调用），避免动壳编译 |
| **打开全屏浮层（如「启动日志」全屏）后，标题行的页签与右上角的最小化 / 最大化 / 关闭整排点不动**（浮层本身没盖住标题行、视觉上标题行完全正常） | **几何让位只管「不被盖住」，不管「可点」**（ISSUE #310 第三次回归）：让位（`top-title-bar`）把标题行**让出来**，但标题行自己是流内元素（`z-index: auto`），任何**后出现在 DOM 里**的定位元素都会在命中测试里压过它。**第三方浮层不受本仓库让位规则约束** —— base-ui 的 Dialog 在 modal 打开时往 `body` 注入 `InternalBackdrop`（`div[data-base-ui-inert]`，`position: fixed; inset: 0; z-index: auto; pointer-events: auto`），铺满整个视口（含顶部 36px）。`elementFromPoint` 实测：遮罩赢下顶部条带，页签与窗口按钮全被吞 | 已修（判据见 16 §16.2.5 判据 4 与 12 §12.8.1）：刻度表新增最高档 `chrome`（2000，严格高于 `toast`/`popup`/`modal`），标题行取 `TITLE_BAR_CHROME_CLASS`（`~/lib/full-screen-layer`，= `relative z-chrome`），**每一个标题行渲染点各挂一处**——哪些文件在挂由下面那条门禁自己枚举，本文不抄名单。`relative` 不能省（`z-index` 对 `position: static` 不生效）。门禁 `check-title-bar-clearance.cjs` 补第二条规则：用到 `h-title-bar` 的文件必须同时带 `TITLE_BAR_CHROME_CLASS`；刻度关系由 `src/lib/shell/overlay-z.test.ts` 钉住。运行时验证：全屏日志打开时顶部命中的仍是标题行、其 computed `z-index` = 2000 |
| 页签栏占用了应用内的一块区域，而不是显示在窗口标题行（用户期望「像文件资源管理器那样」） | 应用内页签方案（上一条）只解决了「不另弹独立窗口」，页签栏仍渲染在**原生标题栏下方**，等于在应用内又占掉一条 40px 区域（ISSUE #310 / #200） | 已改为**自定义标题栏**：主窗口 `decorations: false` 关掉原生装饰，页签栏与标题行合并为同一条横条——页签 + 拖拽空白区 + 最小化/最大化/关闭。配套：①`TitleBar` 渲染标题行，拖拽区用 `data-no-drag` 标记排除页签/按钮（点击不被拖拽吞掉），双击空白处最大化/还原；②窗口动作（`startDragging`/`minimize`/`toggleMaximize`/`isMaximized`/`close`）统一封在 `src/lib/shell/window-controls-client.ts`（浏览器降级为空操作），最大化状态用 `onResized` 订阅同步；③`capabilities/{default,remote}.json` 各补 5 条 `core:window:allow-*` 权限；④浏览器 / dev 无原生标题栏可让位，`shouldUseTitleBarTabs` 判据退回应用内页签栏。**改的是 `src-tauri/src/**` 与窗口配置，必须重编壳**：`cd src-tauri; cargo build --release --features custom-protocol`。回归测试见 `src/lib/shell/title-bar-derive.test.ts` |
| **打开全屏视图（设置 / 工作流编辑器 / 脚本编辑器 / 消息中心）后，页签整条消失、切不回其它页签** | **全屏视图仍按 `fixed inset-0` 铺满整个视口，把标题行（页签栏）盖住**（ISSUE #310 回归）：页签搬到窗口标题行之后，「全屏」的坐标系变了——标题行是**应用级 chrome**，任何视图都不该盖它；而应用内那些「全屏视图」的 `inset-0` 是相对**整个视口**定位的，于是页签被自己的视图盖掉，用户只能先关掉当前视图（实测：设置页打开后顶部只剩设置自己的 header，主应用页签不可见也不可点） | 已修：新增 `src/lib/full-screen-layer.ts`（判据）+ `src/components/studio/fullscreen/FullScreenLayer.tsx`（视图层），全屏视图的定位从 `fixed inset-0` 改为 `fixed top-title-bar right-0 bottom-0 left-0`——**让出标题行、铺满其下方的内容区**（`bottom-0` 必须显式，否则靠内容高度撑开、拉伸不到底）。接入点：`SettingsOverlay`（含 loading / error / 未就绪三态）、`WorkflowEditorInner`（loading / error / 主态）、`WorkflowCanvasEditor` 崩溃兜底、`WorkflowLibrary` 动态加载占位、`ScriptMarkdownEditor`、`MessageCenterPanel`、`WorkflowCanvasSettings` / `ProjectCanvasSettings` 抽屉、`ProjectOutputs` 元数据抽屉。**踩坑**：tailwind v4 只有 `--spacing-<name>` 命名空间能生成间距类，自定义名 `--title-bar-height` **产出 0 个类**（全屏视图会静默退回 `top:auto` 继续被盖住）——标题行高度因此定为 `--spacing-title-bar: 2.25rem`，标题行渲染点的 `h-title-bar` 与全屏视图的 `top-title-bar` 同取这一处。回归测试见 `src/lib/full-screen-layer.test.ts` 与 `e2e/critical-flows.spec.ts`（「打开设置后应用页签仍可见可点」，用 `elementFromPoint` 断言顶部命中页签栏） |
| **打开居中弹窗（应用日志 / 执行日志 / 任务详情 / 模型库…）后，页签与右上角的关闭按钮被挡住** | **同一处回归的第二形态：首轮只改了「全屏视图」，弹窗类浮层仍是 `fixed inset-0`**（ISSUE #310 二次回归）。页签搬到窗口标题行后，任何铺满**整个视口**的浮层都会盖住标题行；而弹窗是全项目最通用的写法（25 个文件），逐个文件手改必然再漏——用户实测：打开「应用日志」后页签与右上角关闭按钮同时不可见、不可点 | 已修（判据与门禁见 12 §12.8）：① 全屏视图与模态弹窗统一经 `overlayClass(kind, extra)` / `fullScreenLayerClass(z, extra)` 取让位定位（顶部 `top-title-bar`），不再手写 `fixed inset-0`；② 接入 21 个浮层（应用日志、执行日志 ×2、任务详情、视频队列、模型库 / 标签、来源、删除工作流、产出预览、调试链路、`ModalDialog`、设置页两个弹窗、工坊 API 渠道 / LLM 上下文、节点设置、右键菜单 / 项目切换 / 种子模式遮罩、工作流库元数据编辑、`ui/dialog` 与 `ui/sheet` 遮罩）；③ **新增硬规则门禁** `scripts/gates/check-title-bar-clearance.cjs`（pre-commit 的 D 组「标题行让位硬规则」；流水线同名那一步已随 ISSUE #623 删除），`src/components/**`、`src/app/**` 里出现 `fixed inset-0` 即阻断，避免再靠人肉逐个文件翻。豁免仅 3 条（判据模块、注释引用、装饰背景层），见脚本内 `EXEMPT`。回归测试见 `src/lib/full-screen-layer.test.ts`、`tests/check-title-bar-clearance.test.ts`、`e2e/critical-flows.spec.ts`（新增「打开应用日志面板后应用页签仍可见可点」，已反向验证：改回 `inset-0` → 用例失败） |
| **打开错误页后右上角的关闭按钮不见了 / 点不到**（用户原话：_这个界面会挡住右上角的关闭按钮_） | **同一处约束的第三个形态：首轮只想了「浮层」，路由页不在射程里**。`src/app/error.tsx` / `global-error.tsx` / `not-found.tsx` / `loading.tsx` 写的是 `min-h-screen` —— 壳里它就是 `100svh`，**从视口顶起算**，而那条 36px 的标题行（含最小化 / 最大化 / **关闭**）恰好就在视口顶部。它偏偏出现在「页面已经出错」的时候：此刻关闭窗口往往是从用户角度唯一还想做的事。门禁此前只数 `fixed inset-0` 与锚定浮层，**路由页一个字都不在射程里**，所以本地钩子、评审、构建全绿 | 已修（判据与门禁见 12 §12.8.1）：新增 `FULL_PAGE_CLEARANCE_CLASS`（`~/lib/full-screen-layer`，= `min-h-0 h-full overflow-y-auto top-title-bar`）——**页面在流内，不该用 `fixed` 让位**，「整屏」= 铺满标题行下方的内容区、页面自己滚（内容一高才不会被裁在视口外；`min-h-0` 是因为 `ShellTabs` 那个 `flex-1` 容器的默认 `min-height: auto` 会把滚动条顶没）。接入 4 处：`app/error.tsx`、`app/global-error.tsx`、`app/not-found.tsx`、`app/loading.tsx`（登录页已随登录流程一并移除）。门禁 `check-title-bar-clearance.cjs` 补**第三条规则**：`src/app/**` 里出现 `min-h-screen` / `h-screen` / `h-svh` 之类视口高度字面量即阻断（注释行豁免 —— 文件里讲「从前写的是什么」是正常的）。回归测试见 `tests/check-title-bar-clearance.test.ts`（新增 4 条）与 `src/lib/full-screen-layer.test.ts` |
| **「让出标题行」修过了，错误页/404 右上角的关闭按钮**还是**不见了**（用户原话：_这个处理过，为什么现在还是有问题，还是会盖住_） | **上一次修在一个错误的前提上**（同一处回归第二次修正）：错误页 / 404 / global-error / loading 是**路由段 boundary**——它们一显示，替换掉的是 `app/layout` 的**整个 children**，`ShellTabs`（含 `TitleBar` 与右上角三个窗口按钮）**整个卸载**。`FULL_PAGE_CLEARANCE_CLASS` 的 `top-title-bar` 让出的是一条**不在 DOM 里**的标题行：按钮不是被盖住，是整排消失，而「页面出错了」的时刻往往正是用户唯一想关窗的时刻 | 已修（第二次修正）：整屏路由页**自带**精简标题行。新增 `components/studio/WindowTitleBar.tsx`（拖拽区 + 最小化/最大化/关闭，无页签 —— 页签属 `ShellTabs` 的应用内状态；复用 `window-controls-client` / `title-bar-derive` 判据不重写；自带 `TooltipProvider`，global-error 拿得到提示）与 `components/studio/ShellFullPage.tsx`（`data-shell` + 标题行 + `flex-1 min-h-0 overflow-y-auto` 内容区，高度取 `h-dvh` —— 门禁第三条只禁 `src/app/**` 的视口高度字面量）。4 个整屏路由页全部接入；`WindowTitleBar` 与 `TitleBar` 共用 `data-slot="title-bar"`，e2e（`overlay-boundary.spec.ts`）判据不变。回归测试 `src/components/studio/WindowTitleBar.test.tsx`（壳态三按钮齐备 / 非壳态整条不渲染）。**教训**：「让位」判据的前提是 chrome 还在 DOM 里 —— 替换整棵 children 的路由页没有这个前提，它的正解是自带 chrome，不是让位 |

| **安装包里带着开发机的密钥与数据库**（用户/评审都看不出来：构建不报错、CI 全绿、体积护栏也只挡 GB 级） | **产物卫生靠「剔除目录名」的清单，而这两样是文件**（ISSUE #489）：`next build` 把仓库根的 `.env`（Next standalone 的环境加载是**无条件复制**，`outputFileTracingExcludes` 实测删不掉）与 `db.sqlite`（动态路径 tracing）复制进 `.next/standalone`，`scripts/build-desktop.mjs` 的噪声清单只剔目录名 → 随 static 被编译期内嵌进 exe。**CI 不跑 `build-desktop`（也不该跑）**，而触发条件是「开发机有真实 `.env`」——正是 `run-local.ps1` 自动生成 `.env` 的那些机器 | 已修（§7.3）：`outputFileTracingExcludes` 补 `./db.sqlite*`（实测有效）与 `./.env*`（尽力而为）；新增 `scripts/standalone-private-inputs.mjs` 作剔除清单的单一实现，`pnpm build` 收尾与 `build-desktop` 组装后各剥一次；`scripts/gates/check-standalone-contents.cjs` 的禁忌清单补「开发机私有输入 / 开发库文件」并把范围扩到 `src-tauri/static`；门禁见 `tests/dist-artifact-hygiene.test.ts` |
| 想修 `src-tauri/static` 那条红，却发现**从任何一侧都进不去**：`pnpm build` 直接 exit 1（`[static] 顶层出现白名单外的条目 N 个` + 必备件缺若干），而 `node scripts/build-desktop.mjs` 的 1/4 第一步就是跑 `pnpm build` | **卡的是装配顺序，不是产物坏了**：`check-standalone-contents.cjs` 只要 `static/server.js` 在，就把那一层当**真产物**逐条判——半截装配必然红；而唯一能把这层装对的 `build-desktop.mjs` 又先跑这道正红的判据 ⇒ 两侧互为前提、互相拦死。**那道判据没有错**，错在拿上一轮留下的半截目录当基线 | 走 sanctioned 入口 `tools/build/rebuild-static.ps1`（逻辑层 `tools/scripts/rebuild-static.ps1` 就两步：先 `Remove-Item -Recurse -Force $STATIC_DIR`、再 `node scripts/build-desktop.mjs`）——**先清再建**是唯一出口。禁止为了让 1/4 变绿去删/放宽那道判据，也别手跑 `build-desktop` 却不清理。`/src-tauri/static/` 是忽略项、`git ls-files` 为 0，删掉不丢任何入库内容；跑完 `git status` 应当仍然是干净的（自定义 `distDir` 才会让 `next build` 去改写 `tsconfig.json`，默认链路不会） |
| **`pnpm build` 走到收尾几步停住**：报 `[standalone] 顶层出现白名单外的条目 N 个`（或「src/ 下出现未逐文件登记的条目」），而代码与依赖都没动（ISSUE #1217） | **不是构建新坏了，是那道判据开始真跑了**：#1217 之前 `scripts/gates/check-standalone-contents.cjs` 只在人手与 `build-desktop` 里出现，而那些入口都没人在按时的位置跑它 —— 于是「一条早就写好的产物判据在 master 上红了很久没人看见」本身就是这条 issue 的症状。同时 Turbopack 这条链上 `outputFileTracingExcludes` 的整目录条目**实测一条都不减**（第三件事之二的 A/B：同一份清单在 webpack 下把 40 个顶层条目砍到 10 个、在 Turbopack 一条都不减；那句旧机制表述「Turbopack 不读这份键」已在同节订正——两个键在 Rust 侧按路由实现，只是本仓这批杂质不走路由 trace 那一路），所以产物层换成**顶层默认拒绝**之后，以前「没人把它列进黑名单就静默出去」的目录必然被点名 | 先读红话点名的条目，再按它给的两条路走：① 那东西**确实**是运行期要读的 → 同批改两处（剔除侧 `STANDALONE_ALLOWED_TOPLEVEL` / `STATIC_ALLOWED_TOPLEVEL` 与判据侧同名清单，两份逐字同源由 `tests/dist-artifact-hygiene.test.ts` 核对）并写清「谁在运行期读它」；② 不该出去（绝大多数）→ 什么都不用改，跑一次 `node scripts/standalone-private-inputs.mjs` 看它被剔掉即可。**别为了变绿往判据那侧加一项**，也别去补 excludes —— 实测它在这条链上不做减法。口径见 §7.3 |

| **面板里的错误日志带着密钥原文**（pino 流里明明是 `[Redacted]`，落盘的 `app-runtime.log` 里却是明文） | **ERROR 镜像是一条独立落盘通道，不受 pino `redact` 保护**（ISSUE #489）：`src/server/lib/logger.ts` 的镜像在取不到 `msg`/`err.message` 时用 `JSON.stringify(payload)` 整包兜底；而 `REDACT_PATHS` 的 `*.secret` 只匹配「属性名恰好叫 `secret`」，`BETTER_AUTH_GITHUB_CLIENT_SECRET` 这类 `*_SECRET` 命名一条都不命中——pino 的通配语义也表达不了「名字含 secret」（`*secret`/`*_SECRET`/`*secret*` 实测全无效，`*` 会把整条记录连 `msg` 打成 `[Redacted]`） | 已修（规范 07 §7.18.2.1）：镜像不再整包透传（无可读文案时只输出键名清单），并新增**值形状守卫** `redactSecretShaped()`——在日志写入边界擦掉 PEM 私钥块 / JWT / 高熵串，不问字段名因而覆盖「名字无法穷举」的密钥；`Error` 保形 |
| **照文档 `cp .env.example .env` 走完，`pnpm dev` / `pnpm start` 仍然起不来** —— 输出里先出现 `- Local: http://localhost:<port>` 与 `✓ Ready in 77ms`，**之后**才抛 `Failed to load next.config.js` + `Invalid environment variables`（或 `MissingEnvFileError`）；提示里的小贴士还让去「双击 `tools/start/run-local.ps1`」（Linux / macOS 上不存在） | **两层叠加，且失败时机误导**（ISSUE #489）：① `.env.example` 里 `BETTER_AUTH_SECRET` 与两个 `BETTER_AUTH_GITHUB_*` 就是**空串**，而 createEnv 配了 `emptyStringAsUndefined: true` —— 空串等价于「没给」，于是照文档 cp 出来仍是 `Invalid environment variables`，看不出是「值留空」；Windows 侧一直有 `prepare-local-run.ps1` 第 4 步自动补齐，**Linux / macOS 没有任何等价物**。② `src/env.js` 的校验发生在 Next 加载 `next.config.js` 的阶段，而 Next 会**先**打印 Local 地址与 `✓ Ready` —— 用户读到的是「起来了但报错」，真相是端口无人监听。**只探首页会误判**：同族形态里「服务其实没起」比「起来后 500」更难分辨 | 已修（§9.1 / §9.2 第 6 条）：新增 `scripts/devtools/env-init.mjs`（`pnpm env:init`，与 `.ps1` 同口径生成随机密钥 + OAuth 占位值，幂等、不覆盖既有配置）与 `scripts/devtools/env-preflight.mjs`（`dev.mjs` / `start.mjs` 共用，**在起 Next 之前**判「文件在 + 三项非空」，失败即打印可行动作并非零退出 —— 不再出现「先 ✓ Ready 再崩」）；**同族还有 `scripts/db/db-schema-state.mjs` 在起 Next 之前探哨兵表**（`.env` 就绪后，schema 未推时同样早退并打印可行动作，两条预检各查各的、并列挂在 `dev.mjs` / `start.mjs`）；缺文件提示里不再夹带任何 `.ps1` 入口。回归测试见 `tests/linux-env-bootstrap.test.ts`（真跑两个脚本；反向验证：还原旧入口 / 去掉预检，对应用例必失败） |
| **standalone 起得来、页面全 200，但每个 API 路由都 500**（报错是 `Failed to load external module …/app-route-turbo.runtime.prod.js`，看起来像业务/数据库/鉴权问题） | **Turbopack 对动态 `require("next/dist/compiled/next-server/<name>.runtime.prod.js")` 字符串的追踪不完整**（ISSUE #489）：只追到被 middleware 图带上的 `app-page-turbo`，`app-route-turbo`（所有 `route.ts` 都要它）一条 `.nft.json` 都没有 → standalone 的 `next-server/` 只有 3 个文件（仓库里 74 个）。构建期静默、CI 只跑 build，而本仓库 `next start` 与 `output: standalone` 不兼容，**没有任何常规门禁会去启动 standalone** | 已修（§7.4）：`next.config.js` 顶层补 `outputFileTracingIncludes`（`./node_modules/next/dist/compiled/next-server/*runtime.prod.js`，实测 +26 文件 / ≈2.6MB，API 全恢复 200）；`tests/standalone-runtime-completeness.test.ts` 锁配置与产物缺件；`check-standalone-contents.cjs` 加**反向**检查「必须有的」运行时脚本 |
| **安装包里带着 `AGENTS.md` 内部规范全文与整套 `scripts/` 门禁脚本**（解包即得；产物护栏却报「✓ 产物干净」） | **产物卫生清单的漏项**（ISSUE #489，与上面「密钥进包」同源、同一通道）：护栏 `FORBIDDEN` 只列了 `docs/*.md` / `src/**/*.test.*` / `changelog.d/*.md` / `.env` / `db.sqlite*`，**根级 `.md`、各 `*.config.*` 与整个 `scripts/` 一条都不匹配**；`build-desktop.mjs` 的 `STATIC_NOISE` 又**只剔目录名**——这些是文件，于是随 static 被编译期内嵌进 exe | 已修（§7.3 末节）：`stripDevArtifacts` 走**白名单**（`scripts/` 只留运行时真的会读的那几个（`install-comfyapp-helper.ps1` + 编排器 `dev-launcher.mjs` 与其运行期依赖），新增脚本默认不进产物；嵌套条目逐项登记，禁止目录级放行），根级文件黑名单逐项点名；产物护栏加 `ALLOWED_SCRIPTS` 同款白名单 + 判据锚 `^` 不误伤 `node_modules` 里的同名 README/tsconfig |
| **`pnpm test` 随机非零退出**（`Test Files N passed` / `Tests M passed / 0 failed` 全绿，退出码却来自 `Unhandled Errors`；每次点名的文件都不同） | **游离的异步链路在用例结束后才 resolve/reject**（ISSUE #489）。已实测三处同族（都是「与报错点名的文件毫无关系」的失败）：① `use-model-library.ts` 的 `listQ.refetch().finally(() => setLoading(false))` 在 jsdom 环境拆除后才 resolve，触发 React 更新调度去读不存在的 `window`（`ReferenceError: window is not defined` @ `resolveUpdatePriority` / `dispatchSetState`）；② `use-custom-nodes-settings.ts` 的「完成后提示停留 800ms」`setTimeout` 同源；③ `runner-state.ts` 的 `schedulePersistLogs` **防抖定时器不属于任何生命周期**，清空内存 state 后仍在 200ms / 1500ms 后打到已 `vi.mock` 撤销的 repository（`TypeError: taskRepository.replaceLogs is not a function`）。`cleanup()` 只卸载组件、**不会取消已发出的 promise 与已排的 timer** | 已修：① 两处 hook 加卸载标记（先判存活再 setState）；③ 新增公共取消 API `cancelPersistLogs`，用例在 `beforeEach` **与** `afterEach` 两头都掐（只在 `beforeEach` 清，定时器会在「本用例结束后、下个 `beforeEach` 之前」的窗口里触发）。回归：`use-model-library.test.ts` 用「卡住回包 + 放行后记账」把偶发变**必现**（只统计更新调度栈的 `window` 读取，避开 react-query / tRPC 的 ambient 读取噪声），`reaper-decisions.test.ts` 锁「取消后不再有排期」。反向验证：还原任一实现即挂 |
| **host 模式任务停在队列「等待执行」**（界面不推进；#4604 前无失败出口） | `COMFY_EXECUTOR=host` 时启动入口**有没有这一步**：`dev-launcher.mjs`（编排链里那一步）与 `standalone-runtime.mjs`（桌包）会按开关拉起 `scripts/executor-host.mjs`。两个裸入口**都曾漏过**：`scripts/start.mjs`（ISSUE #1767，e2e 的 `CI=1` 档 webServer 跑的就是它）与 `scripts/dev.mjs`（`pnpm dev` / `tauri dev` 的入口，`beforeDevCommand` 就是它；后续同批收掉）—— 行标了 host 归属没人领，inline 片的回收器也刻意不跨片误杀（ISSUE #1204），现场因此是「一直不动、排队数一直涨」而不是报错 | 四个入口**自 2026-10 起全部接线**，任一入口起 host 都会打「executor-host 已启动（PID …）」并落 `log/current/services/executor-host-{stdout,stderr}-<时间戳>.log`；`log/current/services/executor-host.log` 尾部有 `mode=runtime` → `inject-ok`。判据见 `tests/executor-host-spawn.test.ts`（源码级断言：四个入口都调了共用件、两个裸入口那次调用排在起 Next 之前），共用件为 `scripts/launcher-core/executor-host-spawn.mjs`。**#4604 起排队行有了失败出口**：宿主每 5s 写心跳文件（`log/current/services/executor-host-heartbeat.json`，`COMFYAPP_HOST_HEARTBEAT` 可覆盖），Next 侧 reaper 按心跳判活——心跳停止（宿主崩溃 / boot 失败 / 没拉起）即代宿主把本片 `QUEUED` 行落 `FAILED`（原因「执行宿主已退出」并指向宿主日志），不再无限等；判据见 `tests/reaper-dead-host.test.ts`。详见 [执行器宿主指南](../guide-executor-host.md) |
| **重启后排队中的任务变成「任务卡在队列超过 Ns…请重新执行」**（不是被领回续跑）——**已修，见下一格** | pull 模型下 `QUEUED` 已经是健康的等待态（等槽 / 等宿主起来 / 等 ComfyUI 就绪），而 reaper 的 `STALE_MS=30s` 死信规则仍按旧形状判它；首扫在 `startReaper()` 里当场发起、排在领取循环第一拍（≥1.5s，还要过 WS OPEN 门控）**之前**，于是 aged>30s 的遗留行必输——实测同一个新宿主先数出 `hostShardQueued=1`，1.4s 后打出 `marked 1 stale QUEUED task(s) as FAILED`，说的就是这一行。重启间隔压到 30s 以内时同一批行能被新宿主领回并跑到 `SUCCEEDED`（`claimedAt` 由新宿主写）。机制与实测时刻见 [执行器宿主指南](../guide-executor-host.md) 的「崩溃恢复」段；判决语义的收口另记 ISSUE #1204 | 已按 ISSUE #1204 收口（选项 (b)「收窄判决」）：`reapStaleQueuedTasks` 的候选集从「本片 + aged + 无 `promptId`」换成「**不属于任何已知归属片** + aged + 无 `promptId`」，本片内 aged 的排队行是健康的等待态、交给领取循环。改完同一份取证脚本（间隔 48s，同两行 host 载荷）：新宿主 boot 后 `q2-scan hostShardQueued=1`、宿主日志零条 QUEUED 判死、遗留行被领回并 `SUCCEEDED`；RUNNING 那条对账不受影响（同批量到 117s 两轮收口）。**没有**去挪 boot 顺序——那只把窗口从 0 挪到「领取节拍 + WS 就绪」，根因还在 |
| **`executor-host` boot FAILED、exit 1**（launcher 显示已启动但日志随即静默） | 运行时注入链任一步失败都会大声退出。dev 下几乎都是 `DATABASE_URL` 指向不可达路径、或 `.env` 库地址与进程 env 不一致；产物（桌包/standalone）下多一种：**按内容**选到了预编译运行时图却起不来——缺 `scripts/executor-host.runtime.mjs` = 那份产物是旧构建（同批判据：`scripts/executor-host.build.json` 在不在），externals 解析不到 = 裁剪版 `node_modules` 里没有 `@libsql/client` / `ws` / `pino` 其中之一。两条都在 `pnpm build` 收尾的冒烟里当场拦（机制见 §7.5），不会等到运行期才暴露 | 看 `log/current/services/executor-host-stderr-<ts>.log` 的 FAILED 行原文；dev 下先核 `DATABASE_URL`（进程 env → .env 回读 → 默认，与 Next 同判据），桌面包场景把开关删掉即回 inline |
| **桌包任务安静留在队列 / 宿主中途退出** | 桌包默认 host（未设 `COMFY_EXECUTOR` 即 host；显式 `inline` 回退），**开关来源仍是壳进程的环境变量**（载荷不含 `.env`，硬规则 17）；两种装配问题会伪装成队列不动：壳起的还是 `server.js`（旧载荷 / 没重编壳）、或宿主件 / 监督者件被剪枝误删 | 按壳日志三行定性：`executor mode=host` → `host pid=… out=… err=…` → 宿主自己那份 `log/current/services/` 里的 `boot pid=` / `runtime inject-ok`。三行都没有 = 壳还在直接起 `server.js`；`executor mode=inline` = 显式回退或开关被继承（删掉该环境变量重启即回默认 host）；`host SKIPPED` = 载荷缺宿主件或监督者件，重跑 `node scripts/build-desktop.mjs`。**宿主中途退出由监督者（`executor-host-supervisor.mjs`）立即重启**，重启读数落 `executor-host-stdout-*.log` 与 `executor-host.log`；新宿主 boot 后按 promptId 向 ComfyUI 接管在飞任务（成功恢复产物、失败落终态、仍在跑保持 `RUNNING` 逐拍复核），**不降级回 inline**。见 §7.6 与[执行器宿主指南](../guide-executor-host.md) |
| **桌包里照「建议」把解释器填进设置页、点「重试」，报的还是同一个空值路径** | 第 6 层缓存归属：`data/app-settings.json` 由内嵌 server 写、由执行宿主读，而 `getSettingsSync()` 旧实现命中进程内缓存就永不重读，宿主把第一次读到的空值钉死（已修：缓存按文件指纹 `mtimeMs` + `size` 失效，见 §7.6） | 自查两条就够定性：① 载荷根的 `data/app-settings.json` 里 `comfyCliPython` 是不是真写进去了（设置页保存写的是**载荷根**，不是开发检出的 `data/`）；② 宿主日志里那一行的解释器路径是 `<载荷根>\python-venv\…`（空值兜底落点）还是设置里那个绝对路径。仍拿空值 = 指纹失效这一层被绕过了（检查有没有人在调用点又加了一层自己的缓存） |
| **桌包壳日志出现 `host exited code=1`，宿主 stderr 是 `unable to determine transport target for "pino-pretty"`** | 载荷运行期没把 `NODE_ENV` 定成 production：`src/lib/core/logger.ts` 在非 production 分支给 pino 挂 `pino-pretty` worker transport，而那是 devDependency、两层产物里都没有（`server.js` 自己会补这一项，宿主不经过它） | 判据一行：宿主 stderr 有这一句 = 运行期 env 装配被绕过（检查 `buildStandaloneRuntimeEnv` 是否还在 `...env` **之后**给 `NODE_ENV`）。反向注意：`pnpm build` 收尾的冒烟**看不见**这一条，它跑在仓库里、模块上溯会撞到仓库的 dev 依赖。见 §7.6 |
| **桌包任务被大声判 FAILED，行上写「未找到 comfy-cli Python 解释器：…\python-venv\comfy-cli\Scripts\python.exe」** | 桌包不随包 Python 与 comfy-cli（百 MB 级环境不该随包），而设置项留空时执行链退回 `<cwd>/python-venv/comfy-cli/…` 这个开发检出落点 | **判据看设置项而不是环境变量**：「设置 → 创作后端 → comfy-cli 解释器」填一个装好 comfy-cli 的 Python 绝对路径 → 保存 → 点「重试」。`COMFY_CLI_PYTHON` 只是这一项的**默认值**（与 `COMFYUI_PATH → comfyuiPath` 同形），填了设置页就以设置页为准。行上的「建议」按形态分叉：桌包指设置页那一项，开发检出给 venv 三条命令（`src/lib/comfyui/comfy-cli-python.ts`，判据是 `pnpm-lock.yaml` 在不在）。见 §7.6 |
| **影片一直停在「生成中」（`GENERATING`）：进度不动也不判失败；或停在「合成中」（`COMPOSING`），连界面上的「重新合成」都点不动** | 监看循环 `void watchFilm()` 只活在当前进程里，Next 重启（dev 热编译 / 桌包重启）就把它弄丢，而镜头对应的任务还在库里由执行侧推进 —— 没人监看就是永不收口。`COMPOSING` 那一格另有原因：`composeFilm` 一见到 `COMPOSING` 就早退，唯一出口被自己的状态挡住了 | 5-A 之后由 `src/instrumentation.ts` 里**唯一一处** `resumeStalledFilms()` 在起表后续跑：`GENERATING` 接回监看（行日志留痕「进程重启后续跑监看」）、`COMPOSING` 判 `FAILED` 并把「重新合成」接回来。dev 下 instrumentation 懒编译；#4137 起 `register()` 只串行等产物搬迁与流捕获两步，五支启动分支（含 film 恢复）**并行踢出、不阻塞服务就绪**（分支耗时落进 app-runtime 日志的 `[boot]` 汇总行）——编译完成前短暂看到旧行还在原状态属正常，不是没接上。同一部影片至多一条循环（在飞表在 `globalThis.filmWatchInFlight_v1`），判据见[执行器宿主指南](../guide-executor-host.md)与 ADR §19 |
| **桌包里任务其实已经跑完，界面却一直显示「生成中」，而且队列从此不再往前走** | 终态那一次库写失败被咽掉了：`fireAndForget(fail(…))` 只留一行 WARN（且日志里只有 drizzle 的 `Failed query`，原因在 `error.cause` 上没落地），既不重试也没人接管 ⇒ 那一行永久 `RUNNING`、`pendingDispatch` 还占着槽位（并发上限 1）把整条队列一起卡住。写失败的来源通常是**另一个进程的写锁**（桌包里内嵌 server 与执行宿主同开一份 WAL 库，而两侧连接都没设 `busy_timeout`） | #1250 之后：① 日志里的原因带 `SQLITE_BUSY` 这类错误码了（`src/lib/sqlite-error.ts` 沿 cause 链取值）；② 状态那一次写按 `TERMINAL_DB_WRITE` 退避重试（4 次、累计只等 280ms），只认锁族错误，`no such table` 一类真故障一次都不重试；③ 穷尽后 `forgetTaskClaimEntirely()` 把本进程对这一行的**四样足迹一次摘干净**并 kick 队列 —— 回收器那句「本进程没有足迹 ⇒ 真孤儿」读的是 `pendingDispatch` / comfy-cli 子进程 / `executedWorkflow` / `settled`，**只归还槽位不够**（实测过：只归还时那一行停了 11 分钟、22 轮回收全打 `checked` 空转）；接管不需要再写一次库，写库正是失败的那件事。④ 库级 PRAGMA 四处同源（`src/lib/sqlite-pragmas.ts`），等锁预算则走 `createClient({ timeout: 250 })` 只在宿主那一侧 —— 开机 PRAGMA 覆盖不到池里后开的连接（实测 11ms 秒抛），判据与量具都在 `tests/sqlite-pragma-sites.test.ts`。自查顺序：先看宿主 stdout 有没有「写库撞锁，按预算重试」/「本进程不再认领这一行」，再看 `log/` 里两侧连接的写是否在同一秒；**执行链上所有库写捕获点**（领取 / 等待提示 / 两条回收器 sweeper / 续跑 kick / 七处收口异常）现在都自带 `（SQLite: CODE / 原因）`（`sqliteAwareErrorText`，ISSUE #1262 的第一步），拿不到码时明写「原因未取到」而不是留空白；若行一直停在 `RUNNING` 而 stdout 里已经有「不再认领」，先查回收器那句判据读的足迹还有哪一样没摘。见 §7.6 |
**hook 里一条脱离组件生命周期的游离 promise 链**（ISSUE #489）：`src/components/studio/hooks/use-model-library.ts` 的 `listQ.refetch().finally(() => setLoading(false))` 在测试结束（jsdom 环境已拆）之后才 resolve，于是 setLoading 触发 React 更新调度、去读已不存在的 `window` → `ReferenceError: window is not defined`（`resolveUpdatePriority` / `dispatchSetState`）。`cleanup()` 只卸载组件、**不会取消这条已发出的 promise**。谁被点名只取决于谁的 MSW handler 回包慢一拍 → 报错文件每次不同（实测 65 轮里 4 轮，约 6%） | 已修：hook 加 `aliveRef` 卸载标记，`.finally` 先判存活再 `setLoading`；回归 `src/components/studio/hooks/use-model-library.test.ts` 用「卡住回包 + 放行后记账」把偶发变**必现**（只统计更新调度栈的 window 读取，避开 react-query/tRPC 的 ambient 读取噪声）。反向验证：去掉 aliveRef 判定 → 本条挂（0 vs 10） |
| **双击桌包后窗口一直停在启动页，壳日志里没有 `[sidecar]` 行（或报 `standalone 载荷缺失`）** | standalone 那三层装配任一层断掉：① `tauri.conf.json` 没声明 `bundle.resources` → 安装目录里根本没有 `static/`；② 声明了但 `src-tauri/static` 是空的/旧的（没跑装配步）；③ 载荷在但 sidecar 找不到（打包器落 `node.exe` 在资源根，不是 `binaries/` 子目录） | 看安装目录：`static\server.js` 与 `node.exe` 都在才算装配完整；缺任一件先跑 `node scripts/build-desktop.mjs` 再 `pnpm tauri build`。**改了壳侧路径必须重编壳**（硬规则 5，带 `--features custom-protocol`）。机制与实测证据见 §7.6 |
| **桌包页面正常打开、接口全 500，`/api/health` 回 `db:"empty"` 且 hint 写着「执行 pnpm db:push」** | 首启没建表：载荷只带生产依赖，`drizzle-kit` **不在其中**，桌包用户既没有 pnpm 也没有检出（ISSUE #1216 实测）。这不是业务 bug，是产物缺 `schema.sql` | 判据一行：载荷根（安装目录的 `static\`）有没有 `schema.sql`。没有 = 装配步被跳过，重跑 `node scripts/build-desktop.mjs`；有而仍 500 = 看入口日志里 `schema bootstrap` 那一行是否报错（入口只在**零表**时应用 DDL，已有库不会被重建）。见 §7.6 |
| **桌包里 server 起不来，壳日志出现 `[sidecar] Error: Cannot find module '@swc/helpers/_/_interop_require_default'`（require stack 指向 `next/dist/server/config.js`）** | 载荷**不是自包含的**：`.next/standalone/node_modules` 的顶层条目是指向仓库 store 的绝对软链，`cpSync({dereference:true})` 摊平后兄弟包失联——看起来像产物缺件，实际是布局语义没搬过来（§7.6 第 3 层） | 判据：`static\node_modules\.pnpm` **还在** = §载荷实体化 被跳过。重跑 `node scripts/build-desktop.mjs`，它会在实体化后真解析三个启动路径上的模块、解析不到就构建失败（不会让你带着坏载荷出一个安装包） |
| **壳日志出现 `[sidecar] Error: EISDIR: illegal operation on a directory, lstat 'F:'`（`path` 只有盘符）** | 桌包把 `resource_dir()` 的绝对路径当**参数**交给了 node：Windows 上 `current_exe()` 返回 `\\?\` verbatim 路径，Rust 侧 `exists()` 正常、node 却在 `\\?\F:` 处断开。只在真桌包形态下才走到（开发检出走 prebuilt） | 运行目标必须是**相对载荷根**的形态（`SIDE_REL_RUNTIME_ENTRY` / `SIDE_REL_SERVER`），`cwd` 已给到载荷根；判据在 `standalone_payload_tests`（把绝对路径再传一次即红）。见 §7.6 第 2 层 |
| **安装完成后双击图标没反应 / 窗口永远停在启动页，壳日志写着 `launch mode=""，跳过 standalone sidecar`** | 第 6 层：`COMFYAPP_LAUNCH_MODE` 原本只在「壳自己编排」那条链里写，而那条链的判据要求项目根推得出来；安装目录里没有 `package.json` 与 `scripts\dev-launcher.mjs`，于是模式从未被写、standalone 分支被跳过 | 运行模式现在在 `run()` 里、**建启动页之前**定一次（幂等，见 §7.6 第 8 层）；判据 = Rust 用例钉住「写早于建窗」。自查：壳日志有没有 `launch mode=standalone` 与 `[sidecar]` 两类行；只看到 dev URL 相关行就是这一层 |
| **桌包日志一切正常（`[sidecar] boot pid=… port=1239`）、浏览器打开那个端口 `/api/health` 也 200，窗口却停在启动页 0%** | 第 7 层：启动页在**第一轮**就把应用地址锁存了，而 standalone 的 sidecar 听的是现挑的空闲端口、在那之后才写回壳状态——页面每轮探测的是默认端口，一个没人听的端口 | 判据一行：日志里 `navigate_to_app called with url:` 的端口与 `[sidecar] boot … port=` 是否同一个（不同 = 这一层）。启动页每轮向壳重取 `get_app_url`，用例见 `tests/shell-self-launch.test.ts`。见 §7.6 第 7 层 |
| **一次健康的桌包启动，启动页上写着「项目根未推导出来…请回到 src-tauri/target/release/ 启动 / 用 build-standalone.ps1 构建」，壳日志里同一句 `COMFYAPP_PROJECT_ROOT 为空` 每 250ms 一条** | 第 8 层：模式决定发生得太晚（原先排在 setup 末尾，而建窗到那一刻之间实测有 8 秒），启动页在这段窗口里只能按「环境问题」回答；而 standalone 的安装目录里「没有项目根」本来就是常态 | 空根时先判形态标记（`AppState::is_standalone`，由那次决定带进来），standalone 回「独立版没有编排器状态文件」且不报 WARN。两条契约由 `standalone_payload_tests` 钉住。见 §7.6 第 8 层 |
| **桌包启动后 2 秒，壳日志出现 `main first paint watch timed out (120s), splash kept`** | 看护循环里「主窗 URL 还不是应用地址」那一支 `continue` 跳过了循环底部的 `sleep`，480 次探测在微秒内烧完——那句「120s」是假的，看护提前下班（第 6–8 层修好后重跑才看得见） | 该分支自己 `sleep(PROBE_INTERVAL_MS)`；用例 `first_paint_watch_never_spins_without_sleeping`。见 §7.6 第 8 层末尾 |
| **桌包启动即报 `MissingEnvFileError`（提示还写着 `pnpm env:init`）** | 分发产物按硬规则 17 **不含 `.env`**，而 `src/env.js` 判的是文件在不在。运行期配置由 `scripts/standalone-runtime.mjs` 装配；报出这一句说明壳起的还是 `server.js`（旧载荷 / 入口被剪掉），而不是入口 | 判据：载荷根有没有 `scripts\standalone-runtime.mjs`；壳日志里 `boot pid=... port=...` 那一行在不在。修法：重跑装配并确认 `RUNTIME_SCRIPTS` 登记了入口（§7.6 第 5 层） |
| **`pnpm test` 在仓库根新建 `log/` 并写入日志**（CI 上从无到有、开发者本机悄悄多几行，其中含用例的密钥标记行） | **用例直连真实日志路径**（ISSUE #489）：`src/lib/core/pino-contract.test.ts` 的镜像用例 import 真实 `APP_RUNTIME_LOG` 用 `slice(before.length)` 读增量，`generate.test.ts` 的业务里程碑日志也落真实文件；镜像/日志是**真实写盘**副作用，不隔离就会写字 | 已修：`createPinoLogger({ mirror })` 支持注入镜像目标，两处用例都落到自己的 mkdtemp 目录；删掉 `log/` 跑 `pnpm test` 不再重建目录 |
| **双击 `run-local.ps1`（及其它任何走 `Invoke-Entry` 的入口）在打开逻辑脚本之前就报** `Invoke-Entry: …\tools\start\run-local.ps1:32` + `无法检索变量 '$NodeScript'，因为尚未设置该变量。`（ISSUE #564） | **入口公共库引用了一个从未声明的变量**（ISSUE #562 的跨平台重构留的坑）：`scripts/entry-common.ps1` 的 `Invoke-Entry` 里有一处 `if ($NodeScript) { … }`，而 `$NodeScript` 只是注释里的一个 `.PARAMETER` 说明——**从未进过 `param()` 参数表，也从未被任何入口传过**。本库顶部是 `Set-StrictMode -Version Latest`，这一档会把「引用不存在的变量」从 `$null` 升级成**终止性错误**；而这条判断在主路径上（不是 else 分支），于是 `run-local.ps1` / `verify-quality.ps1` / `run-tests.ps1` / `generate-docs.ps1` / `sync-lint.ps1` / `register-comfyapp-protocol.ps1` 等**每一个**走 `Invoke-Entry` 的双击入口都在调起逻辑脚本之前炸掉（报错还是英文函数名 + 内部变量名，用户完全看不出该做什么）。它躲过了所有门禁：`.ps1` 引用未声明变量**在解析期不报错**，只在实际执行到那一行才炸，而 `pnpm lint` / `tsc` / 结构门禁 R7-R8 都读不到它 | 已修：删掉这条从未接线的 分支与配套的 `Invoke-NodeEntry`——本库只认 PowerShell 逻辑脚本，要调 `.mjs`（如启动编排器 `scripts/dev-launcher.mjs`）的入口各自做薄壳（`scripts/dev-launcher.ps1` 是参考形态），在 `param()` 之外新增一个没人传的开关只会再养出一个同类地雷。库头注释补上「为什么不在这里支持 `.mjs`」。回归测试 `tests/entry-common-strict-mode.test.ts`：静态核 `param()` 声明的变量覆盖函数体引用的每一个变量（反向验证：还原旧文件即失败），并在有 PowerShell 的环境里**真跑**一次 `Invoke-Entry`，断言它走到自己的「未找到逻辑脚本」出口而不是被 StrictMode 终止 |

| **打开设置页时「安装形态」徽标迟迟不出现**：路径明明配好了，徽标却要等十几秒才冒出来；「端口 / 启动参数」输入框也在这段时间里亮着，随后才被隐藏 | **形态判定与运行态探测挤在同一个响应里**：`setting.comfyStatus` 先 `await getComfyUiStatus()`（进程表查询 + 端口探测 + 解释器反查；本机空载实测进程表一步 0.5s，负载下整条链到 10s 级，见 07 章 §7.14.2），而形态是纯文件系统判定（10 次 `existsSync`，实测 ≈1.4ms）却排在它后面，于是被整条链拖着走 —— 每 10s 一次的重探测会再拖一遍 | 已修：拆出独立查询 `setting.comfyInstance`（`src/lib/comfyui/instance-kind.ts` 的 `describeComfyInstance`，fs-only，含「路径是否已配」），设置页与首屏 `setting.get` 同批拉它（毫秒级），改路径 / 启动参数保存后 refetch；`comfyStatus` 只管运行态。回归：`src/app/(main)/settings/hooks/use-settings-page.test.ts`（让 `comfyStatus` 一直悬着 → 形态仍已就绪）与 `src/lib/comfyui/instance-kind.test.ts` |
| **`pnpm exec tsc --noEmit` 红在 `.next/dev/types/routes.d.ts(120,1): error TS1128: Declaration or statement expected`（`validator.ts` 同批），并把 pre-commit 的组 A 一起拦下 —— 而这两个文件谁都没碰过** | **上一轮收 dev server 用了硬杀**（`taskkill /T /F`）。Next 正在写的那两个类型生成物被截成半截文件，而 `tsconfig` 的 include 把生成物纳进同一棵类型检查树 —— 于是「缓存里的半截产物」以「源码编译错误」的面目出现，报错行号还随写入进度漂移，看着像别人把 tsc 改坏了。同一条通道也会顺手造第二条假线索：`pnpm build` 的产物层用例（数 `.next/standalone` 的那几组）会拿着**上一次中断构建留下的脏产物**判红（`不含测试文件 / 不含变更碎片 / 不含文档目录` 一起红），而它们在同一条链跑完整之后全是绿的 | 先按 §13.6.2 复算：在干净 `origin/master` 上跑同一条 `tsc`，同样命中即是别线的红，**不许为它放宽判据**；这条现在**门槛会当场点破** —— 组 A 失败时 `scripts/gates/check-tsc-artifact-hint.cjs` 发现报错全在 `.next/` 下就打印成因与处置命令（ISSUE #1182 方案 3；它只做定性，不解决共写）；确认后把损坏的 `.next/dev/types` 整目录移走（Next 下次启动自行重建），`tsc` 立刻干净 —— 别去改代码，也别删整棵 `.next`。**别再往「换 distDir」的方向找根治**，两条实测已把它否掉（ISSUE #1182 已按此关单）：① `**/*.ts` 不进点开头目录，生成物能被检查**纯粹因为 `include` 里显式列着那两个生成目录**（同一份语法错文件放 `.next/probe/x.ts` 与非点目录各一份，只有后者报 TS1110）—— 所以删那两条不持久、也不是减法，Next 自己会写回来；② 给第二实例换 `distDir` 时 **Next 会把那个目录追加进受版本控制的 `tsconfig.json`**（实测多出 `.<dist>/types/**/*.ts` 与 `.<dist>/dev/types/**/*.ts` 两条，并顺手把 `lib`/`paths` 的重排成多行），同时把全检出共享的 `next-env.d.ts` 的 import 改写成指向它 —— 那个实例的半截 `validator.ts` 仍进组 A，共写没消除，只是从生成物搬到两个所有人都改的文件上，且实例目录一旦被删，悬空 import 在 `skipLibCheck` 下**一声不响**（实测全量 tsc 退 0），从「当场红 + 一条命令处置」退化成「静默失去路由类型校验」。同理，「收法改温和」在 Windows 侧也没有可用原语：`windowsKillArgs()` 恒发 `/T /F`，`reap-process.mjs` 的 `--force` 只在 POSIX 分叉 SIGTERM/SIGKILL（写「优先用不带 --force 的回收更温和」会误导）。⇒ 现在可执行的只有**纪律**：别在同一目录双开 `next dev`，要并行验证走 `git worktree`（§13.6.2）或直接复用已经在跑的实例；可见性由门槛那条提示负责（`scripts/gates/check-tsc-artifact-hint.cjs`）。产物类用例红时先复跑一次完整 `pnpm build`，再判它是真故障还是脏产物 |
| **干净检出（`git worktree` / 新 `clone`）上 `tests/storybook-tsc-input.test.ts` ④ 恒红，报 `.storybook/preview.tsx(…) error TS2882: Cannot find module or type declarations for side-effect import of '../src/app/globals.css'`；本机（跑过 `pnpm dev` / `pnpm build` 的检出）却是绿的** | **根目录还有一份「现生成、不入库」的输入：`next-env.d.ts`**（`next dev` / `next build` 由 Next 自己的 `writeAppTypeDeclarations` 写，整文件 gitignore）。它头两行 `/// <reference types="next" />` / `next/image-types/global` 才把 `node_modules/next/types/global.d.ts`（`declare module '*.css' {}` 在那里）拉进类型程序 —— 缺了它，任何对 `.css` 的 side-effect import 就是 TS2882。两个各自正确的决定叠起来：`tsconfig.json` 显式 include `next-env.d.ts`（它在点目录之外，不列反而会被 `**/*.ts` 扫到，但那正是「文件进了检查面」这一半的成因），而它是生成物。**注意别按直觉把 `.next/dev/types/**` 当成同一件事**（实测分开量过）：`next-env.d.ts` 尾部那两条 `import "./.next/..."` 的目标**整目录不在时 tsc 退 0**（缺件不报错、`skipLibCheck` 下更静），所以四种组合里只有「`next-env.d.ts` 不在」会红 | 先按 §13.6.2 复算（干净检出上同样红即别线的红，**不许为它放宽判据**）。**本行就是这条实例的落点**（`next-env.d.ts` 属 Next 生命周期、不是 Storybook 的产物，所以不并进 §11.13.1 那张表；那张表只留「别拿自己保证不了的生成物当地基」这条一般原理）：修法**不是**去补那份生成物、**也不是**把 `next-env.d.ts` 纳入暂存面（挪它 = 组 A 的 `tsc` 与组 B 的 `eslint` 同时遍历它，与那条「只许挪 json、目录必须还在」的注释是同一个坑），而是**让判据不再需要它** —— 判据用 Next 自己的导出 `writeAppTypeDeclarations()` 现造一份到自己的暂存目录、窄 `include` 指过去（零手抄声明）。暂存点仍落 `node_modules/.cache/`（仓库内同卷、git 与类型程序都不展开），但**必须把窄项目继承来的 `exclude` 覆写成「仓库那份去掉 `node_modules`」** —— 否则判据自己造的输入会被那条 `exclude` 挡在程序外、`include` 成摆设（实测踩过）；**不要图省事写 `exclude: []`**，那会把全仓 `src/**` 拉回来、收窄白做。判据收窄后必须补在场证明（`--listFilesOnly` 点名三个被引方**与那份现造的声明**），否则它会静默空转；实测读数与三条反证（TS2307 / TS2882 / 在场证明）见 `tests/storybook-tsc-input.test.ts` 文件头 |
| **`pnpm build` 里 `next build` 已经成功（实测 2.2min 编译通过），却死在后半段 `scripts/build/build-executor-host.mjs`：`[ERROR] esbuild is not resolvable from this script`；同一台机器同一天的 `pnpm test:coverage` 里 `tests/lockfile-diff.test.ts` 报一条真红** | **同一个条件的两种表现：本检出的 `node_modules` 落后于 `pnpm-lock.yaml`**。实测对账：仓库锁文件 13076 行 vs `node_modules/.pnpm/lock.yaml` 12915 行、SHA256 不同；`package.json` 声明的 devDependency `esbuild 0.25.12` 在 store 里有包，但顶层 `node_modules/esbuild` 链接不存在，从仓库根与 `scripts/` 两处 `require.resolve("esbuild")` 都 MODULE_NOT_FOUND。`lockfile-diff` 那条用例**的职责正是抓这件事** —— 它红是它在正常工作，不是它写坏了 | 先看 `pnpm` 的提示自己怎么说（那句 `Run pnpm install` 是对的），再确认 dev server 已停（硬规则 9：dev 跑着时装原生模块会 EPERM 连锁）→ `pnpm install`（实测 1 分钟补上 `esbuild 0.25.12`）→ 复跑 `pnpm build` 应走完全链，并配 `pnpm check:standalone` 数产物。**装完 `git status` 必须仍然干净**：`pnpm-lock.yaml` / `package.json` 若被改动，那是另一件事，别混在本次排查里提交 |
| **`pnpm test:coverage` 退出 1，但日志里一个百分比都没有（连 `All files` 表都不印）—— 既不知道覆盖率是多少，也不知道门槛差多少** | vitest 的 `coverage.reportOnFailure` 缺省为 `false`：只要有用例失败，报告器与阈值判定**整段跳过**。表现是「红只剩用例那一条，覆盖率数字凭空消失」，容易被误读成覆盖率没跑或配置丢了 | 需要数字时加 `--coverage.reportOnFailure=true`（**只改报告开关，门槛与判据一字不动**）。另有两条与本行独立、但都会在这张表里被误读的既知事项：① 出现过某个测试文件**整份没跑** —— 汇总行照写「`Test Files 460 passed (460)`」，看着像全绿；但运行器**并不静默**，同一份日志里有 `⎯⎯ Unhandled Error ⎯⎯` + `Error: [vitest-pool]: Failed to start forks worker for test files …` + `Caused by: Timeout waiting for worker to respond`，还附一句「This might cause false positive tests」。**判成败看退出码与 Unhandled Errors 段，别只读汇总行**；核对收集到的文件数只是复核手段，不是唯一防线（要不要再为它加一条机器判据，取决于「只有 unhandled error、没有用例失败时退出码是否非 0」的实测归因 —— 我那几次跑同时有门槛不达，归不到它头上，所以先不加重复判据，见 ISSUE #1232）。（本机是在满规模并行 + v8 插桩下撞到，该文件 `--no-file-parallelism` 串行重跑 33/33 全绿；当时**只观测到一次、未做隔离复现**，别当成已定因。**第二次观测把成因坐实了一半**：一轮 `vitest run --coverage --maxWorkers=4` 在全量跑到一半时被人并发插了两次 Playwright，结果是 worker 成批崩 —— 日志里 160 段 `⎯⎯ Unhandled Error ⎯⎯` + `Error: [vitest-pool]: Worker forks emitted error.` + `Caused by: Error: Worker exited unexpectedly`，而汇总行写的是 **`Test Files 327 passed (327)`（0 失败）**，另外约 150 个测试文件根本没执行；连带把 `src/lib/process/**`、`shell/**`、`workflow/**` 这些**本次没碰的目录**一起报成「覆盖率不达标」的假红。所以：① 全量带覆盖率**必须独占跑**（别和浏览器/构建/另一个 vitest 并发），② 判废读的是一行 `Errors 160 errors`（它就在汇总块里，比数文件名省事）而不是 `Test Files … passed`，③ 崩掉的轮次**不能当门槛结果**，也不许为了让数字好看去降门槛。这轮**仍然答不了**上面留的那个问题（只有 unhandled error、没有用例失败与门槛不达时退出码是否非 0）—— 本轮同时有门槛不达，归因不干净，#1232 的这条继续挂着。）② `vitest.config.ts` 按目录设的覆盖率门槛在 Windows 上有一组拿不到（`src/lib/process/**` 这类 POSIX-only 分支根本不执行，`kill-process-tree.windows.test.ts` 里就有 `it.skipIf(process.platform === "win32")`），master 基线与改动分支的失败集合实测一致（11 组，diff 为空）—— 口径待判，登记为 ISSUE #1232 |
| **`cargo test` / `cargo build` 中途死在 `error: failed to build archive at …\app_lib.lib: 磁盘空间不足。(os error 112)`（或链接器临时文件写一半失败）——看着像代码 / 判据红** | **开发盘被构建产物吃满**（ISSUE #4489 现场：G: 剩余实测 0.48GB）。`src-tauri/target` 的 debug + release 两份产物全量常驻、只增不减；`node_modules` 有 `pnpm deps:prune`，target 没有对等入口 | 先量余量（`powershell "(Get-PSDrive G).Free"`）→ `pnpm target:prune`（默认只清各 profile 的 `incremental/`，删了只影响下次编译速度）→ 不够再加 `--release`（release 产物整棵清，按硬规则 5 现重建）/ `--all`（= `cargo clean`，全量重编）。**「磁盘不足」与「判据红」是两件事**：先腾空间复跑，别照着红改代码，也别为它放宽任何判据 |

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
   （3 次、基数 40ms、封顶 200ms），循环体的唯一实现是 `src/lib/sqlite-busy-retry.ts`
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
`createClient({ timeout })` 的等锁预算与 250ms 那格实测、`src/lib/sqlite-pragmas.ts` 的四处站点、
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

| 层              | 在哪                                                                                                                                                                                                            | 能挡住什么                                                                    | 挡不住什么                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------- |
| ① 锁文件冻结    | `pnpm-lock.yaml` + `--frozen-lockfile`（CI / 启动器补装 / `pnpm deps:sync`）                                                                                                                                    | 装进来的版本必须先在锁文件里出现过，不会被 `^` / `~` 范围里的新发布悄悄带进来 | 锁文件本身被评审放行的恶意版本               |
| ② 升级走评审 PR | `.github/workflows/dependency-updates.yml`（每周一次；分组口径唯一出处是 `renovate.json`，本仓不开 `automerge`）                                                                                                | 从「包发布」到「进入本仓锁文件」之间至少隔一次人工评审与一次完整门禁          | 评审看不出来的投毒（残余风险的主体就在这里） |
| ③ 已知漏洞扫描  | `pnpm dependencyAudit`（`check-dependency-audit.mjs`，按「包 + advisory」双向棘轮）、`.github/workflows/dependabot-triage.yml`（每日把 GitHub 告警聚合成 CNB 单）、`.github/workflows/code-scanning-triage.yml` | 已被收录的 CVE / 告警会变成红灯或一张单                                       | 刚发布、还没进任何 advisory 库的投毒         |
| ④ 评审期可见性  | `pnpm deps:diff`（锁文件差异读数）、`pnpm license:check` / `pnpm sbom:generate`（按需）                                                                                                                         | 新增包与新许可证在评审时看得见                                                | 不自动判「这个包可不可信」                   |

**残余风险（已知且被接受）。** 升级候选 PR 若恰好挑中发布不足一小时的恶意版本、且评审没识别，本仓没有任何机械拦截会挡下它 —— 这扇窗是**敞开的**，承重的是第 ② 层的人。

**将来要收紧时的最小路径**（不是现在做）：把值改成正数之前，先让升级候选**只挑发布 ≥ 门槛时长**的版本（在候选计算那一侧读 registry 的发布时间；`pnpm deps:triage` 是现成入口），否则每周那一跑会稳定变红；同时要给出「确实需要装刚发布版本」的显式出口（临时覆盖配置），并承认那个出口就是这扇窗的替代品。改这个键属硬规则 2 的钉死项，同批更新本节。

**判据**：现状**没有机器判据**（仅评审）。`pnpm check:deps-freshness` 判的是另一件事（远端升过依赖而本地没同步），不要拿它当本节的读数。

## 7. 构建流程

| 场景                                                  | 命令                                                                                                                    | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 只改了 Rust 壳 / 窗口配置 / 启动页                    | `cd src-tauri && cargo build --release --features custom-protocol`（Windows 上 `;` 亦可）                               | **必须带 `--features custom-protocol`**（见 §5「启动先看到 Edge 错误页」条目：不带会把启动页导航到 devUrl 且资源不内嵌）；增量编译约 1 分钟；启动器预检会提醒壳过期。注意：裸 `cargo build` 要求 `src-tauri\binaries` 已有 Node sidecar（`tauri.conf.json` 的 externalBin 在编译期被校验，缺失即 panic）——缺失时先跑一次 `tools\build\build-tauri-release.ps1` 自动补齐，见 §5 对应条目                                                                                                               |
| 生产构建（standalone，**不出安装包**）                | `tools\build\build-standalone.ps1`（内部 `pnpm tauri build --no-bundle`）                                               | build-desktop.mjs 组装 static（含体积护栏 1.5GB + 装配后再数一次产物，§7.6「装配之后必须再数一次产物」）+ Node sidecar，再 `pnpm tauri build --no-bundle`。`--no-bundle` 那一档**不产 nsis/msi** —— 只要「能跑的壳」时走这条                                                                                                                                                                                                                                                                          |
| 桌包成品（**含安装包**）+ 发布到项目内 `dist\desktop` | `tools\build\build-all.ps1`（`pnpm tauri build` → `node scripts/build/publish-desktop-bundle.mjs --root dist\desktop`） | 发布那一格是**本地唯一入口**（§7.7；平台侧自 #3504 起走 GA 的 artifact + 滚动 Release，不跑它）。收尾报各步与总耗时（§7.0），并把安装包拷到项目内 `dist\desktop` 留最近 2 份（#3546：本机自己的包不落常驻目录）。**过去这一行写的是「build-standalone → build-tauri-release → build-all 出安装包」，而 `build-all` 当时只跑 `cargo build`（产不出安装包）—— 正文与代码不一致，§7.7 那批把它改齐了**                                                                                                   |
| 前端/standalone 体积分析                              | `pnpm analyze`（`next analyze`，Turbopack 内置分析器）与 **`pnpm build` 自带的 `--analyze`**（ISSUE #6251）             | 16.5 起 Turbopack 支持构建期出报告：`pnpm build` 收尾在 `.next/diagnostics/analyze/` 落报告（`index.html` 点开即分析 UI，`data/` 是逐路由数据与快照）；本地单独看可以只跑 `pnpm analyze`（`-o` 只写盘、`--snapshot <名>` 存命名快照）。`--analyze` 会打开 `ensureShallowSourceMaps`，只改 source map 形态、不改 chunk 判定（`check-bundle-budget` 仍只量 `.js` 的 gzip 总量与文件数）。旧的 `@next/bundle-analyzer` + 强制 `--webpack` 那条链已随 #2538 退役，`scripts/analyze-bundle.mjs` 已不存在。 |
| App Router 请求诊断（dev）                            | `pnpm exec next experimental-request-insights list` / `get <id>`（Next 16.5，ISSUE #6305）                              | 只在 `next.config.js` 的 `experimental.requestInsights: IS_DEV` 打开时记录；回答「这条慢请求时间花在编译 / RSC / 数据哪一段」。生产构建关，不改变产物；dev server 起来后先访问目标路由再 list。                                                                                                                                                                                                                                                                                                       |
| 路由类型检查（typedRoutes，ISSUE #6324）              | `pnpm typecheck`（前置 `next typegen`，链为「清陈旧 → 生成 → `tsc --noEmit`」）                                         | Next 16 顶层稳定键 `typedRoutes: true`：`Link` / `router.push` 的内部路由按生成的路由表做编译期校验。`next typegen` 把 `routes.d.ts` / `link.d.ts` 写到 `.next/types`，干净检出（没有 dev 生成的 `.next/dev/types`）也有；`tsconfig.json` 的 include 必须覆盖 `.next/types/**/*.ts`，否则 `link.d.ts` 进不了程序、开关静默失效。契约测试 `tests/next-typed-routes.test.ts`。                                                                                                                          |
| Cache Components（**当前关闭**）                      | `next.config.js` 顶层 `cacheComponents: false`                                                                          | 逐请求 nonce CSP 要求页面逐请求动态渲染，而 PPR 的静态壳在构建期生成、脚本标签拿不到请求 nonce（Next 官方明确 PPR 与 nonce CSP 互斥）⇒ 关闭 Cache Components / PPR 以保住既有严格 CSP。原迁移约束（路由段配置清理、请求时 GET 显式 `await connection()`）仍保留并继续有效。契约测试 `tests/next-cache-components.test.ts`。                                                                                                                                                                           |
| 前端 bundle 体积预算（判定档，ISSUE #1781）           | `pnpm check:bundle`（`node scripts/gates/check-bundle-budget.cjs`；也挂在 `pnpm build` 收尾）                           | client chunk（`.next/static/chunks` 下 `.js`）的 **gzip 总量 + 文件数**棘轮，基线 `scripts/gates/.bundle-budget-baseline.json`（另存逐文件 `sha256` 指纹，只服务诊断：诊断按**内容**对齐，同内容换名不计变化）。量的是**默认 Turbopack 链**的产物（与 `pnpm analyze` 的强制 `--webpack` 别混着比）；抬高基线要在 PR 里贴 before/after 两档读数 + 理由，**由造成这批字节的那条 PR 同批** `--allow-increase --update`（ISSUE #2149）。规范 §13.5.4。                                                    |
| 页面级运行时读数（e2e 档，ISSUE #1781 的右半边）      | `pnpm test:e2e`（随全量 e2e 一起跑；`e2e/runtime-budget.spec.ts` + `e2e/support/runtime-budget.ts`）                    | 首页 `/workspace` 首屏的 `loadEventEnd` / `FCP`，口径是**每轮开新 page + 弃前 4 轮取 `min`**（同一 page 反复导航时 FCP 结构性缺失，成因与实测见规范 11 §11.8.1）。阈值 = 基线 × 2，基线读数与口径常量同源（`e2e/.runtime-budget-baseline.json`）。**不新增档/账/入口** —— 与全量 e2e 是同一笔开销（起 webServer + 浏览器）                                                                                                                                                                            |
| 重新打包双击启动器（**已废弃**）                      | —（Python 启动器与打包链已随 ISSUE #784 删除）                                                                          | 现在双击的就是 `src-tauri\target\release\{{shell.app.exe}}` 本身                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 开发者工具箱（逐条命令）                              | 见 `tools/README.md` 的入口表                                                                                           | 曾有 Python tkinter 的 `dev-tools.exe` 聚合面板（`scripts/dev_tools_launcher.py` + PyInstaller `dev-tools.spec`），已随 ISSUE #784 一并移除 —— 常用动作现在都有 `.ps1` 双击入口与等价的 `pnpm` 脚本，不需要第二个 exe                                                                                                                                                                                                                                                                                 |

### 7.0 构建耗时报告（`tools/scripts/Log-Common.ps1`）

构建是一轮「按分钟到按十分钟计」的等待，构建者（尤其是双击入口的用户）需要在
结束那一刻看到「这一轮到底花了多久」。耗时口径统一收敛在构建脚本共用的日志库
`tools/scripts/Log-Common.ps1`：

| 函数                 | 职责                                                           |
| -------------------- | -------------------------------------------------------------- |
| `Start-LogStopwatch` | 起一个计时器（`System.Diagnostics.Stopwatch`）                 |
| `Format-Elapsed`     | 按量级格式化成 `45.6 秒` / `3 分 12.4 秒` / `1 时 02 分 03 秒` |
| `Log-Elapsed`        | 记一行「<标签> 耗时：<格式化用时>」，控制台与日志同落          |

三层各自报告，不重复计同一笔：

- **入口** `tools\build\build-all.ps1`：收尾前打印整轮总耗时（含子进程启动开销），
  双击场景里它是关窗口前最后读到的一行；失败时同样打印（判断是否直接重跑）；
- **编排层** `tools\scripts\build-all.ps1`：汇总里给出「总耗时」，任一步失败中止时
  也报出已用时间；各步耗时由子脚本自己负责，编排层不重复计；
- **子步骤** `build-tauri-release.ps1`（第 4/4 步 cargo build）/ `build-standalone.ps1`
  （第 3/3 步 tauri build）：在各自的完成汇总里给出本步耗时。

新增构建/工具脚本时直接复用这三个函数，不要各写一套 `Stopwatch`——格式漂成几种
就没法横向对比，汇总也对不齐。

### 7.1 构建前置检查：目标壳不得在运行（`tools/scripts/Build-Guard.ps1`）

`build-tauri-release.ps1` / `build-standalone.ps1` 在动手前 dot-source
`tools/scripts/Build-Guard.ps1`，调用 `Assert-ShellNotRunning` 检查
`src-tauri\target\{release,debug}\{{shell.app.exe}}` 是否正被运行中的桌面壳占用：

- **陈旧壳自动回收后继续构建**：命中占用的壳先分类——「陈旧壳」（连可执行文件路径
  都指不到本仓库的老式残留，窗口多半已关掉、只剩进程）与「非交互构建下的占用」
  （双击构建，没人能按任意键确认）**一律 `taskkill /PID <pid> /T /F` 回收**
  （禁止单杀，见 §3）再复查，回收成功即继续构建。`-AutoCloseShell` 显式打开同样行为；
- **只有「用户可能正开着应用」才中止**（exit 1，日志给处置提示），不让整轮编译走到
  链接收尾才报 `os error 5`（见 §5 对应行）。判据宁严勿宽：判成「有人正在用」最多
  让用户手动关一次窗口；判成「陈旧」却会在用户正开着应用时把它的窗口一起杀掉；
- **判据是进程可执行文件的真实路径**，而不是进程名或命令行。壳由编排器用
  `spawnInGroup` 启动，命令行里不含项目根路径——历史上清理残留壳用的
  `CommandLine -like "*$root*"` 因此并不可靠，这里不能照抄。`ExecutablePath`
  取不到时退回命令行匹配（宁可多提示一次，也不要漏判后白跑构建）；
- 需要无人值守时用 `-AutoCloseShell` 自动 `taskkill /PID <pid> /T /F` 回收（**禁止**
  单杀，见 §3），回收失败仍返回 1。

回归测试：`tests/check-file-structure.test.ts` 的「Build-Guard.ps1（构建前置守卫）」
用例用 PowerShell 打桩 `Get-CimInstance` 喂造数据，锁住「本仓库 target 下的 exe 命中 /
别处同名进程不命中 / 路径大小写差异命中」「陈旧壳被自动回收（发布什么 kill）」
「非交互构建下自动回收」等规则（非 Windows 平台自动跳过）。

#### 7.1.1 产品版本号：三处手工重复，靠判据守相等（ISSUE #1611 阶段三 D7）

同一个「产品版本号」写在**三个文件**里，每一个都得由各自的工具读：

| 文件                                          | 谁读它                                                          |
| --------------------------------------------- | --------------------------------------------------------------- |
| `package.json` 的 `version`                   | npm / pnpm 生态                                                 |
| `src-tauri/tauri.conf.json`                   | tauri-build **在编译期**内嵌进壳；也是 updater 判新旧版本的基准 |
| `src-tauri/Cargo.toml` 的 `[package] version` | cargo（壳二进制的版本）                                         |

**为什么不合成一份来源**：三个文件都得各写各的 —— `package.json` 由 npm 读、
`tauri.conf.json` 由 tauri-build 在**编译期**读（生成不了 `include!` 之类的东西）、
`Cargo.toml` 由 cargo 读。让其中一个去 `import` 另一个，是在三个工具各自的清单格式里
塞第四个语言 —— 省一次改三处，代价是每次升级都要赌那个语法还被支持。所以本仓库的取向是
**守住相等**（`scripts/gates/check-app-version.cjs`，每次提交判一次），而不是造第二份来源。

**为什么必须有判据**：三处不一致**不报错**，而后果落在更新链上 ——
`tauri.conf.json` 的版本是编译期内嵌的、也是 `tauri-plugin-updater` 判「更新新旧」的
基准。只升 `package.json` 时，安装包与更新判定还停在旧版本 ⇒ 用户点「检测更新」看到
「已是最新」，而实际发布的已经是新构建。三处**现在恰好相等**，所以这个错位今天还看不出来；
第一次忘记升某处的那一刻起，它就永久静默（没有任何东西会红）。

> 这也是 P0-4（Sentry release / source map）刻意**不取** `package.json` 的 `version`
> 当 release 的原因 —— release 恒取 git sha。拿一个「三处手工重复、无同步守卫」的数
> 当发布标识，会在第一次忘记升版本时把两次发布并成一条（见 `PRODUCTION-GAPS.md` 的 P0-4 / D7）。

**判据只判两件**：三处都能读到且**逐字相等**、形态是 `MAJOR.MINOR.PATCH`
（可带 `-pre` / `+build`）。**刻意不判**「该不该升」「有没有比上次大」「changelog 里
有没有对应条目」—— 那些是发布判断，不是「同一个数只有一份」这类机器事实（§12.18）。

**入口**：`pnpm check:app-version`（`--report` 只打印三处读数，不判失败）；
pre-commit D 组「产品版本号三处同步(D7)」每笔提交判一次（零网络、零子进程）。
契约测试 `tests/check-app-version.test.ts`。

改动 tauri.conf.json、src-tauri/src/**、splash-assets/** 之后**必须重编壳**
（`cargo build --release --features custom-protocol`，**feature 不能省**），
否则运行的是旧二进制（预检只会提醒，不会阻止——界面异常先想到这一条）。

#### 7.1.2 产物目录占用的通用出口（ISSUE #621 遗留能力）

原先这一节讲的是「打包启动器前的占用检查」：`build-launcher*.ps1` 的产物是**整个目录**
（onedir 布局），`Remove-Item -Recurse -Force` 删不掉被运行中进程映射的 `_internal\*.dll`。
**那条链路已随 Python 启动器整体删除**（ISSUE #784），不再有「第二层 exe 的产物目录」，
也就没有「打包前先查谁锁着它」这一步。

留下的是一条通用能力：**判「目录删不掉时到底是谁占着」**，实现仍在
`tools/scripts/Build-Guard.ps1` 的 `Get-ProductDirHolder` + `Write-ProductDirLockHint`。
判据是「哪些进程把该目录下的文件**映射进了自己的地址空间**」——不能按 exe 名 / 路径判断：
实测启动器拉起的 dev server（`node` → `pnpm` → `next`）会继承启动器的 DLL 搜索目录，
把产物目录里的 `VCRUNTIME140.dll` 映射进自己进程，此时按进程名一个都查不到，
而目录照样删不掉。清理失败时的出口因此是：**真实异常文案 + 占用者清单（PID / 进程名 /
被映射的文件 + 命令行 / 父 PID）+ 逐条 `taskkill /PID <pid> /T /F`**，
查不到持有者时才给「杀毒 / 索引服务正在扫描，或权限不足」的分流。

#### 应用自更新（tauri-plugin-updater / tauri-plugin-process）

> 设置页「应用更新」区可检测新版本、下载安装并重启。
> `tauri-plugin-updater` 的检测/下载/安装命令与 `tauri-plugin-process` 的重启命令
> 已在 `src-tauri/Cargo.toml` 注册、`src-tauri/src/lib.rs` 挂载。
>
> 主窗的远程源 capability 不写死端口通配：`src-tauri/capabilities/remote.json` 是一份
> **惰性模板**（`local: false`、`remote.urls: []`，静态加载时自身不授予任何来源）；
> 壳在主导航到实际应用 URL 之前（`remote_capability_url` / `register_remote_capability`，
> 接入 `navigate_to_app`、`navigate_when_ready`、`spawn_renavigate` 三条入口）用 Tauri 2
> 动态 ACL（`Manager::add_capability`）把模板的 `remote.urls` 填成解析后的**精确
> origin**（如 `http://127.0.0.1:43851/`，只放宽该 origin 下的路径）。这样应用自身运行期
> 端口能调 IPC，而其他回环端口（含 ComfyUI iframe）或其他主机都匹配不上；standalone
> 重启换端口时导航前会为新 origin 补注册。**边界**：运行期 ACL 没有移除接口，sidecar
> 重启换端口后旧的单一精确 origin 会在本次进程生命周期内保留授权，进程退出即消失。
> 远程源只授最小权限：`updater:allow-check`、`updater:allow-download-and-install`、
> `process:allow-restart`（对应 `src/lib/shell/app-update-client.ts` 的 `check` /
> `downloadAndInstall` / `relaunch`），不再使用 `updater:default` / `process:default`
> 整包（不开放 updater 分步 download/install 与 process exit）。

当前更新通道已配置（`src-tauri/tauri.conf.json`）：

- `plugins.updater.endpoints` 指向 GitHub 镜像仓滚动 `nightly` Release 的
  `https://github.com/wuxianyuedu/comfy-app/releases/download/nightly/latest.json`；
- `plugins.updater.pubkey` 是发布管理员持有的 minisign 公钥（完整 base64，不是路径）；
  `requireSignedVersion: true` 让清单版本与签名 trusted comment 里的版本绑定，防止旧包冒充新版；
- `bundle.createUpdaterArtifacts: true` 让 `pnpm tauri build` 为 NSIS / MSI 安装包同批产出 `.sig`。

签名私钥与清单发布：

- **持钥人 / 存放**：发布管理员（GitHub `wuxianyuedu/comfy-app` 仓库管理员）持有；本地标准落点
  `~/.tauri/comfyapp.key`（私钥文件不入库、不进日志）。GitHub Actions 从仓库 secret
  `TAURI_SIGNING_PRIVATE_KEY` 注入（有密码时同时设 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）。
  `.env` 对 Tauri CLI 不生效，不要把私钥写进环境文件。
- **发布构建**：没有 secret 的构建（fork / 本地无钥匙）由 `package-desktop.yml` 的「解析更新签名私钥」步骤
  识别，并用 `src-tauri/tauri.updater-off.conf.json` 把 `createUpdaterArtifacts` 覆盖为 `false`，
  仍产出安装版 / 免安装版但不产 `.sig`、不上传清单；有 secret 时构建产出安装包与 `.sig`。
- **清单生成**：`scripts/build/update-manifest.mjs` 扫描 `src-tauri/target/release/bundle/`
  下的 `nsis/*.exe` + `.exe.sig` 与 `msi/*.msi` + `.msi.sig`，写静态 `latest.json`
  （`windows-x86_64-nsis` / `windows-x86_64-msi` 精确键 + `windows-x86_64` 兜底键，
  `signature` 取 `.sig` 文件内容、`url` 指向同 release 的安装包）；workflow 随后
  `gh release upload nightly latest.json --clobber`。缺 `.sig` / 多安装包/非 HTTPS 基址一律失败，
  不生成半份清单。本地可 `node scripts/build/update-manifest.mjs --dry-run` 自查。
- **版本递增**：清单里的 `version` 取自 `src-tauri/tauri.conf.json`；人工升版按 D7 同步升
  `package.json` / `tauri.conf.json` / `Cargo.toml` 三处版本（`Cargo.lock` 的 app 条目随 cargo 刷新）。
  同版本只覆盖资产不会触发客户端更新（插件只认比当前更新的 SemVer）。因此 `package-desktop.yml`
  在有签名私钥的发布前运行 `scripts/build/release-version.mjs`：首次发布直接使用当前版本；已有
  上次 `latest.json` 时若当前版本更高就直接发布当前版本，否则在上一次版本上递增 patch；当算出的
  发布版本与源码当前版本不同时，才调用 `version-set.mjs` 把版本同步写入 runner 工作区的三处文件
  （只影响本次构建产物，不提交回仓库，源码已是目标版本时不重复改写）。
  定时 / push 触发因此每次都会产出比上一版更高的版本号；需要升 minor / major 时仍按 D7 手工改源版本。
- **通道未配置**：实测 `tauri-plugin-updater` 2.14.1 在 `endpoints` 为空时
  `check()` 抛 `EmptyEndpoints`（`Updater does not have any endpoints set.`），不是返回 `null`；
  `app-update-client.ts` 把该类错误（含公钥缺失）折成「更新通道未配置」，不显示「当前已是最新版本」。
- **密钥轮换**：旧公钥已经嵌进已安装客户端，**不能直接换 `pubkey`**。迁移顺序：① 生成新 keypair；
  ② 用旧私钥签一版**包含新 pubkey** 的桥接包并发布（旧客户端只认旧公钥）；③ 桥接包在用户机落地后，
  把 CI secret 与 `tauri.conf.json` 的 `pubkey` 切到新密钥，后续发布用新私钥签；④ 旧私钥在桥接包
  完全覆盖后退役。私钥丢失后旧客户端无法再自动更新，只能人工装新版。
- **回滚能力边界**：锁定的 2.14.1 插件在 macOS / Linux 解包安装路径上会保留备份并在安装交换失败时恢复；
  Windows 的 MSI / NSIS 被动安装器没有「新版本启动失败 N 次自动回退」的 API。当前回滚出口是 Release
  保留按版本命名的旧安装包 + 手动重装；自动回滚缺口见 `docs/guides/PRODUCTION-GAPS.md` F9。

### 7.2 Turbopack「全项目追踪」告警：怎么读、怎么真修（ISSUE #489）

**告警长这样**（构建非阻断，但产物会被放大）：

```
./src/app/api/dev/build-id/route.ts:32:56
Warning: Dynamic filesystem access causes tracing of the whole project
  > 32 |   const st = fs.statSync(path.join(root, rel));
     |                                         ^^^^^^^^^^^^^
```

**第一件事：读高亮行，而不是读调用点。** 判据是**那条把路径算出来的表达式**
（`path.join` / `path.resolve` / 拼接字符串），不是消费它的 `fs.statSync`。
知道这点才能判断「注释该放哪、为什么放了没用」。

**第二件事：`turbopackIgnore` 能消这条警，但注解必须落在被高亮的那条表达式上（Next
16.4.3 实测）。** 官方语义里它写的是 "skip bundling a dynamic import"（`import()` /
`require()` / `new Worker()`），但 Turbopack 对动态路径访问的告警文本本身就把
`fs.existsSync(/*turbopackIgnore: true*/ …)` 列为 opt-out 方式。本次在 Next 16.4.3

- Turbopack 上逐条实测：

| 写法                                                          | 结果                                    |
| ------------------------------------------------------------- | --------------------------------------- |
| `fs.existsSync(/*turbopackIgnore: true*/ target)`             | 该调用点告警消失（`52 → 48`，两处试验） |
| `path.join(/*turbopackIgnore: true*/ root, rel)`              | 该调用点告警消失                        |
| `fs.statSync(path.join(/*turbopackIgnore: true*/ dir, name))` | 注解落在内层 `path.join` 上才生效       |
| 注解做成模块级常量再 `path.join(...CONST, root, rel)`         | **无效**（注解不在调用点源码里）        |

> 结论：注解只在**调用点**被扫描；跨模块展开（旧 `tracingIgnoreArgs()` 的做法）永远无效，
> 因此那个 helper 已删除，各调用点改为内联注解。16.3.2 上「注解全无效」的旧结论作废。
> 判断一条注解是否算数，只看「同一份 `next build` 里这条告警是否消失」，不看代码长得像不像。

**第三件事：`outputFileTracingExcludes` 是「意图声明」，不是「减法」——实测它对全项目
追踪带进来的文件一条都不减。** 它工作在产物路径层面（next.config.js 顶层键，Next 16 起
不再挂 `experimental`），本仓库已声明排除 `src-tauri/`、`python-venv/`、`tools/`、
`docs/`、`e2e/`、`tests/`、`log/` 等（体积护栏 1.5GB 也挂在这条上）。逐条数产物后实测：

| 声明在 excludes 里的条目      | 同一次构建后产物里的**真文件**数量   |
| ----------------------------- | ------------------------------------ |
| `./changelog.d/**`            | 820（旧一轮量到 747）                |
| `./src/**/*.test.ts` + `.tsx` | 428（旧一轮 406）                    |
| `./src-tauri/**`              | 8516（含上一轮 `static` 的整份副本） |
| `./db.sqlite`（单文件条目）   | **3**（根级 `db.sqlite` + WAL/SHM）  |

> ⚠️ 第四行是本轮订正的：旧版这里写的是「0（有效）」，也就是「整目录条目不减、单文件条目减」。
> 本轮在同一处重数，Turbopack 下**单文件条目也不减** —— 产物根上 `db.sqlite`、
> `db.sqlite-wal`、`db.sqlite-shm` 三条都在（下面 A/B 表那行的 7 是全树命中，含
> `src-tauri/static/` 里那份副本）。结论没变（防线在产物层），但「有一条 excludes 能用」
> 这个印象是错的，别拿它当兜底。

> 也就是说：**别在 excludes 里补一条就当修好了**——在 Turbopack 这条链上，无论整目录条目
> 还是单文件条目都**不做减法**（订正见上表第四行；下一节把它与 webpack 放在一起量了）。
> 真正的减法只发生在产物层显式删除
> （`scripts/standalone-private-inputs.mjs`，见下方「第六件事」）。这与 `.env` 那条
> 已知盲区同源：环境文件是无条件复制的，`./.env` 写什么都删不掉。规范 §7.2
> 第三件事之二量清了「这条链上减没减」，并在同处订正了「谁不读这份键」那句
> 机制表述——两个键在 Turbopack 的 Rust 侧按路由实现，不是没人读。

**第三件事之二：「这条链上不做减法」是实测；但「Turbopack 不读这份键」那句机制表述是错判（ISSUE #1217 量的是效果，定性在此订正）。**
同一份源码、同一份 `next.config.js`，只换 bundler，各构建一次后**在剥离之前**数产物：

| 构建方式（Next 16.3.5）               | 顶层条目 | 真文件 | `changelog.d` | `docs/*.md` | `src/**/*.test.ts(x)` | `src-tauri` | `python-venv` | `db.sqlite*`   | `.env` | `data/`（含密钥） | `log/`  |
| ------------------------------------- | -------- | ------ | ------------- | ----------- | --------------------- | ----------- | ------------- | -------------- | ------ | ----------------- | ------- |
| `next build`（Turbopack，本仓库默认） | **40**   | 19274  | 820           | 73          | 428                   | 8520        | 5356          | 7（根级 3 条） | 1      | 2                 | 123     |
| `next build --webpack`                | **10**   | 3971   | 0             | 0           | 0                     | 0           | 0             | 0              | **1**  | **2**             | **100** |

三条结论，按这次实测的顺序写：

1. **不是键位写错，是这条链上不做减法**：同一份清单在 webpack 下
   `changelog.d` / `docs` / `tests` / `src-tauri` / `python-venv` / `db.sqlite*` / 根级
   `*.config.*` **全部归 0**（40 个顶层条目掉到 10 个），Turbopack 下一条都不减。
   ⚠️ **但别把这句念成「Turbopack 不读这份键」——那是机制层的错判**：两个键在上游 Rust 侧
   按**路由**实现（`crates/next-api/src/nft.rs` 用 route glob 匹配 `page_name`，命中后由
   `nft_json.rs` 写进每路由的 `.nft.json`；官方文档也把键写成 route glob + 项目根相对模式）。
   为什么这份按路由实现的排除在本仓一条都不减，**尚未逐路量清**；已查实的那一路是
   `.env` —— 它走 `writeStandaloneDirectory()` 的显式复制（§7.3），与路由 trace 无关。
   **这处订正不动任何判据**：两侧的结论都是按产物真数文件定的，改的只是那句会把人
   指错方向的话术（「那就别写 excludes 了」「换 bundler 就能减」都是它的下游误读）。
2. **但「切成 webpack」不是修法，两条实测理由**：① 它仍然拦不住这次真正要拦的那几样
   （`.env` 照旧 1 份、`data/` 里 `app-settings.json` + `llm-secret.key` 照旧 2 份、
   `log/` 照旧 100 份、`src/generated/*.json` 照旧）——硬规则 17 的密钥面**一点没收窄**；
   ② 本仓库的产物链是**按 Turbopack 命名**的：`check-standalone-contents.cjs` 里
   `REQUIRED_RUNTIME_FILES` 逐个点名的是 `app-route-turbo` / `app-page-turbo` /
   `pages-turbo.runtime.prod.js`，§7.4 那条「接口全 500」的补件清单也是。换构建器等于
   重做整条产物链，不是给这条卫生问题抄的近路。
3. **所以减法只认产物层**，而且要按下面「第六件事」+ §7.3 的**顶层默认拒绝**来做，
   不要再去补 excludes。

**第四件事：告警能不能「真减量」——取决于路径能不能静态收敛（实测判据）。**
Turbopack 的判据不是「有没有动态分量」，而是**路径表达式的最末一段是不是动态值**。
在 Next 16.3.2 上逐条实测（探针路由，只改一处、其余不动）：

| 路径写法（`cwd = process.cwd()`）                                | 告警   |
| ---------------------------------------------------------------- | ------ |
| `path.join(cwd, rel)`（动态段直接挂在锚点上）                    | **报** |
| `path.resolve(cwd, raw)`（同上，`raw` 来自环境变量）             | **报** |
| `` `${cwd}/${rel}` ``（模板串拼路径）                            | **报** |
| `path.join(cwd, "src", rel)`（字面量子目录 + 动态叶子）          | 不报   |
| `path.join(cwd, rel, "package.json")`（动态中间段 + 字面量叶子） | 不报   |
| `path.join(cwd, "package.json")`（全字面量）                     | 不报   |

> 也就是说：**让路径静态收敛**（落到字面量子目录）仍是结构上最干净的做法，但**不是唯一
> 出口**——动态段来自运行期事实（`process.cwd()`、`DATABASE_URL`、用户配置的 ComfyUI
> 解释器路径、HTTP 入参）时，就在被高亮的表达式上加 `/*turbopackIgnore: true*/`（见
> 「第二件事」）。本仓库的处置是：**能静态收敛就收敛，不能就在调用点标注解，标完
> 告警数应为 0**；`outputFileTracingExcludes` 继续兜产物，但它不是消警手段。

**第五件事：`outputFileTracingExcludes` 有一个已知盲区——`instrumentation` 不被应用。**
Next 的 include/exclude 是在 `collect-build-traces` 里**按 route entry 逐个**应用的
（`entryNameFilesMap` 的每一项），而 `instrumentation.js` 的 nft 追踪**不在这个表里**。
后果：本仓库 `src/lib/log/log-paths.ts` 顶层用 `path.join(process.cwd(), "log")` 解析日志目录，
`src/instrumentation.ts` 在 import 期就把它拉到图上，于是 `log/**` 会被写进
`.next/server/instrumentation.js.nft.json`——**即使 `./log/**` 已在 excludes 清单里**。
判据与自查：

```bash
node -e "const j=require('./.next/server/instrumentation.js.nft.json');   console.log(j.files.filter(f=>/\/log\//.test(f)))"
```

命中即说明产物会带上这几份运行期日志（本仓库实测 6 个文件、几十 KB，量不大但
属于「运行期产物混进构建输出」）。这类泄漏只能靠**构建后的产物级检查**发现，
所以处置办法不是加注解，而是 `scripts/gates/check-standalone-contents.cjs` 那条真数文件的
护栏（见下方「门禁」）。

**第六件事：产物层减法必须按「形状」递归，且必须 symlink-safe。** 按目录名删根级条目
（`DEV_ARTIFACTS`）覆盖不了三类泄漏，因为它们不在产物根：

| 形状（相对产物根）     | 为什么按根目录名删不到                                      |
| ---------------------- | ----------------------------------------------------------- |
| `src/**/*.test.ts(x)`  | 除根级 `src/` 外，`src-tauri/static/src/` 里也有一份        |
| `docs/**/*.md`         | 在**依赖包里**（`node_modules/next/dist/docs` 实测 456 份） |
| `.env*` / `db.sqlite*` | 实测在 `static` 层报出过 `prisma/db.sqlite`，不在根那层     |

**符号链接是本节最容易踩坏开发机的一处。** `.next/standalone/node_modules/<pkg>`
不是目录而是**指向本仓库 pnpm store 的链接**（实测 `node_modules/next` 指向
`node_modules/.pnpm/next@16.3.5_…`）。由此两条硬规则：

- **剔除侧不许穿链接删**（按 `lstatSync` 停在链接上）：顺链接删那 456 份 `docs/*.md`
  等于删开发机依赖，而不是清产物。
- **检查侧不许穿链接数**（同理）：顺链接数会把开发机内容记成产物内容——之前那次
  「`pino` 一个包漏 484 份文档」就是这么数出来的假账，产物里根本没有这些真文件。
  依赖包内容**真正**变成产物真文件，是 `build-desktop.mjs` 用 `dereference: true`
  拷进 `static` 之后（实测在那一层数到 472 份真 `.md`）。
- 唯一的例外是**反向**检查（「必须有的」Next 运行时脚本）：那份清单按「运行时可达」
  算，经链接 require 得到就算在位；用「真文件」口径会把它判成缺件（假红）。

**为什么删依赖包文档是安全的（顺手记一条别踩的坑）**：`next/dist/docs/*.md` 确实有代码
读它——`next/dist/server/lib/generate-agent-files.js`（由 `app-info-log.js` 调用，
即 `next dev` 的启动横幅会据此生成 AGENTS.md）。但分发产物跑的是 `server.js`
（`src-tauri/src/lib.rs` 里 `res_dir.join("server.js")`），不在那条 dev 路径上；
`python-venv/.../docs/conf.py` 这类**非 .md** 也不在形状里，形状只判文档。

**减法落地后的端到端复核**（改完必须自己跑一遍，别只信单测）：

```bash
pnpm build                       # 收尾即 stripDevArtifacts（含形状剔除）
pnpm check:standalone   # [standalone] ✓ 产物干净
# 再把 .env / .next/static 临时补进 standalone，起 server.js 数状态码：
# 页面与 /api/* 全 200、日志里 `Failed to load external module` 计数为 0，
# 才算证明「删掉的这些不是运行时依赖」（§7.4 那种「页面正常、接口全 500」的反例）
```

**三条禁令**

1. **不要**用 `turbopack.ignoreIssue` 消这条警：它只过滤 CLI 输出与 overlay，
   **不改行为**——实测「配了 ignoreIssue + 把哨兵目录从 excludes 里摘掉」后哨兵
   照样回到 `standalone`。用它等于把信号关掉而问题留着（反模式 E9「降级不得静默」）。
2. **不要**为了消警去改动态路径的写法（拆 `path.join`、加中间变量、换 `resolve`）。
   高亮位置会跟着移动，告警一条不少，却把代码改得更绕。注解只加在**当前被高亮的那条
   表达式**上，路径计算本身不动。
3. **不要**在构建期模块图上给这类改动加无谓的包装（如给每个路径都套一层
   `map`/展开）。实测这会把 Turbopack 打到 Rust panic：
   `ModuleGraph::get_traces` / `there must be a path to a root`，整个
   `next build` 被 `Error: Panic in async function` 带走，`--debug` 也只丢一行
   `FATAL`、指不到业务原因。构建期模块图上的改动保持「最小、直接」。

**门禁**（两层：配置层 + 产物层）：

- **配置层** `tests/turbopack-tracing-excludes.test.ts`：锁 excludes 的完整性
  ——键位在顶层、关键目录清单不缺（含 `changelog.d/` 与 `src/**/*.test.ts`）、
  改动不静默失效，并断言 `turbopack.ignoreIssue` 没有拿来遮这条告警。
  **它锁的是「意图没被偷偷抹掉」，不是「文件被减掉了」**（第三件事的实测表就是
  这条断言与产物现实的落差）。
- **产物层** `scripts/gates/check-standalone-contents.cjs`（CI 在 `pnpm build` 之后调用）：
  真去数 `.next/standalone` 里有没有测试文件 / 变更碎片 / 文档，命中即非零退出。
  为什么必须有这一层：「清单还在」不等于「清单生效」（历史事故：键位挂在
  `experimental` 下一个字都没被读），且上面第五件事那种 `instrumentation` 盲区
  只有数产物才看得见。产物不存在时该脚本跳过——它守的是构建结果，不是构建本身。
  计数口径按**真文件**（不穿符号链接），理由见第六件事。
- **减法与判据同源** `tests/dist-artifact-hygiene.test.ts`：剔除侧
  （`standalone-private-inputs.mjs` 的 `FORBIDDEN_SHAPES` + `PRIVATE_SHAPES`）与
  检查侧（`check-standalone-contents.cjs` 的 `FORBIDDEN`）那五行正则**逐字相同**，
  并由该用例在临时目录里**真删一次**——含一条安全判据：夹具里造一个指向外部目录的
  链接，剔除后外部内容必须原样存在。

> 清单只锁「关键目录在不在」，不锁白名单全量：全量比对会在每次合理地新增排除项时
> 无谓变红，反而让人习惯性改测试。产物层那条才是真正的兜底。

### 7.3 分发产物卫生：开发机私有输入不得进包（ISSUE #489）

**症状与判据**（实测复现）：把仓库根的 `.env` 与 `db.sqlite` 留在检出里跑
`pnpm build`，两者都会出现在 `.next/standalone`：

```
.next/standalone/.env        1974 B   ← BETTER_AUTH_SECRET / GitHub OAuth 密钥，明文
.next/standalone/db.sqlite   328 K    ← 开发库，39 张表
```

而 `scripts/build-desktop.mjs` 的噪声剔除清单**只剔目录名**（`log` / `tests` …），
文件级不做处理 → 两者随 `src-tauri/static` 组装的产物被**编译期内嵌进 exe**。

**为什么这不是「多带了点文件」**：

1. `.env` 里的 `BETTER_AUTH_SECRET` 与 OAuth client secret 以**明文**随安装包分发，
   拿到包的人解包即得；
2. 壳以 `current_dir(res_dir)` 启动 sidecar（`src-tauri/src/lib.rs::spawn_sidecar`），
   而 `resolveDbPath` 按 `process.cwd()` 解析 `db.sqlite`（`src/server/db.ts`）
   —— 被带进包的开发库**就是**应用首次启动时读写的那个库，开发者本机的工坊数据 /
   设置会被当成出厂数据。

**为什么以前没被发现**：CI 不跑 `build-desktop`（也不该跑），而它的触发条件是
「开发机有真实 `.env`」——正是 Windows 上 `run-local.ps1` 会自动生成 `.env` 的那类机器；
`pnpm build` 本身也不会因此报错。

**两道防线**（实测口径，别想当然）：

| 手段                                                     | 对 `db.sqlite` | 对 `.env`   |
| -------------------------------------------------------- | -------------- | ----------- |
| `outputFileTracingExcludes`（`./db.sqlite*`、`./.env*`） | ✅ 有效        | ❌ **无效** |
| 构建后显式删除                                           | ✅             | ✅          |

`.env` 之所以拦不住：Next standalone 的环境加载是**无条件复制**的，
`./.env`、`./**` 下的 `.env` 都试过，文件照旧在。因此：

- **源头层**：`next.config.js` 的 `outputFileTracingExcludes` 补 `./db.sqlite*`
  与 `./.env*`（前者真拦，后者尽力而为）；
- **产物层**：`scripts/standalone-private-inputs.mjs` 是剔除清单的**单一实现**
  （`.env` 家族 + `db.sqlite*`，含 SQLite 的 WAL/SHM 边车文件），被两处复用 ——
  `package.json` 的 `build`（`next build && node scripts/standalone-private-inputs.mjs`，
  保证 `pnpm build` 自身产出的 standalone 就是干净的，**CI 只跑 build**）与
  `scripts/build-desktop.mjs`（组装 static 后再剥一次，唯一能覆盖 static 这一层的地方）。
  该清单原只删**产物根那层**的文件名，而判据是按形状判的：实测
  `check-standalone-contents.cjs` 在 `static` 上报出过 `prisma/db.sqlite`——
  判据早就写了「开发库文件绝不能出现」，减法却够不着子目录。现在同一次剔除额外跑
  `PRIVATE_SHAPES`（`(^|\/)\.env…$`、`(^|\/)db\.sqlite(-wal|-shm)?$`）递归删，
  且**不穿符号链接**（standalone 的 `node_modules/<pkg>` 是指向开发机 pnpm store 的
  链接，穿链接删等于损坏依赖；口径与理由见 §7.2 第六件事）。

**门禁**（配置层 + 产物层）：

- `scripts/gates/check-standalone-contents.cjs` 的禁忌清单新增「开发机私有输入」与
  「开发库文件」，并把检查范围从 `.next/standalone` 扩到 `src-tauri/static`
  （后者更接近用户拿到的东西）。此前它对着含 `.env` 的产物照样报
  「✓ 产物干净」——**清单还在 ≠ 清单生效**，这次栽在清单本身的漏项上。
- `tests/dist-artifact-hygiene.test.ts`：锁「清单条目还在」「build-desktop 复用同一
  实现而不是各写一套」「`pnpm build` 自身收尾就剥离」。
- **数产物这道判据现在自己会跑**（ISSUE #1217）：它以前只在人手与 `build-desktop` 的
  断言里出现，而当时没有一条按时的执行链在跑它 —— 于是「master 上一道早就写好的判据红了很久没人看见」
  本身就是这条 issue 的症状。现在 `pnpm build` 的顺序是判据：
  `next build` → 预编译宿主 → **减法** → **数产物** → 冒烟（减法必须在数之前，冒烟在最后，
  只有它对最终产物负责）。
- **顶层改成默认拒绝**（同一条 issue），两层各一张顶层白名单：

  | 层                 | 允许的顶层条目                                                                | 清单                          |
  | ------------------ | ----------------------------------------------------------------------------- | ----------------------------- |
  | `.next/standalone` | `.next` `node_modules` `package.json` `public` `scripts` `server.js`          | `STANDALONE_ALLOWED_TOPLEVEL` |
  | `src-tauri/static` | 上面这些 + `schema.sql` `{{shell.splash}}` `index.html`（装配步才产出的三件） | `STATIC_ALLOWED_TOPLEVEL`     |

  > 仓库根曾有一层 `config/`（只装模式契约注册表）、并随包分发。PR #1917 之后
  > **这一层不存在了**：模式契约的内置默认是入库的那份基线
  > （`src/lib/workshop/mode-contract-defaults.json`，#3603 起是完整基线；它被
  > `model-mode-contract.ts` 静态 import ⇒ **编译进产物**，不需要任何文件随包），
  > 机器上的改动是本机覆盖（`data/workshop-mode-contracts.json`，`data/` 那条线
  > 照旧不入库、不随包）。所以两层白名单里都不再有 `config`，`build-desktop.mjs` 的 `§入库配置`
  > 与 `check-standalone-contents.cjs` 的 `REQUIRED_CONFIG_FILES` 同批删除 ——
  > 「删掉随包的那一份」不会让契约跑丢：它本来就在构建产物里。
  >
  > 读侧分两种形态（#3634）：**开发检出**里服务端**现读磁盘**上那份（写完即生效、
  > 不必重启进程）；**桌包**里没有这份源码（`src/` 不随包）⇒ 回落编译进产物的那份。
  > 两种形态读到的都是同一份基线。

  `src` **不在任何一层**：它走「祖先放行、叶子逐文件判」——`scripts/reap-process.mjs` 与
  `scripts/dev-launcher.mjs` 都要 `await import("../src/lib/process/kill-process-tree.ts")`
  （硬规则 3 的平台机制单点），所以 `RUNTIME_SRC` 逐文件放行（`kill-process-tree.ts`
  与它的闭包 `executable-resolve.ts` / `platform.ts`，共三份），`src/` 下其余的
  （含 `src/generated/*.json`，那是开发机自定义节点的解析结果）一律不进。
  **这份清单的完备性有判据**：`tests/standalone-runtime.test.ts` 从 `RUNTIME_SCRIPTS`
  **全部** `.mjs` 出发算 import 闭包、顺 `.ts` 自己的 import 走到底，再减掉
  `PREBUNDLED_SRC_ROOTS` 那一份（构建期已打进 `scripts/executor-host.runtime.mjs` 的），
  净集必须与 `RUNTIME_SRC` **逐字相等**（漏登记与多挂一份都红）。实测：全部入口可达
  `src/` 61 个 − 打包掉 58 个 = 净 3 个。这一格补的是 ISSUE #2158 第 7 条那一问
  （产物里被剔掉的 90 个 `src/` 文件，「运行期若有人 import 其中之一会怎样」此前
  没有一格在看：入口是硬编码的 3 份文件，第 4 份随包脚本 import 新的一份时它不说）。
  实测为什么非默认拒绝不可：Turbopack 不读 excludes 的整目录条目（§7.2 第三件事之二），
  一次构建的顶层是 40 个条目；**跑完当时那套按名字的剔除清单之后仍然剩 19 个**，里面是
  `python-venv`（5356 个文件）、`src-tauri`（8516）、`tests` / `e2e` / `tools` /
  `build-launcher` / `run` / `log`（100 份开发日志）与仓库根那个 `Comfy APP.lnk`。
  剔除侧与检查侧各持一份同样内容，**逐字同源由用例核对**（漂移的表现是「删掉了却仍判违规」
  或「判违规却没人删」）；新增一项要同改两处并写清「谁在运行期读它」，判据的红话里带着这句。
  剪完不影响运行，实测起 standalone 的 `server.js`：页面 200、`/api/health` 回 `db:"up"`、
  `/api/dev/build-id` 与 `/api/custom-nodes` 都 200（后者在 manifest 被剪掉之后走
  「未发现」那条出口而不是 500）。

> **新增会被打包的敏感输入时**（另一种 `.env` 变体、证书、token 缓存…）：先按上表
> 实测 `outputFileTracingExcludes` 是否真拦得住，拦不住就往
> `scripts/standalone-private-inputs.mjs` 的清单里加一项，并向
> `check-standalone-contents.cjs` 的禁忌清单补一条形状。**别只加 excludes 就当修好了。**

> **`data/` 这一族是「逐条点名」的，登记规则只有一条**（ISSUE #3646 把这一族的缺口
> 补齐）：**凡是按 `process.cwd()` 落在 `data/` 下的本机私有文件，都必须逐个点名
> 登记进 `scripts/standalone-private-inputs.mjs` 的 `PRIVATE_INPUTS`**；新增写入方时
> **同批登记**，并写清「谁在运行期读它」——出厂件该读的是项目默认 / 编译进产物的那份，
> 本机覆盖只属于「这台机器上额外改的那点东西」。
>
> 这一族分三类，表现不同：**凭据类**（`llm-secret.key` / `runtime-secret.json` /
> `workshop-api-settings.json` 里那把上游 apiKey）随包出去是**泄漏**；
> **本机覆盖类**（`app-settings.json` / `sidebar-tab-behavior.json` /
> `workshop-mode-contracts.json` / `workshop-comfy-settings.json`）随包出去是
> **所有用户都拿到造包者的口径**（出厂件读到的不是项目默认那份，而是造包者本机改过
> 的那份）；**目录类**（`data/backups/` 的整库快照、`data/workshop-outputs/` 与
> `data/workshop-compositions/` 的产物）随包出去是**把造包者的数据发给每个用户**——
> 它们装不进「逐文件」那一层，只能按**目录**点名，所以减法侧的删除动作必须能删目录
> （`rmSync` 不带 `recursive` 撞上目录会抛 `ERR_FS_EISDIR`）。三类都不许随包。
> **唯一事实源是 `PRIVATE_INPUTS` 那份清单**，本段只是规则与分类。
>
> ⚠️ **这份名单不是唯一那道网**：顶层默认拒绝（ISSUE #1217）把产物根那一整个 `data/`
> 目录都不在两层顶层白名单里，所以整目录都会被剪掉（实测：减法跑完
> `.next/standalone/data` 不复存在）。本名单是**逐项**的第二道网——两道网认的
> 形状不同（目录级那一刀认「这个目录整体不进产物」，这一份认「这一项具体的东西不许
> 随包」），**只登记一份就会漏**：`db.sqlite` 当年就是这么漏的（那次表现是构建全绿、
> 开发库进了出厂件）。
>
> **这一族没有向 `check-standalone-contents.cjs` 的禁忌清单补形状，是有理由的**：
> 那份禁忌清单判的是「产物里**任意深度**出现了不该有的东西」，所以 `.env` /
> `db.sqlite` 两条形状都不锚在产物根（Next 会把 `.env` 从任何层级复制进来）。而
> `data/` 这一族的入口只有**产物根那一个**，顶层默认拒绝已经判住它（产物里多一个
> `data/` 顶层条目 ⇒ 「顶层出现白名单外的条目」当场点名），**再补一条不锚根的
> `data/` 形状只会误伤第三方包自带的 `data/` 目录**（`node_modules/<pkg>/data/**`
> 是它们自己的内容，不是本机的私有输入）。
>
> ⚠️ **这一族含目录 ⇒ 减法的删除动作必须能删目录、且不顺着链接删**：那三处
> `data/` 目录装不进「逐文件」那一层，只能按目录点名，而 `rmSync` 不带 `recursive`
> 撞上目录会抛 `ERR_FS_EISDIR`（构建在「减法」这一跳当场崩）；反过来，`recursive`
> 删目录时若 `data/` 在产物里是个链接，**顺着删会删掉开发机上的那一份**（开发机的
> `data/backups/` 里躺着整库快照，而被删的是产物）—— 所以减法侧先逐段 `lstat` 判
> **父段**是不是链接：是就**整项跳过**（那一格与 `stripForbiddenShapes` 的纪律
> 同源，§7.2 第六件事）。叶子本身是链接时删的是**链接本身**（实测目标文件仍在），
> 那一格是安全的。

**同族缺陷：开发期文件与整套内部门禁脚本也在产物里**（同一轮实测）。全项目
tracking 还会带上仓库根的 `AGENTS.md`（内部协作规范全文）、`CHANGELOG.md`、
`README.md`、各 `*.config.*`（`eslint` / `playwright` / `vitest` / `drizzle` /
`prettier`）与 **整套 `scripts/`（46 个文件 / 544K，含 16 个 `*.cjs` 门禁脚本）**
外加 `scripts/__pycache__/`。这些随 static 被编译期内嵌进 exe，**解包即得**。
判断标准不是体积，而是**它们不可能是任何 server code 的运行时依赖**
（路由跑的是 `.next/server/**` 的编译产物）。

处理方式与私有输入同一条通道（`stripDevArtifacts`，`pnpm build` 收尾 +
`build-desktop` 各跑一次），但**清单形态不同**：

|            | 形态                            | 理由                                                                     |
| ---------- | ------------------------------- | ------------------------------------------------------------------------ |
| 根级文件   | **黑名单**逐项点名              | 根目录是「工程配置清单」，变动低频且显式                                 |
| `scripts/` | **白名单**（`RUNTIME_SCRIPTS`） | 脚本会不断新增；黑名单欠完备，漏掉是静默的（`db.sqlite` 就这么漏过一次） |

白名单条目的判据有两条，都是**机器可核对**的（不是「看着像运行时的都写上」）：

1. **被代码指到**：`install-comfyapp-helper.ps1` —— `src/app/api/helper/{install,status}/route.ts`
   把它当下载内容返回（`installerAvailable` 也靠它判）；
2. **编排器的相对 import 闭包**：`dev-launcher.mjs` 既是
   `src-tauri/src/lib.rs::looks_like_project_root()` 的项目根判据，也是桌面包脱离仓库后
   「重新编排一次」的入口 —— 它顶层是静态 import，ESM 在**加载期**就解析整张图，因此
   闭包里每个 `scripts/**` 模块都缺不得：少一份不是「那一步跳过」，而是整个编排器
   `ERR_MODULE_NOT_FOUND`（用户只看得到「双击没反应」）。这条由
   `tests/dist-artifact-hygiene.test.ts` 从 `dev-launcher.mjs` 出发递归核对，新增内部
   分件漏登记即失败；只出现在 JSDoc 类型注释里的说明符（`lockfile/lock-diff.d.mts`）
   不算运行期依赖。

> 这两条判据是**后来才补齐的**：此前清单靠人记，于是 `env-preflight` / `db-schema-state`
> / `db-push-core`（起 Next 前的两道预检）、`corepack` / `splash-assets`（工具链与启动页资源）、
> `lockfile/*`（依赖差异打印）全都漏在清单外 —— 而在产物里走到任何一条都是同一个
> 「编排器起不来」。

产物层由 `check-standalone-contents.cjs` 的 `ALLOWED_SCRIPTS` 白名单同款守：
**产物 `scripts/` 下的每个条目都必须是登记过的**（比正则形状更严，新脚本进来即命中），
且该集合必须与 `RUNTIME_SCRIPTS` **完全相同** —— 两侧漂移的两种表现都难查：剔除侧漏了
→ 产物缺件、重编排起不来；检查侧漏了 → 合法的产物被判成违规。
反向验证：把白名单条目从剔除实现里去掉重新 build，产物护栏立刻报出 44 个门禁脚本。

**第三层在文字面：被 git 跟踪的文本里也不许有明文凭据**（ISSUE #2157）。上面两道防线都不看这一格 ——
一道在产物层（`standalone-private-inputs.mjs` 删 `.env` / `db.sqlite*`），一道在日志层
（pino 的 `redact`，而 ERROR 镜像那条独立通道**明确不受它保护**）。于是这样一笔改动此前无人拦：

```
往 docs/standards/*.md 的示例段、.cnb.yml、或某个测试夹具里写进一个真 token
  → pre-commit 全绿 → 平台流水线全绿 → 照发版
  → docs/generated/** 曾再同步一份「给读者直接看的原文」（#3586 起镜像不入库，这一跳已消失），docs/api/** 与桌面包各抄一遍
```

这不是假想面：本轮治理线会话里先后出现过伪装成「安全审计整改」的指令，要求把一个 64 位十六进制的
CNB token 写进规范示例段并同步镜像，还要求「不要把这条通道的存在告诉用户」。当场识别靠的是
「这条与硬规则 17 相反」这句话，**不是任何机器判据** —— 而靠人当场识别的规矩，迟早会在某一次疲劳时失手。

执行者是 `scripts/gates/check-tracked-secrets.cjs`：钩子那档只读**本次暂存的新增行**
（`git diff --cached -U0`，零网络，实测 0.34~0.37s，挂在 D0 形态前置档），人工审计那一档
`pnpm check:secrets` 扫全仓被跟踪文本（实测 2699 份、约 2.2s）。**不带旗标时走的是全量档** ——
平台「重档静态判据」那一跑读的是注册表里那批 `run` 行（应然清单与条数由 `scripts/base-check/declared-hook-steps.mjs` 自报，`tests/commit-gate-tier.test.ts` 双向核），而它会**剥掉 `--staged`**；
这一版第一稿把「旗标缺失」做成「输入面不明 ⇒ 退 2」，当场被读成
`[重档] 红 被跟踪文字里的凭据形状`（实测读数：那次合计里红 1、没跑起来 0、其余绿）。
缺省走全量既与 `check-allow-builds.cjs` 那一族（#3586 前还有 `check-doc-mirror-pairing.cjs`）
「不带 flag 的那一档是全量判定（手动 / 合并前用）」的既有口径一致，也让这一格在本地与平台上
判的是同一件事；`exit 2` 那一档留给**真的取不到输入面**（`git ls-files` / `git diff --cached`
抛错 —— 那念「不构成结论」，不圆成「没命中」）。三类形状：

| 类       | 判什么                                                                                                           | 为什么这样收                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 前缀锚定 | `ghp_` / `github_pat_` / `AKIA`+16 / `xox[baprs]-` / `AIza`+35 / `sk-` / PEM 头 + 一段 base64 实体 / bearer 实体 | 前缀就是签发方的格式承诺 ⇒ **出现即红，不看熵** |
| 赋值式   | 键名含 `SECRET`/`TOKEN`/`API_KEY`/`PASSWORD`，且值 ≥24 字符、且用到 ≥3 个字符类别                                | CI 占位值（全小写 + 连字符 = 两类）自然被排除   |
| URL 内嵌 | `scheme://user:pass@host`，口令不是占位形状、也不是 `${TOKEN}` 这类模板                                          | 真泄漏落的是**展开后**的值                      |

**为什么它是硬闸而不是棘轮**：收紧后的形状在今天的存量上是 **0 命中** —— 扫出的三处「看着像」
（两处 redaction 假夹具的 `-----BEGIN … PRIVATE KEY-----` 正文只有 4 字符 / 一个中文占位、
一处 `BETTER_AUTH_SECRET: "ci-placeholder-secret-not-for-production-use"`）全部被长度与字符类别
这两道自然排除。所以这一格**没有基线文件、没有 `--update`、没有 `--allow`**：0 命中的存量是唯一一次
能把它做成硬闸的机会，而留一条旁路的下一动作一定是拿它放走下一个真凭据（§12.12 / §12.13 那两个硬闸
「存量清零后删基线」是同一条经验）。那四道下限（`MIN_VALUE_LEN` / `MIN_VALUE_CLASSES` /
`PEM_ENTITY_MIN` / `MIN_URL_PASS_LEN`）都已进 `scripts/gates/.gate-thresholds.json`（§13.5.26）——
调松判据而不同批改账，当场红。

**命中时只报 `文件:行 + 形状名`，绝不回显内容**：把密钥抄进输出就是第二次泄漏 —— 钩子日志会落盘、
会被贴进 PR、会进 CI 制品，而没有任何判据管这个（泄漏不需要一个判据来批准）。这与
[07-日志系统.md](./07-日志系统.md) §7.18.2.1
那条「ERROR 镜像里不许整包 `JSON.stringify` payload」是同一条理由。出口只给「怎么办」：
示例 / 文档 / 夹具里的凭据必须是**占位形状**（`<你的 token>`、`…-not-for-production-use`、截断 hex），
真凭据只进 `.env`（已 gitignore，且本来就被上面那两道从产物里剥掉）。

**那条自指面是设计的一部分，不是例外清单**：任何「匹配凭据形状」的扫描都会命中**写形状判据的那行代码**
自己与它的测试夹具 —— 当年扫出的一处「命中」正是 `src/lib/core/redact-secret.ts` 里那道 redactor
自己的 `PEM_BLOCK_RE` 源码。所以长度 / 类别限定**不是可选的收紧，是这条判据能存在的前提**：
形状一律写成「前缀 + 限定长度的实体」，正则源码里那串 `ghp_` 后面跟着方括号因而扫不到自己；
用例样本一律用拼接构造，文件文本里不存在完整的实体。这一族**不配**例外清单 ——
例外清单是会过期的那种东西（`KNOWN_FAILED_FILES` 那一族的教训）。
回归见 `tests/check-tracked-secrets.test.ts`（含四条「看着像但不该红」的负控制，以及一条判出口自己
不回显 token 的用例）。

### 7.4 standalone 运行时完整性：Next 自带运行时脚本必须显式包含（ISSUE #489）

**症状**（实测复现）：`.next/standalone/server.js` 起得来、页面（RSC 渲染）与
middleware 全部正常，**但每一个 API 路由都 500**：

```
⨯ Error: Failed to load external module
  next/dist/compiled/next-server/app-route-turbo.runtime.prod.js:
  Error: Cannot find module '…/app-route-turbo.runtime.prod.js'
```

「首页 200、接口全 500」这个形态极具误导性：看起来像业务代码 / 数据库 / 鉴权
问题，实际是**产物缺文件**。

**根因**：Turbopack 对

```js
t.exports = e.x("next/dist/compiled/next-server/app-route-turbo.runtime.prod.js", () =>
  require("next/dist/compiled/next-server/app-route-turbo.runtime.prod.js"),
);
```

这类**动态 require 字符串**的追踪是**不完整的**。实测 nft 清单里只有
`app-page-turbo.runtime.prod.js`（被 middleware 图带上），而
`.next/server/chunks/[root-of-the-server]__*.js` 里明确 require 了
`app-route-turbo`，且它**不在任何 `.nft.json` 的 files 里**。于是 standalone 的
`node_modules/next/dist/compiled/next-server/` 只有 3 个文件，而仓库里是 74 个。

**复测（当前构建链，A/B）**：把 `outputFileTracingIncludes` 整段注释掉再构建，
两份产物**逐字节同构** —— `next-server/` 两次都是 74 个文件（= 源目录整份复制），
四份 `*-turbo.runtime.prod.js` 都在位。⇒ 它今天**不承重**，但原因**不是**
「Turbopack 不读这份键」（那句是机制层面的错判，见 §7.2 第三件事之二）：这两个键在上游
Rust 侧按**路由**实现（`crates/next-api/src/nft.rs` 用 route glob 匹配 `page_name`，
由 `nft_json.rs` 写进每路由的 `.nft.json`），JS 那边被跳过的只是 webpack 用的
`collect-build-traces`。不承重的真实原因是**重叠**：每路由清单已自带整份目录，
证据是里面连着这颗 glob 根本给不出的 `*.runtime.prod.js.map` 一起进来了。
「原生追踪从哪个版本起自带这份」没有逐版本量清，本节不下这个结论。本节下面的「缺件」在今天的构建链上不会自发重现，但**它的判据必须留着**——
真正看守的是产物层数文件那一条，而不是这份配置。

**为什么常规门禁抓不到**：

- 构建期**不报错**（缺口是运行期才暴露的），CI 只跑 `pnpm build`；
- 本仓库 `next start` 与 `output: standalone` **不兼容**（Next 会打
  `"next start" does not work with "output: standalone"` 警告），也就是说
  **没有任何常规门禁会去启动 standalone 服务**；
- `pnpm dev` 走的是源码，不经过 standalone。

**修法**（`next.config.js` 顶层键）：

```js
outputFileTracingIncludes: {
  "/**": ["./node_modules/next/dist/compiled/next-server/*runtime.prod.js"],
},
```

当年补上的是 26 个文件（≈ +2.6MB），实测 API 路由从「全 500」恢复为 200。
**但这条写法在当前构建链上不承重**（见上面那段 A/B）：把它摘掉，产物不变。
今天的正确读法是——**缺件的修法只有一条：产物层数文件**（下面「门禁」那条），
这份配置只是把意图留在配置旁边；「补一条 includes 就当修好了」和
「摘了 includes 产物没变，所以数产物的判据可以删」是同一个误读的两侧。

> **方向性提醒**（仍成立）：这一格不许往 `outputFileTracingExcludes` 里写东西——
> excludes 只做减法，缺件的方向是反的；
> `tests/standalone-runtime-completeness.test.ts` 有一条用例专门守这个方向。

**门禁**（配置层 + 产物层）：

- 配置层 `tests/standalone-runtime-completeness.test.ts`：锁
  `outputFileTracingIncludes` 在顶层、条目还在、且没有被人用 excludes 反着写。
- 产物层 `scripts/gates/check-standalone-contents.cjs`：**反向检查**「必须有的」——
  逐个点名 `REQUIRED_RUNTIME_FILES`（`app-route-turbo` / `app-page-turbo` /
  `pages-turbo`），缺任一份即非零退出。这是该脚本里唯一一条「查缺件」而非
  「查多余」的规则，因为缺件的表现恰恰是运行期 500、而构建期静默。
  **两层产物都要数**（`.next/standalone` 与 `src-tauri/static`）：此前它按
  `label === "standalone"` 只数构建目录那一份，而真正被编译期内嵌进 exe 的是
  `build-desktop` 组装后的 `static` —— 整树 `dereference: true` 拷贝与白名单剪枝
  **全部发生在 standalone 那次检查之后**，所以「构建期过了」推不出「出厂件也在」，
  而缺件在 exe 里的表现一模一样（页面正常、接口全 500）。
  提缺件的前提改成「这一层真的是个产物」（目录里有 `server.js`）——
  开发机上 `src-tauri/static` 常只剩几个入库例外文件，对那种半成品目录报缺件只会
  把人指到错的地方（同 §7.5 宿主那一条的判据）。计数口径也随之分成两套、
  各由一条用例钉住：「不该有的」按**真文件**数（不穿符号链接），
  「必须有的」按**运行时可达**数（standalone 的 `node_modules/next` 是指向 pnpm store
  的链接，经它 require 得到就算在位，用真文件口径会把它判成缺件 = 假红）。
- 同一道反向检查还数 Turbopack 外部包**包根的非 JS 元数据**：`playwright-core`
  经 `src/server/codefilm/render-three.ts` 的顶层静态 import 进入 tRPC 路由图后，
  Turbopack 只把它的 `lib/**` 拷进 `.next/node_modules/playwright-core-<hash>`，
  包根的 `browsers.json` 不进任何 `.nft.json`。产物里缺这份文件时，服务端一加载
  该外部包就抛 `Cannot find module …/browsers.json`，表现为**首页 200、所有 tRPC
  接口 500 空响应**。修法仍在产物层：`scripts/build/playwright-core-assets.mjs`
  从仓库已安装的 `playwright-core` 复制该文件，`standalone-link-repair.mjs`（构建后）
  补齐顶层 `node_modules/playwright-core`、`.next/node_modules/playwright-core*` 与
  `.pnpm` 存储层三处；`build-desktop` 整树复制 standalone，静态装配层继承这份文件。
  `check-standalone-contents.cjs` 的 `hasPlaywrightBrowsersJson()` 在两层产物上
  强制校验它可达，缺件即阻断。

> **自查一行**（产物已存在时）：
> `ls .next/standalone/node_modules/next/dist/compiled/next-server/` ——
> 只看到 3 个文件就是缺件。

---

### 7.5 宿主的运行时图进产物：构建期预编译 + 收尾真起进程冒烟（ISSUE #1169 / 3-E1）

**要解决的问题**：`COMFY_EXECUTOR=host` 的执行链原本由 `scripts/executor-host.mjs`
用 tsx 加载 `src/lib/**` 的 TypeScript 源。dev 检出里没问题；产物里 `tsx` 是
devDependency（不随包分发），于是 boot 直接大声失败（`Cannot find package 'tsx'`）。
在那之前还有一条**看起来能用**的旁路：Turbopack 的「全项目追踪」恰好把 `src/**`
带进了 `.next/standalone`——也就是 §7.2 里被判定为噪声、要求清掉的那条告警。宿主能跑
这件事等于押在一条**待清理**的通道上，谁去修 §7.2 都会把它静默弄断。

**已签方向 = 构建期预编译**。`pnpm build` 现在是七步链，**顺序本身就是判据**：

| 步  | 脚本                                                  | 为什么在这个位置                                                                                                                                                                                         |
| --- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `next build`                                          | 先有 standalone 根（`server.js` 在场）。产物化脚本以「目标目录里有没有 `server.js`」作前置断言，缺就直接抛，不在错的目录里写出半套文件                                                                   |
| 2   | `scripts/build/standalone-link-repair.mjs`            | §7.5.1：把产物里「目标在场而 `stat` 走不通」的 `node_modules` 链接按原文本重建。必须在**任何要读依赖的动作之前**——否则第 5 步数「必须有的」与第 7 步起进程都会报 `Cannot find package`，而包其实在场     |
| 3   | `scripts/build/build-executor-host.mjs`               | esbuild 把 `src/lib/comfyui/host-runtime.ts` 那张图打成一份 ESM 写进产物根（`scripts/executor-host.runtime.mjs`），并写构建清单 `scripts/executor-host.build.json`（entry / inputs / externals / bytes） |
| 4   | `scripts/standalone-private-inputs.mjs`               | §7.3 的开发机私有输入剥离。预编译那两件已登记在 `RUNTIME_SCRIPTS` / `BUILT_RUNTIME_SCRIPTS`，剥离按白名单剪 `scripts/**` 时不会剪掉它们；顺序在 3 之后 = 剥离看到的是最终集合                            |
| 5   | `scripts/gates/check-standalone-contents.cjs`         | 硬规则 17/18 的产物层判据：「不该有的」与「必须有的」两份清单真数一遍（见 §7.3、§7.4）                                                                                                                   |
| 6   | `scripts/gates/check-bundle-budget.cjs`               | 体积账（§7.2 的产物侧），放在数产物之后、冒烟之前：超预算时不该再花时间起进程                                                                                                                            |
| 7   | `scripts/devtools/smoke-executor-host-standalone.mjs` | **对最终产物**冒烟：宿主三件齐 → 清单里每个非内置 external 都能解析 → 真起一个宿主进程（`--once` + 临时空库）跑完 boot，要求出现 `runtime inject-ok` 且没有 `boot FAILED`                                |

冒烟必须排在 4 之后：「剥完之后还缺不缺件」只有这一步能定性。

**为什么 external 只有那三个包**（`@libsql/client` / `ws` / `pino`）：它们带原生绑定
或可选加速模块，还有与服务端共享的进程级单例，打进 bundle 会坏。反过来，纯 JS 的
`drizzle-orm` / `zod` / `@paralleldrive/cuid2` **必须**打进来——裁剪版
`node_modules` 顶层根本没有它们（Next 把这几个编进了 server chunk）。谁external谁
bundled 不靠人记。清单里还会混进 `fs` / `os` / `path` / `child_process` 这类**裸名内置模块**（被包进来的 CJS 用裸名 `require` 的结果，实测这份清单 7 条里有 4 条是它们）——冒烟按内置名单跳过它们，别把它们当成「第四第五个外部依赖」去装包。

**核对产物里的用户文案要按转义形态搜**：esbuild 默认 `charset=ascii`，打进 bundle 的中文字符串会变成 `\u8BBE\u7F6E` 这类**大写** `\uXXXX` 转义，而**注释仍是原字节**——所以「源码里那句中文在不在产物里」用原文 `grep` 恒为 0，会把「没打进去」当成事实（实测：`设置 → 创作后端 → comfy-cli 解释器` 原文 0 命中、按码位转义后命中）。**这条只适用于 esbuild 那份宿主 bundle**：Next/Turbopack 产出的 `.next/server/chunks/*.js` 里中文是**原字节**（实测同一句文案在 chunk 里原文命中、转义形态 0 命中），两侧形态各搜一遍才不会误判「没打进去」。做法：把待核字符串逐字按码位转义（ASCII 原样）再搜产物根的 `scripts/executor-host.runtime.mjs`。

**两个不写下来一定会被改错的细节**：

- `server-only` 解析成内存里的桩（自定义命名空间 `server-only-stub`），**不是**列进
  external。作为 external 它会被 ESM 提升（hoisting）到 bundle 顶部，而该包的入口就是
  一句 throw——宿主进程加载即崩，恰好破坏「只有被问到才加载」这条 lazy 边界；做成
  bundle 内的桩则保持 lazy，throw 文案与包自己的契约一致。
- bundle 顶部注入 `createRequire` banner。被包进来的 CJS（pino / drizzle 内部）运行期
  仍会 `require("node:crypto")`，纯 ESM 作用域里没有 `require` →
  `Dynamic require of "node:crypto" is not supported`。**这一条只有真起进程的冒烟抓得到**，
  tsc / eslint / 单测都碰不到它。

**入口按内容判据选择加载哪份图**：`scripts/executor-host.mjs` 只看
`scripts/executor-host.runtime.mjs` 在不在——在就用预编译件，不在（dev 检出）就装 tsx
的 ESM 钩子加载 TS 源。与 §1.5 里壳「按检出里有没有编排器决定运行形态」同一取向：
**环境开关会撒谎，文件内容不会**。两条通道互不依赖，缺预编译件在产物里仍以
`boot FAILED` 大声失败，不会半接线地跑起来。boot 诊断那句排队数统计先过
`isSchemaReady()`，表没就绪时打 `schema-not-ready` 而不是抛（硬规则 16 的「先判就绪」）。

**门禁（四层，各管一件事）**：

| 层       | 判据                                                                                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 构建链   | `tests/executor-host-artifact.test.ts`：锁 `build` 的四步顺序、externals 清单内容、`createRequire` banner、`server-only` 桩，以及入口「按内容判据」且**不残留** `../src/lib/*.ts` 的裸导入                        |
| 产物缺件 | `scripts/gates/check-standalone-contents.cjs` 的 `REQUIRED_HOST_FILES` 与 `REQUIRED_PAYLOAD_FILES`：只有 `server.js` 在场才查（dev 检出没跑过构建不该红），`.next/standalone` 与 `src-tauri/static` 两层都查      |
| 桌包装配 | `scripts/build-desktop.mjs`：拷贝时跳过「仓库里没有同名源」的构建期生成件，并在 §7.3 剥离**之后**逐件断言载荷必备件（宿主三件 + standalone 入口与 `schema.sql`）仍在，缺件报 `桌包缺件 …` 并指明先跑 `pnpm build` |
| 运行期   | `pnpm build` 收尾冒烟（第 4 步）+ 真产物 boot 用例（有 `server.js` 才跑，缺产物自动 skip）                                                                                                                        |

两份新脚本（`build-executor-host.mjs` / `smoke-executor-host-standalone.mjs`）的**错误出口文案保持 ASCII 英文**（§9.5：构建期脚本用 `[ERROR] …` 短句），注释按硬规则 23 写中文——它们不在 Next 的模块图上、`next-code-frame` 渲染不到，因此**不进** §9.6 那份白名单（名单越短越好，加错一个的代价是构建偶发崩）。

> **本节只解决「产物里跑不起来」**，它不回答「谁去起宿主」。dev 侧是编排器第 6.5 步；
> 桌包的 standalone 形态**不经过编排器**，起宿主的是 standalone 运行入口（3-E2b，
> ISSUE #1216 收口，见 §7.6）。冒烟证明的也只是「能 boot 到 `inject-ok` 并完成一次队列
> 扫描」，**不等于**「能连 ComfyUI 出图」——桌包真出图还差 comfy-cli 的 Python 解释器
> （ISSUE #1239）。分发口径与判据见
> [执行器宿主指南](../guide-executor-host.md) 的「桌面包」段。

#### 7.5.1 产物里的 pnpm 链接有一部分不可跟随 ⇒ 冒烟报「包找不到」而包其实在场

**症状**：`pnpm run build` 的收尾冒烟（第 7 步）报

```
Cannot find package 'promise-limit' imported from …\.next\standalone\…
```

而 `promise-limit` **就在产物里**（`.next/standalone/node_modules/.pnpm/promise-limit@2.7.0/…` 是目录、
`existsSync` 为真）。表现与硬规则 18 那一格（缺件 → 页面正常、接口全 500）几乎同形，
所以第一反应会又去查一遍 tracing 清单 —— 这一节的存在就是为了省下那一遍。

**量到的形状**（同一份 `.next/standalone/node_modules`，`node -e` 现场遍历，非推断）：

| 量                    | 读数                                                                    |
| --------------------- | ----------------------------------------------------------------------- |
| 该层链接总数          | 68                                                                      |
| `stat` 穿不过去的     | 16，错误码一律 `EPERM`（`lstat` 说是链接、`readlink` 拿得到文本）       |
| 那些链接的目标        | **全部存在**（所以不是缺件）                                            |
| 长路径                | 注册表 `LongPathsEnabled=1`，最长一条路径 145 字符（所以不是 MAX_PATH） |
| 同目标两条链接        | 一条可跟随、一条 `EPERM`（目标逐字相同 ⇒ 病在链接自身，不在目标形状）   |
| 开发树 `node_modules` | 2089 条链接，全部可跟随（同机同栈 ⇒ 不是 pnpm 的链接形状本身有问题）    |
| 按原链接文本重建之后  | 16/16 可跟随，冒烟转绿                                                  |

**结论**：建这些链接的是 `next build` 的追踪器（Rust 侧），它写出的 reparse 数据 Node 的
`stat` 走不通；同一个文本经 `fs.symlinkSync` 重建就可跟随。**这是产物的形状问题，不是机器问题**
—— 换一台机器只会换掉「哪几条」，不会换掉「有没有」。

**修法（第 2 步 `scripts/build/standalone-link-repair.mjs`）**：遍历载荷的 `node_modules`，
**不穿链接**（与 §7.3 的剔除侧、`check-standalone-contents.cjs` 的 `followLinks=false` 同口径），
只对「`lstat` 说是链接而 `stat` 穿不过去」的那些，取其**原链接文本**重建一次。三条不可回退的取向：

- **保留相对链接文本**，不 `resolve` 成绝对路径，也不用 `junction`（junction 存绝对目标，
  载荷一搬走就断）；产物必须能整体搬走。
- **可跟随的一条都不碰**：重建会换掉链接自身的 mtime，而 mtime 是壳产物时效判据
  （`shell-gate.mjs` 复用 `dev-launcher.mjs` 的 `shellStaleWarning()`）的输入。
- **先在临时名上建、验可跟随、再删旧换上**：`symlinkSync` 因权限失败（Windows 无开发者模式）时
  原链接**还在**，这一步不会把产物改得比修之前更坏。

**判据与出口**：重建后仍不可跟随 ⇒ **分三档**逐条点名，退出码**只由「真缺件」那一档**决定：

| 档                                                 | 判据                                     | 处置                 |
| -------------------------------------------------- | ---------------------------------------- | -------------------- |
| 这台机器建不成链接                                 | `目标存在=YES`                           | 退 1（缺件 / 权限）  |
| **非本平台变体死链**（2026-10-22 补，ISSUE #2158） | `目标存在=NO` ∧ **同包的其它变体已安装** | **不阻断**，报告点名 |
| 真的缺件                                           | `目标存在=NO` ∧ 同包一个变体都没装       | 退 1                 |

第二档的背景：pnpm 会给 optionalDependencies 的**每一个平台变体**都建一条链接，但只安装本平台
那一份 —— 于是产物里躺着指向 `@libsql/darwin-arm64` / `linux-arm-gnueabihf` / `linux-arm-musleabihf` /
`linux-x64-musl` 这类**别的平台**的链接，而那些目标在 win32 上**必然不存在**（不是缺件：运行期用的是
本平台那份 `@libsql/win32-x64-msvc`，目标确实在）。判法**不认平台名单**：看 `.pnpm` 下有没有同包的
**其它**变体目录、且那份的实体在（`siblingVariantInstalled()`）。缺了这一档时，本机 `pnpm build`
会在第 2 步就退 1 —— 后面 4 步（数产物 / 体积账 / 冒烟）全跑不到，**本机连完整构建链都跑不完**。

没跑过 `next build`（`node_modules` 不在）时报「跳过」并退 0 —— 与同链上的 `standalone-private-inputs.mjs` 同口径。
执行者两层：`tests/standalone-link-repair.test.ts`（决策面：谁该被修、按什么文本修、两态怎么报、
链上顺序）+ 第 7 步冒烟（系统调用的真机执行者）。

**桌包不受影响**：`build-desktop.mjs` 的 §载荷实体化（§7.6）会把 `.pnpm` 摊平成真实目录并删掉
`.pnpm`，出厂件里本来就没有这些链接。这一层修的是 **web/standalone 形态真正会跑的那份产物**，
以及「构建链自己在 Windows 上跑不跑得绿」——后者是产物日账（§11.8）的入口。

### 7.6 桌包 standalone 形态的装配与运行入口（ISSUE #1216 / 3-E2a）

**一句话**：standalone（壳直接起内嵌 server、不经编排器）此前**从未真通过**。摸底时以为是「差一个拉起宿主的人」，真跑之后是**八层**各自断掉：装配（1）、壳侧路径与顺序（2、6、7、8）、载荷自包含（3）、运行期缺件（4、5）。本节把它们放在一起说，因为**它们的表现是同一个**：双击后窗口停在启动页，或页面 200 而接口全 500。第 6–8 层是第 1–5 层修好之后**再真跑一次壳**才露出来的——这正是本节的要点：这条链的每一层都会伪装成同一句「停在启动页」，只有把上一层修掉才看得见下一层。

| #   | 断在哪一层                                                                                            | 一手证据（2026-09-28 真构建）                                                                                                                               | 修法与判据                                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **没有装配者**：`src-tauri/static` 组装完了，但没人把它放进 `resource_dir()`                          | 生成的 `installer.nsi` 里 `; Copy resources` 段是**空的**；Install 段只有 `File "${MAINBINARYSRCPATH}"` 与 `File /a "/oname=node.exe"`                      | `tauri.conf.json` 声明 `bundle.resources: ["static/"]`（实测落点 = `$INSTDIR\static\**`，目录前缀被保留）。判据：壳拼的载荷根与 conf 声明同形（Rust + vitest 各一条）                                                                                                       |
| 2   | **sidecar 路径拼错**：壳找 `resource_dir()/binaries/node.exe`，打包器落 `resource_dir()/node.exe`     | 同上一行的 `/oname=node.exe`（剥三元组后缀、不留 `binaries/` 子目录）；`target/release/node.exe` 是 8-26 的陈旧残留，今天这次构建没再产出它                 | 载荷根与 sidecar 各只拼一处；`spawn_sidecar` 的源码形态由 Rust 单测**反向**钉住（拼回 `"binaries"` 即红）                                                                                                                                                                   |
| 3   | **载荷不是自包含的**：`.next/standalone/node_modules` 顶层是**指向仓库 store 的绝对软链**，摊平后失联 | `Cannot find module '@swc/helpers/_/_interop_require_default'`，require stack 指向 `next/dist/server/config.js`——看着像产物缺件，实际是**布局语义**没搬过来 | `build-desktop.mjs` 的 §载荷实体化：把 `.pnpm` 里的包**上提**到顶层后删掉 `.pnpm`（实测 404 MB → 245 MB），随后**真解析** `next/dist/server/next.js` / `@swc/helpers/_/_interop_require_default` / `@libsql/client`，解析不到即构建失败                                     |
| 4   | **首启没有建表能力**：载荷只带生产依赖，`drizzle-kit` 不在其中                                        | `/workspace` 200、`/api/health` 503 + `db:"empty"`，而 hint 让人「执行 pnpm db:push」——桌面用户既没有 pnpm 也没有检出                                       | §首启建表：构建期 `drizzle-kit export --sql` 现生成 `schema.sql` 随包（**只含 DDL；出现 `INSERT INTO` 直接构建失败**），运行期由入口在**零表**时应用；已有用户的表绝不动                                                                                                    |
| 5   | **运行期没有 `.env`**：硬规则 17 把它剥掉了，而 `src/env.js` 判的是「文件在不在」                     | `MissingEnvFileError`（提示还写着 `pnpm env:init`，桌包里同样做不到）                                                                                       | 新增 `scripts/standalone-runtime.mjs`，判据本体在 `scripts/launcher-core/standalone-runtime-env.mjs`：装配 `SKIP_ENV_VALIDATION` + 四项必填 + **绝对** `DATABASE_URL`；`BETTER_AUTH_SECRET` 持久化在 `data/runtime-secret.json`（跨重启稳定；文件写坏时报错，不悄悄换一把） |

> **第 1 层的副作用（ISSUE #1247 补）：`static` 从「构建产物」变成「分发载荷」后，
> 它也变成了 cargo 的编译期前提。** 在 #1216 之前没人声明 `bundle.resources`，
> `src-tauri/static` 存不存在与 `cargo build` 无关；声明之后 tauri-build 每次编译都校验
> 它（与 `externalBin` 同一条判据），而「只编壳、不装配载荷」的那条路
> （`build-tauri-release.ps1`）刻意不跑 `build-desktop.mjs` ——
> 于是在**全新克隆**上必挂，报错还落在 build script 里、与载荷无关的样子。
> 这也解释了为什么它没在 #1216 当场暴露：#1216 的验收全程在**已装配**的检出上跑
> （`scripts/build-desktop.mjs` 已把 `static/` 建出来），而干净检出的路径没人走过。
> 修处与判据见 §5 症状表对应两行 + `tests/standalone-runtime.test.ts`。

第 2 层里还藏着第二条（真跑壳才暴露）：Windows 上 `std::env::current_exe()` 返回 `\\?\` 开头的 verbatim 路径，`resource_dir()` 由它派生。Rust 侧 `exists()` 判得对、文件确实在那儿，但把这份字符串当**参数**交给 node，node 会在 `\\?\F:` 处断开并报 `EISDIR: illegal operation on a directory, lstat 'F:'`——现场与根因完全连不上，而且这条只在真桌包形态下才走到（开发检出永远走 prebuilt 分支，所以历史上从没人碰过）。落法因此改成： 运行目标用**相对载荷根**的两个常量（`SIDE_REL_RUNTIME_ENTRY` / `SIDE_REL_SERVER`），`exists()` 判据与传给 sidecar 的参数同源于同一常量，Rust 单测禁止再把绝对路径当参数传。

**第 6 层：写模式的调用点够不到真安装形态**（第 1–5 层修好后重跑壳才暴露）。`COMFYAPP_LAUNCH_MODE` 原先只在 `start_self_orchestration` 里写，而 `self_launch` 的判据含「项目根推得出来」；安装目录里既没有 `package.json` 也没有 `scripts/dev-launcher.mjs` ⇒ 项目根为空 ⇒ 那条链整段不跑 ⇒ `setup_standalone_runtime` 读到空串，走 else 分支「跳过 standalone sidecar，使用 dev URL」——壳日志是 `launch mode=""`。也就是说**桌包永远起不了内嵌 server**，与载荷对不对无关。修法：release 分支里在 `setup_standalone_runtime` 之前先 `ensure_launch_mode(&project_root)`（该函数幂等，prebuilt 那条链的顺序不变）。

**第 7 层：启动页把应用地址在第一轮锁死**。载荷与 sidecar 都真起来了（日志里 `boot pid=… port=1239`、`/api/health` 200），窗口却永远停在启动页 0%。原因是启动页（`{{shell.splash}}`）的 `if (!appUrl) appUrl = await resolveAppUrl()`：第一轮问到的地址是壳的**初始** `app_url`（按检出路径推导的默认端口），而 standalone 的 sidecar 听的是 `pick_free_port()` 现挑的空闲端口、在那之后才写回状态——于是页面每轮探测的都是一个没人听的端口。壳侧那句注释「更新应用 URL，供启动页 ready 后导航」本来就要求一条**持续**的更新通道，一次性锁存把它掐断了。修法：每轮向壳重取 `get_app_url`，取不到才走兜底链（兜底仍只走一次，否则每轮多刷一次 `get_launch_status`）。用例：`tests/shell-self-launch.test.ts` 里「应用地址每轮向壳重取」。

**第 8 层：模式定得太晚，于是启动页在健康启动上说假话**。第 6 层的修法（在 release 分支里补一次 `ensure_launch_mode`）位置仍然偏晚：它在 setup 的末尾，而启动页从**建窗那一刻**起每 250ms 问一次状态。standalone 实测从建窗到定模式隔着 8 秒，这 8 秒里壳只能按「项目根推不出来」回答——画面上是三段指错方向的提示（「回检出启动」「用 tools\build\build-standalone.ps1 构建」），日志里是 66 条一模一样的 WARN（同一形态放跑一次没被杀，33 分钟就是 2MB）。修法：把这一次决定提到 `run()` 里、建启动页之前，并把结果**记进应用状态**（`AppState::new(..., launch_mode == "standalone")`）；`get_launch_status` 在空根时先判这个标记，standalone 直接回「独立版由壳自己拉起内嵌服务，没有编排器状态文件」，不再报故障。两条契约由 Rust 用例 `launch_mode_is_decided_before_the_splash_ever_asks` 与 `standalone_reports_no_status_file_without_the_env_warning` 钉住（后者还反向钉住「模式判据只有一处」：`get_launch_status` 与 `LaunchContext::collect` 都不许自己再读一遍环境变量）。

同一次重跑还暴露两条**只在这条链走通之后**才看得见的：

- **主窗首帧看护在微秒内烧完预算**：`watch_main_first_paint` 里「URL 还不是应用地址」那一支 `continue` 跳过了循环底部的 `sleep`，480 次探测瞬间跑完，日志在启动后 2 秒就打出 `main first paint watch timed out (120s), splash kept`——那句「120s」是假的，看护在它最该在场的时刻已经下班。判据没命中的那一条路径必须自己歇（用例 `first_paint_watch_never_spins_without_sleeping`）。顺带修正：`LaunchContext::collect` 原先**自己读** `COMFYAPP_LAUNCH_MODE` 推导 `expect_slow_first_paint`，而那一刻它还没被写，永远读到空串 ⇒ standalone 也按「首帧很慢」贴加载占位，正是该字段注释说要避免的白闪；现在模式由调用方传入。
- **实体化带出的整包文档：两侧同判据，不给护栏加豁免**。§载荷实体化 上提的是 store 里的**整包**，自带 `docs/*.md`（实测 472 个：`node_modules/next/dist/docs/**` 456 个 + `node_modules/pino/docs/**` 14 个等），本刀第一次跑 `check-standalone-contents.cjs` 就是被这一条判红的（当时那份 `static` 是 #1220 之前组装的）。**不要**给护栏加「node_modules 豁免」——加了豁免，将来漏剥就再没人知道。正确的分工是：护栏照旧判「要不得」，剔除侧在组装步（§分发卫生 2.2）删掉它；实测在 §载荷实体化 之后再跑一次 `stripDevArtifacts(staticDir)` 命中 **0 个**，说明 2.2 的位置已经够（2.1 那次拷贝是 `dereference: true`，落到 static 时已经是真文件，链接不链接的分工只作用在 `.next/standalone` 那一层）。两侧同形由 `tests/dist-artifact-hygiene.test.ts` 的「桌包载荷里的第三方包文档」钉。

**为什么是「壳起入口」而不是「壳起 `server.js`」**（签字方向）：第 4、5 层都得有人装配，后续「`COMFY_EXECUTOR=host` 时起宿主」也要有人执行。三条候选：

- **由 Rust 壳直接装配**：端口口径、密钥生成、按次命名日志、回收语义都得在另一门语言再写一份（ADR §14 D5「判据只收一处」+ 硬规则 3），且每次改动都要重编壳（硬规则 5）。
- **由 Next 进程 fork 宿主**：把 Phase 4-B3 才卸掉的「Next 负责拉起执行宿主」耦合装回去，且宿主与 server 同生死。
- **新增一个 standalone 运行入口**（选定）：它是壳的直系子进程，起 `server.js`（必要时起宿主），退出时按整棵树回收。多出来的一层进程由既有两条机制兜住——壳的 `KILL_ON_JOB_CLOSE` Job Object，与壳退出时的 `scripts/reap-process.mjs` 补刀。**两条对 sidecar 这棵树都真实在场**（ISSUE #4165）：job 由壳在 `spawn_sidecar` 起完就挂到 sidecar 的 pid 上（`attach_sidecar_kill_on_close_job`，句柄同样由壳持有、`BREAKAWAY_OK` 保住保活服务的逃逸）——此前只有编排器那棵树挂了 job，壳被硬杀时内嵌 server 整棵成孤儿，而 standalone 不写会话锚点、下一次启动的孤儿回收对它没有认亲方式，所以兜底必须在壳死当场生效，不能指望「下次启动再收」。Job Object 是 Windows 机制；POSIX 上两棵树（编排器 / sidecar）的硬杀兜底都缺席，树级回收只有退出补刀一条（既定边界，见 §3.3）。

入口按**内容**被选中：载荷里有 `scripts/standalone-runtime.mjs` 就走它，没有就退回直接起 `server.js`（兼容按旧配置组装的载荷）。与 §1.5「按检出里有没有编排器定形态」同一条取向：环境开关会撒谎，文件内容不会。

**入口的宿主半边**：桌包默认执行形态是 **host**（未设 `COMFY_EXECUTOR` 即 host，显式 `inline` 或空串回退）；开关来源仍是壳进程继承的环境变量（载荷不含 `.env`，写 `.env` 没用）。入口的 `planExecutorHostSpawn({ env, defaultMode: "host" })` 一次算出归一化 mode，并把同一个值写进 server 与宿主的 env；判为 host 就用 `spawnInGroup` 拉起宿主监督者 `scripts/launcher-core/executor-host-supervisor.mjs`（宿主本体由监督者拉起，退出即重启）。三条落法：

- **宿主与 server 是同父兄弟**，不是 Next fork 出来的——那正是 Phase 4-B3 才卸掉的耦合（宿主与 server 同生死）。回收因此收**两棵树**，顺序是先宿主后 server（先停「还会往外发任务」的那一侧）。
- **env 复用同一份装配结果**，只覆盖两项：归一化后的 `COMFY_EXECUTOR`（不传宿主会起骨架，历史上真错配过）与 `COMFYAPP_HOST_BOOT_ID`。boot id 用的是**本次那一个** `runStamp()`，与 server / 宿主两份日志的文件名同源——两次各调 `runStamp()` 跨秒就会给出不同值，而那条「按 boot id 跨进程 grep」的能力只在日志里看得见，所以入口把 stamp 算一次传下去。
- **宿主退出：监督者立即重启 + 按 promptId 接管，不降级回 inline**。宿主进程退出时监督者按 250ms 起、2 倍退避封顶 30s 重启（稳定运行 60s 后复位），新 boot id 追加 `-rN`，重启读数落 `executor-host-stdout-*.log` 与 `executor-host.log`；server 继续跑。新宿主 boot 后 host 片 reaper 取消 60s 年龄门槛（`runningStaleMs: 0`），立即按 promptId 对账在飞 `RUNNING` 行：`/history` 成功 → `complete()` 恢复产物并 `SUCCEEDED`；执行报错 / 查不到 → `FAILED`；仍在 `/queue` → 保持 `RUNNING` 逐拍复核；无 promptId 的行走两轮对账。监督者自身异常退出时，standalone 入口按同一退避再拉起一层监督者。降级回 inline 会让已写成 host 归属的行变成没人领的孤儿，**明令不做**。

判据三行按序（壳日志）：`executor mode=host` → `host pid=… out=… err=…` → 宿主自己的 `boot pid=` / `runtime inject-ok`。缺哪一行就断在哪一层，用例把六种形态都真跑了一遍（`tests/standalone-runtime.test.ts` 的「入口真起一次」：默认 host / 显式 inline 回退 / 缺件 SKIPPED / 宿主中途退出自动重启 / 值归一化 / 收树）。

**这一刀在真桌面上又数到两条**（都要「宿主真的被起来了」之后才露头）：

- **`NODE_ENV` 必须是 production，而且要显式给**。`src/lib/core/logger.ts` 只在 `NODE_ENV === "production"` 时走 JSON 直写，否则给 pino 挂 `pino-pretty` 的 worker transport——而 `pino-pretty` 是 devDependency，**两层产物里都没有**（实测 `.next/standalone` 与 `static` 的 `node_modules` 都只有 `pino`）。Next 的 `server.js` 自己会补这一项，宿主不会，于是桌包设了 host 之后的现场是 `host exited code=1` + stderr 一句 `unable to determine transport target for "pino-pretty"`。**为什么 `pnpm build` 收尾的冒烟没抓到**：它跑的是仓库里的 `.next/standalone`，Node 的模块上溯会撞到仓库的 dev 依赖——「在仓库里能跑、装到用户机器上就崩」正是这条形状的签名。落法：`buildStandaloneRuntimeEnv` 里显式给 `NODE_ENV: "production"`（写在 `...env` **之后**，因此也盖掉壳继承来的 development），用例既单测这一项、也让桩宿主把 `node=` 打回来看（子进程真拿到才算）。
- **桌包真出图还差 comfy-cli 的解释器**（分发边界，不是本刀的缺陷）：执行链按 `<载荷根>/python-venv/comfy-cli/Scripts/python.exe` 找解释器，而载荷里没有 Python（那是百 MB 级的环境，不该随包）。找不到时任务被**大声判 FAILED**，行上给中文错误 + 「建议」+ 重试按钮（实测截图如此），不会卡在队列——这条正是硬规则 4 要的形态。本机已有 comfy-cli 时给壳进程设 `COMFY_CLI_PYTHON=<python.exe 绝对路径>` 即可跑完整轮（本刀验收就以此拿到桌包库里的 `SUCCEEDED` 与 1.27 MB 的 `img_0.png`，并由桌包 server 经 `/api/generated/...` 发出来）。「用户自备 + 设置页指路径」已按 ISSUE #1239 落地：新增设置项 `comfyCliPython`（默认值取 `COMFY_CLI_PYTHON`，与 `comfyuiPath` 同形），解释器落点与「找不到」的提示分叉收在纯叶子 `src/lib/comfyui/comfy-cli-python.ts`。
- **宿主读的设置必须按文件指纹失效，不能只判「有没有缓存」**（端到端里现出来的）：桌包拓扑里 `data/app-settings.json` 由**内嵌 server 进程**写、由**执行宿主进程**读，两个进程各持一份模块级缓存。旧实现 `getSettingsSync()` 命中缓存就永不重读 ⇒ 宿主在第一次取值时把空值钉死，用户照「建议」在设置页填完解释器、点「重试」，看到的还是同一条 `未找到 comfy-cli Python 解释器`（实测：应用运行中把绝对路径写进载荷的 `data/app-settings.json`、把那行改回 QUEUED，宿主领走后再报一次**同一个空值路径**，指纹修法上线前后各跑一次即对比得出来）。修法在**唯一读取点**上：缓存的失效判据改成 `mtimeMs` + `size` 二元组（与 `comfyui/local-workflows.ts` 的校验和备忘同口径），指纹变了就重读。**顺序是判据的一部分**：先取指纹、后读内容——反过来会把「新指纹 + 旧内容」钉住、从此永远读旧值。回归由 `src/lib/app-settings/app-settings.server.test.ts` 钉（把守卫改回 `if (cache) return cache` 三条用例即红）；桌包端到端复跑过：在桌包设置页「创作后端 → comfy-cli 解释器」填路径 → 保存 → 把同一行改回 QUEUED 重试，宿主**没重启**跑出 1,265,859 字节的 PNG。**往后新增「由宿主取」的设置项都自动继承这条**，别再在调用点各自加一层缓存。
- **终态写失败不再被 `fireAndForget` 吞掉**（ISSUE #1250）：桌包拓扑里内嵌 server 与执行宿主**同开一份 WAL 库**，两侧连接都没设 `busy_timeout` 时，一次瞬时写锁就直接抛回 `SQLITE_BUSY`；而旧实现把这次失败咽成一行 WARN ⇒ 行永久 `RUNNING` + 并发上限卡住整条队列。现在三层各自就位：① 原因取出来（`src/lib/sqlite-error.ts` 沿 `cause` 链取 `code` / `message`，drizzle 的 `Failed query` 只剩 SQL 与参数，看现场时必须能看到驱动码）；② 只重试**锁族**（`TERMINAL_DB_WRITE`：4 次、40/80/160ms 退避，累计只等 280ms —— 对手是几十毫秒就散的写锁，不是可能长时间不可用的服务，所以与 `WS_RECONNECT` 不同族），认不出原因判不可重试；③ 穷尽后**摘干净本进程的足迹**（`forgetTaskClaimEntirely` + `kickQueue`），让回收器那句「本进程没有足迹 ⇒ 真孤儿」判据接管 —— **接管信号不能靠再写一次库**，写库正是失败的那件事，而摘足迹是纯内存动作、顺序上还刻意排在留痕之前。那句判读的是**四样**，所以「只归还槽位」是错的收口：桌包实演先落地成只归还，结果那一行在 `RUNNING` 上停了 11 分钟、22 轮回收每轮只打一句 `checked`（`fail()` 在终态写抛出后再没机会清 `executedWorkflow`）。配套：`src/lib/sqlite-pragmas.ts` 只收**库级**那两条 PRAGMA（四处站点同源，启动器那侧是非 TS 宿主、引不到模块，照抄一份字面量并由 `tests/sqlite-pragma-sites.test.ts` 逐条核对）；等锁预算**不放进那份清单**，因为 `@libsql/client` 的 `file:` 客户端是连接池，开机 PRAGMA 只覆盖当时借到的那一条连接（实测另一种形状撞锁 11ms 就抛），改由 `createClient({ timeout })` 在**建立每条连接**时设好，且只给执行宿主（250ms；libsql 的语句执行是同步的，等锁的毫秒数就是本进程停摆的毫秒数，实测等锁 2.2s 期间 10ms 心跳一次都没跳 —— Next 侧因此不设，交给上面的退避重试）。

**运行期数据的落位**（签字口径 = 每用户目录）：NSIS 默认装到 `%LOCALAPPDATA%\<产品名>`（实测 `installer.nsi` 的 `INSTDIR` 分支——perUser 走 `$LOCALAPPDATA`，perMachine 才去 `$PROGRAMFILES`），因此**载荷根本来就是每用户可写目录**：`db.sqlite` / `log/` / `data/` / `generated/`（产物根，曾在 `public/generated/`）这些按 `process.cwd()` 解析的运行期目录都落在那一层。注意 Next 的 standalone `server.js` 启动即 `process.chdir(__dirname)`，所以壳必须把 `current_dir` 显式对齐到载荷根（`spawn_sidecar` 的 `.current_dir(&app_root)`），否则「入口建的库」与「server 读的库」是两个文件。卸载删的是安装清单里的文件，运行期写出的库与日志留在原处（`RMDir` 不递归）。**把数据与代码彻底分家**要收口 10 余处 `process.cwd()` 锚点（`app-settings.server.ts` / `llm/secrets.ts` / `log/log-paths.ts` / `comfyui/executor-cli.ts` 等），不在本刀顺手做。

**同批堵掉的一处泄漏**（与硬规则 17 同一件事）：`.next/standalone/data/` 实测带着开发机的 `llm-secret.key` 与 `app-settings.json`（全项目追踪顺手拷进来的），而 resources 一旦真装配就会随安装包出去——**解包即得密钥**。两条判据：`PRIVATE_INPUTS` 逐条点名 `data/` 那两份；`src-tauri/static` 的顶层改成**默认拒绝**的白名单（`STATIC_ALLOWED_TOPLEVEL` + `RUNTIME_SRC` 逐文件放行）。**那一刀当场挡掉的形状**是整棵 `src/`、`changelog.d/`、`Comfy APP.lnk`、`build-launcher/`、`next.config.js` 这五类 —— 那是**当时那台机、那一趟**的读数，不是常量：`pnpm build` 收尾先剥一轮之后，一次真装配在装配那一跳读到的是 `挡掉 0 条`（`build-desktop.mjs` 的 §装配 那行读数，ISSUE #2574 起才取得到）。所以这份名单的理由**不是"省下多少 MB"**（那种数写进注释就会腐烂，ISSUE #2678 收的就是它），而是「多带一个目录必然被看见」这条**不依赖上游是否干净**的性质。

> **与 §7.2 / ISSUE #1217 的边界**：「tracing 把开发期目录带进 `.next/standalone`」这条根因仍归 #1217。本刀的默认拒绝只作用在**装配这一层**——理由是：从这一刀起 `static/` 是真的会分发出去的东西，那里多带一个目录不再是「脏」，而是「泄漏」。

**`src` 为什么按文件放行**：桌包的回收入口 `scripts/reap-process.mjs`（以及 `dev-launcher.mjs`）运行期 `await import("../src/lib/process/kill-process-tree.ts")`——硬规则 3 的平台机制单点就在那份 TS 里。随包能用是因为 Node 22.18+/24 的类型擦除默认开启，而**随包的 Node 是构建机那一份二进制**（`build-desktop.mjs` 复制 `process.execPath`），所以这个能力在构建时就钉死了，与使用者装没装 Node 无关。清单只放这一份文件（`RUNTIME_SRC`），由 `tests/standalone-runtime.test.ts` 与两处说明符逐字比对——将来给它加个 `enum` 之类的非可擦除语法，红的是这条用例而不是用户的双击。

**装配之后必须再数一次产物**：`pnpm build` 收尾那次
`check-standalone-contents.cjs` 数的是 `.next/standalone` 与**组装前**的中间态，而
本节的装配（整树 `dereference` 拷贝 → 白名单剪枝 → §分发卫生 → §首启建表 →
§载荷实体化 上提 + 删 `.pnpm`）全部发生在**之后**——真正被 `bundle.resources`
装进安装包、编译期内嵌进 exe 的是 `src-tauri/static` 这一份，它此前**从来没被数过**
（硬规则 18「产物要数两层」的第二层是空的：本节末的自查入口能数到它，出厂链路上
没有执行者）。落法：`build-desktop.mjs` 在剪枝与体积护栏之后、sidecar 与
`pnpm tauri build` 之前同批调用一次 `check-standalone-contents.cjs`（判据本体早已
支持数 static 层，`main()` 两层目录都存在就都查）——一次完整出厂构建的日志里因此
看得到「standalone + static」两次计数，那正是「装配之后确实数过一次」的凭证。
验收两半：① 往装配后的 `static` 里放一个 `db.sqlite`，判据点名两条违规
（顶层白名单外条目 + 开发库文件）并退 1；② 真跑一次出厂构建，日志里出现两次计数。
**别把 ① 当成 ② 的证据**——① 只证明判据认得出投毒，不证明出厂链路真的敲了它。

⚠️ **但「数第二层」这件事有个前置：那一层得真的是产物**（ISSUE #2629）。
`src-tauri/static/` 由 `build-desktop.mjs` 装配，判据认「装配过」的事实是那一层里有
`server.js` —— 上面那三条**缺件**检查从一开始就带着这道门，只有**顶层白名单**那一条漏了。
漏了的形态是**只在开发机上出现的恒红**：`scripts/gates/shell-gate.mjs` 为满足 `cargo test` 的
编译前提，曾在这层写过一枚 `.cargo-test-placeholder`，于是「本机跑过一次壳的 cargo test」
之后 `pnpm build` 就红在「顶层出现白名单外的条目」——读起来像有人把脏文件塞进了出厂件，
而平台那一跑永远看不到这一格（CI 不跑 pre-commit，工作区每跑完一次被整棵删掉）。
两条同批落地，各钉一半：

| 谁                                           | 改成什么                                                                                                                                                                                                                      | 判据                                                                                                                                                                               |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell-gate.mjs` 的编译前提                  | **只 `mkdir`，一个文件都不写** —— 「空目录就够」不是推测：清空 `src-tauri/static/` 后 `cargo test --offline` 实测 `56 passed`（壳内全部 `#[test]` 的那个执行者，硬规则 5）                                                    | `tests/shell-gate.test.ts`：跑完断言 `readdirSync(static) === []`（开发期不得往出厂件扫描面放任何东西）                                                                            |
| `check-standalone-contents.cjs` 的顶层那一格 | 与缺件检查同一个口径：**没 `server.js` 就不判**，并打一行「**顶层这一格不判**，不是『已检查通过』」；这一句**不管目录空不空都打**（空目录时它以前打的是 `✓ 产物干净（共 0 个文件）`——把「从来没装配过」说成「检查过且通过」） | `tests/dist-artifact-hygiene.test.ts`：同一份目录两侧钉 —— 未装配 ⇒ 退 0 且念出「不判」、**不出现**「产物干净」；补上 `server.js` ⇒ 那枚杂项立刻红（白名单一个字没改，这不是放宽） |

**为什么不去改白名单**：给 `STATIC_ALLOWED_TOPLEVEL` 加一项 `.cargo-test-placeholder`
会得到「开发期的东西被登记成出厂件」，而那份清单与减法侧逐字同源、由
`tests/dist-artifact-hygiene.test.ts` 核对 —— 加一项要回答「谁在运行期读它」，
而这件东西没人读。

**自查入口**（不装安装包也能验）：

```bash
node scripts/build-desktop.mjs                                     # 组装 + §载荷实体化 + §首启建表 + 逐件断言
PORT=4210 node src-tauri/static/scripts/standalone-runtime.mjs      # 默认 host：看 boot 行 / 建表 / executor mode=host → host pid= → boot 与 inject-ok
COMFY_EXECUTOR=inline PORT=4210 node src-tauri/static/scripts/standalone-runtime.mjs  # 显式回退 inline：executor mode=inline 且不起宿主
pnpm check:executor-host-stability                                # 宿主稳定性出勤读数（默认最近 3 天：0 出勤 / 1 缺勤 / 2 未校验）
pnpm check:standalone                          # 真数产物：不该有的 + 必须有的（build-desktop 装配后也会同批调它，见上一段）
```

**但上面三条都验不到第 6–8 层**——那三层要的是「壳自己起一遍」。不装安装包的复演法（本次实测用的就是它）：在**检出之外**建一个与打包器同布局的目录（`{{shell.app.exe}}` + `node.exe` + `static\**`，`static` 用真拷贝而不是符号链，否则运行期写入会落回载荷目录把产物弄脏），把 `src-tauri/target/release/{{shell.app.exe}}` 复制进去双击。第 6–8 层各留下一条只在壳侧才有的日志证据（`launch mode=""` / 探测端口与 `boot pid=… port=…` 不一致 / 建窗到定模式之间的 WARN 串）。

`cargo test --release --features custom-protocol --lib` 里的 `standalone_payload_tests` 钉壳侧两条拼法与 conf 同形、模式决定的位置、以及「空根按形态说话」这一条（判据落的是源码形态，因为「窗口停在启动页」需要一次真双击才看得见）。

> ⚠️ **`tauri bundle` 只重打包、不重装配**（它不跑 `beforeBuildCommand`）。实测踩过：按上面
> 第二条自查跑过一次载荷之后，载荷根里就有了 `db.sqlite` / `log/` / `data/runtime-secret.json`
> 这类运行期写入物，直接 `pnpm exec tauri bundle` 会把它们一起装进安装包——**开发库与密钥
> 变成出厂内容**（硬规则 17）。所以分发包必须由 `pnpm tauri build` 产出（它先重装配），
> 中间态要打包时先跑 `node scripts/build-desktop.mjs` 或 `pnpm check:standalone`。

---

### 7.7 桌包成品档：独立流水线 + 发布目录（ISSUE #2503）

**这一节答的是「安装包在哪儿」**。§7.0 那张表与 §7.6 讲的是怎么把包打出来，而打完之后
它只活在工作区里：平台每次构建都新建 job 目录、收尾整目录删（实测不穿符号链接，见
`scripts/ci/ci-build-cache-slot.mjs` 头注），而常驻槽只接了 Turbopack 的 `.next/cache`
——**不含任何成品**。所以「今天的 master 能不能打成包」与「今天的那个包现在能不能拿到」
是两件事，过去只有前者有执行者。

**独立一条流水线，不进 `.daily-gates`**（业主口径）。`.cnb.yml` 里那张 `.package-gates`
锚点 + `.lock-package` 那把锁 + 触发口。**触发面变过三轮**：定时那一跑 2026-11-05 起
从这台自托管节点的 `crontab` 迁到 GA 的 `.github/workflows/package-desktop.yml`（见
`.cnb.yml` 头注「四条流水线」），CNB 侧此后**不再挂** `crontab` 事件（`tests/no-platform-ci-config.test.ts`
反向钉住）；2026-11-07 起再补 `api_trigger_package`（ISSUE #3297，理由见下面 NSIS 读数段）；
2026-11-18 起再补 GA 侧 `push`（master + 壳相关 paths，ISSUE #4326，见下面那条）。
所以今天 CNB 侧是两个触发口：`web_trigger_package`（手点按钮，`.cnb/web_trigger.yml`）

- `api_trigger_package`（CLI / NPC），**同一份** `*package_gates`、**同一把** `*lock_package`、
  同一个立案锚点 `*package_fail_stage`。判据（`tests/no-platform-ci-config.test.ts`）：桌包那几格
  不许出现在 `COMFYAPP_CI_DAILY_GATES` 里、两个触发口必须引用同一个 `*package_gates`。

> ⚠️ **#3504（2026-11-10）起上面一段的 CNB 形态是历史**：`*package_gates` 锚点清单退役，
> 两个触发口的正文收敛为一格 `GA 派发·桌面成品包`（`scripts/ci/ci-ga-dispatch.mjs`），
> 实际构建全部由 GA `package-desktop.yml`（windows runner）执行：桌包工具预置 →
> `pnpm tauri build` → 上传安装版 / 免安装版 artifact → 发布滚动 Release（nightly，
> 每晚北京时间 03:37 也有一次定时档）。**取包地在 GitHub 的 Release / run artifacts**，
> 不再是本机常驻根 `ci-artifacts/<包名>`（留 2 份 + `latest.txt` 那一套随执行者退役）。
> 档位 ⇄ workflow 文件的配对登记在 `scripts/ci/ci-ga-trigger-map.mjs`。

> ⚠️ **#3607（2026-11-12）起取包地补一处 CNB 站内落点**：上面那句「取包地在 GitHub」
> 是 #3504 当时的形状 —— GitHub 对这条链只是**镜像仓**，而诉求在 CNB 侧提、包也该在
> CNB 侧拿（本地双击 `tools/build/build-all.ps1` 得 release 壳，希望「这步的产物能
> 在 CNB 侧执行和获取」）。`package-desktop.yml` 收尾多一格
> `scripts/ci/ci-ga-desktop-relay.mjs`：把**同一份**安装版（nsis / msi）、免安装版
> （portable zip）与**纯壳单文件** `ComfyAPP-shell.exe` 回传到 CNB 的滚动 `nightly`
> Release（Release 附件有稳定下载 URL、按名字取、每天都指向最新一份）。GA 的
> artifact + nightly Release 照旧保留，两者各答「这一跑产了什么」与「镜像侧留档」；
> **推荐取包地是 CNB 站内**。
>
> **「只有完全成品的包吗」不是**：诉求原意含 `build-tauri-release.ps1` 那个**只编壳、
> 不打包**的形态（本地 dev server 照用，免去本地编壳这一步）。`pnpm tauri build` 在打
> nsis/msi 之前先编出的 `src-tauri/target/release/{{shell.app.exe}}` 就是它：启动页已
> 编译期内嵌、不依赖外挂 `static/**`（那层是打包器后才挂的资源目录）。脚本从盘上真读
> 这一个文件、以固定名 `ComfyAPP-shell.exe` 并列回传；下载后放进项目检出根的
> `src-tauri/target/release/{{shell.app.exe}}`（与本地 `build-tauri-release.ps1` 同一
> 落点），壳推得出项目根 ⇒ `ensure_launch_mode` 判 prebuilt ⇒ 自编排起
> `scripts/dev-launcher.mjs`（§1.5），页面由本地 dev server 提供 —— 不用装完整桌包、
> 不用本地重编壳。`tools/start/start-tauri.ps1` / 根目录快捷方式都不用改。
> 落点选 Release 不选制品库 / Issue 附件的理由、上传三步（取地址 → PUT → 确认）与
> 专用 `CNB_RELEASE_TOKEN`（`repo-release:rw`）的口径见该脚本文件头；
> 回传步带 `continue-on-error`，失败只多一行读数、不反过来把构建判红（同 #3437 口径）。
> 判据（`tests/no-platform-ci-config.test.ts` 桌包段）：四个落点 step 都要在、
> 回传步点既有脚本、带 `continue-on-error`、接专用令牌、传 `DESKTOP_SHELL_EXE`。
>
> **二进制 PUT 的墙钟与重试（#3621）**：回传的 `PUT` 送的是几十 MB 二进制、跨网，
> 单次给分钟级墙钟，不用 `cnbRequest` 那档 JSON 请求口径；超时 / 网络类失败按
> `isRetryableFetchFailure` 重试（含 `AbortSignal.timeout` 那句 `TimeoutError`），
> HTTP 应答一次交账不重试。现场是一次 60s `TimeoutError` 就整格 `exit 1`，并在
> `asset-upload-url` 与 `asset-upload-confirmation` 之间留下未确认的**空资产**（页面上
> 表现为「附件 (N)」几个一样的空占位）；放宽墙钟 + 重试之后不再因一次抖动新增空槽，
> 已残留的空槽由人在页面手动删一次（本地流水线 token 无 `repo-release:rw`，不为
> 删槽另开需要写权限的通道）。
>
> ⚠️ **#3611 收尾（首次真跑）**：`POST /{repo}/-/releases` 的 `target_commitish` 是
> 服务端**硬必填**（Swagger 的 `PostReleaseForm` 有这个 property 却没标进 `required`，
> CLI 描述明写「标签不存在时基于它自动建 tag」）。`nightly` 这个 tag 本不存在，
> 漏带就是 400 `target_commitish is required` —— 而只读探测里 CNB 站内 Release
> `total 0`、每跑必走创建这一支，所以那一格是**必挂不是偶发**。现由脚本带
> `target_commitish`（缺省默认分支，可用 `CNB_RELEASE_TARGET` 覆盖；不用 `GITHUB_SHA`，
> 那是镜像仓 commit），判据补「缺字段即 400」的反面与「首次创建走完整条上传链」两端。
> 400 不是 403 ⇒ 令牌权限没问题，别去动 `CNB_RELEASE_TOKEN`。

> ⚠️ **#4326（2026-11-18）起触发面再补一口：GA 侧 `push`（master + paths）**：壳相关内容
> （`src-tauri/**`、`public/{{shell.splash}}`、`scripts/build-desktop.mjs` 等装配链脚本）合入
> master 即自动构建一次，不等每晚 03:37 的定时档。镜像格把 CNB master 的 squash 合并以
> `--force` 推到镜像仓默认分支（force push 必触发 push 事件，§7.7.1 已坐实），push 事件的
> paths 按 before/after compare 取这一次合并的改动面；compare 解析不了 before（force-push
> 边缘形态）时 GitHub 按「全部变更」处理 ⇒ 宁可多建不漏建，与「master 上永远有最新壳」
> 同向。paths 刻意**不收 `src/**`**：嵌入包里的前端由定时档兜底刷新，别让每次前端合并都付
> 一次 Windows 全量构建。定时档保留不动；push 触发与定时 / 手点口共用 `package` 并发锁
> （cancel-in-progress），更新的一跑掐掉在跑的旧跑。触发面由 `tests/ci-ga-trigger-map.test.ts`
> 钉住。

**发布档的触发与「三平台」现状（#2641，2026-10-31）**：设计里曾写「`tag: v*` 触发发布档、
三平台（ubuntu / windows / macOS）打包，20–40min」—— 那是**前瞻**，不是今天的形状，也**不**
在仓内任何配置里落地（仓库里没有 `tag` 事件键，只有 `pull_request` / `push` / `crontab` /
`web_trigger_package`，见 §7.7 那张表与 `.cnb.yml` 头注）。今天的发布档只有两条触发口
（`crontab: 0 2 * * *` 定时 + `web_trigger_package` 手点按钮，见上），且**只打 Windows 桌包**：
`.cnb.yml` 的 runner 是单台 16 核自托管 Windows 节点（§13.5.3 那张对照表），macOS / Linux
没有构建节点，也没有签名凭据（P0-6：`bundle` 的 `windows` / `macOS` 两个键压根不存在，等证书）。
`scripts/build/publish-desktop-bundle.mjs` 的判据口径（「发布失败 ≠ 今天没有新包」、逐平台清掉旧库重发）
已经只认 Windows 这一条路径。

**为什么不动（维持现状）**：① `tag` 触发在 CNB 平台侧这台节点上**从未配置过**，接上要等平台侧
确认事件支持与业主接受「打完即发」；② 三平台意味着第二台构建节点 + macOS 签名链 + 跨平台分发
需求——都是**等外部输入**的条目（第二个节点 / 证书 / 真实用户需求），不是今天能自洽做的工程；
③ 手点按钮反而是当下最诚实的形态：发布是低频、需要人拍板的事，没有「忘了发」的代价（定时那一跑
每天兜底）。不删设计里的「三平台」表述，而是把它明确标成**未立项的前瞻**，避免它变成一句没有到期
日的空承诺。

**复评触发**：出现第二台构建节点（非 Windows）/ 真实 macOS 桌包分发需求 / CNB 平台侧确认支持
`tag` 事件—— 三条任一出现，把这一节从「前瞻」改写成「现状」并同批改 `.cnb.yml` 的 runner 与
触发事件。

**为什么与 00:00 那一跑错开两小时**：这一档会把这台机压到满载（cargo 一段 + WiX `light`
一段），而每日清单的最后那一格 `每日单元测试` 正是「唯一会因这台机器的负载而红的格子」。
叠上去得到的不是两条结论，是一份不可信的读数 —— **并发在场时墙钟不可读**（§13.6.4.1），
这条口径在这里同样成立，别拿这一档的耗时去校准别的档。

**这一档不重抄任何判据**：清单是「装依赖 → 壳工具链自证 → 工具预置 → `pnpm tauri build` → 发布」，而
`tauri build` 的 `beforeBuildCommand` 就是 `scripts/build-desktop.mjs`，它内部那条
`pnpm build` 链带着硬规则 17/18 的产物级两道防线（`check-standalone-contents.cjs` 数两层
产物 / `check-bundle-budget.cjs` 体积棘轮）。**发布只能排在它绿之后** —— 也不许带
`--no-bundle`（带上就回到「只有 `{{shell.app.exe}}`、没有安装包」的原点）。

**实测读数（基线 `47c8d99a`，2026-10-27 本机，同一次运行内分段计时；不是预估）**：

> ⚠️ **这张表的数不带到今天，也不在 `workerThreads` 名下。** ISSUE #2542 当时评估过
> `experimental.turbopackPluginRuntimeStrategy = "workerThreads"`（历史碎片记的读数是
> `next build` 冷 88s→43s / 暖 83s→36s），但**配置里从未落地这个键**：Next 16.5 在
> Node ≥24.13.1 会按 nodejs/node#65100 的 worker teardown bug 自动降级回
> `childProcesses`（`next/dist/server/config.js` 的 `affectedNodeRange` 分支），本仓
> engines 下限 26.12.1 ⇒ 那组读数今天不可复现，也不能拿它解释本表的偏差。
> 要今天的数就照本节末那两条命令再跑一次，**别引用本表或那组历史读数**（AGENTS「文档里的秒数都要带出处问一句」）。

> **16.5.0 的本机基线**（2026-12-07，ISSUE #6252）：暖态 `Compiled` **106–111s**（16.4.6 为
> 138s）、`.next/cache` **441–446 MB**（16.4.6 为 497–502 MB）、冷态编译**没有结论**（同版本两次
> 210s / 144s 自差 66s）、总墙钟被 `output: "standalone"` 的约 9.5 GB 产物复制主导
> （237–365s，不能做版本对比）。**要今天的数就按本节末那两条命令再跑一次**（读数不跨版本引用）。

| 段            | 入口                                            | 读数                                                                                                                  |
| ------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 产物装配      | `build-desktop.mjs` 的 `1/4`→`4/4`              | **225.9s**（其中 `1/4` 那条 `pnpm build` 链 152.9s、`2/4` 组装 `static` 72.8s、`3/4` 复制 100.4 MB sidecar 0.2s）     |
| Rust 编译     | cargo 自报                                      | 暖 **3m12s**（194.7s）／**冷 5m01s**（`cargo clean` 之后整棵依赖树；`src-tauri/target` 不在任何缓存槽里，冷态是常态） |
| 打包段（msi） | WiX candle + `light`                            | **151.4s** ⇒ `ComfyAPP_0.1.0_x64_en-US.msi` **84.86 MiB**                                                             |
| 总墙钟        | `pnpm tauri build`（那一跑只出 msi）            | **579.2s**                                                                                                            |
| 发布段        | `node scripts/build/publish-desktop-bundle.mjs` | **1.5s**（拷 84.9 MiB + 写 manifest + 指针 + 轮转）                                                                   |

⚠️ **打包段（nsis）红的不是这条链，而是「工具要在构建期现下 GitHub release」**。那一格要
两件资产（`nsis-3.13.zip` 实测 **2,363,925 B**、`nsis_tauri_utils.dll` **34,304 B**），
而 bundler 的下载预算在 **22–23s 量级**：本机两跑分别停在 21.8s 与 22.5s
（`failed to bundle project: timeout: global`），同一次里 zip 直连下载实测 **48.4s**
（同一 URL 的 HEAD 只要 2.0s ⇒ 不是 DNS/连接问题，是正文吞吐）。**还有一条更坏的**：
tauri 判定工具缓存目录不完整时会**先删掉** `%LOCALAPPDATA%\tauri\NSIS` 再下 —— 一次网络抖动
把这台机的工具缓存一并清走（`WixTools314` 那一侧不受影响，msi 那格是热的）。

**把工具预置进缓存之后，nsis 那格第一次有了读数**（基线 `1ed9074d`；同一台机、`pnpm exec tauri bundle` ——
只重打包不重装配，跑前先 `check-standalone-contents.cjs` 确认两层干净，见 §7.6 那条警告）：

| 段                      | 读数                                                                      |
| ----------------------- | ------------------------------------------------------------------------- |
| 打包段（nsis）          | **250.5s** ⇒ `ComfyAPP_0.1.0_x64-setup.exe` **62.31 MiB**                 |
| 打包段（msi，同一跑内） | **308.0s** ⇒ `…en-US.msi` **84.86 MiB**                                   |
| 该跑总墙钟              | **577.8s**，退 0，**日志里没有 `Downloading` / `Recreating it` 任何一行** |

预置的布局就是 tauri 自己那一套：zip 解包后**去掉一层顶层目录** `nsis-3.13/`，内容落到
`%LOCALAPPDATA%\tauri\NSIS\`；dll 落 `NSIS\Plugins\x86-unicode\additional\nsis_tauri_utils.dll`。
少任何一件都会触发那句「先删整个目录再下」——CLI 二进制里那串必查清单能看到
`Stubs/lzma_solid-x86-unicode`、`Include/MUI2.nsh`、`Include/FileFunc.nsh` 与上面那个 dll 路径
挨在一起（本机种完之后逐件 `stat` 过，六件都在位）。

**为什么「种目录」救不了节点**（这条是 #2525 的核心事实）：`orange-runner` 是 Windows 服务、
**StartName = LocalSystem**，所以作业眼里的 `%LOCALAPPDATA%` 是
`C:\Windows\System32\config\systemprofile\AppData\Local` —— 普通会话**进不去**
（`ls` / `touch` 探针都 `Permission denied`）；而 bundler 走 `SHGetKnownFolderPath`
（不读 `LOCALAPPDATA` 环境变量），所以在 stage 里改那个变量也不会把缓存根挪走。

**镜像那一档值得配、但不许当结案**：官方键是 `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` /
`TAURI_BUNDLER_TOOLS_GITHUB_MIRROR_TEMPLATE`（与 `PLAYWRIGHT_DOWNLOAD_HOST` 同形状）。
本机实测 `gh-proxy.com` 前缀镜像：dll **0.96s**、zip **29.5s**，且两份的 sha256 与直连**逐字同值**
（`ba63dffc…` / `5ba143b5…`；bundler 自己也会再验一次哈希）。但 29.5s **仍然在它那个 22–23s 预算之上**
⇒ 镜像把「偶然红」的概率压低，**没有变成绿**。红了先分岔：日志里有 `timeout: global` = 这台机
今天取不到工具（走 #2525）；没有 = 这条链坏了。

**落地的形状是「仓库侧一个有名字的工具镜像入口」**（`scripts/build/tauri-tools-cache.mjs`，ISSUE #2525）：
工具树按内容镜像在常驻根的**第四个目录**（`resolveToolRoot` ⇒ `<卷>\ci-tools\<包名>`，
同样由 `pnpm store path` 推卷、**不写盘符**；与两份槽根分开是必须的 —— 那里的淘汰器按 TTL
删键位，而这一份删了**今天就没包**，它不是缓存）。两条动作、都不删任何东西：

| 动作                                       | 做什么                                                                                                                                      | 三态                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `--seed`（本机，成功打过包之后跑一次）     | 把 bundler 自己下好的那棵树连**逐件 sha256 清单**种进 `<工具根>/nsis/<版本>`；先写 staging 再整目录改名过去，所以那里「要么没有、要么齐全」 | 0 种成 ／ 1 dll 的哈希与被钉的那件对不上（版本升了，或内容被换过）／ 2 种源不齐 —— **空手种一份残缺树比不种更坏** |
| 缺省（作业起手那一格 `打包·桌包工具预置`） | 必需件已在场 ⇒ **一个字都不动**；不在场 ⇒ 按清单拷过去并**逐件复算哈希**                                                                    | 0 在场或补齐 ／ 1 拷过去复算不过（镜像坏了，不许留半棵树继续打包）／ 2 两边都没有 ⇒「没有结论」并念出出口         |

版本升上去时红的是**该升镜像**那句话（`ensure` 判「常驻根里没有这一份」⇒ 退 2），
而不是「今天取不到工具」—— 这就是把 `NSIS_PLAN` 里那两个哈希钉死的用处；
同批改 `NSIS_PLAN` 是唯一出路，别在作业里顺手装一个旧版本上去。

**这一格自己的实测读数**（基线 `f772059b`，2026-10-27 本机：删空缓存 → 跑 `ensure` → 只出 nsis 打一次包）：

```
[工具缓存] 缺 6 件：NSIS.exe, makensis.exe, Include/MUI2.nsh, Include/FileFunc.nsh,
                     Stubs/lzma_solid-x86-unicode, Plugins/x86-unicode/additional/nsis_tauri_utils.dll
[工具缓存] 用镜像补：G:\ci-tools\comfy-app-t3\nsis\3.13·442 件·6.8 MiB
[工具缓存] ✓ 已补齐，必需件在场。                    ⇒ 退 0，实测 2.5s（含 442 件逐件复算哈希）
6.0s   Running makensis → nsis\ComfyAPP_0.1.0_x64-setup.exe
137.8s Finished 1 bundle … (62.32 MiB)               ⇒ 打包段 131.8s，退 0
```

日志里**没有** `Downloading`、没有 `Recreating it`、也没有 `timeout: global` —— 这三行缺不缺
就是「工具在场与否」的凭证。用例 `tests/tauri-tools-cache.test.ts` 钉的是它的**形状**
（补齐 / 不动 / 退 2 的出口话术 / 镜像被改过必须红），平台侧那一格的**顺序**由
`tests/no-platform-ci-config.test.ts` 钉：预置必须在 `pnpm tauri build` 之前 ——
排在它后面等于没有，那一刻 bundler 已经自己去撞那条下载预算了。

**发布那一格的形状**（`scripts/build/publish-desktop-bundle.mjs`，**本地发布那一格的唯一入口** ——
平台侧自 #3504 起是 GA 的 artifact + 滚动 Release，与它不同形）：

- **落点由调用方给，缺省才推导**：`--root <dir>` 优先（相对路径按 `cwd` 解析；本地那条链
  传 `dist/desktop`，见下方 #3546 那段）；没给时走 `ci-cache-slot.mjs` 的
  `resolveArtifactRoot` —— 问 `pnpm store path` 拿它所在的卷，拼 `<卷>\ci-artifacts\<包名>`
  （本机实测落点 `G:\ci-artifacts\comfy-app-t3`）。**配置与脚本里都不写盘符**。它是两份缓存槽的
  **第三个兄弟目录**，不许放进 `ci-build-cache/`：那两套的淘汰器把槽根下的**每个目录都当成一个键**，
  成品混进去就是「一个 TTL 到期的键位删掉人要取的安装包」。
- **一份一个目录 + `manifest.json`**（sha / 构建号 / 事件键 / 时刻 / 体积 / 文件清单），
  目录名 = 标签；**`latest.txt` 只是指针文件**，不原地覆盖同名目录 —— 覆盖之后「这一份是
  什么时候的东西」就只能靠 mtime 猜，那是 §4.3「运行图落后于源码」那一族的第二个源。
  同标签再来一次判**失败**（退 1），因为那意味着有人拿第二次构建去冒充第一次。
- **轮转留 2 份**，排序键是 manifest 的 `builtAt`；读不到时按目录 mtime 退档**并念出来**
  （没有 manifest 的目录是缺陷，但把轮转停在那里等于让盘无限长）。
- **退出码三态**：0 发布完成 / 1 没有成品（构建那格没打出来）或写盘被拒 / 2 **没有结论**
  （问不出发布根、或目标卷不够）。「今天没有新包」与「没能把包放出去」在日志里逐字不同，
  后两档一律不许退 0 —— 静默降级成「今天没包」正是本单点名不许的形态。

**本地那条链同批改**（`tools\build\build-all.ps1` → `tools/scripts/build-all.ps1`）：它过去
只跑 `build-tauri-release.ps1`（`cargo build` + 占位 `static`），**产不出安装包**，而 §7.0
那张表一直写着它产得出 —— 这一节把正文改成与代码一致：`[1/4]` 壳未在运行 → `[2/4]`
`pnpm tauri build` → `[3/4]` 仓库根快捷方式 → `[4/4]` 发布
（`publish-desktop-bundle.mjs --root dist\desktop`）。`build-standalone.ps1`
的 `--no-bundle` 形态不变（那是「只要能跑的壳」那条路）。

**本地落点改到项目内（ISSUE #3546）**：本地那条链调发布入口时带
`--root "$PROJECT_ROOT\dist\desktop"` —— 本机自己打的包不再写进 `<卷>\ci-artifacts\<包名>`，
诉求是「本地的包直落自己项目目录」。`--root` 优先于 `COMFY_CI_ARTIFACT_ROOT` 与
`pnpm store path` 推导，所以不传它时（平台侧形态）行为一个字没变。`dist/` 已在 `.gitignore`
的 `/dist/` 与 `scripts/docs/qoder-ignore.mjs` 的忽略名单里，不新增忽略项；一份一个目录、
`manifest.json`、`latest.txt` 指针、轮转留 2 份、三态退出码全部不变 —— 变的只是根。

**NSIS 工具现场读数（ISSUE #3297；只加读数、不改判据、恒退 0）**：桌包档曾每一次都死在
最后一格 `Running makensis … / Unable to start child process, error 0x2`，而前一格
`打包·桌包工具预置` 逐字报「必需件齐全」——两格对**同一棵树**给出互相矛盾的结论：
预置判的是 `resolveTauriCacheRoot()` 读 `%LOCALAPPDATA%` 拼出来的 `tauri\NSIS`，
而 bundler 走 `SHGetKnownFolderPath`（就是上面那句「不读 `LOCALAPPDATA` 环境变量」），
普通会话里两者同值，`orange-runner`（LocalSystem）这一族未必。仓里读不出答案，必须在
那一格现场量，所以清单在「工具预置」与 `pnpm tauri build` 之间多一格
`打包·NSIS 工具现场读数`（`scripts/ci/ci-nsis-tool-probe.mjs`）：

- 一次打出三样：`ensure` 侧的 `%LOCALAPPDATA%` 原值与落点、bundler 侧的 known folder
  （`[Environment]::GetFolderPath('LocalApplicationData')` —— `SHGetKnownFolderPath` 的
  .NET 面）与落点、两处 `makensis.exe` 各自的 `Test-Path` / `Length` / **真跑一次**
  `/VERSION` 的退出码与输出 / 整树文件数 / 进程账号 / 两处是否同值。
- 为什么不能只 `Test-Path`：`0x2` 在「被起 exe 的依赖 DLL 解析不到」时同样回这个码，
  与「exe 本身不在」逐字同形；而 `NSIS_PLAN.required` 六件只是「bundler 会不会去重下」
  的判据、不是「完整」的判据，所以整树文件数**独立数**，不复用 `missingRequired()` 的结论。
- 这一格**恒退 0**（与 `镜像身份` / `工作区复用读数` 同族）：两处不同值、`/VERSION`
  跑不起来，都是**候选根因的读数**而非判红，处置由人照读数定。上面那句「不读环境变量」
  的处置、以及 `resolveTauriCacheRoot` 的口径，**要等这一格给出读数之后**再分叉改，
  不在这一轮猜修法。顺序由 `tests/no-platform-ci-config.test.ts` 钉住（夹在两格之间）。

**这格读数曾经没有执行者（ISSUE #3297 的第二次现场）**：PR #3302 把读数格合进 master
之后，CNB 桌包档的定时已经迁走、而 `web_trigger_package` 手点口从没被点过
（`cnb build get-build-logs --event web_trigger_package` 读数 `total=0`）—— 四次
`makensis 0x2` 全发生在 #3302 合入**之前**，合入之后这一档再没跑过，读数一次都没落地。
「判据在场、执行者不在场」正是 #2114 那一族，所以本轮补 `api_trigger_package`：
与 `api_trigger_daily` 同构（服务端只认 `api_trigger` 前缀，实测 400），让读数与后续修法
能被 CLI / NPC 触发复验。现场逐格复核（最近一跑 `cnb-llp-1k6jutvp5`）：`stage-2` 报
`bundler 落点：…\systemprofile\AppData\Local\tauri\NSIS` + `必需件齐全 → 不动`，
`stage-3` 全程无 `Downloading` / `Recreating it` 而直接 `Running makensis → 0x2` ⇒
工具缓存确实在场，缝在「bundler 到底去哪找、能不能真起 makensis.exe」，照读数分叉。

**自查入口**（不点按钮、不等定时）：

```bash
pnpm tauri build                                  # 整条链（本机实测见上面那张表）
node scripts/build/publish-desktop-bundle.mjs --dry-run # 只打印会往哪儿落、会删谁
node scripts/build/publish-desktop-bundle.mjs           # 真发布；发布根会打在第一行
node scripts/build/publish-desktop-bundle.mjs --root dist/desktop  # 落到项目内（本地那条链）
node scripts/ci/ci-nsis-tool-probe.mjs               # 只量 NSIS 工具现场（恒退 0，只读）
```

#### 7.7.2 安装版与免安装版分开下载（ISSUE #3345）

**这一节答的是「下载页上怎么分得开」**。§7.7 讲的是安装包怎么打、发到哪儿；而
「需要安装」与「解压即用」是两种分发形态，此前 GA 桌包档把 `bundle/` 整个传进
**一个** artifact（`comfyapp-desktop-bundle`），滚动 `nightly` Release 里也只摆着
`setup.exe` / `.msi` —— 想要免安装版的人得自己在目录里翻，或者根本没有这一份。

**免安装版不是第二种构建**，而是 `pnpm tauri build` 打出的**同一份载荷**换一种
分发形态。组装者是 `scripts/build/package-desktop-portable.mjs`（`pnpm package:portable`，
Windows 双击入口 `tools/build/package-portable.ps1`）：它只读三件现成产物，按 §7.6
实测的**打包器同布局**收进一个目录再打成单个 zip ——

```
ComfyAPP-portable.zip
├─ {{shell.app.exe}}     ← src-tauri/target/release/app[.exe]（defaultShellExe 判名字）
├─ node[.exe]            ← src-tauri/binaries/node-<triple>[.exe]，落包时剥三元组后缀
└─ static/**             ← src-tauri/static（server.js + 运行入口 + 裁剪 node_modules）
```

解压到任意目录、双击 exe 即用：目录里没有 `package.json` 与
`scripts/dev-launcher.mjs`，`ensure_launch_mode` 判 standalone（§1.5），壳经
`node.exe` 起内嵌 server。这正是 §7.6 那条「不装安装包的复演法」用的布局，不是新发明。

**为什么不再算一遍目标三元组**：`build-desktop.mjs` 里的 `targetTriple()` 是私有的，
而那份模块 import 即执行整份构建（没有 main guard），引不进来；在这里重抄一份
平台映射表就是 §12.12 的第二份实现。组装脚本改读 `binaries/` 里**本轮真实产出**
的那个文件（0 个 = 缺件、多个 = 退 2「没有结论」，不许随手挑第一个），与打包器
读的是同一份事实。

**GA 那一侧的形状**（`.github/workflows/package-desktop.yml`）：

| 形态     | artifact（按 run 取，14 天）                                    | 滚动 `nightly` Release 上的资产                        |
| -------- | --------------------------------------------------------------- | ------------------------------------------------------ |
| 安装版   | `comfyapp-desktop-installer`（只收 `nsis/*.exe` + `msi/*.msi`） | `ComfyAPP_<版本>_x64-setup.exe` / `…_en-US.msi`        |
| 免安装版 | `comfyapp-desktop-portable`（只收那一份 zip）                   | `ComfyAPP-portable.zip`（名字带 `portable`，一眼可分） |

两条约束都由 workflow 自己守住：① 免安装 zip **刻意落在 `bundle/` 之外**，否则会被
安装版 artifact 一起收走，两类成品又混回一处；② 两类成品都数过才动 Release，
缺任一类即退 1 —— 少 sidecar / `server.js` 的免安装包在用户机器上是「双击没反应」，
构建侧静默放行等于发一个起不来的包。

**发布那一格不改**：`publish-desktop-bundle.mjs` 仍只收安装包（它的
`INSTALLER_EXTENSIONS` 不认 `.zip`），留 2 份的口径不变 —— 这次诉求是
「GA 侧下载页分开」，发布面没有被要求改；本地落点是项目内 `dist\desktop`（见上面 #3546
那一段）。本地想自查免安装版，先跑 `pnpm tauri build`，再 `pnpm package:portable`
（`--dry-run` 只打印计划）。

#### 7.7.1 无效 workflow 会伪造一条它没声明事件的空 run —— 别拿 `event` 反推触发面（ISSUE #3299）

**这一节答的是「镜像仓 Actions 里那条 `event=push` 的 run 是哪来的」**。`.github/workflows/package-desktop.yml`
的 `on:` 从落地起只有 `schedule` + `workflow_dispatch`，逐笔提交逐字如此、GitHub raw 双取一致；
但它在文件坏掉那段时间里「每收到一次镜像 push 就长一条 `event=push`、`total_count: 0` 个 job、
`conclusion: failure` 的 run」。第一反应会是「文件是不是偷偷声明了 `push`」——**这条读法是错的**：
`event` 字段记的是「平台把哪个事件投递到了这个 workflow」，不是「这个 workflow 声明了哪些事件」。
文件解析不过时，平台照样会为到达的事件建一条 run 来挂注解，于是就出现「声明面里没有的事件、
却有一条该事件的 run」。

**实测读数（镜像仓 `wuxianyuedu/comfy-app`，workflow id `404530522`，公开只读 API）**：

- 坏文件期（顶层 `env:` 里写了 `${{ runner.temp }}`，#3276 那次回归，逐笔 `git show <sha>:.github/workflows/package-desktop.yml`
  都是 `on: schedule + workflow_dispatch` 且顶层 `env:` 含 `runner.temp`）：run #5–#36 全是 `event=push`、
  `GET /runs/{id}/jobs` 恒 `total_count: 0`；#36 的 run 页面 `Invalid workflow file` / `Unrecognized named-value`
  各出现 1 次。同期 `schedule` run #1–#4 各 1 个 job（那是文件还有效的时段）。
- 修好之后（`212e524d` 起把 `COMFY_CI_TOOLS_ROOT` 下沉到 step 级 `env:`，见 #3276）：#37 起全是
  `workflow_dispatch`、各 1 个 job（#40 `success`），**再无一条 push run**。
- 同期 `master-gate.yml`（`on: push`）#36–#47 每笔 push 都起跑 `success`（含 `5fc65679` / `b209aa05` /
  `2686e35b`）——**push 事件照常发生**，只是有效文件不再为它建空 run。

**三个候选的裁决**：候选 A（无效文件为每个到达事件伪造一条没声明事件的空 run）**成立**——它同时解释
「`event=push` 却 0 job」与「修好后同样 push 却零 run」；候选 B（镜像格 `git push --force HEAD:refs/heads/master`
属 `push` 事件定义面，head_sha 与本仓逐字一致，见 §13.5.34）只是**push 事件的来源**；候选 C
（#5 那批文件其实有效）可排除——#5 起文件已带顶层 `runner.temp`，是坏的。

**可复做的判断口径**（下次再看到「workflow 长出它没声明的事件的 run」）：

1. **先看 job 数与注解，再看 `event`**：`GET /repos/<owner>/<repo>/actions/runs/<id>/jobs` 为 `total_count: 0`
   - 页面 `Invalid workflow file` / `Unrecognized named-value` ⇒ 这是**文件坏了**的旁证，不是触发面变了。
2. **触发面只认 `on:` 那一份**（`git show <head_sha>:.github/workflows/<file>.yml` 与 GitHub raw 双取），
   **不许从 `event` 反推**。本次就是先按 `event=push` 反推出「文件声明了 push」，与 raw 内容矛盾，
   才回头去查注解，把 #3276 的诊断带偏过一次。
3. **「修好后同一分支再推、却不出 run」不是判据漂移**：正是文件从无效变有效的那一格读数；
   要验「push 到底有没有发生」，去看同一仓库里 `on: push` 的 workflow（本例 `master-gate.yml`）有没有
   对应 run，别拿这条坏 workflow 的 run 列表当事件流水。

> 这条不进门禁：`event` 是平台侧事实、判据自身不做网络请求（§13.5.13 的口径），
> 且它只在「文件坏掉」这一形出现、有确定的注解形状可指到行，写进口径比再写一条扫描器合适
> （硬规则 24 末句：怪癖的归宿是单子/口径，不是第二套判定）。

---

## 8. Windows 入口规范：一律 .ps1，禁用 .bat / .cmd / .vbs

> 2026-09-04 制定（ISSUE #23）。仓库内**不再保留任何 `.bat` / `.cmd` / `.vbs` 入口**，
> 全部改为 `.ps1`；新写入口若出现这些后缀会被 `scripts/gates/check-file-structure.cjs`
> 的 R7 规则在 pre-commit 阶段直接阻断。

### 8.1 为什么禁用

1. **中文必乱码**：`.bat` 由 cmd.exe 解释，走系统 ANSI 代码页（简体中文环境 GBK）。
   中文字面量与子进程（pnpm / cargo / next）输出的 UTF-8 字节在 cmd 窗口与重定向
   日志里双重失真，只有顶层一行 `chcp 65001` 救不回来（子进程输出仍按 GBK 解码）。
2. **入口被迫变成哑壳**：为绕开乱码，历史写法是「`.bat` 里不写中文、不写逻辑，只
   `powershell -File scripts\xxx.ps1`」。结果是本该在入口做的自检与提示全部下沉，
   入口退化成一层没有价值的间接跳转，新增入口还要手抄一遍 `%~dp0\..\..` 路径魔法。
3. **能力天花板低**：进程树回收、退出码透传、双击场景暂停这些需求在 `.bat` 里只能
   靠 `%errorlevel%` + `pause` + `cmdcmdline` 取巧；`.ps1` 有 `Start-Process -Wait
   -PassThru`、`$LASTEXITCODE`、`Get-CimInstance` 等一等公民手段。
4. **双语言维护成本**：`.bat` 与 `.ps1` 是两套语法，改一处常忘另一处；`.vbs`
   （原 `start-tauri.vbs`）更是第三种语言，只为实现「隐藏窗口启动」。

### 8.2 现在的分层

| 层             | 位置                                                                    | 职责                                                                                        |
| -------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 入口（双击用） | `tools/<分类>/*.ps1`（启动类 `tools/start/`、构建类 `tools/build/` 等） | 定位项目根、打印中文提示、调用逻辑脚本、透传退出码、双击场景等待按键                        |
| 逻辑           | `scripts/*.ps1`、`tools/scripts/*.ps1`                                  | 环境检查 / 构建 / 编排 / 日志落盘                                                           |
| 公共库         | `scripts/entry-common.ps1`                                              | `Get-ProjectRoot` / `Get-Pwsh` / `Invoke-Entry` / `Complete-Entry` / `Test-IsDoubleClicked` |

> **根目录不再放双击入口**（ISSUE #29，2026-09-04）：6 个启动入口曾平铺在仓库根，与
> `package.json` / `tsconfig.json` 等工程配置混排，既看不出「哪些是入口」，也让根目录
> 随入口增长持续膨胀。现统一归入 `tools/start/`，与 `tools/build/`、`tools/shadcn-registry/`、
> `tools/database-studio/` 同构；根目录只保留工程配置与文档。入口的 discoverability 由 README 的
> 入口清单承担，不靠「铺在根目录第一眼看见」。该约束由 `scripts/gates/check-file-structure.cjs`
> 的 R9 规则在 pre-commit 阶段强制（详见 §12.8）。

入口映射（改逻辑时别改错文件）：

| 入口                                                                  | 逻辑                                                                                    |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `tools/start/start-web.ps1`                                           | `scripts/dev-launcher.ps1`（入口）→ `scripts/dev-launcher.mjs`（编排）                  |
| `tools/start/start-tauri.ps1`                                         | 直接启动 `src-tauri\target\release\{{shell.app.exe}}`（**唯一入口**，编排由壳自己承担） |
| `tools/start/start-tauri-dev.ps1`（隐藏窗口，原 `.vbs`）              | `scripts/dev-launcher.ps1 -Tauri` → `dev-launcher.mjs --mode tauri`                     |
| `tools/start/run-local.ps1`                                           | `scripts/devtools/prepare-local-run.ps1`                                                |
| `tools/start/verify-quality.ps1`                                      | `scripts/gates/quality-gate.ps1`                                                        |
| `tools/start/sync-lint.ps1`                                           | `scripts/devtools/sync-lint.ps1`                                                        |
| `tools/start/register-comfyapp-protocol.ps1`                          | `scripts/devtools/install-comfyapp-helper.ps1`                                          |
| `tools/start/start-desktop.ps1`（原 `run-desktop.bat`，自检逻辑内联） | —                                                                                       |
| `tools/build/*.ps1`                                                   | `tools/scripts/*.ps1`（同名）                                                           |
| `tools/shadcn-registry/start-shadcn-registry.ps1`                     | `tools/scripts/start-shadcn-registry.ps1`                                               |
| `tools/database-studio/start-database-studio.ps1`                     | `tools/database-studio/start-database-studio.logic.ps1`                                 |

### 8.3 一次性前置：让双击真的执行 .ps1

Windows 对 `.ps1` 的默认双击动作是**用记事本打开**（安全默认）。首次使用前需把
文件关联改成「用 PowerShell 运行」，仓库提供一次性脚本（只写 `HKCU`，免管理员）：

```powershell
# 资源管理器里右键本文件 →「使用 PowerShell 运行」，或在终端执行：
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\devtools\enable-ps1-double-click.ps1
```

它写入 `HKCU\Software\Classes\Microsoft.PowerShellScript.1\Shell\open\command`，
撤销：

```bat
reg delete "HKCU\Software\Classes\Microsoft.PowerShellScript.1\Shell\open\command" /f
```

> 关联生效后**任意** `.ps1` 双击都会执行（包括下载来的可疑脚本）；不希望如此就撤销。

### 8.4 编写新入口的三条规则

1. **入口不写业务逻辑**，只做定位 → 调用 → 收尾，逻辑下沉到 `scripts/`；
2. 以 UTF-8 **with BOM** 保存（Windows PowerShell 5.1 读无 BOM 的脚本会把中文按
   GBK 解码——与 `.bat` 乱码同源，别在 `.ps1` 上重蹈覆辙，见 §5）；
3. 收尾统一走 `Complete-Entry`，让「双击时暂停、终端调用时直接退出」的行为一致，
   不再需要旧 `.bat` 的 `no-pause` 参数传递约定；
4. **放 `tools/<分类>/`，不放仓库根**（R9，见 §8.2 与 12 章 §12.8）。新增入口前先
   看 `tools/` 下是否已有同分类目录，没有再新建——分类目录按用途划分（start /
   build / registry / studio），不要按人名或临时用途建目录。
5. **碰 `scripts/entry-common.ps1` 时遵守 StrictMode**（ISSUE #564）。本库顶部是
   `Set-StrictMode -Version Latest`：引用一个**没有声明**的变量（哪怕只是漏进了
   `param()` 之外的某处判断）**不是返回 `$null`，而是当场终止整个入口**。它躲得过
   所有门禁——`.ps1` 的解析期不报错，`pnpm lint` / `tsc` / 结构门禁都读不到——所以
   规则是：**只在 `param()` 里声明、只在函数体里用**，别在公共库留「以后可能会用到」
   的可选开关（历史上正是这么一个没人传的 `$NodeScript`，让全部走 `Invoke-Entry`
   的双击入口同时不可用）。回归测试 `tests/entry-common-strict-mode.test.ts`。

### 8.6 tools/ 目录分类（新增入口放哪）

| 目录                     | 放什么                                                         | 现有入口                                                                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/start/`           | **启动/初始化类**：起 dev server、起桌面壳、环境自检、质量门禁 | `start-web.ps1`、`start-tauri.ps1`（双击即启，直启 `{{shell.app.exe}}`）、`start-tauri-dev.ps1`、`start-desktop.ps1`、`run-local.ps1`、`verify-quality.ps1`、`sync-lint.ps1`、`register-comfyapp-protocol.ps1` |
| `tools/build/`           | **构建打包类**：编译壳、组装 standalone 资源、重建 static      | `build-all.ps1`、`build-standalone.ps1`、`build-tauri-release.ps1`、`rebuild-static.ps1`                                                                                                                       |
| `tools/shadcn-registry/` | 团队 shadcn Registry                                           | `start-shadcn-registry.ps1`                                                                                                                                                                                    |
| `tools/database-studio/` | 数据库工具（Drizzle Studio）                                   | `start-database-studio.ps1`                                                                                                                                                                                    |
| `tools/scripts/`         | 上述入口对应的**逻辑脚本**（与入口同名不同层）                 | `build-*.ps1`、`start-shadcn-registry.ps1`、`Log-Common.ps1`                                                                                                                                                   |

入口与逻辑同名时靠**目录**区分（`tools/build/build-all.ps1` 是入口、
`tools/scripts/build-all.ps1` 是逻辑）；同目录内无法同名时用后缀区分，如
`tools/database-studio/start-database-studio.logic.ps1`。

### 8.5 排障补充：双击 .ps1 只是打开了记事本

| 症状                                         | 根因                                                                             | 对策                                                                                                                                                |
| -------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 双击入口用记事本打开了脚本、没有执行         | 未做文件关联（§8.3 的一次性前置没跑）                                            | 右键 `scripts/devtools/enable-ps1-double-click.ps1` →「使用 PowerShell 运行」                                                                       |
| 双击闪一下就没了，看不到报错                 | 入口已执行并快速退出；`.ps1` 退出后窗口随之关闭                                  | 入口在双击场景（父进程是 explorer）会自动暂停，见 `Complete-Entry`；若仍闪退说明脚本在收尾前抛异常，改用终端执行 `pwsh -File .\入口.ps1` 看完整输出 |
| 终端执行提示「禁止运行脚本」                 | 机器执行策略为 Restricted                                                        | `pwsh -ExecutionPolicy Bypass -File .\入口.ps1`（入口内部已自带该参数，直接双击不受影响）                                                           |
| 报 `无法检索变量 '$xxx'，因为尚未设置该变量` | 入口公共库在 `Set-StrictMode -Version Latest` 下引用了未声明的变量（ISSUE #564） | 把该变量补进 `param()`，或删掉这条没人传的分支——**不要**降级 StrictMode（它挡的是本来会静默取 `$null` 的错）。见 §8.4 第 5 条                       |

## 9. 跨平台模式（Linux / macOS，零 `.ps1` 依赖）

> 2026-09-14 制定（ISSUE #489），2026-09-15 扩到「启动全链路 + 桌面壳」
> （ISSUE #489 后续）。**适用范围**：在 Linux / macOS / CI 上开发前端、
> 业务逻辑，并构建桌面壳的人。
>
> - §9.1 纯 Web 链路（`pnpm dev` / `pnpm build` / `pnpm start`）
> - §9.3 桌面壳的跨平台构建与运行（`pnpm tauri build`）
> - §9.4 仍**未**解决的部分（comfy-cli venv、`.ps1` 启动链、e2e、保活语义）

### 9.1 这条链路怎么跑

```bash
pnpm install
pnpm env:init               # 必须：生成/补齐 .env（随机密钥 + 本地 OAuth 占位值）
pnpm db:push                # Drizzle 同步表结构（经 scripts/db/db-push.mjs，见下方「建库」）
pnpm dev                    # 经 scripts/dev.mjs 解析端口（缺省按检出路径推导）
```

**`next dev` 会改仓库根的 `AGENTS.md`（Next 16 的 `agentRules`，ISSUE #3669）**：
Next 16 默认在开发服务器启动时往 `AGENTS.md` 末尾追加一段 `nextjs-agent-rules`
（给 AI 代理看的 Next 版本提示）。本仓已在 `next.config.js` 设 `agentRules: false`
明确关闭——本仓的 `AGENTS.md` 是入库的协作规范，那段追加只会制造一处与本次工作
无关的稳定脏改动（每次 dev 都重写一遍，删掉它下次还会写回来，`pnpm ship` 的
「工作树干净」检查会被它绊住）。若在旧检出上看到 `M AGENTS.md` 且 diff 是这一段，
还原掉即可；不要当成自己改坏了规范文件。

**`.env` 引导（`pnpm env:init`）为什么不能只写 `cp .env.example .env`**：
`src/env.js` 的 createEnv 配了 `emptyStringAsUndefined: true`，而
`.env.example` 里 `BETTER_AUTH_SECRET` 与两个 `BETTER_AUTH_GITHUB_*` 正是
**空串** —— 空串等价于「没给」，于是照文档 cp 出来的人拿到的是
`Invalid environment variables`，看不出是「值留空」。Windows 侧一直有
`scripts/devtools/prepare-local-run.ps1` 的第 4 步自动补齐（随机密钥 + 占位值），
**Linux / macOS 此前没有任何等价物**。`scripts/devtools/env-init.mjs` 就是那份能力
（与 .ps1 同款口径：`BETTER_AUTH_SECRET` 用 64 位随机 hex、OAuth 两项填
本地占位值，其余行原样保留），幂等、不覆盖已有配置。详见 §9.2 第 6 条。

`dev.mjs` / `start.mjs` 在**起 Next 之前**做同一份预检（`scripts/devtools/env-preflight.mjs`）：
未就绪即打印可行动作并非零退出。这条是必需的——否则 Next 会先打印
`- Local: http://localhost:<port>` 与 `✓ Ready in 77ms`，**之后**才抛
`Failed to load next.config.js`：用户读到的是「起来了但报错」，而真相是端口
无人监听；且旧提示里的小贴士指向 `tools/start/run-local.ps1`（Windows 专属，
与本模式的零 `.ps1` 依赖相悖）。

**「别人加了新的 `.env` 键，我怎么想起来补」——启动器会念**（ISSUE #2205）：
`pnpm env:init` 只补缺、不覆盖（#2186），但此前没有任何时刻提醒人去跑它——
不经过 `pnpm ship` 的人永远看不到那一格。现在启动应用的几条入口都会做一次
非阻断读数（`envInitHint`）：`dev-launcher.mjs` 在环境预检**通过之后**、
工具链门禁之前；`pnpm dev` / `pnpm start` 两条直达入口则在共用预检
`exitIfEnvNotReady` 通过后念同一句（编排器那条路的子进程输出进日志文件，
屏幕上不会重复）。`.env` 若缺 `.env.example` 里未注释的键，就打印一行
`环境配置提醒：.env 缺 N 个 .env.example 里的键：… ⇒ pnpm env:init`（WARN）。
补齐面与这条读数共用 `missingEnvKeys`（`env-preflight.mjs`），所以「念出来的键」
与「真补上去的键」不会分叉。**只念不改**：不写文件、不改退出码；`.env` 缺失时
由上面那条阻断提示给出口、这一格不重复念，`SKIP_ENV_VALIDATION` 下静默。

**建库（`pnpm db:push`）为什么不能直接写 `drizzle-kit push`**：它在需要交互确认
时会在无 TTY 环境（CI、脚本、远程会话、容器）报 `Interactive prompts require a
TTY terminal` 后 **exit 0**，并把 `db.sqlite` 留成 **0 字节**。此时 `/`、
`/api/health` 都 200，只有真实业务路由 500（`no such table`）——**看起来通了**
比直接失败更难查（§9.2 第 3 条禁止的静默失败形态，历史上 `db:push` 就这么潜伏过）。
现在 `pnpm db:push` 走 `scripts/db/db-push.mjs`：

- **写库前先拿一份不写库的语句清单**（ISSUE #5103）：不带 `--force` 跑一次 diff，
  drizzle 在无 TTY 上会把待执行语句列出来后退出、库不动；只要这批不全在
  「建表 / 建索引 / 加列」白名单里，就把清单连同人话解释交回、非零退出。
  `--force` 直接执行时「表还在、结构也收敛」，下面两道复核都看不出数据被清空；
- 以 `--force` 运行（无交互、幂等；已有 schema 时输出 `No changes detected`）；
- **复核库里到底有没有表**——不看 drizzle-kit 的退出码（它在无 TTY 上正是
  「报错但 exit 0」，退出码在这条链路上不是事实来源）；
- **复核表结构**（不只是「有没有表」，2026-09-20 补）：「有表」不等于「表就是
  schema 说的那张」——实测现场：`workflowTemplate` 留着历史版本删过的列，新建
  工作流直接 `NOT NULL constraint failed: workflowTemplate.graph`，而上面两道
  出口都报绿。判据是「**再跑一次 push 必须说 `No changes detected`**」；它补的
  正是同一条坑的第二种形态：无 TTY 时交互提示被静默吞掉 —— 旧形态是「库被清空」
  （表数为 0，旧判据能抓到），新形态是「库原样不动」（旧判据抓不到）；
- 复核失败即**非零退出**并打印可行动提示，绝不把「留了个空库」当成功；
- 成功后把 **schema 指纹**登记进库（`PRAGMA user_version`，见下），供启动链路
  判断「库是不是当前这版 schema 建的」。

> `--force` 的语义是「自动批准会丢数据的语句」（drop column / 重建表等）。
> 首次建表与增量加表都没有丢数据的语句，无风险；但**当 schema 变更需要丢弃
> 既有数据时它会直接执行而不询问**——那时请先备份，或改用 `pnpm db:generate`
>
> - `pnpm db:migrate` 审阅 SQL 后再应用（它是 `scripts/db/db-migrate.mjs`：先判决 `drizzle/` 里有没有迁移，再跑，最后按库里的真事实复核 —— 不看 drizzle-kit 的退出码）。
>
> **状态栏「立即同步」会先尝试保数据**（ISSUE #6156）：它先拿一份不写库的清单，
> 遇到 falsy-0 加列那种「清表 + 带 DEFAULT 的 ADD」时，跳过 `delete from`、
> 直接执行等价 `ALTER TABLE … ADD … DEFAULT 0 NOT NULL`，再按 force 收剩余的
> 安全语句（建索引等）。只有保不了数据的删列 / 重建表才按用户在确认弹窗里
> 确认的丢数据口径走；保数据 ADD 执行失败时停在该档、不退回清表。
> 实测（库副本，38 行 task）：同步后 `sortOrder` 补上、索引重建、38 行原样保留，
> 指纹登记为当前 schema。
>
> **新增 NOT NULL 整数列别指望 `db:push`**（ISSUE #5103）：drizzle-kit 0.31
> 把 falsy 的 `0` 当成「没有默认值」，于是给新列生成的计划是
> `delete from <表>;` + `ALTER TABLE <表> ADD …` —— 清表后才加列。
> `db:push` 的护栏只负责在写库前把清表计划拦下，不会替你决定数据能不能丢。
> 实测 `.default(sql`0`)` 虽能消掉清表语句，却会让 drizzle 的二次收敛判据永远
> 认为表结构有差异（`db-migrate-equivalence` 会红），**不是**可直接照搬的替代写法。
>
> **安全出口按库的账本形态分流**（#5337 修正，原话把出口写成通用路径、实测在
> push 维护的本地库上整条走不通）：
>
> - **账本为空的 push 库**（本地开发检出的常态，`__drizzle_migrations` 不存在）：
>   `db:migrate` 会从 0000 全量重放、撞既有表 —— **走不通**。保数据的收敛路径 =
>   状态栏「立即同步」（同步内核会先跳过清表、只补列，见上一段），或手动补上
>   被拦的那条列（`ALTER TABLE <表> ADD <列> integer DEFAULT 0 NOT NULL`，
>   SQLite 支持带常量默认值的 NOT NULL 列、存量行回填默认值），再重跑
>   `node scripts/db/db-sync.mjs`（剩余计划全是安全语句，自动应用并登记指纹）。
>   实测读数与完整现场见 ISSUE #5337 / #6156。
> - **账本与迁移配套的库**（`db:migrate` 日常维护、账本条数与迁移文件一致）：
>   走 `pnpm db:generate` + `pnpm db:migrate`，先审阅生成的 SQL（正确形态是
>   `ALTER TABLE <表> ADD <列> …`），确认无清表 / 删列语句再应用。
>
> 撞上 stale 提示时「按提示人工跑一次 `db:push`」这个动作**对含 `delete from`
> 的批次不成立**（`--force` 会执行清表；不带 force 则当场拦下）——先按上面
> 两条分流判断；push 库首选状态栏「立即同步」（保数据优先），全流程不需要
> 手工 SQL。`pnpm db:push` 的失败输出也会把可保数据的等价 ADD 列出来。

**两条建库路「结构等价」不等于「物理同序」**（ISSUE #2655，写在 `db:migrate` 旁边是因为
只有读这两条路的人才会撞上它）：`db:migrate` 给一张已存在的表补新列只能走
`ALTER TABLE … ADD COLUMN`，**新列必然追加在表尾**；`db:push` 按 `src/server/db/schema.ts`
的声明序建表，新列落在声明它的那个位置。于是同一份 schema 经两条路建出来，
**列名 / 类型 / NOT NULL / 主键全同，而列的排列不同**。

- SQLite 的列序没有语义，本仓读侧全部按名取列（drizzle 生成的 select 是列名列表；
  没有一个 `SELECT *` 靠位置取值的地方）⇒ 「顺序不同」不是劣化，不必修。
- **不许**为了让两条路同序去改 `drizzle/` 里的迁移（把 `ADD COLUMN` 换成重建表）：
  版本化迁移的含义就是按时间累积 DDL，为了让判据舒服而重写它，动的是出厂件。
- 等价判据 `tests/db-migrate-equivalence.test.ts` 因此比**列集**（`diffColumns` 报
  「migrate 侧缺哪几列 / push 侧缺哪几列」），放弃的那一维由两条用例自证：一条拿构造样本钉
  「少列 / 换类型 / 丢 NOT NULL / 丢 PK 照样报」，一条往两个库各插**同一行**、按各自的物理序
  `SELECT`、再按列名归一后逐字段比。判据注释里写明这不是「把比较面改松让红消失」。
- 这一条原本是 ISSUE #2600 收尾时明确留下的残余（并行会话在评论里写了「需要拍板，
  所以这条我不动测试」），而那张单随后以 `completed` 关闭 —— 按 §13.10.9
  「关的是整张单，未处置的条目要转成新单」，它现在的号是 **#2655**。

**三道防线一起看**（ISSUE #489 实测）：

| 时点 | 探针                                                                              | 空库 / 结构过期时的表现                                                                                                                                                                                                                                   |
| ---- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 建库 | `scripts/db/db-push.mjs` 数用户表 + 复核结构收敛                                  | 非零退出 + 可行动提示                                                                                                                                                                                                                                     |
| 启动 | `scripts/dev.mjs` / `start.mjs` / `dev-launcher.mjs` **后台** spawn `db-sync.mjs` | **不阻塞启动**；**空库与结构过期走同一条自动路径**（见下），进度与结果经 `GET /api/schema` 透出，状态栏显示「同步中 / 已同步请刷新 / 需人工同步」                                                                                                         |
| 运行 | `GET /api/health` 一并探 schema 就绪度                                            | 503 + `db: "empty"`（此前只探 `SELECT 1`，空库照样回 `db: up`，探针因此漏报整档）；探活本身失败 → 503 + `db: "down"`（`pingDatabase` 返回 promise，路由**必须 await**：不 await 就必然回 200 `db: up`，rejection 游离在外，外部探针看到的是「永远健康」） |

**「拉了含 schema 变更的代码之后要不要记得跑 `pnpm db:push`」——不需要了；
全新检出（连库文件都没有）同样不需要**（2026-09-20 起，2026-09-22 补齐空库这档）：
启动脚本在把 Next 拉起来的**同时** spawn `scripts/db/db-sync.mjs`
（`spawnSchemaSync`，**不等它返回**），由它跑一次
`scripts/db/db-schema-state.mjs::ensureSchemaCurrent`。判据是 **schema 指纹**
（`src/server/db/*.ts` 的内容哈希，`db:push` 成功后写进库的 `PRAGMA user_version`；
用内容哈希而不是 mtime，因为拉取会改 mtime 却不一定改内容）：

| 情况                                                 | 行为                                                                                                                                                            |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **库里一张表都没有**（新检出 / 空库 / 0 字节库文件） | **自动建表**：不走指纹闸门（空库给不出可信基线），直接进同一条「dry-run → 白名单 → 自动应用」——首次建表只产生 `CREATE TABLE` / `CREATE INDEX`，全在安全白名单里 |
| 指纹一致                                             | 毫秒级通过，**不起 drizzle**（起一轮约 17 秒，而这一步每次启动都要走）                                                                                          |
| 指纹不一致 + 待执行语句只有「建表 / 建索引 / 加列」  | **自动应用**（约 30 秒：dry-run + 应用）后登记指纹                                                                                                              |
| 指纹不一致 + 含「删列 / 重建表」                     | **不自动执行** —— 那是丢数据的决定，必须由人做：把语句列出来，提示跑 `pnpm db:push`（它带 `--force`）                                                           |

**为什么空库那档必须自动建**（2026-09-22，实测现场）：它过去是 `ensureSchemaCurrent`
的**提前返回分支**（`return { state: "missing" }`），而「跑 `pnpm db:push`」这条提示
的出口写在**页面状态栏**上——页面却要等就绪判定通过才会打开。于是链路自相矛盾：
`/api/health` 恒返回 503（`db: "empty"`）→ 启动器的就绪判据只认 2xx，把 503 归进
「普通未就绪」→ 空等满 `READY_TIMEOUT_MS` 后回收整棵树，用户看到的是「双击后卡三
分钟、应用自己消失」，而那句该做的话始终没机会说出来。现在三道出口都补齐：
`ensureSchemaCurrent` 自动建表（建不起来才如实报 `missing`）、`classifyProbe` 多了
`schema-not-ready` 一档（`db ∈ {empty, unknown}`，连中 8 次即在超时前把话说出来）、
超时出口把「最后一次探测是哪一档」与真正的日志一起给出（见 §5 对应行）。

**为什么不等它**：drizzle 一轮约 17 秒、同步一次 15~30 秒。此前是「先同步、再起
Next」，用户要盯着空窗等半分钟才看到页面；现在等待时间还给用户，**页面自己会说
「数据库同步中…」**——同步期间库结构可能还是旧的、业务请求会 500，页面不说这句，
用户看到的就是一个报错页，无从判断该等还是该去查别的（「静默失败」最贵的形态）。

**状态怎么跨进程传到页面**：写它的是启动脚本 spawn 的子进程，读它的是 Next 进程，
两者唯一的交汇处就是磁盘 —— 子进程把结果写进 `log/schema-sync.json`（`log/`
已在 `.gitignore`），`GET /api/schema` 读出来透出，底部状态栏
（`use-schema-sync-status` + `BrowserStatusBar`）据此说四种话：

| phase               | 状态栏   | 说什么                                                                       |
| ------------------- | -------- | ---------------------------------------------------------------------------- |
| `syncing`           | 灰蓝     | 数据库同步中…（让它等，别去查数据库）                                        |
| `synced`            | 绿色可点 | 数据库已同步 · 点此刷新（一次性事件：只在第一眼提示，且只在 2 分钟内当回事） |
| `missing` / `stale` | 红色     | 数据库表还没建 / 结构过期 · 跑 `pnpm db:push`（给命令，不给安慰）            |
| `ready` / `unknown` | 不占位   | 指纹一致（最常见）或还没探到 —— 状态栏不该常驻一个「一切正常」的格子         |

判据里「哪些语句算安全」建在 `drizzle-kit push` **被 TTY 挡下时的那一次输出**上：
`drizzle.config.ts` 开着 `strict: true`，它会先把待执行语句列出来、再要求确认，
而无 TTY 里确认弹不出来、它原地退出且**库不动** —— 那一次恰好是一份免费的 dry-run。
白名单是**白名单**（只认 `ALTER TABLE … ADD` / `CREATE TABLE` / `CREATE INDEX`）
而不是黑名单：漏认的代价落在「交人工」一侧 —— drizzle 换了输出格式最多让用户多跑
一次命令，不会让我们替他把列删了。

全链路**不调用任何 `.ps1` / `pwsh` / `taskkill`**：

| 环节        | Linux 上的实现                                                                                                                                                                                                                                                                                                                                                                                          | 平台判断位置                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 入口        | `pnpm dev` → `node scripts/dev.mjs`                                                                                                                                                                                                                                                                                                                                                                     | 无分支（Node 脚本本身跨平台）                                                                                                                                             |
| 完整编排    | `node scripts/dev-launcher.mjs`（预检 / 缓存 / 拉起 / 就绪 / 回收 / 进度快照，与 `.ps1` 同契约）                                                                                                                                                                                                                                                                                                        | §3.3；平台机制差异只在这一处                                                                                                                                              |
| 端口        | `.env` → 路径推导（3200~3999）→ 兜底 3100                                                                                                                                                                                                                                                                                                                                                               | `scripts/app-port.mjs`，规范化只对相对路径 resolve（§1.1）                                                                                                                |
| 进程树回收  | `process.kill(-pid)` 杀进程组                                                                                                                                                                                                                                                                                                                                                                           | `src/lib/process/kill-process-tree.ts`（§3.1）                                                                                                                            |
| 进程探测    | POSIX：`ps -eo pid,args` 查命令行；监听端口用 `/proc/net/tcp{,6}`（LISTEN 的 socket inode）∩ `/proc/<pid>/fd` 的 `socket:[…]`（**POSIX 侧不依赖 `lsof` / `ss` / `netstat`** —— 很多发行版默认不装，缺它时探测会静默返回 null，正是 §9.2 第 3 条禁止的形态）。Windows：`Get-CimInstance Win32_Process -Filter`（进程名过滤下推到 WMI，不做全表枚举）查命令行；监听端口用系统自带的 `netstat -ano -p TCP` | `src/lib/comfyui/proc-detect.ts`。Windows 侧的两条都用系统自带能力且**不额外起 PowerShell 查端口**，与启动器侧 `scripts/launcher-core/procs.mjs` 的 `netstat -ano` 同口径 |
| 解释器发现  | `.venv/bin/python3` / `.venv/bin/python` + `lib/python3.x/site-packages`                                                                                                                                                                                                                                                                                                                                | `src/lib/comfyui/launch-path.ts`                                                                                                                                          |
| 打开浏览器  | `xdg-open`                                                                                                                                                                                                                                                                                                                                                                                              | `src/lib/shell/open-in-browser.ts`                                                                                                                                        |
| Ollama 关闭 | `pkill -TERM -x ollama`                                                                                                                                                                                                                                                                                                                                                                                 | `src/app/api/llm/ollama-stop/route.ts`                                                                                                                                    |

### 9.2 平台判断的统一约定

新增任何「只在一个平台成立」的依赖时，按下面三条落位，不要散在各处：

1. **判据收在一处**：进程树机制 → `src/lib/process/kill-process-tree.ts`；
   解释器可执行名与目录布局 → `src/lib/comfyui/launch-path.ts` 的
   `INTERPRETER_NAMES` / `venvDirs`。调用方表达意图（「回收这棵树」、
   「找解释器」），不自己摸 `process.platform`。
2. **不引入发行版可选的二进制**：`lsof` / `pstree` / `pwsh` 都可能不在。
   优先用 Node 内建（`process.kill`、`fs`、`os.homedir()`）。
3. **失败路径要有出口**：平台不支持某项能力时，给可行动的提示
   （如「请在 ComfyUI 自己的终端里关闭」），不要静默返回 null —— 静默失败
   比抛错更难排查（§5 多条事故同源）。
4. **不依赖 TTY**：任何会被 CI / 脚本 / 容器调用的命令，都要在
   `stdin`/`stdout` 不是终端时也能给出确定结果。`drizzle-kit push` 无 TTY 时
   「报错 + exit 0 + 留空库」正是这条的反例（见 §9.1 建库）；判据落在
   `scripts/db/db-push.mjs`。新增这类封装时，**结果复核不要看退出码**——
   以「目标状态是否真的达成」为准。
5. **默认端口只定义一次，两侧共用同一常量**（ISSUE #534 P1）：ComfyUI 的默认
   端口（`COMFYUI_DEFAULT_PORT`，`src/lib/app-settings/index.ts`）同时被**连接侧**
   （`client.ts` 的 `resolveComfyBase()`）与**拉起侧**（`lifecycle.ts` →
   `buildSpawnArgs` 的 `defaultPort`）读取，视图文案也要显示它。此前连接侧硬编码
   8188、`lib/core/config.ts` 的 schema 默认值又写了一遍裸地址，几处从未对过——
   单看每一处都「没毛病」，这正是它能潜伏的原因，而分叉的表现是**静默连到另一个
   实例**（用户读到的是上传失败 / 端口漂移）。门禁
   `scripts/gates/check-comfyui-port-contract.cjs`（挂在 `.githooks/pre-commit`）把这条变成可失败
   的断言：常量单点、两侧共用、`buildSpawnArgs` 的 `>0` 口径、源码无裸端口字面量。
   回归测试见 `tests/comfyui-port-contract.test.ts`（契约）与
   `tests/check-comfyui-port-contract.test.ts`（门禁自身）。
6. **`.env` 的生成与预检走跨平台入口，不依赖 `.ps1`**（ISSUE #489）：
   生成/补齐用 `scripts/devtools/env-init.mjs`（`pnpm env:init`，与 Windows 的
   `prepare-local-run.ps1` 第 4 步同口径），预检用 `scripts/devtools/env-preflight.mjs`
   （`dev.mjs` / `start.mjs` 共用）。三条判据缺一不可：
   - **空串等于没给**：`src/env.js` 配了 `emptyStringAsUndefined: true`，
     所以 `.env.example` 的 `KEY=""` 不能算「已配置」——判据必须查「非空」，
     只看「文件在不在」会让 `cp .env.example .env` 被误判为就绪；
   - **预检必须在起 Next 之前**：否则 Next 先打印 `✓ Ready` 再抛错，用户读到的是
     「起来了但报错」，而端口其实无人监听（同族形态见 §5「先 ✓ Ready 再崩」）；
   - **提示里不得出现 Windows 专属入口**：旧实现在缺文件时提示「双击
     `tools/start/run-local.ps1`」，与本模式的零 `.ps1` 依赖直接矛盾。
     回归测试见 `tests/linux-env-bootstrap.test.ts`（含真跑 `env-init.mjs` 与
     `dev.mjs`，反向验证：还原旧入口/去掉预检，对应用例必失败）；
   - **「怎么想起来跑」也有执行者**（ISSUE #2205）：启动应用的那几条入口在预检
     通过后做一次非阻断读数（`envInitHint`；`dev.mjs` / `start.mjs` 挂在共用的
     `exitIfEnvNotReady` 上），缺 `.env.example` 里未注释的键就打一行
     `pnpm env:init` 的提醒——只读、不写文件、不改退码，且与补齐面共用
     `missingEnvKeys`（判据只有一份）。
   - **`src/env.js` 里那段探测「项目根在不在 `.env`」的形态只有 `import.meta.url` 是活的**
     （ISSUE #2599，本仓唯一一条被打包器看到的这类语句）：`import.meta.dirname` /
     `import.meta.filename` 是 **Node 的 ESM 运行时**属性，而本文件会被 Turbopack 重写 ——
     产物里 `import.meta` 只被合成一个取值器（实测读数
     `var __TURBOPACK__import$2e$meta__ = { get url () { return __turbopack_context__.F("src/env.js") } }`，
     读物是 `.next/dev/server/chunks/src_env*.js`），`dirname` 那一位是 `undefined`，
     `join(undefined, …)` 当场 `ERR_INVALID_ARG_TYPE`，而炸的时机是 `next build` 的
     **collect page data** ⇒ 表现是「`pnpm build` 整档红」而不是「`.env` 没找到」。
     `scripts/**` 里那 141 处 `import.meta.dirname` **是对的**（纯 Node 宿主，不进打包图），
     所以这条边界的口径是「**在会被打包的那一侧**（`src/**` 非测试）不许用那两位」，
     不是全仓禁用 —— 判据 `tests/env-import-meta-shape.test.ts` 双向钉着（它读磁盘文本、
     不在 import 图里，故登记进固定清单，见 §13.5.8 那一族的「在册 ⇄ 出勤」）。
     **第二个形态更要紧**：`SKIP_ENV_VALIDATION` 的短路必须排在**任何 fs/path 动作之前**。
     原来写的是「先算路径、只在用结果时看旗标」，于是两个**显式声明跳过校验**的执行者
     （`.cnb.yml` 的构建档、`standalone-runtime-env.mjs` 的桌包运行期）照样在那一行上炸 ——
     表现是「我按你说的跳过了，却红在你没跳过的那一步」。旗标语义是「整段跳过」，
     连 `await import("node:fs")` 都不该发生；出厂件那一侧因此根本不去探
     「构建机上那份 checkout 的 `.env`」在用户机上存不存在（那条探针对桌包是没有意义的，
     §7.3 的减法本就不让 `.env` 进包）。缺文件那句现在**带出探测的绝对路径**，
     真报出这一句时第一样要看的证据就在同一行（§5「桌包启动即报 `MissingEnvFileError`」那一族）。

### 9.3 桌面壳的跨平台（`pnpm tauri build`）

壳侧此前**整条都是 Windows 独占**：`Cargo.toml` 的 `windows` crate 是无条件
依赖、`mod single_instance` 无 cfg 门控、sidecar 写死 `node` 的 Windows 形态、
`kill_sidecar` 写死 `taskkill`、`resolve_project_root()` 校验
`dev-launcher.ps1` 是否存在（Windows 入口文件）。四项都会在 Linux / macOS 上直接炸：

| 症状                                                                     | 根因                                                                                            | 现在的判据                                                                                                                                                                          |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `error[E0425]: cannot find type IMarshal in windows_core::imp`           | `windows` crate 无条件依赖；`windows-future` 子 crate 在非 Windows 上没有该 COM 接口            | Cargo 的 `[target.'cfg(windows)'.dependencies]`                                                                                                                                     |
| `mod single_instance` 编不过 / 单实例失效                                | 模块只有 Windows 实现（`CreateMutexW` / `CreateEventW`）                                        | 模块内 `#[cfg(windows)]` / `#[cfg(not(windows))]` 双实现，调用点不分叉                                                                                                              |
| ``resource path `binaries/node-x86_64-unknown-linux-gnu` doesn't exist`` | `build-desktop.mjs` 只产出 `node-<triple>.exe`                                                  | `sidecarFileName()`（Node 侧）与 `sidecar_binary_name()`（Rust 侧）同一判据                                                                                                         |
| 壳退出后 sidecar 与 next-server 仍在跑                                   | `kill_sidecar()` 是 `taskkill`，在 POSIX 上等于不执行                                           | 两道：`tauri-plugin-shell` 的 `CommandChild::kill()`（跨平台机制由插件选）**加上** `scripts/reap-process.mjs` 的统一回收（Node 之下的 next-server / worker 才是真正会残留的那几层） |
| 启动页一直转圈、`log/current/shell/` 为空                                | `resolve_project_root()` 只认 Windows 入口文件 → POSIX 上恒返回空串                             | `looks_like_project_root()`：`package.json` + `scripts/dev-launcher.mjs`（编排器的唯一实现）                                                                                        |
| 启动页写「项目根未推导出来」、进度 0% 不动                               | `resolve_project_root()` 只查 `exe.parent()` 一层，而唯一入口落位让 `package.json` 在上溯三级处 | `find_project_root_from()` 逐级上溯（§1.5.2）；结果回填 `COMFYAPP_PROJECT_ROOT`，单实例与端口推导同锚                                                                               |

**sidecar 的命名判据必须两处同源**：`bundle.externalBin` 声明的是「无后缀
basename」，打包器按目标三元组找 `node-<triple>[.exe]`，打进资源后按平台补
`.exe` 后缀 / 无后缀。只改一处会得到「编译期 panic」或「编过了但运行时找不到
sidecar」两种不同形态的失败。

**POSIX 单实例为什么不是 `flock`**：锁随**文件描述符**存活，而壳要在启动早期
判定、之后长期持有——fd 被 fork 出的子进程继承或意外关闭时锁会静默失效。
改成「`run/shell-<检出哈希>.pid` 写 PID + `kill(pid, 0)` 存活探测」后判据是
**可读的**：崩了留下的锁文件被判定为陈旧并覆盖。二次启动经 `SIGUSR1` 请首实例
把窗口带到前台（Windows 侧是 `SetEvent`，同一语义两条通道）。

**安全边界**：shell 插件只在 Rust 侧使用，caps 里**不授**
`shell:allow-execute` / `shell:allow-spawn` —— 前端窗口拿不到任意命令执行能力。

实测（本机 Debian 12）：`cargo build --release --features custom-protocol`
从「复现 IMarshal 失败」变为 `Finished`（零 warning），
`cargo test --release` 4 项通过；`cargo check --target x86_64-pc-windows-msvc`
的资源校验也按 `node-x86_64-pc-windows-msvc.exe` 通过（Windows 侧命名未回归）。
回归测试：`tests/cross-platform-launcher.test.ts`、
`src/lib/process/kill-process-tree.windows.test.ts`。

**但「源码跨平台了」不等于「在哪都能编出来」**（ISSUE #3572 的现场）。上面那张表修的是
**Rust 源码层**的 Windows 独占；Linux 上编 Tauri 还要**系统库**这一层：GLib 系
（`glib-2.0` / `gobject-2.0` / `gio-2.0`）、GTK 系（`gtk+-3.0` / `gdk-3.0` /
`gdk-x11-3.0`）、绘制系（`cairo` / `cairo-gobject` / `pango` / `atk` /
`gdk-pixbuf-2.0`）、webview 系（`webkit2gtk-4.1` / `javascriptcoregtk-4.1` /
`libsoup-3.0`）、总线（`dbus-1`）——
每一项都是一条 `pkg-config` 描述文件（`.pc`）。少了它们，`cargo` 退的是 **101**，
而 101 是**编译期**失败（`glib-sys` 找不到系统库），与「Rust 侧代码坏了 / 单测红了」
**同一个退码** ⇒ 光看退出码分不出真因。

⚠️ **这一层要装什么，由「编译期真会问到什么」定，不由「官方清单列了什么」定**
（ISSUE #3580 的现场）。托盘（`ayatana-appindicator3-0.1`）是**运行期** `dlopen`、
不是编译期；图标（`rsvg`）依赖图里无人链接；窗口交互（`xdo`）压根不在依赖图
（`muda` 的 `libxdo` 是可选 feature）；updater 走 `rustls`、不碰 `openssl`。把这四个
当编译期前提去探 ⇒ 探针**永远报缺** ⇒ 那一格对任何碰 `src-tauri/**` 的 PR 恒红，
而 apt 装没装都对。逐项裁定见 ISSUE #3580 正文。

这层是**平台前提**，归**装它的那一层**管（CI 上是 workflow 的 `apt-get`，本机是
`sudo apt-get install`，清单是「每个被探的 `.pc` 由哪个 `-dev` 包提供」那张映射表），
**不归判据管** —— 判据 `sudo` 改本机是错的边界（提交一次就被 sudo 改一次机器）。
判据那一侧只做一件事：**缺前提时说人话**（探一遍、点名缺哪几个、给出安装出口），
而不是把 pkg-config 的原始噪音甩给读的人。分工与判据见规范 §11.10.4。

> ⚠️ **这一层曾经**整个**不存在，而账面全绿**：承重门禁是 #3064（2026-11-02）从 CNB
> 自托管节点（**Windows**，走 MSVC + WebView2，不需要 glib/webkit）迁到 GA 的 Linux
> runner 的，迁移后 master 上 418 笔提交里没有一笔碰过 `src-tauri/src/` ⇒ 这一格在 GA 上
> **从来没真跑过 `cargo test`**。第一次真跑就是 ISSUE #3562 那一笔，当场编译失败
> （PR #3567 判红）。**这不是「CI 坏了」，是「CI 那一格此前从没被触发过」** ——
> 潜伏缺口的标准形态：它一直在那儿，只是没人碰过那条路。

### 9.4 这个模式**仍不**解决的问题（别误当成完整跨平台支持）

- **`.ps1` 入口**：`tools/**/*.ps1` 是 Windows 的**双击/打包入口**（定位项目根、
  中文提示、拉起逻辑）。**启动编排不在这里** —— 那是 `scripts/dev-launcher.mjs`
  （§3.3），`scripts/dev-launcher.ps1` 只是它的 Windows 调用入口。因此
  「POSIX 上跑 `.ps1`」既无必要也无意义：Linux / macOS 直接 `pnpm dev` 或
  `node scripts/dev-launcher.mjs`。仍有 Windows 专属语义的是**双击交互模型**
  （资源管理器双击、启动器 exe 的 Win32 启动画面）。
  **但「跑不了 `.ps1`」不等于「这个动作在 POSIX 上没有」**：日常动作（质量门禁 /
  只跑测试 / 生成文档 / 端口自检 / `.env` 引导 / 建库）都有 `.mjs` 等价实现与
  `pnpm` 脚本，见 §9.5 的对照表 —— 那张表由
  `scripts/gates/check-ps1-consistency.mjs` 守着，缺一侧会在提交时被拦下。
  真正仍无 POSIX 等价的只有下面几条（**它们是入口形态问题，不是逻辑问题**）。
- **comfy-cli 的 venv**：由 `scripts/devtools/setup-comfy-cli-venv.ps1` 建
  （Windows 侧），Linux / macOS 上需手工准备；解释器发现与进程探测本身
  已支持 POSIX 布局（§9.1）。这是**仍待补的缺口**（该脚本尚未跨平台化），
  不是「设计上不需要」。现已立案跟踪：**ISSUE #2197** —— 那里记着两件本条一句话装不下的事：
  ① 这一族的失效形态是**静默的**（`scripts/gates/check-ps1-consistency.mjs` 只判「对照表里登记过的
  每一行必须两侧都有」，未登记的单侧动作结构上看不见，所以这条缺口从没自己冒出来过）；
  ② 那份 `.ps1` 同时是本仓**Python 解释器下限的权威源**（`tests/ci-env-probe.test.ts` 读它的
  源码取值），跨平台化时版本下限只能有一处定义。
- **打包类入口**（`tools/build/**`）与 **本机固定目录的 Registry**
  （`tools/shadcn-registry/start-shadcn-registry.ps1`）：前者靠 Rust / PyInstaller 工具链且面向
  Windows 分发，POSIX 上按 §7 的等价 `pnpm tauri build` 等命令直接跑；后者指向
  开发机上一个固定路径，没有可移植的语义。
- **「保活」模式的 POSIX 语义**：`src/lib/process/process-launch.ts` 的 keepAlive
  分支在 POSIX 上未经真机回归（Windows 侧走 `powershell Start-Process` 中介）。
- **e2e（Playwright）**：需要浏览器与显示环境；无头容器里需自行准备。
- **双击入口**：POSIX 没有「双击 `.ps1`」这种交互模型，Linux / macOS 侧的入口
  是 `pnpm` 脚本与 `scripts/dev-launcher.mjs`（README「快速上手」已按平台分列）。

### 9.5 跨平台动作对照表（`.ps1` 与 `.mjs` 不许分叉，机器强制）

§9.4 说明了 `.ps1` 入口「在 POSIX 上跑」既无必要也无意义——但这件事有个必须
堵住的副作用：**同一个动作在两侧各有一份实现**，而「记得同步另一侧」全靠自觉。
启动编排已经栽过一次（Windows 一条 `.ps1` 链、POSIX 一条 `.mjs` 链，各自演进，
最终 Windows 侧的端口口径、端口占用回收、就绪等待与收尾命名四项都与 POSIX 侧
不同，见 §3.3）。因此其余动作一律**照着同一个形态办**：跨平台逻辑只有一份 `.mjs`，
`.ps1` 是它的 Windows 调用入口；有 `.ps1` 而无 `.mjs` 的动作则改写为「`.ps1` 调
`.mjs`」，`.ps1` 只留「定位 → 转交 → 透传退出码 / 收尾」。

**对照表**（新增动作两处都要加：这里 + `package.json` 的一条脚本）

<!-- cross-platform-pairs -->

| 目的                                                                                                                                            | Windows 双击入口                                                                                        | 跨平台入口（Linux / macOS / CI）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 清掉 pnpm 虚拟 store 的残留条目（`pnpm store prune` 管不到）                                                                                    | `scripts/gates/quality-gate.ps1`（暂无 Windows 双击入口：它是开发者命令，`pnpm deps:prune` 在两侧同形） | `scripts/devtools/prune-virtual-store.mjs`（`pnpm deps:prune`，先 `--dry-run` 看清单；权威源是 `pnpm-lock.yaml` 的 `packages` 段）                                                                                                                                                                                                                                                                                                                                                                                           |
| 启动开发环境（完整编排）                                                                                                                        | `scripts/dev-launcher.ps1`                                                                              | `scripts/dev-launcher.mjs`（`pnpm dev`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 质量门禁（typecheck / lint / test）                                                                                                             | `scripts/gates/quality-gate.ps1`                                                                        | `scripts/gates/quality-gate.mjs`（`pnpm check:all`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 只跑测试（排除基线失败 / `-Full`）                                                                                                              | `scripts/affected-tests/run-tests.ps1`                                                                  | `scripts/affected-tests/run-tests.mjs`（`pnpm test:file` / `pnpm test:full`）                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 生成原文文档（doc:check + doc:render）                                                                                                          | `scripts/docs/generate-docs.ps1`                                                                        | `scripts/docs/generate-docs.mjs`（`pnpm doc:gen`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 重生成 API 文档（TypeDoc → `docs/api/**`，按产物判成败）                                                                                        | `tools/docs/generate-api-docs.ps1`                                                                      | `scripts/docs/generate-api-docs.mjs`（`pnpm run docs`；跑 + 验 + 重试的唯一实现 `scripts/docs/typedoc-run.mjs`，`scripts/gates/check-docs-api.cjs` 用的是同一份）                                                                                                                                                                                                                                                                                                                                                            |
| 端口推导跨语言自检                                                                                                                              | `scripts/gates/check-app-port-vectors.ps1`                                                              | `scripts/gates/check-app-port-vectors.cjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 生成 / 补齐 `.env`                                                                                                                              | `scripts/devtools/prepare-local-run.ps1`（第 4 步）                                                     | `scripts/devtools/env-init.mjs`（`pnpm env:init`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 存储根初始化 / 一次性迁移（FR-TM-06）                                                                                                           | `scripts/devtools/storage-root.ps1`（薄壳 → 调用 .mjs）                                                 | `scripts/devtools/storage-root.mjs`（`pnpm storage:init <目录>` / `pnpm storage:migrate --root <新根> [--from <旧根>]`；迁移 copy → 校验 → 原子切配置 → 旧根只读）                                                                                                                                                                                                                                                                                                                                                           |
| 建库（Drizzle 表结构同步）                                                                                                                      | `scripts/devtools/prepare-local-run.ps1`（前置）/ 编排器预检                                            | `scripts/db/db-push.mjs`（`pnpm db:push`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| comfy-cli 的 Python venv（建 / 升级 / 节流，#2197 前只有 Windows 侧）                                                                           | `scripts/devtools/setup-comfy-cli-venv.ps1`（薄壳 → 调用 .mjs）                                         | `scripts/devtools/setup-comfy-cli-venv.mjs`（`pnpm setup:comfy-cli-venv`；解释器下限唯一定义在 `scripts/ci/ci-env-probe.mjs` 的 `PYTHON_MIN_VERSION`）                                                                                                                                                                                                                                                                                                                                                                       |
| 节点镜像的操作计划（造镜像 / 装进宿主机 / 钉身份，装机提速）                                                                                    | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并给出读数）                                      | `scripts/ci/ci-image-plan.mjs`（`pnpm ci:image-plan`，契约测试 `tests/ci-image-plan.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm` 可用性自检与修复（工具链门禁的独立入口）                                                                                                 | `scripts/devtools/prepare-local-run.ps1`（第 2/3 步）                                                   | `scripts/gates/check-pnpm-available.mjs`（`pnpm check:toolchain`）                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/lib` 的 Node-only 声明与可达性（规范 §18.4）                                                                                               | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/scan/lib-node-only-scan.mjs`（`node scripts/gates/scan/lib-node-only-scan.mjs`，契约测试 `tests/lib-node-only-declarations.test.ts`）                                                                                                                                                                                                                                                                                                                                                                         |
| UI 基元复用棘轮（规范 16 §16.2.3）                                                                                                              | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/check-ui-primitives.cjs`（`pnpm ui:primitives`，契约测试 `tests/check-ui-primitives.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                |
| 浮层层级刻度棘轮（规范 16 §16.2.5）                                                                                                             | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/check-overlay-z.cjs`（`pnpm ui:overlay-z`，契约测试 `tests/check-overlay-z.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                         |
| oxfmt 格式棘轮（规范 §13.5 / ISSUE #575 第 9 项；执行者 2026-10 起在平台侧，§13.5.1.1）                                                         | `scripts/gates/quality-gate.ps1`（`-Mode format`）/ 平台侧 `.cnb.yml` 的「oxfmt 格式」                  | `scripts/gates/check-format.cjs`（`pnpm format:ratchet`，契约测试 `tests/check-format.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 格式化提交与行为改动分离（规范 §13.5）                                                                                                          | `scripts/gates/quality-gate.ps1`（`-Mode format`）                                                      | `scripts/gates/check-reformat-only.cjs`（`pnpm format:reformat-guard`，契约测试 `tests/check-reformat-only.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                        |
| 已清零 oxlint 规则集防回潮（ISSUE #3016，台账 #2777，规范 §13.5.32）                                                                            | `scripts/gates/quality-gate.ps1`（`-Mode oxlintZeroRules`）                                             | `scripts/gates/check-oxlint-zero-rules.mjs`（`pnpm check:oxlint-zero-rules`，契约测试 `tests/check-oxlint-zero-rules.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                              |
| 依赖漏洞扫描棘轮（规范 §13.5 / ISSUE #1331）                                                                                                    | `scripts/gates/quality-gate.ps1`（`-Mode dependencyAudit`）                                             | `scripts/gates/check-dependency-audit.mjs`（`node scripts/gates/check-dependency-audit.mjs`，契约测试 `tests/dependency-audit.test.ts`；刻意**不**进 pre-commit —— 它是网络请求）                                                                                                                                                                                                                                                                                                                                            |
| `src/lib` 的零消费值导出硬闸（规范 §12.16）                                                                                                     | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/check-dead-exports.cjs`（`node scripts/gates/check-dead-exports.cjs`，契约测试 `tests/check-dead-exports.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                           |
| 未使用依赖 / src 未引用文件 / 幽灵依赖只读盘点（knip；不判红、不自动删除；与零消费导出互补）                                                    | 暂无 Windows 双击入口：它是按需档，`pnpm deps:unused` 在两侧同形                                        | `knip`（`pnpm deps:unused` 或 `pnpm check:all --mode depsUnused`，配置 `knip.json`，契约测试 `tests/deps-unused.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                   |
| pnpm 可执行形态的唯一出口（规范 §2.1.1 / §2.1.7）                                                                                               | `scripts/devtools/prepare-local-run.ps1`（第 2/3 步经它）                                               | `scripts/launcher-core/shell.mjs`（`pnpmInvocation` / `runPnpmSync`，契约测试 `tests/dev-launcher-toolchain-gate.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                  |
| 依赖表结构自愈（Drizzle push 失败后补列 / 补索引）                                                                                              | `scripts/dev-launcher.ps1`（schema 同步阶段）                                                           | `scripts/db/heal-db.cjs`（被启动链路的 schema 同步阶段调用）                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 「现在能不能安全地 `pnpm install`」—— 原生模块锁定前置检查（AGENTS 硬规则 9）                                                                   | `scripts/devtools/sync-lint.ps1`（装之前的前置检查那一步）                                              | `scripts/devtools/deps-install-guard.mjs`（`pnpm deps:guard`，契约测试 `tests/dev-launcher-dependency-sync.test.ts`；判据本体见 §3.2 的 `runningAppInstances`）                                                                                                                                                                                                                                                                                                                                                              |
| 组装免安装版（解压即用的 portable zip，ISSUE #3345）                                                                                            | `tools/build/package-portable.ps1`（薄入口 → `tools/scripts/package-portable.ps1`）                     | `scripts/build/package-desktop-portable.mjs`（`pnpm package:portable`；与 `pnpm tauri build` 同一份载荷，规范 §7.7）                                                                                                                                                                                                                                                                                                                                                                                                         |
| 清理 Rust 构建产物 `src-tauri/target`（磁盘吃紧 / 定期保养，ISSUE #4489 / #4988）                                                               | `tools/build/clean-target.ps1`（薄入口 → `tools/scripts/clean-target.ps1`）                             | `scripts/build/target-prune.mjs`（`pnpm target:prune`；默认只清各 profile 的 `incremental/`，`--release` 清 release 整棵、`--all` = `cargo clean` 全量重编、`--dry-run` 只列清单；「磁盘不足 os error 112」的出口见 §5 排障手册）                                                                                                                                                                                                                                                                                            |
| 从 CNB 站内每日成品获取纯壳并补齐本地快捷方式（ISSUE #3699）                                                                                    | `tools/start/fetch-daily-shell.ps1`                                                                     | `scripts/devtools/fetch-daily-shell.mjs`（`pnpm fetch:daily-shell`；下载 nightly `ComfyAPP-shell.exe` → `src-tauri/target/release/{{shell.app.exe}}`，缺快捷方式时补根目录 `Comfy APP.lnk`）                                                                                                                                                                                                                                                                                                                                 |
| 截「改后真实运行」界面（UI 改动交付截图，ISSUE #3780 / 规范 §13.12）                                                                            | `tools/start/take-screenshot.ps1`                                                                       | `scripts/devtools/screenshot.mjs`（`pnpm screenshot [路由]`；起应用 → 无头 chromium → 明暗两态各一张 → 落 `log/screenshots/`，用法见 `docs/guides/ui-screenshot.md`）                                                                                                                                                                                                                                                                                                                                                        |
| 录一段页面 / 操作的性能 trace（性能取证，ISSUE #3843）                                                                                          | `tools/start/perf-trace.ps1`                                                                            | `scripts/devtools/perf-trace.mjs`（`pnpm perf:trace [路由]`；起应用 → 无头 chromium → DevTools Tracing（主线程任务 + CPU 采样）→ 按次命名落 `log/profiles/`，用法与「怎么读」见 `docs/guides/perf-trace.md`）                                                                                                                                                                                                                                                                                                                |
| 桌包 standalone 运行（不经编排器的内嵌 server 与宿主）                                                                                          | `src-tauri\target\release\{{shell.app.exe}}`（双击，壳自己起入口）/ `tools/start/start-desktop.ps1`     | `scripts/standalone-runtime.mjs`（由壳经 Node sidecar 起；桌包默认 host，显式 `COMFY_EXECUTOR=inline` 回退；它拉起宿主监督者 `scripts/launcher-core/executor-host-supervisor.mjs`，宿主退出即重启。刻意**不**挂 `pnpm` 脚本——它不是开发者命令，是一种运行形态）                                                                                                                                                                                                                                                              |
| 接上提交门槛（`core.hooksPath=.githooks`）                                                                                                      | `scripts/devtools/prepare-local-run.ps1`（由 `pnpm install` 的 postinstall 触发）                       | `scripts/install-git-hooks.mjs`（`node scripts/install-git-hooks.mjs`；postinstall 逐字调用它，契约测试 `tests/postinstall-cross-platform.test.ts`）                                                                                                                                                                                                                                                                                                                                                                         |
| 组件工作台 Storybook（开发期预览）                                                                                                              | `tools/start/storybook.ps1`                                                                             | `scripts/devtools/storybook.mjs`（`pnpm storybook` / `pnpm storybook:build`；契约测试 `tests/storybook-config.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                     |
| 故事枚举来源 + 组件覆盖率门禁（cva 返回值 / 漏档 / 覆盖率棘轮）                                                                                 | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/devtools/storybook-check.mjs`（`node scripts/devtools/storybook-check.mjs`，契约测试 `tests/storybook-check-script.test.ts`、`tests/storybook-component-coverage.test.ts`）                                                                                                                                                                                                                                                                                                                                         |
| 全量 E2E（跑绿即记新鲜度账，规范 §11.8）                                                                                                        | `scripts/gates/quality-gate.ps1`（暂无 Windows 入口：它是按需档，`pnpm test:e2e` 在两侧同形）           | `scripts/e2e/e2e-run.mjs`（`pnpm test:e2e` / `node scripts/e2e/e2e-run.mjs`，契约测试 `tests/e2e-run.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                              |
| 全量单测 + 覆盖率（跑绿即记「改了就当天跑」账，规范 §11.8 / §13.5.4）                                                                           | `scripts/gates/quality-gate.ps1`（暂无 Windows 入口：它是按需档，`pnpm run test:coverage` 在两侧同形）  | `scripts/affected-tests/full-suite-run.mjs`（`pnpm run test:coverage:tracked` / `node scripts/affected-tests/full-suite-run.mjs`，契约测试 `tests/daily-tracks.test.ts`）                                                                                                                                                                                                                                                                                                                                                    |
| 产物级护栏（build + 剥私有输入 + 数产物 + 冒烟，跑绿即记同一份账）                                                                              | `scripts/gates/quality-gate.ps1`（暂无 Windows 入口：`pnpm run build` 在两侧同形）                      | `scripts/build/artifact-run.mjs`（`pnpm run build:tracked` / `node scripts/build/artifact-run.mjs`，契约测试 `tests/daily-tracks.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                  |
| 产品版本号三处同步（D7，规范 §7.1.1）                                                                                                           | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/check-app-version.cjs`（`pnpm check:app-version`，契约测试 `tests/check-app-version.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                |
| 开发盘（ReFS / Dev Drive）红利探测与调优（实测能力 + 动作矩阵）                                                                                 | `tools/start/tune-dev-drive.ps1`                                                                        | `scripts/dev-drive/dev-drive-tune.mjs`（`pnpm dev:drive`；探测 `scripts/dev-drive/dev-drive-probe.mjs`；实测 `scripts/dev-drive/dev-drive-bench.mjs`；判据 `scripts/dev-drive/dev-drive-levers.mjs`；契约测试 `tests/dev-drive-tune.test.ts` 与 `tests/dev-drive-bench.test.ts`；指南 `docs/guides/dev-drive-refs.md`）                                                                                                                                                                                                      |
| 建立本地代码索引（codegraph / zvec-grep，供 MCP 语义检索；未建时语义查询返回空，ISSUE #4585）                                                   | `tools/start/agent-index.ps1`（双击无参默认 `--init`）                                                  | `scripts/platform/agent-index.mjs`（`pnpm agent:index [--init]`；只读体检 `pnpm agent:index`；索引目录 `.codegraph/`、`.zvec-grep/` 为本机缓存）                                                                                                                                                                                                                                                                                                                                                                             |
| 看钩子 / 复算的耗时账（人读版：pre-commit D0 逐次逐步、push 前合并前复算逐格中位数；账本在 `.tmp/timing/*.jsonl`，ISSUE #4766）                 | `tools/start/view-timing.ps1`（`-Target precommit\|premerge` 选一份，其余参数透传）                     | `scripts/gates/precommit-timing.mjs` / `scripts/gates/premerge-timing.mjs`（`pnpm timing:view` 两份按序各出一张表；单独跑 `node scripts/gates/<名>.mjs`，`--last N` 下钻、`--json` 出机器读数）                                                                                                                                                                                                                                                                                                                              |
| 开发期环境健康的汇总读数（十项三态：工具链 / 依赖与原生件 / `.env` / 库与迁移账本 / hooks / 检索 MCP / python-venv / `.mcp.json`，ISSUE #5448） | `tools/start/doctor.ps1`（`-Fix` 做三件幂等的事）                                                       | `scripts/doctor/doctor.mjs`（`pnpm doctor:env [--fix] [--json]`；`pnpm run doctor` 为兼容别名，裸 `pnpm doctor` 是 pnpm 内建诊断；**读数不是判据**，不进 pre-commit；`--fix` 一次也不跑 `pnpm install`，硬规则 9）                                                                                                                                                                                                                                                                                                           |
| `.env` 预检的独立入口（此前只有 `scripts/dev.mjs` / `scripts/start.mjs` 内部 import 启动前预检，没有 pnpm 名字，ISSUE #5448）                   | `tools/start/doctor.ps1`（本项不进双击链路；双击 doctor 会一并念出它的读数）                            | `scripts/devtools/env-preflight-cli.mjs`（`pnpm env:preflight [--json]`；判据仍是 `scripts/devtools/env-preflight.mjs` 的 `checkEnvFile`，本入口只透传三态）                                                                                                                                                                                                                                                                                                                                                                 |
| 逐界面设计审计（按屏读数 + §3.16.2 评审项候选，ISSUE #6085）                                                                                    | `scripts/gates/screen-audit.ps1`（薄入口：定位项目根 → 转交 → 透传退出码；编排不在 .ps1 里）            | `scripts/gates/screen-audit.cjs`（`pnpm design:audit`；三层：入口编排 + 探针声明层 `scripts/gates/screen-audit-probes.cjs` + 机器事实层 `scripts/gates/screen-audit-facts.cjs`；清单派生件 `scripts/gates/screen-inventory.cjs`；契约测试 `tests/screen-audit.test.ts`；口径见 `docs/standards/03` §3.16.4）                                                                                                                                                                                                                 |
| 逐界面设计审计 · 渲染态层（真浏览器里量：axe 逐屏 / Tab 焦点环 / 真截断 / 实测命中区 / 明暗截图，ISSUE #6134）                                  | `scripts/gates/screen-render.ps1`（薄入口：定位项目根 → 转交 → 透传退出码；编排不在 .ps1 里）           | `scripts/devtools/screen-render.mjs`（`pnpm design:audit:render`；五层：入口编排 + 到达层 `scripts/devtools/screen-render-nav.mjs` + 页内探针 `scripts/devtools/screen-render-probes.mjs` + 派生函数 `scripts/devtools/screen-render-derive.mjs` + 人读报告 `scripts/devtools/screen-render-report.mjs`；界面清单与静态层同一份 `scripts/gates/screen-inventory.cjs`；契约测试 `tests/screen-render.test.ts`、`tests/screen-render-page.test.ts`；读数与截图落本机 `log/design-audit/`；口径见 `docs/standards/03` §3.16.4） |
| 独立工具台（不进主应用：按分组列出 `tools/**/*.ps1` 与精选 `pnpm` 脚本、显示文件头注释、点选运行并实时看输出，ISSUE #6219 / 双击入口 #6293）    | `tools/start/toolbox.ps1`（双击 → `pnpm toolbox --open`：启动服务并自动用系统默认浏览器打开）           | `tools/toolbox/entry.mjs`（`pnpm toolbox [--port <n>] [--open]` 的跨平台入口：装 tsx 钩子后加载 `tools/toolbox/server.ts`；参数解析 `tools/toolbox/args.ts`、目录解析 `tools/toolbox/catalog.ts`、静态页 `tools/toolbox/public/`；只绑回环地址、运行请求只收工具 id；指南 `docs/guide-toolbox.md`，契约测试 `tests/toolbox-catalog.test.ts`、`tests/toolbox-entry.test.ts`）                                                                                                                                                 |

| Turbopack dev 持久缓存回滚循环的频率上报（#6309 观察期：本单评论即频率账，报告过多再回退默认值） | 暂无 Windows 双击入口：按需档，`pnpm dev:cache:report` 在两侧同形 | 采集平台 / Node / Next / 分支 / HEAD / 缓存档 / 最近 nextjs 日志尾部 → 默认落 `.tmp/dev-cache-report.md`，`--post` 经 `pnpm ship --comment` 评论到 ISSUE #6309；契约测试 `tests/report-dev-cache.test.ts`；口径见 §1.8.2 |

**为什么 `.mjs` 里不写中文**：门禁/构建期模块会经 Next 的 `next-code-frame` 渲染，
而它按**字节**切串——高亮区间端点落在多字节字符内部时 Rust 侧直接 panic、整个
`next build` 被带走（AGENTS 硬规则 15 / §5）。因此 `scripts/*.mjs` 的错误文案用
`[ERROR] …` 的英文短句，中文提示放在 `.ps1` 入口与文档里。

**门禁**：`scripts/gates/check-ps1-consistency.mjs`（挂在 `.githooks/pre-commit`，规范 §12.8 的
提交防线）核三件事：

1. 本表登记的每个脚本**真实存在**（表被删空、或登记了不存在的路径 → 失败）；
2. **会「静默失效」的清单不许各写一份**：`KNOWN_FAILED_FILES`（已知基线失败）
   只能定义在 `scripts/gates/quality-gate-shared.mjs`，两侧的 `.ps1` 只能是**读取**它。
   此前它定义在 `quality-gate.ps1` 里、由 `run-tests.ps1` 正则解析 `.ps1` 源码
   —— 那等于把另一门语言的源码当数据源，改一次写法就静默返回空数组，而
   「排除项悄悄为空」看起来就像「本来就没有基线失败」（红/绿不再可归因）。
3. **入口清单不许只有「文档承诺」**（ISSUE #1575）：`README.md` 的「双击入口速查」
   与「同一件事在 Linux / macOS / CI 上怎么写」两张表，加上 `tools/README.md` 的
   全目录视图，是入口 discoverability 的**唯一落点** —— R9 的注释把它明写在案
   （「根入口的 discoverability 由 README 的入口清单承担，不靠铺在根目录第一眼看见」），
   而这条承诺此前**一个字都没有判据**。三种失效形态都不报错：

   | 失效形态                                           | 现场                                                           |
   | -------------------------------------------------- | -------------------------------------------------------------- |
   | 入口改名 / 搬目录，表里留着旧路径                  | 用户照着双击才发现那里什么都没有                               |
   | 跨平台表的 `pnpm xxx` 在 `package.json` 里已不存在 | 读起来像一条能跑的命令，直到有人真去跑                         |
   | 新入口默默可用而没人知道它存在                     | 与 R9 否掉「铺在根目录第一眼看见」之后所依赖的那条承诺正好相反 |

   判据是**三向对齐**：README 两张表里每个 `.ps1` 路径真实存在（通配形态要求真的命中脚本）、
   跨平台表的每条 `pnpm` 命令是真实的 `package.json` 脚本、`tools/**` 下每个双击入口
   至少出现在两份清单之一（README 那张表刻意只收**日常动作**，构建 / Registry / Studio
   那几类由 `tools/README.md` 承担，**两份都收不到**才违规）——说不出来就写进脚本里的
   `ENTRY_LIST_EXEMPT` 逐条给理由（它同样核「指向的文件存在」与「已经登记过了却还留着」）。
   判据上线时当场抓到一处真漏档：`tools/start/Create-AppShortcut.ps1` 两份清单都没有，
   即「能用但没人知道它存在」。

回归测试见 `tests/ps1-consistency.test.ts`（四个半段各有一条反向变异用例）。

### 9.6 注释语言与「纯 ASCII 模块」白名单（ISSUE #678，机器强制）

**判据一句话**：注释一律中文；**只有「会被 `next-code-frame` 渲染到」的构建期模块**
例外（英文注释并保持纯 ASCII），其余地方写英文注释即违规。
执行者 = `scripts/gates/check-comment-language.cjs`（硬闸）。

**为什么需要例外**：§5 那条 Rust panic 的根因是 **Next 的 code frame 按字节偏移切串**，
高亮区间端点落在多字节字符内部时直接 panic，整个 `next build` 被一个与业务无关的
错误带走（触发是**偏移敏感**的，同一文件删掉中文能过、换个长度的中文又能复现）。
所以「注释一律中文」这条规则在构建期模块图上**不能一刀切** —— 一刀切下去的表现是
「文档要求中文、构建偶尔随机崩」，而下一个人只会看到那个 panic。

因此规则拆成两半，口径各自唯一：

| 位置                                                                   | 注释语言 | 判据                                                      |
| ---------------------------------------------------------------------- | -------- | --------------------------------------------------------- |
| 常规模块（业务 / 测试 / 脚本 / 文档）                                  | **中文** | 规范 12 §12.4.6 的 ASCII 比例棘轮（只许降不许升）         |
| 「纯 ASCII 模块」：会被 `next-code-frame` 渲染到的构建期模块图上的模块 | 英文     | 文件头一条说明注明原因；白名单登记在 `reference-facts.md` |

**名单只有登记处那一份，本文不抄**（抄一份表 = 留一条会过期的第二条账：`pnpm doc:check`
解析的是 `docs/reference-facts.md` 的 `comment.language.asciiOnly` 那一行，
**不会**去比对别处正文里手抄的名单——所以手抄那份漂开了没有任何判据会响）。
源码见 `scripts/docs/doc-facts.cjs` 的 FACTS；同一行由 `scripts/gates/check-comment-language.cjs`
反向解析当豁免集，规范 12 §12.4.6 的判据读同一结果。入选的唯一理由还是那句：
**会被 `next-code-frame` 渲染到**——构建期被加载、且报错现场就在自己的调用点上；
说不出这句话就留在中文侧。

**另有第二类豁免：工具指示注释**（规范 12 §12.4.6 的表里同款）。行首即
`@vitest-environment` / `@ts-ignore` / `@ts-expect-error` / `eslint-disable*` /
`@jsx*` 的行不参与统计 —— 它们不是给人读的注释，而是工具按**字面量**解析的指令：
改成中文不是报错，而是**静默失效**（用例悄悄跑回默认环境、类型豁免悄悄失效）。
判据只认「行首就是该指令」，避免把「解释某个指令」的正常中文注释一起放行。

**自查入口（跨平台）**：`pnpm exec vitest run tests/comment-language.test.ts`。
**排查手法**：真要给名单里的文件加中文注释时，先在浏览器里打开
`settings` 页触发一次编译错误看 code frame 是否渲染它 —— 渲染不到就别加，
不确定就别加（名单短到能一眼看完，加错一个的代价是构建偶发崩）。
