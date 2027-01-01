# 桌包成品档与发布（launch-and-build 分篇）

> 本分篇承接 [launch-and-build.md](launch-and-build.md) 的对应章节；工具链钉死项与章节索引见主文档。

### 7.5 宿主的运行时图进产物：构建期预编译 + 收尾真起进程冒烟（3-E1）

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
> 收口，见 §7.6）。冒烟证明的也只是「能 boot 到 `inject-ok` 并完成一次队列
> 扫描」，**不等于**「能连 ComfyUI 出图」——桌包真出图还差 comfy-cli 的 Python 解释器
> 。分发口径与判据见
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
- **可跟随的一条都不碰**：重建会换掉链接自身的 mtime，而没有内容指纹戳记的壳上，
  mtime 就是壳产物时效判据（`shell-gate.mjs` 复用 `dev-launcher.mjs` 的
  `shellStaleWarning()`）的降级输入。
- **先在临时名上建、验可跟随、再删旧换上**：`symlinkSync` 因权限失败（Windows 无开发者模式）时
  原链接**还在**，这一步不会把产物改得比修之前更坏。

**判据与出口**：重建后仍不可跟随 ⇒ **分三档**逐条点名，退出码**只由「真缺件」那一档**决定：

| 档                                    | 判据                                     | 处置                 |
| ------------------------------------- | ---------------------------------------- | -------------------- |
| 这台机器建不成链接                    | `目标存在=YES`                           | 退 1（缺件 / 权限）  |
| **非本平台变体死链**（2026-10-22 补） | `目标存在=NO` ∧ **同包的其它变体已安装** | **不阻断**，报告点名 |
| 真的缺件                              | `目标存在=NO` ∧ 同包一个变体都没装       | 退 1                 |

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

### 7.6 桌包 standalone 形态的装配与运行入口（3-E2a）

**一句话**：standalone（壳直接起内嵌 server、不经编排器）此前**从未真通过**。摸底时以为是「差一个拉起宿主的人」，真跑之后是**八层**各自断掉：装配（1）、壳侧路径与顺序（2、6、7、8）、载荷自包含（3）、运行期缺件（4、5）。本节把它们放在一起说，因为**它们的表现是同一个**：双击后窗口停在启动页，或页面 200 而接口全 500。第 6–8 层是第 1–5 层修好之后**再真跑一次壳**才露出来的——这正是本节的要点：这条链的每一层都会伪装成同一句「停在启动页」，只有把上一层修掉才看得见下一层。

| #   | 断在哪一层                                                                                            | 一手证据（2026-09-28 真构建）                                                                                                                               | 修法与判据                                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **没有装配者**：`src-tauri/static` 组装完了，但没人把它放进 `resource_dir()`                          | 生成的 `installer.nsi` 里 `; Copy resources` 段是**空的**；Install 段只有 `File "${MAINBINARYSRCPATH}"` 与 `File /a "/oname=node.exe"`                      | `tauri.conf.json` 声明 `bundle.resources: ["static/"]`（实测落点 = `$INSTDIR\static\**`，目录前缀被保留）。判据：壳拼的载荷根与 conf 声明同形（Rust + vitest 各一条）                                                                                                       |
| 2   | **sidecar 路径拼错**：壳找 `resource_dir()/binaries/node.exe`，打包器落 `resource_dir()/node.exe`     | 同上一行的 `/oname=node.exe`（剥三元组后缀、不留 `binaries/` 子目录）；`target/release/node.exe` 是 8-26 的陈旧残留，今天这次构建没再产出它                 | 载荷根与 sidecar 各只拼一处；`spawn_sidecar` 的源码形态由 Rust 单测**反向**钉住（拼回 `"binaries"` 即红）                                                                                                                                                                   |
| 3   | **载荷不是自包含的**：`.next/standalone/node_modules` 顶层是**指向仓库 store 的绝对软链**，摊平后失联 | `Cannot find module '@swc/helpers/_/_interop_require_default'`，require stack 指向 `next/dist/server/config.js`——看着像产物缺件，实际是**布局语义**没搬过来 | `build-desktop.mjs` 的 §载荷实体化：把 `.pnpm` 里的包**上提**到顶层后删掉 `.pnpm`（实测 404 MB → 245 MB），随后**真解析** `next/dist/server/next.js` / `@swc/helpers/_/_interop_require_default` / `@libsql/client`，解析不到即构建失败                                     |
| 4   | **首启没有建表能力**：载荷只带生产依赖，`drizzle-kit` 不在其中                                        | `/workspace` 200、`/api/health` 503 + `db:"empty"`，而 hint 让人「执行 pnpm db:push」——桌面用户既没有 pnpm 也没有检出                                       | §首启建表：构建期 `drizzle-kit export --sql` 现生成 `schema.sql` 随包（**只含 DDL；出现 `INSERT INTO` 直接构建失败**），运行期由入口在**零表**时应用；已有用户的表绝不动                                                                                                    |
| 5   | **运行期没有 `.env`**：硬规则 17 把它剥掉了，而 `src/env.js` 判的是「文件在不在」                     | `MissingEnvFileError`（提示还写着 `pnpm env:init`，桌包里同样做不到）                                                                                       | 新增 `scripts/standalone-runtime.mjs`，判据本体在 `scripts/launcher-core/standalone-runtime-env.mjs`：装配 `SKIP_ENV_VALIDATION` + 四项必填 + **绝对** `DATABASE_URL`；`BETTER_AUTH_SECRET` 持久化在 `data/runtime-secret.json`（跨重启稳定；文件写坏时报错，不悄悄换一把） |

> **第 1 层的副作用（补）：`static` 从「构建产物」变成「分发载荷」后，
> 它也变成了 cargo 的编译期前提。** 在 之前没人声明 `bundle.resources`，
> `src-tauri/static` 存不存在与 `cargo build` 无关；声明之后 tauri-build 每次编译都校验
> 它（与 `externalBin` 同一条判据），而「只编壳、不装配载荷」的那条路
> （`build-tauri-release.ps1`）刻意不跑 `build-desktop.mjs` ——
> 于是在**全新克隆**上必挂，报错还落在 build script 里、与载荷无关的样子。
> 这也解释了为什么它没在 当场暴露： 的验收全程在**已装配**的检出上跑
> （`scripts/build-desktop.mjs` 已把 `static/` 建出来），而干净检出的路径没人走过。
> 修处与判据见 §5 症状表对应两行 + `tests/standalone-runtime.test.ts`。

第 2 层里还藏着第二条（真跑壳才暴露）：Windows 上 `std::env::current_exe()` 返回 `\\?\` 开头的 verbatim 路径，`resource_dir()` 由它派生。Rust 侧 `exists()` 判得对、文件确实在那儿，但把这份字符串当**参数**交给 node，node 会在 `\\?\F:` 处断开并报 `EISDIR: illegal operation on a directory, lstat 'F:'`——现场与根因完全连不上，而且这条只在真桌包形态下才走到（开发检出永远走 prebuilt 分支，所以历史上从没人碰过）。落法因此改成： 运行目标用**相对载荷根**的两个常量（`SIDE_REL_RUNTIME_ENTRY` / `SIDE_REL_SERVER`），`exists()` 判据与传给 sidecar 的参数同源于同一常量，Rust 单测禁止再把绝对路径当参数传。

**第 6 层：写模式的调用点够不到真安装形态**（第 1–5 层修好后重跑壳才暴露）。`COMFYAPP_LAUNCH_MODE` 原先只在 `start_self_orchestration` 里写，而 `self_launch` 的判据含「项目根推得出来」；安装目录里既没有 `package.json` 也没有 `scripts/dev-launcher.mjs` ⇒ 项目根为空 ⇒ 那条链整段不跑 ⇒ `setup_standalone_runtime` 读到空串，走 else 分支「跳过 standalone sidecar，使用 dev URL」——壳日志是 `launch mode=""`。也就是说**桌包永远起不了内嵌 server**，与载荷对不对无关。修法：release 分支里在 `setup_standalone_runtime` 之前先 `ensure_launch_mode(&project_root)`（该函数幂等，prebuilt 那条链的顺序不变）。

**第 7 层：启动页把应用地址在第一轮锁死**。载荷与 sidecar 都真起来了（日志里 `boot pid=… port=1239`、`/api/health` 200），窗口却永远停在启动页 0%。原因是启动页（`splash.html`）的 `if (!appUrl) appUrl = await resolveAppUrl()`：第一轮问到的地址是壳的**初始** `app_url`（按检出路径推导的默认端口），而 standalone 的 sidecar 听的是 `pick_free_port()` 现挑的空闲端口、在那之后才写回状态——于是页面每轮探测的都是一个没人听的端口。壳侧那句注释「更新应用 URL，供启动页 ready 后导航」本来就要求一条**持续**的更新通道，一次性锁存把它掐断了。修法：每轮向壳重取 `get_app_url`，取不到才走兜底链（兜底仍只走一次，否则每轮多刷一次 `get_launch_status`）。用例：`tests/shell-self-launch.test.ts` 里「应用地址每轮向壳重取」。

**第 8 层：模式定得太晚，于是启动页在健康启动上说假话**。第 6 层的修法（在 release 分支里补一次 `ensure_launch_mode`）位置仍然偏晚：它在 setup 的末尾，而启动页从**建窗那一刻**起每 250ms 问一次状态。standalone 实测从建窗到定模式隔着 8 秒，这 8 秒里壳只能按「项目根推不出来」回答——画面上是三段指错方向的提示（「回检出启动」「用 tools\build\build-standalone.ps1 构建」），日志里是 66 条一模一样的 WARN（同一形态放跑一次没被杀，33 分钟就是 2MB）。修法：把这一次决定提到 `run()` 里、建启动页之前，并把结果**记进应用状态**（`AppState::new(..., launch_mode == "standalone")`）；`get_launch_status` 在空根时先判这个标记，standalone 直接回「独立版由壳自己拉起内嵌服务，没有编排器状态文件」，不再报故障。两条契约由 Rust 用例 `launch_mode_is_decided_before_the_splash_ever_asks` 与 `standalone_reports_no_status_file_without_the_env_warning` 钉住（后者还反向钉住「模式判据只有一处」：`get_launch_status` 与 `LaunchContext::collect` 都不许自己再读一遍环境变量）。

同一次重跑还暴露两条**只在这条链走通之后**才看得见的：

- **主窗首帧看护在微秒内烧完预算**：`watch_main_first_paint` 里「URL 还不是应用地址」那一支 `continue` 跳过了循环底部的 `sleep`，480 次探测瞬间跑完，日志在启动后 2 秒就打出 `main first paint watch timed out (120s), splash kept`——那句「120s」是假的，看护在它最该在场的时刻已经下班。判据没命中的那一条路径必须自己歇（用例 `first_paint_watch_never_spins_without_sleeping`）。顺带修正：`LaunchContext::collect` 原先**自己读** `COMFYAPP_LAUNCH_MODE` 推导 `expect_slow_first_paint`，而那一刻它还没被写，永远读到空串 ⇒ standalone 也按「首帧很慢」贴加载占位，正是该字段注释说要避免的白闪；现在模式由调用方传入。
- **实体化带出的整包文档：两侧同判据，不给护栏加豁免**。§载荷实体化 上提的是 store 里的**整包**，自带 `docs/*.md`（实测 472 个：`node_modules/next/dist/docs/**` 456 个 + `node_modules/pino/docs/**` 14 个等），本刀第一次跑 `check-standalone-contents.cjs` 就是被这一条判红的（当时那份 `static` 是 之前组装的）。**不要**给护栏加「node_modules 豁免」——加了豁免，将来漏剥就再没人知道。正确的分工是：护栏照旧判「要不得」，剔除侧在组装步（§分发卫生 2.2）删掉它；实测在 §载荷实体化 之后再跑一次 `stripDevArtifacts(staticDir)` 命中 **0 个**，说明 2.2 的位置已经够（2.1 那次拷贝是 `dereference: true`，落到 static 时已经是真文件，链接不链接的分工只作用在 `.next/standalone` 那一层）。两侧同形由 `tests/dist-artifact-hygiene.test.ts` 的「桌包载荷里的第三方包文档」钉。

**为什么是「壳起入口」而不是「壳起 `server.js`」**（签字方向）：第 4、5 层都得有人装配，后续「`COMFY_EXECUTOR=host` 时起宿主」也要有人执行。三条候选：

- **由 Rust 壳直接装配**：端口口径、密钥生成、按次命名日志、回收语义都得在另一门语言再写一份（ADR §14 D5「判据只收一处」+ 硬规则 3），且每次改动都要重编壳（硬规则 5）。
- **由 Next 进程 fork 宿主**：把 Phase 4-B3 才卸掉的「Next 负责拉起执行宿主」耦合装回去，且宿主与 server 同生死。
- **新增一个 standalone 运行入口**（选定）：它是壳的直系子进程，起 `server.js`（必要时起宿主），退出时按整棵树回收。多出来的一层进程由既有两条机制兜住——壳的 `KILL_ON_JOB_CLOSE` Job Object，与壳退出时的 `scripts/reap-process.mjs` 补刀。**两条对 sidecar 这棵树都真实在场**：job 由壳在 `spawn_sidecar` 起完就挂到 sidecar 的 pid 上（`attach_sidecar_kill_on_close_job`，句柄同样由壳持有、`BREAKAWAY_OK` 保住保活服务的逃逸）——此前只有编排器那棵树挂了 job，壳被硬杀时内嵌 server 整棵成孤儿，而 standalone 不写会话锚点、下一次启动的孤儿回收对它没有认亲方式，所以兜底必须在壳死当场生效，不能指望「下次启动再收」。Job Object 是 Windows 机制；POSIX 上两棵树（编排器 / sidecar）的硬杀兜底都缺席，树级回收只有退出补刀一条（既定边界，见 §3.3）。

入口按**内容**被选中：载荷里有 `scripts/standalone-runtime.mjs` 就走它，没有就退回直接起 `server.js`（兼容按旧配置组装的载荷）。与 §1.5「按检出里有没有编排器定形态」同一条取向：环境开关会撒谎，文件内容不会。

**入口的宿主半边**：桌包默认执行形态是 **host**（未设 `COMFY_EXECUTOR` 即 host，显式 `inline` 或空串回退）；开关来源仍是壳进程继承的环境变量（载荷不含 `.env`，写 `.env` 没用）。入口的 `planExecutorHostSpawn({ env, defaultMode: "host" })` 一次算出归一化 mode，并把同一个值写进 server 与宿主的 env；判为 host 就用 `spawnInGroup` 拉起宿主监督者 `scripts/launcher-core/executor-host-supervisor.mjs`（宿主本体由监督者拉起，退出即重启）。三条落法：

- **宿主与 server 是同父兄弟**，不是 Next fork 出来的——那正是 Phase 4-B3 才卸掉的耦合（宿主与 server 同生死）。回收因此收**两棵树**，顺序是先宿主后 server（先停「还会往外发任务」的那一侧）。
- **env 复用同一份装配结果**，只覆盖两项：归一化后的 `COMFY_EXECUTOR`（不传宿主会起骨架，历史上真错配过）与 `COMFYAPP_HOST_BOOT_ID`。boot id 用的是**本次那一个** `runStamp()`，与 server / 宿主两份日志的文件名同源——两次各调 `runStamp()` 跨秒就会给出不同值，而那条「按 boot id 跨进程 grep」的能力只在日志里看得见，所以入口把 stamp 算一次传下去。
- **宿主退出：监督者立即重启 + 按 promptId 接管，不降级回 inline**。宿主进程退出时监督者按 250ms 起、2 倍退避封顶 30s 重启（稳定运行 60s 后复位），新 boot id 追加 `-rN`，重启读数落 `executor-host-stdout-*.log` 与 `executor-host.log`；server 继续跑。新宿主 boot 后 host 片 reaper 取消 60s 年龄门槛（`runningStaleMs: 0`），立即按 promptId 对账在飞 `RUNNING` 行：`/history` 成功 → `complete()` 恢复产物并 `SUCCEEDED`；执行报错 / 查不到 → `FAILED`；仍在 `/queue` → 保持 `RUNNING` 逐拍复核；无 promptId 的行走两轮对账。监督者自身异常退出时，standalone 入口按同一退避再拉起一层监督者。降级回 inline 会让已写成 host 归属的行变成没人领的孤儿，**明令不做**。

判据三行按序（壳日志）：`executor mode=host` → `host pid=… out=… err=…` → 宿主自己的 `boot pid=` / `runtime inject-ok`。缺哪一行就断在哪一层，用例把六种形态都真跑了一遍（`tests/standalone-runtime.test.ts` 的「入口真起一次」：默认 host / 显式 inline 回退 / 缺件 SKIPPED / 宿主中途退出自动重启 / 值归一化 / 收树）。

**这一刀在真桌面上又数到两条**（都要「宿主真的被起来了」之后才露头）：

- **`NODE_ENV` 必须是 production，而且要显式给**。`src/lib/core/logger.ts` 只在 `NODE_ENV === "production"` 时走 JSON 直写，否则给 pino 挂 `pino-pretty` 的 worker transport——而 `pino-pretty` 是 devDependency，**两层产物里都没有**（实测 `.next/standalone` 与 `static` 的 `node_modules` 都只有 `pino`）。Next 的 `server.js` 自己会补这一项，宿主不会，于是桌包设了 host 之后的现场是 `host exited code=1` + stderr 一句 `unable to determine transport target for "pino-pretty"`。**为什么 `pnpm build` 收尾的冒烟没抓到**：它跑的是仓库里的 `.next/standalone`，Node 的模块上溯会撞到仓库的 dev 依赖——「在仓库里能跑、装到用户机器上就崩」正是这条形状的签名。落法：`buildStandaloneRuntimeEnv` 里显式给 `NODE_ENV: "production"`（写在 `...env` **之后**，因此也盖掉壳继承来的 development），用例既单测这一项、也让桩宿主把 `node=` 打回来看（子进程真拿到才算）。
- **桌包真出图还差 comfy-cli 的解释器**（分发边界，不是本刀的缺陷）：执行链按 `<载荷根>/python-venv/comfy-cli/Scripts/python.exe` 找解释器，而载荷里没有 Python（那是百 MB 级的环境，不该随包）。找不到时任务被**大声判 FAILED**，行上给中文错误 + 「建议」+ 重试按钮（实测截图如此），不会卡在队列——这条正是硬规则 4 要的形态。本机已有 comfy-cli 时给壳进程设 `COMFY_CLI_PYTHON=<python.exe 绝对路径>` 即可跑完整轮（本刀验收就以此拿到桌包库里的 `SUCCEEDED` 与 1.27 MB 的 `img_0.png`，并由桌包 server 经 `/api/generated/...` 发出来）。「用户自备 + 设置页指路径」已按落地：新增设置项 `comfyCliPython`（默认值取 `COMFY_CLI_PYTHON`，与 `comfyuiPath` 同形），解释器落点与「找不到」的提示分叉收在纯叶子 `src/lib/comfyui/comfy-cli-python.ts`。
- **宿主读的设置必须按文件指纹失效，不能只判「有没有缓存」**（端到端里现出来的）：桌包拓扑里 `data/app-settings.json` 由**内嵌 server 进程**写、由**执行宿主进程**读，两个进程各持一份模块级缓存。旧实现 `getSettingsSync()` 命中缓存就永不重读 ⇒ 宿主在第一次取值时把空值钉死，用户照「建议」在设置页填完解释器、点「重试」，看到的还是同一条 `未找到 comfy-cli Python 解释器`（实测：应用运行中把绝对路径写进载荷的 `data/app-settings.json`、把那行改回 QUEUED，宿主领走后再报一次**同一个空值路径**，指纹修法上线前后各跑一次即对比得出来）。修法在**唯一读取点**上：缓存的失效判据改成 `mtimeMs` + `size` 二元组（与 `comfyui/local-workflows.ts` 的校验和备忘同口径），指纹变了就重读。**顺序是判据的一部分**：先取指纹、后读内容——反过来会把「新指纹 + 旧内容」钉住、从此永远读旧值。回归由 `src/lib/app-settings/app-settings.server.test.ts` 钉（把守卫改回 `if (cache) return cache` 三条用例即红）；桌包端到端复跑过：在桌包设置页「创作后端 → comfy-cli 解释器」填路径 → 保存 → 把同一行改回 QUEUED 重试，宿主**没重启**跑出 1,265,859 字节的 PNG。**往后新增「由宿主取」的设置项都自动继承这条**，别再在调用点各自加一层缓存。
- **终态写失败不再被 `fireAndForget` 吞掉**：桌包拓扑里内嵌 server 与执行宿主**同开一份 WAL 库**，两侧连接都没设 `busy_timeout` 时，一次瞬时写锁就直接抛回 `SQLITE_BUSY`；而旧实现把这次失败咽成一行 WARN ⇒ 行永久 `RUNNING` + 并发上限卡住整条队列。现在三层各自就位：① 原因取出来（`src/lib/sqlite/sqlite-error.ts` 沿 `cause` 链取 `code` / `message`，drizzle 的 `Failed query` 只剩 SQL 与参数，看现场时必须能看到驱动码）；② 只重试**锁族**（`TERMINAL_DB_WRITE`：4 次、40/80/160ms 退避，累计只等 280ms —— 对手是几十毫秒就散的写锁，不是可能长时间不可用的服务，所以与 `WS_RECONNECT` 不同族），认不出原因判不可重试；③ 穷尽后**摘干净本进程的足迹**（`forgetTaskClaimEntirely` + `kickQueue`），让回收器那句「本进程没有足迹 ⇒ 真孤儿」判据接管 —— **接管信号不能靠再写一次库**，写库正是失败的那件事，而摘足迹是纯内存动作、顺序上还刻意排在留痕之前。那句判读的是**四样**，所以「只归还槽位」是错的收口：桌包实演先落地成只归还，结果那一行在 `RUNNING` 上停了 11 分钟、22 轮回收每轮只打一句 `checked`（`fail()` 在终态写抛出后再没机会清 `executedWorkflow`）。配套：`src/lib/sqlite/sqlite-pragmas.ts` 只收**库级**那两条 PRAGMA（四处站点同源，启动器那侧是非 TS 宿主、引不到模块，照抄一份字面量并由 `tests/sqlite-pragma-sites.test.ts` 逐条核对）；等锁预算**不放进那份清单**，因为 `@libsql/client` 的 `file:` 客户端是连接池，开机 PRAGMA 只覆盖当时借到的那一条连接（实测另一种形状撞锁 11ms 就抛），改由 `createClient({ timeout })` 在**建立每条连接**时设好，且只给执行宿主（250ms；libsql 的语句执行是同步的，等锁的毫秒数就是本进程停摆的毫秒数，实测等锁 2.2s 期间 10ms 心跳一次都没跳 —— Next 侧因此不设，交给上面的退避重试）。

**运行期数据的落位**（签字口径 = 每用户目录）：NSIS 默认装到 `%LOCALAPPDATA%\<产品名>`（实测 `installer.nsi` 的 `INSTDIR` 分支——perUser 走 `$LOCALAPPDATA`，perMachine 才去 `$PROGRAMFILES`），因此**载荷根本来就是每用户可写目录**：`db.sqlite` / `log/` / `data/` / `generated/`（产物根，曾在 `public/generated/`）这些按 `process.cwd()` 解析的运行期目录都落在那一层。注意 Next 的 standalone `server.js` 启动即 `process.chdir(__dirname)`，所以壳必须把 `current_dir` 显式对齐到载荷根（`spawn_sidecar` 的 `.current_dir(&app_root)`），否则「入口建的库」与「server 读的库」是两个文件。卸载删的是安装清单里的文件，运行期写出的库与日志留在原处（`RMDir` 不递归）。**把数据与代码彻底分家**要收口 10 余处 `process.cwd()` 锚点（`app-settings.server.ts` / `llm/secrets.ts` / `log/log-paths.ts` / `comfyui/executor-cli.ts` 等），不在本刀顺手做。

**同批堵掉的一处泄漏**（与硬规则 17 同一件事）：`.next/standalone/data/` 实测带着开发机的 `llm-secret.key` 与 `app-settings.json`（全项目追踪顺手拷进来的），而 resources 一旦真装配就会随安装包出去——**解包即得密钥**。两条判据：`PRIVATE_INPUTS` 逐条点名 `data/` 那两份；`src-tauri/static` 的顶层改成**默认拒绝**的白名单（`STATIC_ALLOWED_TOPLEVEL` + `RUNTIME_SRC` 逐文件放行）。**那一刀当场挡掉的形状**是整棵 `src/`、`changelog.d/`、`Comfy APP.lnk`、`build-launcher/`、`next.config.js` 这五类 —— 那是**当时那台机、那一趟**的读数，不是常量：`pnpm build` 收尾先剥一轮之后，一次真装配在装配那一跳读到的是 `挡掉 0 条`（`build-desktop.mjs` 的 §装配 那行读数， 起才取得到）。所以这份名单的理由**不是"省下多少 MB"**（那种数写进注释就会腐烂， 收的就是它），而是「多带一个目录必然被看见」这条**不依赖上游是否干净**的性质。

> **与 §7.2 /的边界**：「tracing 把开发期目录带进 `.next/standalone`」这条根因仍归 。本刀的默认拒绝只作用在**装配这一层**——理由是：从这一刀起 `static/` 是真的会分发出去的东西，那里多带一个目录不再是「脏」，而是「泄漏」。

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

⚠️ **但「数第二层」这件事有个前置：那一层得真的是产物**。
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

**但上面三条都验不到第 6–8 层**——那三层要的是「壳自己起一遍」。不装安装包的复演法（本次实测用的就是它）：在**检出之外**建一个与打包器同布局的目录（`app.exe` + `node.exe` + `static\**`，`static` 用真拷贝而不是符号链，否则运行期写入会落回载荷目录把产物弄脏），把 `src-tauri/target/release/app.exe` 复制进去双击。第 6–8 层各留下一条只在壳侧才有的日志证据（`launch mode=""` / 探测端口与 `boot pid=… port=…` 不一致 / 建窗到定模式之间的 WARN 串）。

`cargo test --release --features custom-protocol --lib` 里的 `standalone_payload_tests` 钉壳侧两条拼法与 conf 同形、模式决定的位置、以及「空根按形态说话」这一条（判据落的是源码形态，因为「窗口停在启动页」需要一次真双击才看得见）。

> ⚠️ **`tauri bundle` 只重打包、不重装配**（它不跑 `beforeBuildCommand`）。实测踩过：按上面
> 第二条自查跑过一次载荷之后，载荷根里就有了 `db.sqlite` / `log/` / `data/runtime-secret.json`
> 这类运行期写入物，直接 `pnpm exec tauri bundle` 会把它们一起装进安装包——**开发库与密钥
> 变成出厂内容**（硬规则 17）。所以分发包必须由 `pnpm tauri build` 产出（它先重装配），
> 中间态要打包时先跑 `node scripts/build-desktop.mjs` 或 `pnpm check:standalone`。

---

### 7.7 桌包成品档：独立流水线 + 发布目录

**这一节答的是「安装包在哪儿」**。§7.0 那张表与 §7.6 讲的是怎么把包打出来，而打完之后
它只活在工作区里：平台每次构建都新建 job 目录、收尾整目录删（实测不穿符号链接，见
`scripts/ci/ci-build-cache-slot.mjs` 头注），而常驻槽只接了 Turbopack 的 `.next/cache`
——**不含任何成品**。所以「今天的 master 能不能打成包」与「今天的那个包现在能不能拿到」
是两件事，过去只有前者有执行者。

**独立一条流水线，不进 `.daily-gates`**（业主口径）。`.cnb.yml` 里那张 `.package-gates`
锚点 + `.lock-package` 那把锁 + 触发口。**触发面变过三轮**：定时那一跑 2026-11-05 起
从这台自托管节点的 `crontab` 迁到 GA 的 `.github/workflows/package-desktop.yml`（见
`.cnb.yml` 头注「四条流水线」），CNB 侧此后**不再挂** `crontab` 事件（`tests/no-platform-ci-config.test.ts`
反向钉住）；2026-11-07 起再补 `api_trigger_package`（理由见下面 NSIS 读数段）；
2026-11-18 起再补 GA 侧 `push`（master + 壳相关 paths，见下面那条）。
所以今天 CNB 侧是两个触发口：`web_trigger_package`（手点按钮，`.cnb/web_trigger.yml`）

- `api_trigger_package`（CLI / NPC），**同一份** `*package_gates`、**同一把** `*lock_package`、
  同一个立案锚点 `*package_fail_stage`。判据（`tests/no-platform-ci-config.test.ts`）：桌包那几格
  不许出现在 `COMFYAPP_CI_DAILY_GATES` 里、两个触发口必须引用同一个 `*package_gates`。

> ⚠️ **（2026-11-10）起上面一段的 CNB 形态是历史**：`*package_gates` 锚点清单退役，
> 两个触发口的正文收敛为一格 `GA 派发·桌面成品包`（`scripts/ci/ci-ga-dispatch.mjs`），
> 实际构建全部由 GA `package-desktop.yml`（windows runner）执行：桌包工具预置 →
> `pnpm tauri build` → 上传安装版 / 免安装版 artifact → 发布滚动 Release（nightly，
> 每晚北京时间 03:37 也有一次定时档）。**取包地在 GitHub 的 Release / run artifacts**，
> 不再是本机常驻根 `ci-artifacts/<包名>`（留 2 份 + `latest.txt` 那一套随执行者退役）。
> 档位 ⇄ workflow 文件的配对登记在 `scripts/ci/ci-ga-trigger-map.mjs`。

> ⚠️ **（2026-11-12）起取包地补一处 CNB 站内落点**：上面那句「取包地在 GitHub」
> 是 当时的形状 —— GitHub 对这条链只是**镜像仓**，而诉求在 CNB 侧提、包也该在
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
> nsis/msi 之前先编出的 `src-tauri/target/release/app.exe` 就是它：启动页已
> 编译期内嵌、不依赖外挂 `static/**`（那层是打包器后才挂的资源目录）。脚本从盘上真读
> 这一个文件、以固定名 `ComfyAPP-shell.exe` 并列回传；下载后放进项目检出根的
> `src-tauri/target/release/app.exe`（与本地 `build-tauri-release.ps1` 同一
> 落点），壳推得出项目根 ⇒ `ensure_launch_mode` 判 prebuilt ⇒ 自编排起
> `scripts/dev-launcher.mjs`（§1.5），页面由本地 dev server 提供 —— 不用装完整桌包、
> 不用本地重编壳。`tools/start/start-tauri.ps1` / 根目录快捷方式都不用改。
> 落点选 Release 不选制品库 / Issue 附件的理由、上传三步（取地址 → PUT → 确认）与
> 专用 `CNB_RELEASE_TOKEN`（`repo-release:rw`）的口径见该脚本文件头；
> 回传步带 `continue-on-error`，失败只多一行读数、不反过来把构建判红（同 口径）。
> 判据（`tests/no-platform-ci-config.test.ts` 桌包段）：四个落点 step 都要在、
> 回传步点既有脚本、带 `continue-on-error`、接专用令牌、传 `DESKTOP_SHELL_EXE`。
>
> **二进制 PUT 的墙钟与重试**：回传的 `PUT` 送的是几十 MB 二进制、跨网，
> 单次给分钟级墙钟，不用 `cnbRequest` 那档 JSON 请求口径；超时 / 网络类失败按
> `isRetryableFetchFailure` 重试（含 `AbortSignal.timeout` 那句 `TimeoutError`），
> HTTP 应答一次交账不重试。现场是一次 60s `TimeoutError` 就整格 `exit 1`，并在
> `asset-upload-url` 与 `asset-upload-confirmation` 之间留下未确认的**空资产**（页面上
> 表现为「附件 (N)」几个一样的空占位）；放宽墙钟 + 重试之后不再因一次抖动新增空槽，
> 已残留的空槽由人在页面手动删一次（本地流水线 token 无 `repo-release:rw`，不为
> 删槽另开需要写权限的通道）。
>
> ⚠️ ** 收尾（首次真跑）**：`POST /{repo}/-/releases` 的 `target_commitish` 是
> 服务端**硬必填**（Swagger 的 `PostReleaseForm` 有这个 property 却没标进 `required`，
> CLI 描述明写「标签不存在时基于它自动建 tag」）。`nightly` 这个 tag 本不存在，
> 漏带就是 400 `target_commitish is required` —— 而只读探测里 CNB 站内 Release
> `total 0`、每跑必走创建这一支，所以那一格是**必挂不是偶发**。现由脚本带
> `target_commitish`（缺省默认分支，可用 `CNB_RELEASE_TARGET` 覆盖；不用 `GITHUB_SHA`，
> 那是镜像仓 commit），判据补「缺字段即 400」的反面与「首次创建走完整条上传链」两端。
> 400 不是 403 ⇒ 令牌权限没问题，别去动 `CNB_RELEASE_TOKEN`。

> ⚠️ **（2026-11-18）起触发面再补一口：GA 侧 `push`（master + paths）**：改了「桌包内容或
> 它的装配链」的输入、合入 master 即自动构建一次，不等每晚 03:37 的定时档。镜像格把 CNB
> master 的 squash 合并以 `--force` 推到镜像仓默认分支（force push 必触发 push 事件，
> §7.7.1 已坐实），push 事件的 paths 按 before/after compare 取这一次合并的改动面；
> compare 解析不了 before（force-push 边缘形态）时 GitHub 按「全部变更」处理 ⇒ 宁可多建
> 不漏建，与「master 上永远有最新壳」同向。
>
> paths 分四类（逐条钉在 `tests/ci-ga-trigger-map.test.ts`）：
>
> - **壳与装配链**：`src-tauri/**`、`public/splash.html`、`scripts/build-desktop.mjs`、
>   `scripts/sidecar-name.mjs`、`scripts/standalone-private-inputs.mjs`、
>   `scripts/launcher-core/splash-assets.mjs`、`scripts/build/**` —— 改了它们，壳本体或
>   `src-tauri/static` 那份内嵌载荷就变了。
> - **依赖与构建配置**：`package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、
>   `next.config.js` —— 这四件就是依赖面的**整面**（唯一出处在
>   `scripts/lib/dependency-face.mjs` 的 `DEPENDENCY_FACE`，每件带「为什么在面里」；
>   `scripts/ci/ci-deps-face.mjs` 的 `DEP_FILES` 是它的别名）。这四件决定 `pnpm build`
>   产出的 standalone 载荷与内嵌 `node_modules`；用例从那一份派生断言，不手抄文件名。
>   此前这四件不在面里，依赖升级或 Next 配置改动合入 master 不触发构建，只能等次日的定时档。
> - **构建链判据**：`scripts/gates/check-standalone-contents.cjs`、
>   `scripts/gates/check-bundle-budget.cjs`、`scripts/devtools/smoke-executor-host-standalone.mjs`
>   —— `pnpm build` 的收尾三步（`package.json` 的 `build` 脚本里逐条点名），改它们等于改构建步。
> - **本 workflow 自身**：`.github/workflows/package-desktop.yml`。
>
> 刻意**不收 `src/**`**：嵌入包里的前端由定时档兜底刷新，别让每次前端合并都付一次 Windows
> 全量构建。依赖那一类是有代价的取舍，读数摆在这里：`git log --since=2026-12-02
> --until=2027-01-01` 这 1,247 笔合并里，旧触发面命中 **49** 笔（21 天有触发，有触发的日子
> 平均 2.3 笔、单日峰值 6 笔），补上上面三类后命中 **117** 笔（27 天有触发，平均 4.3 笔、
> 单日峰值 16 笔）；同一把 `package` 并发锁是 `cancel-in-progress`，同一时刻只有最新一跑
> 在跑。面是逐条点名的精确路径，**不往目录级通配符扩**：同一批读数里补一条 `scripts/lib/**`
> 会变成 224 笔、`scripts/ci/**` 223 笔（间接依赖被一并算进来），所以这类扩面不做 —— 改间接
> 依赖仍然由每日定时档刷新。定时档保留不动；push 触发与定时 / 手点口共用 `package` 并发锁，更新的一跑
> 掐掉在跑的旧跑。

**发布档的触发与「三平台」现状（2026-10-31）**：设计里曾写「`tag: v*` 触发发布档、
三平台（ubuntu / windows / macOS）打包，20–40min」—— 那是**前瞻**，不是今天的形状，也**不**
在仓内任何配置里落地（仓库里没有 `tag` 事件键，只有 `pull_request` / `push` / `crontab` /
`web_trigger_package`，见 §7.7 那张表与 `.cnb.yml` 头注）。今天的发布档只有两条触发口
（`crontab: 0 2 * * *` 定时 + `web_trigger_package` 手点按钮，见上），且**只打 Windows 桌包**：
`.cnb.yml` 的 runner 是单台 16 核自托管 Windows 节点（13 §13.5 那张对照表），macOS / Linux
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
叠上去得到的不是两条结论，是一份不可信的读数 —— **并发在场时墙钟不可读**（13 §13.6.4），
这条口径在这里同样成立，别拿这一档的耗时去校准别的档。

**这一档不重抄任何判据**：清单是「装依赖 → 壳工具链自证 → 工具预置 → `pnpm tauri build` → 发布」，而
`tauri build` 的 `beforeBuildCommand` 就是 `scripts/build-desktop.mjs`，它内部那条
`pnpm build` 链带着硬规则 17/18 的产物级两道防线（`check-standalone-contents.cjs` 数两层
产物 / `check-bundle-budget.cjs` 体积棘轮）。**发布只能排在它绿之后** —— 也不许带
`--no-bundle`（带上就回到「只有 `app.exe`、没有安装包」的原点）。

**实测读数（基线 `47c8d99a`，2026-10-27 本机，同一次运行内分段计时；不是预估）**：

> ⚠️ **这张表的数不带到今天，也不在 `workerThreads` 名下。**当时评估过
> `experimental.turbopackPluginRuntimeStrategy = "workerThreads"`（历史碎片记的读数是
> `next build` 冷 88s→43s / 暖 83s→36s），但**配置里从未落地这个键**：Next 16.5 在
> Node ≥24.13.1 会按 nodejs/node 的 worker teardown bug 自动降级回
> `childProcesses`（`next/dist/server/config.js` 的 `affectedNodeRange` 分支），本仓
> engines 下限 26.12.1 ⇒ 那组读数今天不可复现，也不能拿它解释本表的偏差。
> 要今天的数就照本节末那两条命令再跑一次，**别引用本表或那组历史读数**（AGENTS「文档里的秒数都要带出处问一句」）。

> **16.5.0 的本机基线**（2026-12-07）：暖态 `Compiled` **106–111s**（16.4.6 为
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

**为什么「种目录」救不了节点**（这条是 的核心事实）：`orange-runner` 是 Windows 服务、
**StartName = LocalSystem**，所以作业眼里的 `%LOCALAPPDATA%` 是
`C:\Windows\System32\config\systemprofile\AppData\Local` —— 普通会话**进不去**
（`ls` / `touch` 探针都 `Permission denied`）；而 bundler 走 `SHGetKnownFolderPath`
（不读 `LOCALAPPDATA` 环境变量），所以在 stage 里改那个变量也不会把缓存根挪走。

**镜像那一档值得配、但不许当结案**：官方键是 `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` /
`TAURI_BUNDLER_TOOLS_GITHUB_MIRROR_TEMPLATE`（与 `PLAYWRIGHT_DOWNLOAD_HOST` 同形状）。
本机实测 `gh-proxy.com` 前缀镜像：dll **0.96s**、zip **29.5s**，且两份的 sha256 与直连**逐字同值**
（`ba63dffc…` / `5ba143b5…`；bundler 自己也会再验一次哈希）。但 29.5s **仍然在它那个 22–23s 预算之上**
⇒ 镜像把「偶然红」的概率压低，**没有变成绿**。红了先分岔：日志里有 `timeout: global` = 这台机
今天取不到工具（走）；没有 = 这条链坏了。

**落地的形状是「仓库侧一个有名字的工具镜像入口」**（`scripts、build、tauri-tools-cache.mjs`）：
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
平台侧自 起是 GA 的 artifact + 滚动 Release，与它不同形）：

- **落点由调用方给，缺省才推导**：`--root <dir>` 优先（相对路径按 `cwd` 解析；本地那条链
  传 `dist/desktop`，见下方 那段）；没给时走 `ci-cache-slot.mjs` 的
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

**本地落点改到项目内**：本地那条链调发布入口时带
`--root "$PROJECT_ROOT\dist\desktop"` —— 本机自己打的包不再写进 `<卷>\ci-artifacts\<包名>`，
诉求是「本地的包直落自己项目目录」。`--root` 优先于 `COMFY_CI_ARTIFACT_ROOT` 与
`pnpm store path` 推导，所以不传它时（平台侧形态）行为一个字没变。`dist/` 已在 `.gitignore`
的 `/dist/` 与 `scripts/docs/qoder-ignore.mjs` 的忽略名单里，不新增忽略项；一份一个目录、
`manifest.json`、`latest.txt` 指针、轮转留 2 份、三态退出码全部不变 —— 变的只是根。

**NSIS 工具现场读数（只加读数、不改判据、恒退 0）**：桌包档曾每一次都死在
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

**这格读数曾经没有执行者（的第二次现场）**：PR 把读数格合进 master
之后，CNB 桌包档的定时已经迁走、而 `web_trigger_package` 手点口从没被点过
（`cnb build get-build-logs --event web_trigger_package` 读数 `total=0`）—— 四次
`makensis 0x2` 全发生在 合入**之前**，合入之后这一档再没跑过，读数一次都没落地。
「判据在场、执行者不在场」正是 那一族，所以本轮补 `api_trigger_package`：
与 `api_trigger_daily` 同构（服务端只认 `api_trigger` 前缀，实测 400），让读数与后续修法
能被 CLI / NPC 触发复验。现场逐格复核（最近一跑 `cnb-llp-1k6jutvp5`）：`stage-2` 报
`bundler 落点：…\systemprofile\AppData\Local\tauri\NSIS` + `必需件齐全 → 不动`，
`stage-3` 全程无 `Downloading` / `Recreating it` 而直接 `Running makensis → 0x2` ⇒
工具缓存确实在场，缝在「bundler 到底去哪找、能不能真起 makensis.exe」，照读数分叉。

**自查入口**（不点按钮、不等定时）：

```bash
pnpm tauri build --config src-tauri/tauri.updater-off.conf.json  # 整条链（本机无签名私钥时；实测见上面那张表）
node scripts/build/publish-desktop-bundle.mjs --dry-run # 只打印会往哪儿落、会删谁
node scripts/build/publish-desktop-bundle.mjs           # 真发布；发布根会打在第一行
node scripts/build/publish-desktop-bundle.mjs --root dist/desktop  # 落到项目内（本地那条链）
node scripts/ci/ci-nsis-tool-probe.mjs               # 只量 NSIS 工具现场（恒退 0，只读）
```

#### 7.7.2 安装版与免安装版分开下载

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
├─ app.exe     ← src-tauri/target/release/app[.exe]（defaultShellExe 判名字）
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
「GA 侧下载页分开」，发布面没有被要求改；本地落点是项目内 `dist\desktop`（见上面
那一段）。本地想自查免安装版，先跑 `pnpm tauri build --config src-tauri/tauri.updater-off.conf.json`
（无签名私钥时；`tools\build\build-all.ps1` 会自动补这把旗标），再 `pnpm package:portable`
（`--dry-run` 只打印计划）。

#### 7.7.1 无效 workflow 会伪造一条它没声明事件的空 run —— 别拿 `event` 反推触发面

**这一节答的是「镜像仓 Actions 里那条 `event=push` 的 run 是哪来的」**。`.github/workflows/package-desktop.yml`
的 `on:` 从落地起只有 `schedule` + `workflow_dispatch`，逐笔提交逐字如此、GitHub raw 双取一致；
但它在文件坏掉那段时间里「每收到一次镜像 push 就长一条 `event=push`、`total_count: 0` 个 job、
`conclusion: failure` 的 run」。第一反应会是「文件是不是偷偷声明了 `push`」——**这条读法是错的**：
`event` 字段记的是「平台把哪个事件投递到了这个 workflow」，不是「这个 workflow 声明了哪些事件」。
文件解析不过时，平台照样会为到达的事件建一条 run 来挂注解，于是就出现「声明面里没有的事件、
却有一条该事件的 run」。

**实测读数（镜像仓 `wuxianyuedu/comfy-app`，workflow id `404530522`，公开只读 API）**：

- 坏文件期（顶层 `env:` 里写了 `${{ runner.temp }}`， 那次回归，逐笔 `git show <sha>:.github/workflows/package-desktop.yml`
  都是 `on: schedule + workflow_dispatch` 且顶层 `env:` 含 `runner.temp`）：run #5–#36 全是 `event=push`、
  `GET /runs/{id}/jobs` 恒 `total_count: 0`；#36 的 run 页面 `Invalid workflow file` / `Unrecognized named-value`
  各出现 1 次。同期 `schedule` run #1–#4 各 1 个 job（那是文件还有效的时段）。
- 修好之后（`212e524d` 起把 `COMFY_CI_TOOLS_ROOT` 下沉到 step 级 `env:`，见）：#37 起全是
  `workflow_dispatch`、各 1 个 job（#40 `success`），**再无一条 push run**。
- 同期 `master-gate.yml`（`on: push`）#36–#47 每笔 push 都起跑 `success`（含 `5fc65679` / `b209aa05` /
  `2686e35b`）——**push 事件照常发生**，只是有效文件不再为它建空 run。

**三个候选的裁决**：候选 A（无效文件为每个到达事件伪造一条没声明事件的空 run）**成立**——它同时解释
「`event=push` 却 0 job」与「修好后同样 push 却零 run」；候选 B（镜像格 `git push --force HEAD:refs/heads/master`
属 `push` 事件定义面，head_sha 与本仓逐字一致，见 `.github/workflows/master-gate.yml`）只是**push 事件的来源**；候选 C
（#5 那批文件其实有效）可排除——#5 起文件已带顶层 `runner.temp`，是坏的。

**可复做的判断口径**（下次再看到「workflow 长出它没声明的事件的 run」）：

1. **先看 job 数与注解，再看 `event`**：`GET /repos/<owner>/<repo>/actions/runs/<id>/jobs` 为 `total_count: 0`
   - 页面 `Invalid workflow file` / `Unrecognized named-value` ⇒ 这是**文件坏了**的旁证，不是触发面变了。
2. **触发面只认 `on:` 那一份**（`git show <head_sha>:.github/workflows/<file>.yml` 与 GitHub raw 双取），
   **不许从 `event` 反推**。本次就是先按 `event=push` 反推出「文件声明了 push」，与 raw 内容矛盾，
   才回头去查注解，把 的诊断带偏过一次。
3. **「修好后同一分支再推、却不出 run」不是判据漂移**：正是文件从无效变有效的那一格读数；
   要验「push 到底有没有发生」，去看同一仓库里 `on: push` 的 workflow（本例 `master-gate.yml`）有没有
   对应 run，别拿这条坏 workflow 的 run 列表当事件流水。

> 这条不进门禁：`event` 是平台侧事实、判据自身不做网络请求（`scripts/gates/check-deps-freshness.mjs` 的口径），
> 且它只在「文件坏掉」这一形出现、有确定的注解形状可指到行，写进口径比再写一条扫描器合适
> （硬规则 24 末句：怪癖的归宿是单子/口径，不是第二套判定）。

---
