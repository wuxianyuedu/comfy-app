# 测试与可观测性规范（分篇：Tauri 壳与本地门禁）

> 本分篇承接 [11-测试与可观测性.md](11-测试与可观测性.md) 的对应小节；主章保留 §11.1–§11.7 与分篇导航。

### 11.10 Tauri 壳薄层测试与业务边界

> 桌面壳（`src-tauri/**`）只做「薄壳」职责（窗口、custom-protocol、崩溃兜底、
> 进程树清理、日志出口）。给它一层**可重复的冒烟级自动化**守壳级能力，同时用硬
> 边界把业务/画布/数据流挡在 Web 层测——**业务逻辑一旦沉进 src-tauri 就难测且
> 难回滚，属反模式**（对齐 [launch-and-build.md §1 分层职责](launch-and-build.md)）。

#### 11.10.1 壳级能力清单（只测这些）

| 能力                  | 验证方式                                                                                                              | 关联规范                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| 启动出窗口            | tauri-driver / Playwright 连 WebView2，断言应用窗口就绪、能加载 splash 或主界面                                       | §1                         |
| custom-protocol 注册  | 探测 `comfyapp://` 协议可用（壳编译带 `custom-protocol` feature 后启动页/资源内嵌，非 devUrl 导航）                   | §2 / §5「Edge 错误页」条目 |
| 崩溃兜底 / 进程树清理 | 强杀壳进程后断言 `taskkill /PID <pid> /T /F` 能整树回收，无 node/pnpm 残留锁端口                                      | §3                         |
| 日志出口              | 断言启动日志按 §4 布局落到 `log/`（按次命名 + 轮转），无固定名日志被锁死                                              | §4                         |
| 窗口/启动页重编一致性 | 改动 src-tauri 后必须 `cd src-tauri; cargo build --release --features custom-protocol` 重编，再跑冒烟，避免跑旧二进制 | §5 / §7                    |

#### 11.10.2 工具与跑法（薄、不引入全套矩阵）

- 推荐 **tauri-driver**（WebDriver2 协议）+ 少量 Playwright WebView 客户端；或在
  无法起 tauri-driver 的环境退化为「脚本层冒烟」：直接校验壳二进制时效、
  custom-protocol 编译产物与日志出口。
- 冒烟脚本按次命名 + 轮转，落在 `log/`，不引入新的固定名日志文件（防残留句柄锁死）。
- 壳冒烟只在改 `src-tauri/**` / `tauri.conf.json` / `splash-assets/**` 的 PR 上跑，
  不进每次提交的默认 `pnpm test` 矩阵（Windows + 重编开销大）。

#### 11.10.3 业务边界（硬规则）

| 属于壳测试                                    | 不属于壳测试（去 Web 层）                |
| --------------------------------------------- | ---------------------------------------- |
| 窗口/启动页/协议注册/崩溃兜底/进程树/日志出口 | 画布、节点渲染、数据流、tRPC、表单、状态 |
| 冒烟 + 错误兜底                               | 业务行为、覆盖率爬坡                     |

**规则**：业务主体始终在 Web 层（Vitest/组件/Playwright 见本章 11.1~11.7）测；
`src-tauri` 只允许出现窗口/导航/进程编排，禁止写入业务逻辑。新增含 postinstall
构建脚本的 Rust/原生依赖，同步更新 `pnpm-workspace.yaml` 的 `allowBuilds`。

#### 11.10.4 壳冒烟质量门禁

**已经机器化的部分**：`.githooks/pre-commit` D 组的 `scripts/gates/shell-gate.mjs`
（判据由 `tests/shell-gate.test.ts` 锁 —— **锁的是哪两半要说清**：触发面 + 合并采纳过滤一直是真跑的；
而下面 1/2/3 这三条**判决出口**在之前只有「抠源码文本」的断言
（`toContain("whichCommand")` 加一段 `toMatch(/return 1;\s*\n…/)`），断言的是「源码长这样」而不是
「跑起来会退 1」，加一行注释就红、判决坏了却不红。现在判决抽成可注入的
`runGate({ staged, root, cargoRunner })`，由夹具（一次性检出 + 受控 mtime + 注入的 cargo 结果）
把四条出口与「判出问题 ⇒ 非零退出」这条传导**执行**出来，三条变异各自恰好红一条）。
它只在**暂存改动命中壳的四类输入**
（`tauri.conf.json` / `build.rs` / `src/` / `splash-assets/`）时才做事，然后问两件事：

1. 有 `src-tauri/src/*.rs` 改动 → 跑 `cargo test`。这是壳里全部 `#[test]`（端口推导、
   单实例哈希分桶、进程回收、项目根上溯…）**唯一的执行者** —— 此前全仓没有任何一步跑过它，
   `cargo test` 只出现在文档正文里，表现就是「Rust 侧改坏了，提交与本地钩子全绿」。
   实测本机冷 430s / 暖 40s（用例本身只跑 0.07s，钱全在编译），所以只在真改了 Rust 时付
   这笔；只改 conf 或启动页时跳过 —— 否则每个前端提交都加一次 Rust 编译，人就会去
   `--no-verify`，判据反而归零。
2. 时效判据**复用** `dev-launcher.mjs` 的 `shellStaleWarning()`（§12.18，不写第二份
   判新旧逻辑），从「启动时打一条 WARN」升级成「本次提交改了壳而二进制没跟着重编 → 阻断」。
   判据本体按**内容指纹**比（`launcher-core/shell-inputs.mjs` 的 `shellInputsHash`：
   壳输入逐文件 sha256 再组合，与壳旁戳记里那份比），没有戳记的壳退回 mtime。
   ⚠️ 必须条件化：该判据回答的是「**本机**这只 exe 比源码旧吗」，而 `git pull` / `checkout` /
   `stash` 会推进或回退源码的 mtime；无条件阻断会让「拉了别人改壳的分支」把本地一个没动过壳
   的提交拦下来。只有当暂存区里就是本次的壳改动时，这个比较才指向提交者自己。
3. **找不到 `cargo` 时不放行**，给出 rustup 指路 —— 改了 Rust 却编不了，等于没验证。
   判据是 `findCargo()`：**PATH 优先、工具链默认安装位兜底**。
   为什么不能只认 PATH：CI / 容器镜像的 PATH 是**精修过**的，`~/.cargo/bin` 常常不在 ——
   实测本仓开发容器里 `which cargo` 为空，而同一台机器上 `~/.cargo/bin/cargo` 与
   `~/.rustup/toolchains/<版本>/bin/cargo` 都在。只问 PATH 就会把「探针比 cargo 装得
   更苛刻」说成「你编不了」。回退面刻意只收**rustup 自己说得出的有限几处**
   （`CARGO_HOME/bin` → rustup `settings.toml` 记着的 `cargo_home/bin` → `~/.cargo/bin` →
   `~/.rustup/toolchains/`，多工具链取版本号最大的那个）：PATH 上那份**才是**要跑的那份
   （用户可能自选工具链或用 distro 包管理器的），越过 PATH 去猜 rustup 才是第二选择；
   判据也不许退化成「递归整个磁盘」（越宽越可能选中一个不该用的 cargo）。
   回归测试见 `tests/shell-gate.test.ts` 的「cargo 寻址」一组（假 home 真跑多层回退）。
4. **Rust 静态面**：`cargo fmt --check` 与
   `cargo clippy --all-targets --locked -- -D warnings` 都是**硬闸** —— 落地时先全量
   `cargo fmt` 一次（7 个文件、245 处 diff），随后把 23 条 clippy 警告清零
   （release-only 使用者按档位豁免；两处未接线实现删除；其余机械修复）。本地形态档
   默认不跑 clippy（冷编译约 5 分钟），但**念出「跳过 clippy」那一行**（§13.5.25
   同一条纪律）；本地要跑设 `COMFY_SHELL_CLIPPY=1`。实现落在
   `scripts/gates/shell-gate-rust-lint.mjs`。

**平台侧那一档：这一格曾经在 CI 上恒绿且无声**（的现场）。上面那三条问的都是
「**本次改了什么**」，而本地形态的那个面取自**暂存区** —— 平台流水线没有暂存区 ⇒
`touchesShell` 恒假 ⇒ 这一步退 0 且**一个字都不打** ⇒ 硬规则 5 那两条（改了壳必须重编 /
壳内那批 `#[test]`）在平台侧**一个执行者都没有**，而账面全绿。

现在这一格有第二个入口：`node scripts/gates/shell-gate.mjs --base <ref>` —— **判决面换一个来源**
（「相对那条基线改了什么」），其余一字未改（还是「碰没碰壳 → 要不要 cargo test → 壳时效」）。
基线由 `scripts/lib/changed-scope.mjs` 统一选（PR 事件用平台给的 `CNB_PULL_REQUEST_TARGET_SHA`，
非 PR 事件退回「要并进去的那条」的 merge-base）—— 与「受影响用例」那一格**同一份口径**，
不另算一次（改名的旧路径也在面里，见 `scripts/affected-tests/affected-tests.mjs`）。

`--base` 形态下有**两处与本地形态不同**，而两处都因为「平台上没有那件东西」：

- **壳时效不判**：判据比的是「编出来的 exe 比源码旧」，而平台检出里**没有**编出来的壳
  （exe 不入库）。硬判的结果是「这个 PR 只要碰了壳就必红」，而那条红与代码无关 ⇒ 改成
  **不判并说出来**（时效判据的对象是本地那个 exe）。
- **cargo 缺失退 2 而不是退 1**：「这台机器上没有 cargo」是「这一格没跑起来」，不是
  「判据判出失败」（§13.5.25 的三态口径）。本地形态保持退 1（那边确实该拦）。

**恒绿的那条不许无声**：本地形态与 `--base` 形态在「没碰壳」时都念一行「本次没有壳改动」
（清单多少条、从哪个判决面来的）—— 恒绿且无声是这一族最贵的形态（判据在场、结论静默
变成放行）。

平台侧那一格（复合档 `重档静态判据`）怎么用这个入口：`scripts/ci/ci-heavy-gates.mjs` 对
「判决面只在本次改动上」的那一族（`hook-steps.mjs` 的 `CHANGED_SCOPED` 名单）**换判决面**
（给它一条基线）；**换不了**（取不到基线）⇒ 那一条**「没判」**，单列退 2，**不许计入「绿」**。
判据见 `tests/ci-heavy-gates.test.ts` 与 `tests/shell-gate.test.ts` 的「`--base` 形态」一组。

⚠️ **换来的那条基线在平台合成的 merge 提交上会多算一遍别人的改动**（的现场，
同一批 PR ）：平台检出的是「本 PR 并进目标分支（那一刻）」的 merge 提交
（读数：`HEAD 86a5a3b8864d (detached)` 而 `CNB_COMMIT = e1f8ea4f…`），而基线是
`CNB_PULL_REQUEST_TARGET_SHA`（`1ec32465`，那天 21:05 的 master）—— 与合成时的目标侧
（`098b860e`，次日 09:56）错位。错位窗口里 `git diff <基线>...HEAD` 的 merge-base 就是
**基线自己** ⇒ 目标分支在这段里自己落地的 `src-tauri` 改动（`b69beea8`）进了本 PR 的改动面
⇒ 要求 `cargo test` ⇒ 那台 runner 没有 cargo ⇒ 退 2。**红与 PR 的代码无关，任何人撞上那个
窗口都会中**，而它的出路只有「去装 cargo」或 `--no-verify`（正是本节第 1 项记的那个失效形态）。

处置与**本地**合并态同源：本地那一半读 `MERGE_HEAD`、只剔除「原样采纳对方那侧」的
（`dropAdoptedShellInputs()`）；平台侧没有 `MERGE_HEAD`，改用**合成提交的父关系**对账 ——
`changed-scope.mjs` 的 `reconcileSyntheticMergeFace()`：`CNB_COMMIT` 是 HEAD 的某一父
（= 这一跑确实是合成的 merge 提交）时，改动面取「第一父..HEAD」（这个 PR 真带进来的），
并把剔掉的条数与其中的壳输入**逐条念出来**。三条「不做减法、照旧判」的边界：
没有 `CNB_COMMIT`（本地 / 手工触发）、HEAD 不是 merge 提交、以及**两段清单对不上账**
（多半是浅克隆：取不到第二父那一侧）。后三条都只把理由念出来 —— 静默丢改动面比误报一条红更贵。

判据见 `tests/changed-scope.test.ts` 的「平台合成 merge 提交上的对账」一组与
`tests/shell-gate.test.ts` 的「平台合成的 merge 提交不许把别人的壳改动算进来」一组
（两边都**真造 git 仓库**：假 git 回放不出 merge 拓扑）。

⚠️ **「换判决面」这一步做漏过一次**（PR 的现场，PR）：`heavyGateArgv()`
对 `CHANGED_SCOPED` 那一族本该挂 `--base <ref>`，而平台侧**本来就没有暂存区** ——
一旦那条参数没挂上，`stagedFiles()` 返回空 ⇒ `touchesShell` 恒假这件事**不成立**
（它恰恰进了 `runGate`），表现是「一条与壳无关的 PR 也判壳门禁」，然后红在
「找不到 cargo」上（那台 node 上 `CARGO_HOME` 配着、PATH 里没有它）。
判据是**范围外的改动面不许触发它**：改 `src/lib/**` / `scripts/**` / `tests/**` 的提交
在 `--base` 形态下必须念「本次没有壳改动」并退 0。

⚠️ **那一格在 GA 上是「在 Linux 上编 Tauri」，而系统库是平台前提、不是判据的事**
（的现场，PR）。`pr-gate.yml` 六个 job 全部 `runs-on: ubuntu-24.04`，
而 ubuntu runner **只预装 `pkg-config`**、不预装 Tauri v2 编译期要的那批系统库
（`glib-2.0` / `gobject-2.0` / `gio-2.0` / `atk` / `cairo` / `cairo-gobject` /
`gdk-pixbuf-2.0` / `pango` / `gdk-3.0` / `gdk-x11-3.0` / `gtk+-3.0` / `dbus-1` /
`webkit2gtk-4.1` / `javascriptcoregtk-4.1` / `libsoup-3.0` 的 `.pc` 描述文件）。
缺了它们，`cargo test` 退的是 **101** —— 那是**编译期**
失败（`glib-sys` 找不到系统库），与「Rust 侧改坏了 / 单测红了」**同一个退码**，
读的人只能靠日志里那行 `pkg-config … was not found` 分出真因。

**这格以前不在 Linux 上跑**：把承重门禁从 CNB 自托管节点（**Windows**，
走 MSVC + WebView2，不需要 glib/webkit）迁到 GA，迁移后 master 上 418 笔提交里没有
一笔碰过 `src-tauri/src/` ⇒ 它在 GA 上**从没真跑过 `cargo test`**。是第一次，
也是第一次踩到这层平台前提（当场红）。

分工是**两半，边界不许越**：

| 谁                                                        | 做什么                                                                                        | 为什么                                                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **workflow 那一层**（`pr-gate.yml` 的 `heavy-gates` job） | 在跑重档之前 `apt-get` 装 Tauri 官方 Prerequisites（Debian/Ubuntu 一栏）那批 dev 包           | 系统库是**平台前提**，不是判据；判据 `sudo` 改本机是错的边界（提交一次就被 sudo 改一次机器） |
| **判据**（`scripts/gates/shell-gate.mjs`）                | 跑 `cargo test` **之前**先 `pkg-config --exists` 探一遍；缺哪个点哪个，并给出「去哪装」的出口 | 判据的职责是**说人话**，不是把 pkg-config 的原始噪音甩给读的人                               |

**探针与编译期同一把尺**：`pkg-config --exists <mod>` —— `glib-sys` 走的就是 pkg-config，
探得过就是编得过。探的是**在不在**（版本够不够由 pkg-config 在编译期按 crate 自己的要求
再问一次，那种失败 cargo 的报错里会点名 crate 与版本要求，不归这一层）。

⚠️ **探的那几个必须是「编译期真会被问到的」，不是「官方清单里有的」**（的
现场，PR 的第二层根因）。 照 Tauri 官方 Prerequisites 的库清单写探针，而那
四个**注定永远报缺**：`rsvg-2.0` 名字就错（发行版实名 `librsvg-2.0`）且依赖图里无人
链接 rsvg；`xdo` 不在依赖图（`muda` 的 `libxdo` 是可选 feature，而 `tauri` 依赖 `muda`
时写死 `default-features = false` 且只要 `serde` / `gtk3`）且发行版不提供任何 `.pc`；
`ayatana-appindicator3-0.1` 是 `libappindicator-sys` **运行期** `dlopen`（它没有
build.rs）不是编译期；`openssl` 不参与编译（依赖图里只有 `rustls`）。⇒ GA runner 上
apt 明明装成功了、探针仍报「缺库」，那一格对任何碰 `src-tauri/**` 的 PR 恒红。

名单是**穷尽扫描**出来的：Linux 目标依赖图 334 个包、其中 69 个带 `build.rs`，逐个读
build.rs ⇒ 17 个碰 pkg-config；编译期**硬失败**的（缺了必编译不过）正是那 15 个 `.pc`。
另有四处**软失败**不进这一列：`x11` 按 feature 逐个探、而依赖它时一个 feature 都没开；
`x11-dl` 与 `gtk` / `gdk-sys` 各自的 `get_variable` 把错误吞掉了。

**模块 → 提供它的 `-dev` 包**是一张映射表（`scripts/gates/shell-gate.mjs` 的
`TAURI_LINUX_PC_PACKAGES`）：模块名是 pkg-config 的叫法、包名是发行版的叫法，判据给的
出口必须是「装哪个包」而不是「装什么你猜」。workflow 的 apt 清单与这张表**一一对应**
（`tauriLinuxAptPackages()` 是唯一出处），两边脱钩由用例挡：少装一个 ⇒ 探针报缺、
那一格红；多装一个 ⇒ 白付一次 apt。

⚠️ **归因不许与「cargo test 失败」混**：前提没备齐时 cargo **压根没跑**，
说成「失败」会让读的人去修一条根本没执行过的判据（Rust 侧代码是好的，缺的是这台机器的
系统库）。所以那一档是独立的一格（`prereq-missing`），说的是「cargo test 没跑起来：
这台机器缺哪几个系统库」。

⚠️ **退 1 而不是退 2**：平台侧最终都是红（退 2 会被聚合层归进「没跑起来」那一档，
而那一档**只打印标签、不打印判据的输出** ⇒ 真正的原因会整段消失，读的人只看到
「没跑起来」四个字）。这一档必须把「缺哪几个包、去哪装」**露出来** ⇒ 只能走「红」
那条路（红步会打判据输出的头 5 行 + 尾 15 行）。这与「cargo 缺失退 2」不冲突：
那一档是**判据一个字都没打**（探针读数被聚合层吞掉），本档必须把原因露出来。

判据见 `tests/shell-gate-linux-sysdeps.test.ts`（名单 5 条：那四个注定报缺的一个都不许在
名单里 / 编译期真会被问到的 `.pc` 一个都不许少 / 名单无重复 / 映射表的键与名单逐字相等 /
每个模块的提供包都是 `-dev` 包；探针 5 条：非 Linux 不探 / 前提齐不报缺 /
缺哪个点哪个 / 缺时给可执行出口 / 探针用的是 pkg-config 本体；接线 3 条：探针接在 cargo
test 之前 ⇒ 缺前提时 cargo 压根没跑 / 归因是「没跑起来」而不是「失败」 / 真失败那一档仍
说「失败」；workflow 4 条：装库那一步在重档之前 / apt 清单与映射表逐字对应 / 装的是 dev
包 / 用 sudo apt-get）。

**真实窗口行为那一层**：`cargo test` 测纯函数、源码形态判据测「代码长什么样」，
都回答不了「窗口到底有没有抢到前台 / 任务栏还在不在闪」。这一层由
`pnpm shell:smoke`（`scripts/devtools/shell-smoke.mjs` → `scripts/devtools/win32-shell-smoke.py`，只吃
Python 标准库，与 `win32-window-focus.py` 同族）在**真实 Windows 会话**里跑 release 版
`app.exe`（双击等价，走壳自编排 → 启动器 → dev server → 启动页 → 主窗交接的完整用户路径），
按启动时序串行验五个场景：① `COMFYAPP_FOREGROUND=0` + 启动页出现后把前台切走 ⇒ 主窗
安静进任务栏（前台在别的进程、日志走「只显示不激活」那一档）；② 交接完成后观察窗内
**前台不翻转、无新 `activated`**——交接后仍可能有零星自动显示**尝试**（dev 模式就绪
重导航等），幂等闸会把它们拦成 `reason=already_shown`，窗口动作一次都不重放；
③ 二次启动 ⇒ 单实例焦点等待者以 `request_focus=true` 激活主窗、第二份进程即退；
已聚焦再起一份 ⇒ 前台不丢、窗口不重 show；④ 激活日志在场（源码里它紧随
`FlashWindowEx(FLASHW_STOP)`）且全程无 `foreground request not granted`
—— ⚠️ Win32 没有「查询闪烁状态」的公开 API，这一格只能靠壳日志交叉印证，读不出真值
不硬造；⑤ 优雅关闭后读退出诊断 `window-show diagnostics at exit`，钉两件事：
`focus_granted` 恰好等于显式唤起那两次（重挂多问不会再加），且
`attempts = 1（交接，走「只显示」档）+ focus_granted + auto_show_skipped`——每个显示
尝试要么给了前台、要么被幂等闸跳过，一笔都对上账（运行期计数信号 与壳日志
交叉印证）。

它是**人工 / 按需档**，不进提交钩子：要在真实桌面会话里起 GUI 进程、依赖本机已重编的
release 壳与可用 Python（前提不成立退 2 并指路）；回收走 `scripts/reap-process.mjs`
（硬规则 3 的非 TS 宿主入口）。失败读数逐条落 stdout，可直接贴进 Issue。

#### 11.10.4.1 cargo 的取证：回退面要真的命中，且「装在哪」不许只从环境变量推

`findCargo()` 第一条判据是 `whichCommand("cargo")`（只认 `PATH`），回退面是 rustup 自己
说得出的有限几处（`CARGO_HOME/bin` → rustup `settings.toml` 记着的 `cargo_home/bin` →
`~/.cargo/bin` → `~/.rustup/toolchains`）。平台侧那道题**只能**靠回退回答：`.cnb.yml` 给
那一格配了 `CARGO_HOME` / `RUSTUP_HOME`，而 runner 走**服务账号会话**、`PATH` 是固定的，
不会因为变量给了就长出 `$CARGO_HOME/bin`。

**候选表有两条来源，缺一条就是「装好了探不到」**（的现场：真路径
`G:\.cargo\bin\cargo.exe`、而探针说三处全空）：`CARGO_HOME` 是**用户级**变量，判据所在的
会话里通常是空的 —— 只从环境变量推落点的话，`$CARGO_HOME/bin` 那一处会随变量一起消失，
而「装在那个用户的 `.cargo\bin`」与「没装」在结论上逐字同形。所以另一条来源是 rustup 自己
记着的事实：`$RUSTUP_HOME/settings.toml` 的 `cargo_home`（`RUSTUP_HOME` 未设时读
`~/.rustup/settings.toml`），以及 `USERPROFILE` / `HOME` 与 `os.homedir()` 不一致时的另一种
`~/.cargo/bin` 写法。两路都只产出**有限几个候选目录**，一个字节也不递归。

所以三件事各有一条判据（都在 `scripts/gates/shell-gate-cargo.mjs` 里，`shell-gate.mjs` re-export；
回归见 `tests/shell-gate.test.ts` 的「CARGO_HOME 的落点要真的进判据」与「「装在哪」读 rustup
记着的事实与用户家目录」两组）：

- **值的形状不许决定命不命中**：`CARGO_HOME` 带引号（`"G:\.cargo"`）、带尾分隔符、
  或写成相对路径时，解出来的必须还是同一个落点（`cargoHomeValue()` 是唯一出口）。
- **「装在哪」读事实，不只读变量**：`settings.toml` 里那一行、以及用户家目录的另一种写法，
  都要能真的把 cargo 找出来；读不到 / 没那一行 / 值是空串 ⇒ 这一处不探（判据一个字不改）。
- **找不到时要说得清探了哪几处**：`findCargoLookup()` 交出 `probes`（每一处的
  `hit` / `absent` / `unreadable` / `empty`），那句话把它们逐行念出来，并把
  **「目录不在」与「目录在但读不了」分开** —— 后者是执行账号的读权限问题，
  不是「再装一遍工具链」。全落时那句要说「没装 / 装在别处」，下一步是 `where cargo` 核一次。

⚠️ **「全部没命中」那一支的用例，必须把每一处候选都注入掉**：
`findCargoLookup()` 的 `home` 是**可注入入参**（默认 `os.homedir()`），而第三、四处候选
（`rustup 记着的 cargo_home`、两个 `~/.cargo/bin`、`~/.rustup/toolchains`）**全从它派生**。
那条「找不到时要说得出探了哪几处」的用例过去只注了 `PATH` 与 `CARGO_HOME` ⇒
在**装过 rustup 的开发机**上 `~/.rustup/toolchains` 必然命中、这一格恒红
（当场读数：`expected 'C:\Users\<用户>\.rustup\toolchains\stable-…\bin\cargo.exe' to be null`），
而在 runner 的服务账号下那个目录不存在、它反倒恒绿 ——
**「本地红 / 平台绿」这种方向相反的组合最容易被读成「我这边环境坏了」而没人立案**。
根因不在判据（加第三处候选是对的），在**加候选时没同批改用例的输入面**。于是两句话：

1. 判据新增一处**来自环境的候选** ⇒ 同批把「全部没命中」那一格的注入面补齐，一处不落；
2. 那一格还要**自证注入生效** —— 本仓的形状是断言 `probes` 里有一处的 `detail` 带着注入的
   家目录路径。少了它，在**没装那个工具**的机器上把 `home` 改回默认照样绿，
   隔离的丢失又是静默的（这一族同 §11.16.1 那条「契约跟着实现走」是一个道理）。

**这条刻意不新写门禁**（§12.20）：它判的是「用例注入得全不全」，而静态扫会把同文件里
**刻意走真实宿主**的那两格（`findCargo()` 不注入）一起误报成违规 —— 那两格买的就是
「本机探针不空转」，不是「造出另一台机器」。

**仍然是人工的**（没有判据，别当成已闭环）：

```
✅ src-tauri 改动后启动冒烟通过（启动 / 协议 / 清理 / 日志出口，清单见 11.10.1）
✅ 业务仍由 Web 层测试覆盖（pnpm test / pnpm test:e2e 不受影响）
```

改动 `src-tauri/**`、`tauri.conf.json`、`splash-assets/**` 后未重编壳视为不合格
（对齐仓库根 [AGENTS.md 硬规则 5](../../AGENTS.md)）—— 这一句现在由上面第 2 项在提交时拦，
不再只靠人记。

---

### 11.11 可观测/日志契约（Logging Contract）

> 商业级要防「静默失败」：日志/错误/会话这些横切面一旦格式漂移或被误改，
> 排查与告警会集体失明。为此把关键契约固化成自动化测试，格式或边界被改坏时由门禁拦截
> （本地 `pnpm exec vitest run` 与 `.githooks/pre-commit`，见 11.7）。

**契约测试落点**（与 11.5 埋点纪律同源，扩展为「代码即契约」）：

| 契约                      | 测试文件                                         | 断言要点                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pino 输出格式             | `src/lib/core/pino-contract.test.ts`             | 每条日志是单行合法 JSON，含 `level/time/msg` 标准字段，采集端可直接解析分流                                                                                                                                                                                                                                      |
| pino 脱敏                 | 同上                                             | `password/token/secret/apiKey/req.headers.*` 落 `[Redacted]`，明文绝不出现在日志行                                                                                                                                                                                                                               |
| PII/prompt 原文不落盘     | 同上                                             | `prompt/negativePrompt/email/phone` 默认脱敏，即便代码误塞进结构化字段也不泄露（把 11.5 纪律下沉到日志层兜底）                                                                                                                                                                                                   |
| auth/会话边界             | `src/server/api/trpc.test.ts`                    | better-auth 未登录 → `ctx.user=null`；会话命中已有/新邮箱 → 取库中或自动建号                                                                                                                                                                                                                                     |
| authedProcedure demo 兜底 | 同上                                             | `ctx.user=null` 时注入 `demo@comfy.app`，本地单用户可用                                                                                                                                                                                                                                                          |
| rateLimitedProcedure 分支 | 同上                                             | 同 key 超窗返回 `TOO_MANY_REQUESTS`；不同 key 独立计数                                                                                                                                                                                                                                                           |
| 错误上报不静默            | `src/server/lib/audit.test.ts`                   | 敏感操作审计写库失败仍 `logger.error("audit_write_failed")`，杜绝把错误吞掉                                                                                                                                                                                                                                      |
| 线上列集 ↔ 前端镜像       | `tests/task-list-wire-contract.test.ts`          | 真 handler 的返回过一次 JSON 传输再比列：镜像声明的列线上都在发（少一列就是契约分叉），且线上列**不被逐字复制**（镜像是收窄）—— 症状是「下载按钮一次没出现过」这类不报错的空数据                                                                                                                                 |
| 同上（第二格）            | `tests/task-detail-images-wire-contract.test.ts` | `task.detail` 的 `images`：客户端读的那三列必须在关系装载行里；列改名时红的必须是「缺列 + 空相册」两个看得见的结论。两份共用 `tests/helpers/wire-contract.ts` 一份实现（`throughJsonWire` + `missingFromWire`）                                                                                                  |
| 长轮询信封 ↔ 收窄         | `tests/comfy-state-envelope-contract.test.ts`    | `/api/comfy/state` 真发出的那一笔，必须被 `"use client"` 那份手写收窄**原样**交给订阅者（`toEqual` 一个都不能差）；线上少发/改名一列时，红的必须是「一帧都不交」而不是「交出一个 `detail: undefined` 的半成品」——两边各自的原有用例（一边 `toMatchObject` 只点两列、一边喂自己手写的夹具）对这两种漂移都没有反应 |

| REST 错误出口日志分级 | `src/server/lib/error-response.test.ts` | `≥500` 必落 `logger.error`（带原始 err 与 stack），`4xx`（含 401）只落 `debug` 不进告警面；响应体仍不下发 stack——错误出口的唯一形态同时是日志漏斗点 |
| tRPC 错误日志分级 | `src/server/api/trpc.test.ts` | `INTERNAL_SERVER_ERROR` 升 `error` 并带 stack；其余客户端错误维持 `warn`；`UNAUTHORIZED`/`FORBIDDEN` 是预期内拒绝、一条不记 |

**单点事实来源**：redact 路径集中定义在 `src/server/lib/logger.ts` 的
`REDACT_PATHS`，并经 `createPinoLogger({ destination })` 让契约测试与生产共用
同一份配置——格式/脱敏只在 logger.ts 一处定义、处处一致。

**纪律（不可测试的部分靠 review 兜底）**：日志契约能机械拦截「敏感字段落盘」，
但「代码主动往日志塞 prompt 原文」这类行为仍主要靠 11.5 的 review 纪律约束；
契约测试把「一旦误塞会原样落盘」这一事实钉死，提醒调用方保持克制。

---

### 11.12 本地一键质量门禁（非开发人员可用）

> 开发人员跑 `pnpm typecheck` / `pnpm exec eslint` / `pnpm test` 已经顺手；但对
> 非开发人员（验收、QA、桌面打包复查），一串命令门槛太高。仓库提供**可双击运行的
> 质量验证脚本**，把这些门禁做成黑盒：双击即跑、绿/红一眼可见。

#### 用法

在项目根目录双击（或命令行执行）：

```
双击 tools/start/verify-quality.ps1                       全部三项：typecheck → eslint → vitest
pwsh -File .\tools/start/verify-quality.ps1 -Mode typecheck   仅类型检查（tsc --noEmit）
pwsh -File .\tools/start/verify-quality.ps1 -Mode lint        仅 ESLint（零错误零警告）
pwsh -File .\tools/start/verify-quality.ps1 -Mode test        仅 vitest（自动排除"已知基线失败"文件）
```

**只想跑测试时用 `tools/start/run-tests.ps1`**——门禁是「三项一起跑」的黑盒，
日常改一处代码想只跑一个文件、想复现基线失败、想用 vitest 自己的开关时它都不合适：

```
双击 tools/start/run-tests.ps1                              全部测试（排除"已知基线失败"文件）
pwsh -File .\tools\start\run-tests.ps1 -Full                连"已知基线失败"文件一起跑（复现基线失败）
pwsh -File .\tools\start\run-tests.ps1 src\lib\media.test.ts   只跑指定文件
pwsh -File .\tools\start\run-tests.ps1 -- --reporter=verbose  透传 vitest 参数（`--` 前后一视同仁）
```

分工：`verify-quality.ps1` = 提交前的三道门禁；`run-tests.ps1` = 开发过程中的单测红绿循环。
后者**指定了测试文件就不再追加排除项**——传了具体文件还去 `--exclude`，只会变成
「我明明指定了它却不跑」。逻辑脚本 `scripts/affected-tests/run-tests.ps1` 与门禁共用同一份
`KNOWN_FAILED_FILES`（单点定义在 `scripts/gates/quality-gate-shared.mjs`，不另抄一份 —— 从
`.ps1` 源码里正则解析那份清单曾让「改一次写法」变成「排除项静默返回空数组」，
红/绿从此不可归因，见 §9.5 与 `scripts/gates/check-ps1-consistency.mjs`）。

前置条件：

- 首次双击前需完成一次性文件关联（Windows 默认双击 `.ps1` 是「用记事本打开」而非执行）：
  右键 `scripts\devtools\enable-ps1-double-click.ps1` →「使用 PowerShell 运行」。
  详见 launch-and-build.md §8。
- 已装 Node + pnpm，且已在根目录执行过 `pnpm install`（脚本会探测 `node_modules\.bin`，
  未装会给出明确提示而非一串看不懂的报错）。
- **依赖与 lockfile 脱节时会先被拦下**：拉取更新若新增/删改了依赖却没重装，老代码里
  import 的包（如 msw）在新 `node_modules` 里不存在，各项门禁会各自抛一串晦涩的
  `Failed to resolve import xxx`。`quality-gate.mjs`（Windows 薄入口 `quality-gate.ps1`
  转发它）开跑前会对比仓库根 `pnpm-lock.yaml`
  与 `node_modules\.pnpm\lock.yaml`（pnpm 保存的「最近一次成功安装」快照），不一致即判定
  依赖陈旧，直接给出中文提示并退出，指引执行 `pnpm install`（或重跑 `run-local.ps1`）。
  `scripts/devtools/prepare-local-run.ps1` 的依赖检查同样并入该判定，双击 `run-local.ps1` 遇到
  陈旧依赖会主动补装，不再误跳过。参考 `docs/guides/sync-after-pull.md`。
- 桌面壳（`src-tauri/**`）相关改动另走 Tauri 壳冒烟门禁的单独路径（见 11.10 壳小节
  与 launch-and-build.md §5），不并入这套 Web 层质量脚本。

#### 这套脚本守什么

| 门禁项    | 底层命令         | 说明                                                                                             |
| --------- | ---------------- | ------------------------------------------------------------------------------------------------ |
| typecheck | `pnpm typecheck` | `tsc --noEmit` 全量                                                                              |
| lint      | `pnpm run lint`  | 零错误零警告（对齐 11.7，`--deny-warnings`）；扫描范围与规则面见 `oxlint.parity.config.mjs` 顶部 |
| test      | `pnpm test`      | 全量 vitest，**默认排除已知基线失败文件**                                                        |

**为何 vitest 默认排除"已知失败"**：历史上 task/generate 两个 router 集成测试在
master 基线可复现地失败（与当次改动无关）。若不加隔离，非开发人员一键验证会看到
红色却无法判断是不是自己引入的。脚本把这类文件登记在 `KNOWN_FAILED_FILES`，默认
跳过并单独打印，保证其余用例全绿=可信信号。

> **这张清单现在为空**（终态）。它 2026-09-27 一度有 5 项，全部是「别线的红挡住提交
> 钩子的**增量测试层**」（规范 13 `scripts/affected-tests/affected-tests.mjs`：import 闭包会把别线的红拉到无关提交面前），
> 按机制登记、按机制打印，**每一条都写归属与「别处更强的执行者」**。之后被清空 ——
> 留着比红更糟：**红会挡住提交，静默跳过什么都不会说**，而粒度是文件，一条过期登记
> 会把整个文件的断言从增量面摘掉。
>
> 第一个被删的是 `tests/theme-token-single-source.test.ts`，它留下的教训单独写在这：
> 登记它时给的理由是「裸自定义属性白名单少一条登记」，而**那条理由当时就不成立** ——
> 真正的红因是全库扫描型用例的耗时（8.25s，其中扫描 6.7s）顶到了那时默认的 5s
> `testTimeout`，而它单独跑一直全绿。字阶档 `--text-` 由该线补进白名单、超时预算由
> §11.13 收掉之后就再没红过。**登记理由必须是复算过的事实，不能是「看起来像的原因」** ——
> 理由写错的例外项比没有例外项更糟：修好了也没人来删，同时骗过两个人。
>
> ⚠️ **清空时把「在谁的检出上跑」当成普适事实，会留下反向的坑**（实测，别线）：剩下 4 项
> 里壳与启动器那 3 个文件按 §13.6.2 串行复算确为绿；而
> `tests/turbopack-tracing-excludes.test.ts` **在带 `.next/standalone` 的检出上当时仍然真红**
> （1 败 19 过）—— 它判绿是因为那次复跑**没有本地产物**，用例按既有设计自行跳过。
> **同一条判据换台机器结论相反**，这种「依赖磁盘状态」的产物侧用例（同类的还有
> `check-standalone-contents.cjs`）复算时必须先说清 `pnpm build` 跑过没有；
> 判它绿之前，先确认它有没有真的跑。
>
> **这一类现在有登记表**：`tests/conditional-skip-registry.test.ts`（登记在提交前的固定守护
> 清单里，每次提交都跑）要求每一处条件性 skip 都写明**档位**（`env` 缺工具 / `platform`
> 平台分叉 / `artifact` 缺构建产物 / `manual` 人工挂起）**+ 理由 + 站点数**，产物档那几条
> 必须点名「要先 `pnpm build`」。偷偷多一处没登记的 skip、或登记了却把站点删掉，都在这里
> 变红 —— 于是「全绿 + `N skipped`」里的每一处都能查到它为什么暗、在谁的机器上暗，
> 报数不再依赖人记得住这一节。
>
> **两条附在该项上的说法都要撤回，它们是同一个错的两个面**（2026-09-28 结案时实测）：
> ① 当时把红归因成「产物里带着 `node_modules/pino-*/docs/*.md` 那批漏项、缺一条
> `./node_modules/**/docs/**` 的 excludes」—— 补上那条 excludes **实测一个文件都不减**
> （excludes 对「全项目 tracing」带进来的整目录条目不做减法，机制见
> [launch-and-build §7.2 第三件事](launch-and-build.md)），减法只在产物层显式删除里发生；
> ② 那个「484 份依赖包文档」本身是**穿符号链接数出来的假账** —— standalone 的
> `node_modules/<pkg>` 是指向本仓库 pnpm store 的链接，产物里的真文件是 0，数到的是开发机
> 的内容。**归因写成「看起来像的原因」，修法就会跟着错一轮。**
>
> 再要登记前先做两件事：① 按 §13.6.2 在干净 master 上复算，确证是别线的红、不是本次
> 改动引入；② 想清楚那条门禁在别处有没有更强的执行者。清单与这段口径的权威副本是
> `scripts/gates/quality-gate-shared.mjs` 的文件头注释。
>
> **本题材的第三次登记留下的教训与前两次不同档**：`tests/theme-dark-token-cascade.test.ts`
> 的登记词把根因写成了「产物里没有 `.bg-card` 规则」，而实测那条规则一直在，
> 真因是**判据自己的白名单漏了第三种拼法**（`var(--color-card)` 不在 `var(--(card|color-surface))`
> 里）。也就是说：**这条断言在白名单被写下的那天起就不是「性质」而是「拼法的枚举」**，
> 而枚举的漏项与业务回归长得一模一样，没人能从报错里读出「这是判据自己的问题」。
> 它再次印证上面那句「登记理由必须是复算过的事实」—— 而这一轮把它变成了机器判据
> （见本节下面的「第 3、4 条现在不再是靠人记得」），不再依赖下一个人记得较真。

> **登记进 `KNOWN_FAILED_FILES` 的代价要一并认**：`verify-quality.ps1` 的「绿」
> 与全量 `pnpm run test` 不是同一口径 —— 登记项全量模式会跑红（ 已确认
> 这类历史失败，如 `use-workflow-save.test.ts` 的 `mutate` 断言，另立 Issue 修）。
> 因此「先登记、下轮再修」会让两边长期不一致，登记时**同时写明谁来修**。

#### 新增验证怎么补充（持续维护口径）

1. **新增测试**：只需把测试文件放进 vitest 默认 include（`src/**/*.test.{ts,tsx}`），
   `test` 模式自动收录，**无需改脚本**。
2. **新增一条门禁项**（如 oxfmt、build、新契约测试命令）：编辑
   `scripts/gates/quality-gate.mjs` 的 `GATES` 表，按既有条目格式追加；Windows 薄入口
   `scripts/gates/quality-gate.ps1` 只转发 `--mode`，把新档名同步补进它的 `ValidateSet`
   （`tests/ps1-consistency.test.ts` 对账两侧集合）；入口 `tools/start/verify-quality.ps1` 无需改动。
3. **既有失败被修复**：把该文件从 `KNOWN_FAILED_FILES` 删除，让它回到门禁里被强制
   拦截，避免悄悄退化。
4. 约定：`KNOWN_FAILED_FILES` 只放"确证与本次改动无关的历史基线失败"，任何新失败
   都必须让脚本红起来；不许随手把失败塞进例外列表。

**第 3、4 条现在不再是「靠人记得」**：`scripts/gates/check-known-failed-stale.mjs`
在 pre-commit 的 D 组里判两头 ——

| 判什么                                 | 为什么                                                                                                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 登记项指向的路径**存在且被 git 跟踪**  | 文件被删/改名/搬目录之后，那条排除项就成了一个**永远匹配不到任何东西**的字符串：静默失效、表面上一切正常。同族现场是从 `.ps1` 源码正则解析这份清单（改一次写法就返回空数组） |
| 登记项**真的还红着**（真跑那几个文件） | 这是「过期」的本体。一条登记之所以有资格存在，仅因为它复现得出别线的红；一旦变绿（别线修好了它），「留着」就只剩「把整个文件从增量面摘掉」这一个效果                         |

**它刻意不判「登记词里写的根因对不对」**：那是一句自然语言，无法观测。上一条现场里
登记词就写错了（写成「产物里没有 `.bg-card` 规则」，实测规则一直在、是判据自己的
白名单漏了第三种拼法），而**写错理由的例外项比没有例外项更糟** —— 修好了也没人来删，
同时骗过两个人。机器判不了散文，但能判**结论**（它现在还红吗）；结论错了散文必然跟着错。

代价口径（`scripts/affected-tests/affected-tests.mjs`）：清单为空是**常态**，此时本步零耗时零输出直接退出；非空时才真跑，
而清单按定义只有个位数条目 —— 跑的是那几份文件，不是全量。

⚠️ **本判据本体第一版自己就踩了它要拦的那个坑**（留在这，因为它是最贵的一条教训）：
第一版用 `--reporter=basic` 起 vitest，而这个名字在 vitest 5 已被删 ⇒ vitest 以
`status 1` 退出、**一行用例都没跑**，而判决把那个 1 读成了「登记项还红着」，给出一个
假绿的 `[ok]`。根因是**退出码同时承载两种截然不同的事实**（「跑完且红」与「压根没跑」），
只读它必然把后者读成前者；而 `spawnSync` 的 `error` 守卫抓不到它 —— 子进程**正常退出**了，
只是退非零。⇒ 「跑过」这个读数必须来自 vitest 自己写下的结构化产物（JSON 结果文件 +
里面有用例数），不能来自退出码。两条反假绿用例（起不来 / 零用例）与 `--self-test`
都钉着这一条。

##### 11.12.1 「空表是终态」留下的那一档，现在有了执行者

上一节那句「清单为空是常态、零耗时退出」是**代价的正确取舍**，但它同时留下一个空档：
**判据的「真跑那一档」在干净仓库上从来没有被执行过**（空表 ⇒ 直接 `return 0`），
而它唯一的自证入口 `--self-test` **一个执行者都没有**（全仓 grep 不到调用点）。
这与 13 §13.5.25 那句「按需跑是没有执行者的话」是同一族：**机制在场、没人敲它。**

两个洞都是实测出来的，而且**各自的盲区互为补集** —— 所以两个都得有执行者：

| 变异（真跑过）                                         | `tests/known-failed-stale.test.ts`           | `--self-test`               |
| ------------------------------------------------------ | -------------------------------------------- | --------------------------- |
| `--reporter=json` 改成 `jsonx`（模拟 vitest 升级改名） | ✅ **11 条全绿**（用例喂夹具，看不到真命令） | ✅ 当场红                   |
| `judgeStillFailing` 改成恒 `return { exitCode: 0 }`    | ✅ 红（喂夹具，抓得到）                      | ❌ **假绿**（旧版只有红侧） |

第二条暴露的是自证自己的缺陷：它原本只验「红的那条判成红」——而**放行是判据的默认
动作**，判据恒放行时红侧当然也放行。能证明它**还会拦**的，只有一条它必须拦下来的输入。
所以自证现在同一次真跑里放**两只探针**：红侧（必然红 ⇒ 判据必须说「还红着」）+
绿侧（必然绿 ⇒ 判据必须说「已经过期」，**对照组**），代价不翻倍。

执行者是新门禁 `scripts/gates/known-failed-selftest-gate.mjs`（pre-commit D 组），与
`shell-gate.mjs` **同形**：触发面窄（只碰了这套机制本身才做事 ——
登记表 / 判据本体 / 钩子接线），普通提交零输出零耗时；命中才付一次真跑（实测 ~0.9s）。
它判的不是「你有没有手跑自证」（一句无法观测的话），而是**这次改动有没有带着一个
还活着的「真跑那一档」进历史**。

顺带收紧了判决的口径：清单非空时它是**多条**，而原先读的是**整场退出码**（「有没有
任意一条红」的粗糙代理）—— 一条红会让同批里已经全绿的条目也被判成「还红着」，于是
**「该删的过期登记」正好判不出来**，与本判据的立案动机正面冲突。现在逐份读
`testResults[].status`（vitest 写的是**绝对路径**，登记表写的是相对路径，判决里归一化比对）。
