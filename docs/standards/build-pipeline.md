# 构建流水线与产物（launch-and-build 分篇）

> 本分篇承接 [launch-and-build.md](launch-and-build.md) 的对应章节；工具链钉死项与章节索引见主文档。

## 7. 构建流程

| 场景                                                  | 命令                                                                                                                                                                                         | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 只改了 Rust 壳 / 窗口配置 / 启动页                    | `cd src-tauri && cargo build --release --features custom-protocol`（Windows 上 `;` 亦可）                                                                                                    | **必须带 `--features custom-protocol`**（见 §5「启动先看到 Edge 错误页」条目：不带会把启动页导航到 devUrl 且资源不内嵌）；增量编译约 1 分钟；启动器预检会提醒壳过期。注意：裸 `cargo build` 要求 `src-tauri\binaries` 已有 Node sidecar（`tauri.conf.json` 的 externalBin 在编译期被校验，缺失即 panic）——缺失时先跑一次 `tools\build\build-tauri-release.ps1` 自动补齐，见 §5 对应条目                                                 |
| 生产构建（standalone，**不出安装包**）                | `tools\build\build-standalone.ps1`（内部 `pnpm tauri build --no-bundle`）                                                                                                                    | build-desktop.mjs 组装 static（含体积护栏 1.5GB + 装配后再数一次产物，§7.6「装配之后必须再数一次产物」）+ Node sidecar，再 `pnpm tauri build --no-bundle`。`--no-bundle` 那一档**不产 nsis/msi** —— 只要「能跑的壳」时走这条                                                                                                                                                                                                            |
| 桌包成品（**含安装包**）+ 发布到项目内 `dist\desktop` | `tools\build\build-all.ps1`（`pnpm tauri build`，无签名私钥时自动补 `--config src-tauri/tauri.updater-off.conf.json` → `node scripts/build/publish-desktop-bundle.mjs --root dist\desktop`） | 发布那一格是**本地唯一入口**（§7.7；平台侧自 起走 GA 的 artifact + 滚动 Release，不跑它）。收尾报各步与总耗时（§7.0），并把安装包拷到项目内 `dist\desktop` 留最近 2 份（：本机自己的包不落常驻目录）。**过去这一行写的是「build-standalone → build-tauri-release → build-all 出安装包」，而 `build-all` 当时只跑 `cargo build`（产不出安装包）—— 正文与代码不一致，§7.7 那批把它改齐了**                                                |
| 前端/standalone 体积分析                              | `pnpm analyze`（`next analyze`，Turbopack 内置分析器）                                                                                                                                       | `scripts/gates/check-bundle-budget.cjs`（读 `.next/analyze/**`）                                                                                                                                                                                                                                                                                                                                                                        | 构建期走 Turbopack 内置 `--analyze`（`pnpm build` 默认带 `next build --analyze`）；预算门禁读 `--analyze` 落盘的 `.next/analyze/client` 逐资源清单（`check-bundle-budget.cjs`），只在有基线时阻断回归 |
| App Router 请求诊断（dev）                            | `pnpm exec next experimental-request-insights list` / `get <id>`（Next 16.5）                                                                                                                | 只在 `next.config.js` 的 `experimental.requestInsights: IS_DEV` 打开时记录；回答「这条慢请求时间花在编译 / RSC / 数据哪一段」。生产构建关，不改变产物；dev server 起来后先访问目标路由再 list。                                                                                                                                                                                                                                         |
| 路由类型检查（typedRoutes）                           | `pnpm typecheck`（前置 `next typegen`，链为「清陈旧 → 生成 → `tsc --noEmit`」）                                                                                                              | Next 16 顶层稳定键 `typedRoutes: true`：`Link` / `router.push` 的内部路由按生成的路由表做编译期校验。`next typegen` 把 `routes.d.ts` / `link.d.ts` 写到 `.next/types`，干净检出（没有 dev 生成的 `.next/dev/types`）也有；`tsconfig.json` 的 include 必须覆盖 `.next/types/**/*.ts`，否则 `link.d.ts` 进不了程序、开关静默失效。契约测试 `tests/next-typed-routes.test.ts`。                                                            |
| Cache Components（**当前关闭**）                      | `next.config.js` 顶层 `cacheComponents: false`                                                                                                                                               | 逐请求 nonce CSP 要求页面逐请求动态渲染，而 PPR 的静态壳在构建期生成、脚本标签拿不到请求 nonce（Next 官方明确 PPR 与 nonce CSP 互斥）⇒ 关闭 Cache Components / PPR 以保住既有严格 CSP。原迁移约束（路由段配置清理、请求时 GET 显式 `await connection()`）仍保留并继续有效。契约测试 `tests/next-cache-components.test.ts`。                                                                                                             |
| 前端 bundle 体积预算（判定档）                        | `pnpm check:bundle`（`node scripts/gates/check-bundle-budget.cjs`；也挂在 `pnpm build` 收尾）                                                                                                | client chunk（`.next/static/chunks` 下 `.js`）的 **gzip 总量 + 文件数**棘轮，基线 `scripts/gates/.bundle-budget-baseline.json`（另存逐文件 `sha256` 指纹，只服务诊断：诊断按**内容**对齐，同内容换名不计变化）。量的是**默认 Turbopack 链**的产物（与 `pnpm analyze` 的强制 `--webpack` 别混着比）；抬高基线要在 PR 里贴 before/after 两档读数 + 理由，**由造成这批字节的那条 PR 同批** `--allow-increase --update`。规范 13 §13.5.25。 |
| 页面级运行时读数（e2e 档， 的右半边）                 | `pnpm test:e2e`（随全量 e2e 一起跑；`e2e/runtime-budget.spec.ts` + `e2e/support/runtime-budget.ts`）                                                                                         | 首页 `/workspace` 首屏的 `loadEventEnd` / `FCP`，口径是**每轮开新 page + 弃前 4 轮取 `min`**（同一 page 反复导航时 FCP 结构性缺失，成因与实测见规范 11 §11.8.1）。阈值 = 基线 × 2，基线读数与口径常量同源（`e2e/.runtime-budget-baseline.json`）。**不新增档/账/入口** —— 与全量 e2e 是同一笔开销（起 webServer + 浏览器）                                                                                                              |
| 重新打包双击启动器（**已废弃**）                      | —（Python 启动器与打包链已随那次收口删除）                                                                                                                                                   | 现在双击的就是 `src-tauri\target\release\app.exe` 本身                                                                                                                                                                                                                                                                                                                                                                                  |
| 开发者工具箱（逐条命令）                              | 见 `tools/README.md` 的入口表                                                                                                                                                                | `tools/` 下的启动入口                                                                                                                                                                                                                                                                                                                                                                                                                   | 两列工具：运行类（启动开发环境/打包）调 PS1 或 `pnpm`；检查类（`pnpm run test` / 门禁 / `tsc --noEmit`）一键跑并把完整输出写入 `log/`                                                                 |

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
`src-tauri\target\{release,debug}\app.exe` 是否正被运行中的桌面壳占用：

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

#### 7.1.1 产品版本号：三处手工重复，靠判据守相等（阶段三 D7）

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

#### 7.1.2 产物目录占用的通用出口（遗留能力）

原先这一节讲的是「打包启动器前的占用检查」：`build-launcher*.ps1` 的产物是**整个目录**
（onedir 布局），`Remove-Item -Recurse -Force` 删不掉被运行中进程映射的 `_internal\*.dll`。
**那条链路已随 Python 启动器整体删除**，不再有「第二层 exe 的产物目录」，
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

**平台边界**：官方发布与自动更新仅支持 Windows。`src-tauri/tauri.conf.json` 的
`bundle.targets` 收敛为 `nsis` + `msi`；`package-desktop.yml` 只跑 `windows-2022` 并只产
Windows 安装包；`scripts/build/update-manifest.mjs` 只收集 Windows NSIS / MSI 的清单条目。
Linux 本地构建需显式 `--bundles deb,rpm,appimage`（见
[跨平台模式](windows-and-cross-platform.md#93-桌面壳的跨平台pnpm-tauri-build)），这些包
只用于本地自测，不属于官方发布或自动更新通道，也没有更新清单条目；macOS 桌包尚未实测。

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
- **发布构建**：`package-desktop.yml` 是 nightly/更新发布通道，缺 `TAURI_SIGNING_PRIVATE_KEY` 时「解析更新签名私钥」
  步骤直接失败，不以无签名配置降级为绿色任务；发布构建产出安装包与 `.sig`，上传 Release 前逐个校验
  安装包的 `.sig` 存在，缺失即拒绝上传，避免未签名产物以 `--clobber` 覆盖 `latest.json` 引用的签名资产。
  无签名本地构建仍可使用 `src-tauri/tauri.updater-off.conf.json` 或 `tools\build\build-all.ps1`，但不会进入 nightly 发布。
- **本地构建也有同一条出口**：裸 `pnpm tauri build` 在**打完包之后**才发现签不出 `.sig`、
  停在 `Error A public key has been found, but no private key` 退 1（包在、退码红）。本机没有私钥时
  带 `--config src-tauri/tauri.updater-off.conf.json`（或走 `tools\build\build-all.ps1`，它按
  `TAURI_SIGNING_PRIVATE_KEY` 是否置着自动补这把旗标）；有私钥就裸跑，产出 `.sig`。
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
- **回滚能力边界**：官方发布只走 Windows，Windows 的 MSI / NSIS 被动安装器本身没有「新版本启动失败
  N 次自动回退」的 API，壳侧在 `src-tauri/src/updater_rollback.rs` 实现了应用层回滚。安装前备份
  主 exe + node sidecar + `static/` 完整载荷，并写入带文件大小 / SHA-256 的备份清单与 pending；
  回滚点准备失败默认阻断安装，用户明确确认后才可继续，继续后设置页展示完整警告并将警告持久化到
  下次启动，非 Windows 成功安装只提示点击「重启应用」，不自动重启。新版本在 `run()` 早期
  （`Builder::build` 之前）计入启动失败，连续启动达到失败阈值时由 helper 恢复整份载荷并逐文件
  校验，写回执确认成功后才清除 pending，失败时保留 pending 供下次重试；状态文件原子写入，损坏
  文件隔离并留下诊断。页面壳挂载不再直接视为健康：前端需等待核心服务 `/api/health` 返回 200 且
  `status=ok`，并经过观察期再次确认后才调用健康标记；清除前校验当前版本与待确认目标版本（或
  回滚前版本 + 成功回执），确认健康后清理 `updater-backup/` 备份目录与残留临时目录；探测超时 /
  失败保留 pending。安装失败仅在确认当前仍是旧版本运行时才清除 pending 与持久化警告。仍可同时
  保留 Release 里按版本命名的旧安装包作为人工重装出口。锁定的 2.14.1 插件在 macOS / Linux 解包
  安装路径上会保留备份并在安装交换失败时恢复，但这两个平台不在官方发布与自动更新范围内。

### 7.2 Turbopack「全项目追踪」告警：怎么读、怎么真修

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

**第三件事之二：「这条链上不做减法」是实测；但「Turbopack 不读这份键」那句机制表述是错判（量的是效果，定性在此订正）。**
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

### 7.3 分发产物卫生：开发机私有输入不得进包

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
- **数产物这道判据现在自己会跑**：它以前只在人手与 `build-desktop` 的
  断言里出现，而当时没有一条按时的执行链在跑它 —— 于是「master 上一道早就写好的判据红了很久没人看见」
  本身就是这条 issue 的症状。现在 `pnpm build` 的顺序是判据：
  `next build` → 预编译宿主 → **减法** → **数产物** → 冒烟（减法必须在数之前，冒烟在最后，
  只有它对最终产物负责）。
- **顶层改成默认拒绝**（同一条 issue），两层各一张顶层白名单：

  | 层                 | 允许的顶层条目                                                                                     | 清单                          |
  | ------------------ | -------------------------------------------------------------------------------------------------- | ----------------------------- |
  | `.next/standalone` | `.next` `node_modules` `package.json` `public` `scripts` `server.js`                               | `STANDALONE_ALLOWED_TOPLEVEL` |
  | `src-tauri/static` | 上面这些 + `schema.sql` `splash.html` `index.html` `THIRD-PARTY-NOTICES.txt`（装配步才产出的四件） | `STATIC_ALLOWED_TOPLEVEL`     |

> 仓库根曾有一层 `config/`（只装模式契约注册表）、并随包分发。PR 之后
> **这一层不存在了**：模式契约的内置默认是入库的那份基线
> （`src/lib/workshop/mode-contract-defaults.json`， 起是完整基线；它被
> `model-mode-contract.ts` 静态 import ⇒ **编译进产物**，不需要任何文件随包），
> 机器上的改动是本机覆盖（`data/workshop-mode-contracts.json`，`data/` 那条线
> 照旧不入库、不随包）。所以两层白名单里都不再有 `config`，`build-desktop.mjs` 的 `§入库配置`
> 与 `check-standalone-contents.cjs` 的 `REQUIRED_CONFIG_FILES` 同批删除 ——
> 「删掉随包的那一份」不会让契约跑丢：它本来就在构建产物里。
>
> 读侧分两种形态：**开发检出**里服务端**现读磁盘**上那份（写完即生效、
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
`src/` 61 个 − 打包掉 58 个 = 净 3 个。这一格补的是第 7 条那一问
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

> **`data/` 这一族是「逐条点名」的，登记规则只有一条**（把这一族的缺口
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
> ⚠️ **这份名单不是唯一那道网**：顶层默认拒绝把产物根那一整个 `data/`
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
外加 `scripts/__pycache__/`（运行时生成）。这些随 static 被编译期内嵌进 exe，**解包即得**。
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

**第三层在文字面：被 git 跟踪的文本里也不许有明文凭据**。上面两道防线都不看这一格 ——
一道在产物层（`standalone-private-inputs.mjs` 删 `.env` / `db.sqlite*`），一道在日志层
（pino 的 `redact`，而 ERROR 镜像那条独立通道**明确不受它保护**）。于是这样一笔改动此前无人拦：

```
往 docs/standards/*.md 的示例段、.cnb.yml、或某个测试夹具里写进一个真 token
  → pre-commit 全绿 → 平台流水线全绿 → 照发版
 → docs/generated/** 曾再同步一份「给读者直接看的原文」（起镜像不入库，这一跳已消失），docs/api/** 与桌面包各抄一遍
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
缺省走全量既与 `check-allow-builds.cjs` 那一族（前还有 `check-doc-mirror-pairing.cjs`）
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
`PEM_ENTITY_MIN` / `MIN_URL_PASS_LEN`）都已进 `scripts/gates/.gate-thresholds.json`（判据 `scripts/gates/check-gate-thresholds.cjs`）——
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

### 7.4 standalone 运行时完整性：Next 自带运行时脚本必须显式包含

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
