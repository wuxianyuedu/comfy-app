# 排障手册 · 界面、桌包与门禁（launch-and-build 分篇 §5）

> 承接 [launch-and-build.md](launch-and-build.md) 的 §5（症状 → 根因 → 对策）；
> 分篇导航见 [launch-logs-and-troubleshooting.md](launch-logs-and-troubleshooting.md)，
> 日志布局见 [launch-log-layout.md](launch-log-layout.md)。

## 5. 排障手册（症状 → 根因 → 对策）

- 症状：**工作流编辑器 / 画布整块白屏**，console 报 `ioApi.getState().xxx is not a function`
  - 根因：**运行图落后于源码**：桌面壳长开时拉了新提交，页面没重载；store 实例在挂载时创建一次、其动作集合也随之定格，而动作本身会随热更新整体替换——旧实例缺少新声明的动作，直接调用抛错被 ErrorBoundary 接住。**注意**：源码里该动作是存在的（`tsc` 干净、单测通过），报错的是运行中的旧实例，不是代码缺陷
  - 对策：已修（两层）：① `callStoreAction` 把「能力不存在」当 L1 降级——跳过本次调用 + 一条可诊断告警，不再让一次时序问题把整块画布打白；② 新增「页面是否还跑着旧代码」的判据（`/api/dev/build-id`）与应用内通知（toast + 消息中心），把「重载一次即恢复」和「重载不会丢工作」直接讲给用户。见 §4.3

- 症状：**CI 的 E2E 起不来**：`Timed out waiting 180000ms from config.webServer`（本地 `pnpm start` 却像没事）
  - 根因：**`next start` 不认 `COMFYAPP_PORT`**：默认端口由 3000 改 3100 那次只改了 config/文档，`pnpm start` 仍回落 Next 默认的 **3000**，而 `webServer.url` 与 `baseURL` 都按 3100 等 —— 等满 180s 超时（2026-09-12 定位；同一处遗漏还让「本地手起生产服务」与配置对不上）
  - 对策：已修：`pnpm start` 改为 `node scripts/start.mjs`，与 `scripts/dev.mjs` 对称（读 `.env` 的 `COMFYAPP_PORT`，再显式 `next start -p`）。**不要**把 `start` 改回裸 `next start`。参见 11 章 §11.3.1

- 症状：设置页「打开查看 ComfyUI」弹出独立第 2 窗口且空白、无法关闭
  - 根因：旧方案用 Rust `open_comfyui_window` 在壳内另开一个 `comfyui` WebviewWindow；用户反馈这违背「像文件管理器多页签」的预期，且独立窗口可能空白/难关闭
  - 对策：已改为**同一主窗口内的应用级页签**（又把页签搬到窗口标题行）：`shell-tabs-store` 管理页签，`ShellTabs` 在窗口顶部渲染页签栏，ComfyUI 以 iframe 内嵌。**「壳内独立窗口」兜底档此后已彻底移除**——用户明确要求「不要打开另一个窗口，我只要多页签的形式」；内嵌放行由启动参数 `--enable-cors-header` 保证（见上一行），判到不可嵌时也在**同一个页签**里给可读说明，不再弹窗。Rust `open_comfyui_window` 命令保留未删（无 UI 调用），避免动壳编译

- 症状：**打开全屏浮层（如「启动日志」全屏）后，标题行的页签与右上角的最小化 / 最大化 / 关闭整排点不动**（浮层本身没盖住标题行、视觉上标题行完全正常）
  - 根因：**几何让位只管「不被盖住」，不管「可点」**（第三次回归）：让位（`top-title-bar`）把标题行**让出来**，但标题行自己是流内元素（`z-index: auto`），任何**后出现在 DOM 里**的定位元素都会在命中测试里压过它。**第三方浮层不受本仓库让位规则约束** —— base-ui 的 Dialog 在 modal 打开时往 `body` 注入 `InternalBackdrop`（`div[data-base-ui-inert]`，
    `position: fixed; inset: 0; z-index: auto; pointer-events: auto`），铺满整个视口（含顶部 36px）。`elementFromPoint` 实测：遮罩赢下顶部条带，页签与窗口按钮全被吞
  - 对策：已修（判据见 16 §16.2.5 判据 4 与 12 §12.8.1）：刻度表新增最高档 `chrome`（2000，严格高于 `toast`/`popup`/`modal`），标题行取 `TITLE_BAR_CHROME_CLASS`（`~/lib/full-screen-layer`，= `relative z-chrome`），**每一个标题行渲染点各挂一处**——哪些文件在挂由下面那条门禁自己枚举，本文不抄名单。`relative` 不能省（`z-index` 对 `position: static` 不生效）。门禁
    `check-title-bar-clearance.cjs` 补第二条规则：用到 `h-title-bar` 的文件必须同时带 `TITLE_BAR_CHROME_CLASS`；刻度关系由 `src/lib/shell/overlay-z.test.ts` 钉住。运行时验证：全屏日志打开时顶部命中的仍是标题行、其 computed `z-index` = 2000

- 症状：页签栏占用了应用内的一块区域，而不是显示在窗口标题行（用户期望「像文件资源管理器那样」）
  - 根因：应用内页签方案（上一条）只解决了「不另弹独立窗口」，页签栏仍渲染在**原生标题栏下方**，等于在应用内又占掉一条 40px 区域
  - 对策：已改为**自定义标题栏**：主窗口 `decorations: false` 关掉原生装饰，页签栏与标题行合并为同一条横条——页签 + 拖拽空白区 + 最小化/最大化/关闭。配套：①`TitleBar` 渲染标题行，拖拽区用 `data-no-drag` 标记排除页签/按钮（点击不被拖拽吞掉），双击空白处最大化/还原；②窗口动作（`startDragging`/`minimize`/`toggleMaximize`/`isMaximized`/`close`）统一封在 `src/lib/shell/window-controls-client.ts`（浏览器降级为空操作）
    ，最大化状态用 `onResized` 订阅同步；③`capabilities/{default,remote}.json` 各补 5 条 `core:window:allow-*` 权限；④浏览器 / dev 无原生标题栏可让位，`shouldUseTitleBarTabs` 判据退回应用内页签栏。**改的是 `src-tauri/src/**` 与窗口配置，必须重编壳**：`cd src-tauri; cargo build --release --features custom-protocol`。回归测试见
    `src/lib/shell/title-bar-derive.test.ts`

- 症状：**打开全屏视图（设置 / 工作流编辑器 / 脚本编辑器 / 消息中心）后，页签整条消失、切不回其它页签**
  - 根因：**全屏视图仍按 `fixed inset-0` 铺满整个视口，把标题行（页签栏）盖住**（回归）：页签搬到窗口标题行之后，「全屏」的坐标系变了——标题行是**应用级 chrome**，任何视图都不该盖它；而应用内那些「全屏视图」的 `inset-0` 是相对**整个视口**定位的，于是页签被自己的视图盖掉，用户只能先关掉当前视图（实测：设置页打开后顶部只剩设置自己的 header，主应用页签不可见也不可点）
  - 对策：已修：新增 `src/lib/full-screen-layer.ts`（判据）+ `src/components/studio/fullscreen/FullScreenLayer.tsx`（视图层），全屏视图的定位从 `fixed inset-0` 改为 `fixed top-title-bar right-0 bottom-0 left-0`——**让出标题行、铺满其下方的内容区**（`bottom-0` 必须显式，否则靠内容高度撑开、拉伸不到底）。接入点：`SettingsOverlay`（含 loading / error / 未就绪三态）、
    `WorkflowEditorInner`（loading / error / 主态）、`WorkflowCanvasEditor` 崩溃兜底、`WorkflowLibrary` 动态加载占位、`ScriptMarkdownEditor`、`MessageCenterPanel`、`WorkflowCanvasSettings` / `ProjectCanvasSettings` 抽屉、`ProjectOutputs` 元数据抽屉。**踩坑**：tailwind v4 只有 `--spacing-<name>` 命名空间能生成间距类，自定义名
    `--title-bar-height` **产出 0 个类**（全屏视图会静默退回 `top:auto` 继续被盖住）——标题行高度因此定为 `--spacing-title-bar: 2.25rem`，标题行渲染点的 `h-title-bar` 与全屏视图的 `top-title-bar` 同取这一处。回归测试见 `src/lib/full-screen-layer.test.ts` 与 `e2e/critical-flows.spec.ts`（「打开设置后应用页签仍可见可点」，用 `elementFromPoint` 断言顶部命中页签栏）

- 症状：**打开居中弹窗（应用日志 / 执行日志 / 任务详情 / 模型库…）后，页签与右上角的关闭按钮被挡住**
  - 根因：**同一处回归的第二形态：首轮只改了「全屏视图」，弹窗类浮层仍是 `fixed inset-0`**（二次回归）。页签搬到窗口标题行后，任何铺满**整个视口**的浮层都会盖住标题行；而弹窗是全项目最通用的写法（25 个文件），逐个文件手改必然再漏——用户实测：打开「应用日志」后页签与右上角关闭按钮同时不可见、不可点
  - 对策：已修（判据与门禁见 12 §12.8）：① 全屏视图与模态弹窗统一经 `overlayClass(kind, extra)` / `fullScreenLayerClass(z, extra)` 取让位定位（顶部 `top-title-bar`），不再手写 `fixed inset-0`；② 接入 21 个浮层（应用日志、执行日志 ×2、任务详情、视频队列、模型库 / 标签、来源、删除工作流、产出预览、调试链路、`ModalDialog`、设置页两个弹窗、工坊 API 渠道 / LLM 上下文、节点设置、右键菜单 / 项目切换 / 种子模式遮罩、工作流库元数据编辑、
    `ui/dialog` 与 `ui/sheet` 遮罩）；③ **新增硬规则门禁** `scripts/gates/check-title-bar-clearance.cjs`（pre-commit 的 D 组「标题行让位硬规则」；流水线同名那一步已随 删除），`src/components/**`、`src/app/**` 里出现 `fixed inset-0` 即阻断，避免再靠人肉逐个文件翻。豁免仅 3 条（判据模块、注释引用、装饰背景层），见脚本内 `EXEMPT`。回归测试见 `src/lib/full-screen-layer.test.ts`、
    `tests/check-title-bar-clearance.test.ts`、`e2e/critical-flows.spec.ts`（新增「打开应用日志面板后应用页签仍可见可点」，已反向验证：改回 `inset-0` → 用例失败）

- 症状：**打开错误页后右上角的关闭按钮不见了 / 点不到**（用户原话：_这个界面会挡住右上角的关闭按钮_）
  - 根因：**同一处约束的第三个形态：首轮只想了「浮层」，路由页不在射程里**。`src/app/error.tsx` / `global-error.tsx` / `not-found.tsx` / `loading.tsx` 写的是 `min-h-screen` —— 壳里它就是 `100svh`，**从视口顶起算**，而那条 36px 的标题行（含最小化 / 最大化 / **关闭**）恰好就在视口顶部。它偏偏出现在「页面已经出错」的时候：此刻关闭窗口往往是从用户角度唯一还想做的事。门禁此前只数 `fixed inset-0` 与锚定浮层，**路由页一个字都不在射程里**，
    所以本地钩子、评审、构建全绿
  - 对策：已修（判据与门禁见 12 §12.8.1）：新增 `FULL_PAGE_CLEARANCE_CLASS`（`~/lib/full-screen-layer`，= `min-h-0 h-full overflow-y-auto top-title-bar`）——**页面在流内，不该用 `fixed` 让位**，「整屏」= 铺满标题行下方的内容区、页面自己滚（内容一高才不会被裁在视口外；`min-h-0` 是因为 `ShellTabs` 那个 `flex-1` 容器的默认 `min-height: auto` 会把滚动条顶没）。接入 4 处：`app/error.tsx`、
    `app/global-error.tsx`、`app/not-found.tsx`、`app/loading.tsx`（登录页已随登录流程一并移除）。门禁 `check-title-bar-clearance.cjs` 补**第三条规则**：`src/app/**` 里出现 `min-h-screen` / `h-screen` / `h-svh` 之类视口高度字面量即阻断（注释行豁免 —— 文件里讲「从前写的是什么」是正常的）。回归测试见 `tests/check-title-bar-clearance.test.ts`（新增 4 条）与
    `src/lib/full-screen-layer.test.ts`

- 症状：**「让出标题行」修过了，错误页/404 右上角的关闭按钮**还是**不见了**（用户原话：_这个处理过，为什么现在还是有问题，还是会盖住_）
  - 根因：**上一次修在一个错误的前提上**（同一处回归第二次修正）：错误页 / 404 / global-error / loading 是**路由段 boundary**——它们一显示，替换掉的是 `app/layout` 的**整个 children**，`ShellTabs`（含 `TitleBar` 与右上角三个窗口按钮）**整个卸载**。`FULL_PAGE_CLEARANCE_CLASS` 的 `top-title-bar` 让出的是一条**不在 DOM 里**的标题行：按钮不是被盖住，是整排消失，而「页面出错了」的时刻往往正是用户唯一想关窗的时刻
  - 对策：已修（第二次修正）：整屏路由页**自带**精简标题行。新增 `components/studio/WindowTitleBar.tsx`（拖拽区 + 最小化/最大化/关闭，无页签 —— 页签属 `ShellTabs` 的应用内状态；复用 `window-controls-client` / `title-bar-derive` 判据不重写；自带 `TooltipProvider`，global-error 拿得到提示）与 `components/studio/ShellFullPage.tsx`（`data-shell` + 标题行 +
    `flex-1 min-h-0 overflow-y-auto` 内容区，高度取 `h-dvh` —— 门禁第三条只禁 `src/app/**` 的视口高度字面量）。4 个整屏路由页全部接入；`WindowTitleBar` 与 `TitleBar` 共用 `data-slot="title-bar"`，e2e（`overlay-boundary.spec.ts`）判据不变。回归测试 `src/components/studio/panels/WindowTitleBar.test.tsx`（壳态三按钮齐备 / 非壳态整条不渲染）。**教训**：「让位」判据的前提是
    chrome 还在 DOM 里 —— 替换整棵 children 的路由页没有这个前提，它的正解是自带 chrome，不是让位

- 症状：**安装包里带着开发机的密钥与数据库**（用户/评审都看不出来：构建不报错、CI 全绿、体积护栏也只挡 GB 级）
  - 根因：**产物卫生靠「剔除目录名」的清单，而这两样是文件**：`next build` 把仓库根的 `.env`（Next standalone 的环境加载是**无条件复制**，`outputFileTracingExcludes` 实测删不掉）与 `db.sqlite`（动态路径 tracing）复制进 `.next/standalone`，`scripts/build-desktop.mjs` 的噪声清单只剔目录名 → 随 static 被编译期内嵌进 exe。**CI 不跑 `build-desktop`（也不该跑）**，而触发条件是「开发机有真实 `.env`」
    ——正是 `run-local.ps1` 自动生成 `.env` 的那些机器
  - 对策：已修（§7.3）：`outputFileTracingExcludes` 补 `./db.sqlite*`（实测有效）与 `./.env*`（尽力而为）；新增 `scripts/standalone-private-inputs.mjs` 作剔除清单的单一实现，`pnpm build` 收尾与 `build-desktop` 组装后各剥一次；`scripts/gates/check-standalone-contents.cjs` 的禁忌清单补「开发机私有输入 / 开发库文件」并把范围扩到 `src-tauri/static`；门禁见
    `tests/dist-artifact-hygiene.test.ts`

- 症状：想修 `src-tauri/static` 那条红，却发现**从任何一侧都进不去**：`pnpm build` 直接 exit 1（`[static] 顶层出现白名单外的条目 N 个` + 必备件缺若干），而 `node scripts/build-desktop.mjs` 的 1/4 第一步就是跑 `pnpm build`
  - 根因：**卡的是装配顺序，不是产物坏了**：`check-standalone-contents.cjs` 只要 `static/server.js` 在，就把那一层当**真产物**逐条判——半截装配必然红；而唯一能把这层装对的 `build-desktop.mjs` 又先跑这道正红的判据 ⇒ 两侧互为前提、互相拦死。**那道判据没有错**，错在拿上一轮留下的半截目录当基线
  - 对策：走 sanctioned 入口 `tools/build/rebuild-static.ps1`（逻辑层 `tools/scripts/rebuild-static.ps1` 就两步：先 `Remove-Item -Recurse -Force $STATIC_DIR`、再 `node scripts/build-desktop.mjs`）——**先清再建**是唯一出口。禁止为了让 1/4 变绿去删/放宽那道判据，也别手跑 `build-desktop` 却不清理。`/src-tauri/static/` 是忽略项、`git ls-files` 为 0，
    删掉不丢任何入库内容；跑完 `git status` 应当仍然是干净的（自定义 `distDir` 才会让 `next build` 去改写 `tsconfig.json`，默认链路不会）

- 症状：**`pnpm build` 走到收尾几步停住**：报 `[standalone] 顶层出现白名单外的条目 N 个`（或「src/ 下出现未逐文件登记的条目」），而代码与依赖都没动
  - 根因：**不是构建新坏了，是那道判据开始真跑了**： 之前 `scripts/gates/check-standalone-contents.cjs` 只在人手与 `build-desktop` 里出现，而那些入口都没人在按时的位置跑它 —— 于是「一条早就写好的产物判据在 master 上红了很久没人看见」本身就是这条 issue 的症状。同时 Turbopack 这条链上 `outputFileTracingExcludes` 的整目录条目**实测一条都不减**（第三件事之二的 A/B：同一份清单在 webpack 下把 40 个顶层条目砍到 10 个、在
    Turbopack 一条都不减；那句旧机制表述「Turbopack 不读这份键」已在同节订正——两个键在 Rust 侧按路由实现，只是本仓这批杂质不走路由 trace 那一路），所以产物层换成**顶层默认拒绝**之后，以前「没人把它列进黑名单就静默出去」的目录必然被点名
  - 对策：先读红话点名的条目，再按它给的两条路走：① 那东西**确实**是运行期要读的 → 同批改两处（剔除侧 `STANDALONE_ALLOWED_TOPLEVEL` / `STATIC_ALLOWED_TOPLEVEL` 与判据侧同名清单，两份逐字同源由 `tests/dist-artifact-hygiene.test.ts` 核对）并写清「谁在运行期读它」；② 不该出去（绝大多数）→ 什么都不用改，跑一次 `node scripts/standalone-private-inputs.mjs` 看它被剔掉即可。**别为了变绿往判据那侧加一项**，也别去补
    excludes —— 实测它在这条链上不做减法。口径见 §7.3

- 症状：**面板里的错误日志带着密钥原文**（pino 流里明明是 `[Redacted]`，落盘的 `app-runtime.log` 里却是明文）
  - 根因：**ERROR 镜像是一条独立落盘通道，不受 pino `redact` 保护**：`src/server/lib/logger.ts` 的镜像在取不到 `msg`/`err.message` 时用 `JSON.stringify(payload)` 整包兜底；而 `REDACT_PATHS` 的 `*.secret` 只匹配「属性名恰好叫 `secret`」，`BETTER_AUTH_GITHUB_CLIENT_SECRET` 这类 `*_SECRET` 命名一条都不命中——pino 的通配语义也表达不了「名字含 secret」
    （`*secret`/`*_SECRET`/`*secret*` 实测全无效，`*` 会把整条记录连 `msg` 打成 `[Redacted]`）
  - 对策：已修（规范 07 §7.18.2.1）：镜像不再整包透传（无可读文案时只输出键名清单），并新增**值形状守卫** `redactSecretShaped()`——在日志写入边界擦掉 PEM 私钥块 / JWT / 高熵串，不问字段名因而覆盖「名字无法穷举」的密钥；`Error` 保形

- 症状：**照文档 `cp .env.example .env` 走完，`pnpm dev` / `pnpm start` 仍然起不来** —— 输出里先出现 `- Local: http://localhost:<port>` 与 `✓ Ready in 77ms`，**之后**才抛 `Failed to load next.config.js` + `Invalid environment variables`（或 `MissingEnvFileError`）；提示里的小贴士还让去「双击 `tools/start/run-local.ps1`」（Linux / macOS
  上不存在）
  - 根因：**两层叠加，且失败时机误导**：① `.env.example` 里 `BETTER_AUTH_SECRET` 与两个 `BETTER_AUTH_GITHUB_*` 就是**空串**，而 createEnv 配了 `emptyStringAsUndefined: true` —— 空串等价于「没给」，于是照文档 cp 出来仍是 `Invalid environment variables`，看不出是「值留空」；Windows 侧一直有 `prepare-local-run.ps1` 第 4 步自动补齐，**Linux / macOS 没有任何等价物**。②
    `src/env.js` 的校验发生在 Next 加载 `next.config.js` 的阶段，而 Next 会**先**打印 Local 地址与 `✓ Ready` —— 用户读到的是「起来了但报错」，真相是端口无人监听。**只探首页会误判**：同族形态里「服务其实没起」比「起来后 500」更难分辨
  - 对策：已修（§9.1 / §9.2 第 6 条）：新增 `scripts/devtools/env-init.mjs`（`pnpm env:init`，与 `.ps1` 同口径生成随机密钥 + OAuth 占位值，幂等、不覆盖既有配置）与 `scripts/devtools/env-preflight.mjs`（`dev.mjs` / `start.mjs` 共用，**在起 Next 之前**判「文件在 + 三项非空」，失败即打印可行动作并非零退出 —— 不再出现「先 ✓ Ready 再崩」）；**同族还有 `scripts/db/db-schema-state.mjs`
    在起 Next 之前探哨兵表**（`.env` 就绪后，schema 未推时同样早退并打印可行动作，两条预检各查各的、并列挂在 `dev.mjs` / `start.mjs`）；缺文件提示里不再夹带任何 `.ps1` 入口。回归测试见 `tests/linux-env-bootstrap.test.ts`（真跑两个脚本；反向验证：还原旧入口 / 去掉预检，对应用例必失败）

- 症状：**standalone 起得来、页面全 200，但每个 API 路由都 500**（报错是 `Failed to load external module …/app-route-turbo.runtime.prod.js`，看起来像业务/数据库/鉴权问题）
  - 根因：**Turbopack 对动态 `require("next/dist/compiled/next-server/<name>.runtime.prod.js")` 字符串的追踪不完整**：只追到被 middleware 图带上的 `app-page-turbo`，`app-route-turbo`（所有 `route.ts` 都要它）一条 `.nft.json` 都没有 → standalone 的 `next-server/` 只有 3 个文件（仓库里 74 个）。构建期静默、CI 只跑 build，而本仓库 `next start` 与
    `output: standalone` 不兼容，**没有任何常规门禁会去启动 standalone**
  - 对策：已修（§7.4）：`next.config.js` 顶层补 `outputFileTracingIncludes`（`./node_modules/next/dist/compiled/next-server/*runtime.prod.js`，实测 +26 文件 / ≈2.6MB，API 全恢复 200）；`tests/standalone-runtime-completeness.test.ts` 锁配置与产物缺件；`check-standalone-contents.cjs` 加**反向**检查「必须有的」运行时脚本

- 症状：**安装包里带着 `AGENTS.md` 内部规范全文与整套 `scripts/` 门禁脚本**（解包即得；产物护栏却报「✓ 产物干净」）
  - 根因：**产物卫生清单的漏项**（与上面「密钥进包」同源、同一通道）：护栏 `FORBIDDEN` 只列了 `docs/*.md` / `src/**/*.test.*` / `changelog.d/*.md` / `.env` / `db.sqlite*`，**根级 `.md`、各 `*.config.*` 与整个 `scripts/` 一条都不匹配**；`build-desktop.mjs` 的 `STATIC_NOISE` 又**只剔目录名**——这些是文件，于是随 static 被编译期内嵌进 exe
  - 对策：已修（§7.3 末节）：`stripDevArtifacts` 走**白名单**（`scripts/` 只留运行时真的会读的那几个（`install-comfyapp-helper.ps1` + 编排器 `dev-launcher.mjs` 与其运行期依赖），新增脚本默认不进产物；嵌套条目逐项登记，禁止目录级放行），根级文件黑名单逐项点名；产物护栏加 `ALLOWED_SCRIPTS` 同款白名单 + 判据锚 `^` 不误伤 `node_modules` 里的同名 README/tsconfig

- 症状：**`pnpm test` 随机非零退出**（`Test Files N passed` / `Tests M passed / 0 failed` 全绿，退出码却来自 `Unhandled Errors`；每次点名的文件都不同）
  - 根因：**游离的异步链路在用例结束后才 resolve/reject**。已实测三处同族（都是「与报错点名的文件毫无关系」的失败）：① `use-model-library.ts` 的 `listQ.refetch().finally(() => setLoading(false))` 在 jsdom 环境拆除后才 resolve，触发 React 更新调度去读不存在的 `window`（`ReferenceError: window is not defined` @ `resolveUpdatePriority` / `dispatchSetState`）；②
    `use-custom-nodes-settings.ts` 的「完成后提示停留 800ms」`setTimeout` 同源；③ `runner-state.ts` 的 `schedulePersistLogs` **防抖定时器不属于任何生命周期**，清空内存 state 后仍在 200ms / 1500ms 后打到已 `vi.mock` 撤销的 repository（`TypeError: taskRepository.replaceLogs is not a function`）。`cleanup()` 只卸载组件、**不会取消已发出的 promise 与已排的
    timer**
  - 对策：已修：① 两处 hook 加卸载标记（先判存活再 setState）；③ 新增公共取消 API `cancelPersistLogs`，用例在 `beforeEach` **与** `afterEach` 两头都掐（只在 `beforeEach` 清，定时器会在「本用例结束后、下个 `beforeEach` 之前」的窗口里触发）。回归：`use-model-library.test.ts` 用「卡住回包 + 放行后记账」把偶发变**必现**（只统计更新调度栈的 `window` 读取，避开 react-query / tRPC 的 ambient 读取噪声），
    `reaper-decisions.test.ts` 锁「取消后不再有排期」。反向验证：还原任一实现即挂

- 症状：**host 模式任务停在队列「等待执行」**（界面不推进； 前无失败出口）
  - 根因：`COMFY_EXECUTOR=host` 时启动入口**有没有这一步**：`dev-launcher.mjs`（编排链里那一步）与 `standalone-runtime.mjs`（桌包）会按开关拉起 `scripts/executor-host.mjs`。两个裸入口**都曾漏过**：`scripts/start.mjs`（e2e 的 `CI=1` 档 webServer 跑的就是它）与 `scripts/dev.mjs`（`pnpm dev` / `tauri dev` 的入口，`beforeDevCommand` 就是它；后续同批收掉）—— 行标了 host
    归属没人领，inline 片的回收器也刻意不跨片误杀，现场因此是「一直不动、排队数一直涨」而不是报错
  - 对策：四个入口**自 2026-10 起全部接线**，任一入口起 host 都会打「executor-host 已启动（PID …）」并落 `log/current/services/executor-host-{stdout,stderr}-<时间戳>.log`；`log/current/services/executor-host.log` 尾部有 `mode=runtime` → `inject-ok`。判据见 `tests/executor-host-spawn.test.ts`（源码级断言：四个入口都调了共用件、两个裸入口那次调用排在起 Next 之前），共用件为
    `scripts/launcher-core/executor-host-spawn.mjs`。** 起排队行有了失败出口**：宿主每 5s 写心跳文件（`log/current/services/executor-host-heartbeat.json`，`COMFYAPP_HOST_HEARTBEAT` 可覆盖），Next 侧 reaper 按心跳判活——心跳停止（宿主崩溃 / boot 失败 / 没拉起）即代宿主把本片 `QUEUED` 行落 `FAILED`（原因「执行宿主已退出」并指向宿主日志），不再无限等；判据见
    `tests/reaper-dead-host.test.ts`。详见 [执行器宿主指南](../guide-executor-host.md)

- 症状：**重启后排队中的任务变成「任务卡在队列超过 Ns…请重新执行」**（不是被领回续跑）——**已修，见下一格**
  - 根因：pull 模型下 `QUEUED` 已经是健康的等待态（等槽 / 等宿主起来 / 等 ComfyUI 就绪），而 reaper 的 `STALE_MS=30s` 死信规则仍按旧形状判它；首扫在 `startReaper()` 里当场发起、排在领取循环第一拍（≥1.5s，还要过 WS OPEN 门控）**之前**，于是 aged>30s 的遗留行必输——实测同一个新宿主先数出 `hostShardQueued=1`，1.4s 后打出 `marked 1 stale QUEUED task(s) as FAILED`，说的就是这一行。重启间隔压到 30s
    以内时同一批行能被新宿主领回并跑到 `SUCCEEDED`（`claimedAt` 由新宿主写）。机制与实测时刻见 [执行器宿主指南](../guide-executor-host.md) 的「崩溃恢复」段；判决语义的收口另记| 已按收口（选项 (b)「收窄判决」）：`reapStaleQueuedTasks` 的候选集从「本片 + aged + 无 `promptId`」换成「**不属于任何已知归属片** + aged + 无 `promptId`」，本片内 aged 的排队行是健康的等待态、交给领取循环。改完同一份取证脚本（间隔 48s，同两行 host 载荷）：新宿主
    boot 后 `q2-scan hostShardQueued=1`、宿主日志零条 QUEUED 判死、遗留行被领回并 `SUCCEEDED`；RUNNING 那条对账不受影响（同批量到 117s 两轮收口）。**没有**去挪 boot 顺序——那只把窗口从 0 挪到「领取节拍 + WS 就绪」，根因还在

- 症状：**`executor-host` boot FAILED、exit 1**（launcher 显示已启动但日志随即静默）
  - 根因：运行时注入链任一步失败都会大声退出。dev 下几乎都是 `DATABASE_URL` 指向不可达路径、或 `.env` 库地址与进程 env 不一致；产物（桌包/standalone）下多一种：**按内容**选到了预编译运行时图却起不来——缺 `scripts/executor-host.runtime.mjs` = 那份产物是旧构建（同批判据：`scripts/executor-host.build.json` 在不在），externals 解析不到 = 裁剪版 `node_modules` 里没有 `@libsql/client` / `ws` / `pino`
    其中之一。两条都在 `pnpm build` 收尾的冒烟里当场拦（机制见 §7.5），不会等到运行期才暴露
  - 对策：看 `log/current/services/executor-host-stderr-<ts>.log` 的 FAILED 行原文；dev 下先核 `DATABASE_URL`（进程 env → .env 回读 → 默认，与 Next 同判据），桌面包场景把开关删掉即回 inline

- 症状：**桌包任务安静留在队列 / 宿主中途退出**
  - 根因：桌包默认 host（未设 `COMFY_EXECUTOR` 即 host；显式 `inline` 回退），**开关来源仍是壳进程的环境变量**（载荷不含 `.env`，硬规则 17）；两种装配问题会伪装成队列不动：壳起的还是 `server.js`（旧载荷 / 没重编壳）、或宿主件 / 监督者件被剪枝误删
  - 对策：按壳日志三行定性：`executor mode=host` → `host pid=… out=… err=…` → 宿主自己那份 `log/current/services/` 里的 `boot pid=` / `runtime inject-ok`。三行都没有 = 壳还在直接起 `server.js`；`executor mode=inline` = 显式回退或开关被继承（删掉该环境变量重启即回默认 host）；`host SKIPPED` = 载荷缺宿主件或监督者件，重跑 `node scripts/build-desktop.mjs`。
    **宿主中途退出由监督者（`executor-host-supervisor.mjs`）立即重启**，重启读数落 `executor-host-stdout-*.log` 与 `executor-host.log`；新宿主 boot 后按 promptId 向 ComfyUI 接管在飞任务（成功恢复产物、失败落终态、仍在跑保持 `RUNNING` 逐拍复核），**不降级回 inline**。见 §7.6 与[执行器宿主指南](../guide-executor-host.md)

- 症状：**桌包里照「建议」把解释器填进设置页、点「重试」，报的还是同一个空值路径**
  - 根因：第 6 层缓存归属：`data/app-settings.json` 由内嵌 server 写、由执行宿主读，而 `getSettingsSync()` 旧实现命中进程内缓存就永不重读，宿主把第一次读到的空值钉死（已修：缓存按文件指纹 `mtimeMs` + `size` 失效，见 §7.6）
  - 对策：自查两条就够定性：① 载荷根的 `data/app-settings.json` 里 `comfyCliPython` 是不是真写进去了（设置页保存写的是**载荷根**，不是开发检出的 `data/`）；② 宿主日志里那一行的解释器路径是 `<载荷根>\python-venv\…`（空值兜底落点）还是设置里那个绝对路径。仍拿空值 = 指纹失效这一层被绕过了（检查有没有人在调用点又加了一层自己的缓存）

- 症状：**桌包壳日志出现 `host exited code=1`，宿主 stderr 是 `unable to determine transport target for "pino-pretty"`**
  - 根因：载荷运行期没把 `NODE_ENV` 定成 production：`src/lib/core/logger.ts` 在非 production 分支给 pino 挂 `pino-pretty` worker transport，而那是 devDependency、两层产物里都没有（`server.js` 自己会补这一项，宿主不经过它）
  - 对策：判据一行：宿主 stderr 有这一句 = 运行期 env 装配被绕过（检查 `buildStandaloneRuntimeEnv` 是否还在 `...env` **之后**给 `NODE_ENV`）。反向注意：`pnpm build` 收尾的冒烟**看不见**这一条，它跑在仓库里、模块上溯会撞到仓库的 dev 依赖。见 §7.6

- 症状：**桌包任务被大声判 FAILED，行上写「未找到 comfy-cli Python 解释器：…\python-venv\comfy-cli\Scripts\python.exe」**
  - 根因：桌包不随包 Python 与 comfy-cli（百 MB 级环境不该随包），而设置项留空时执行链退回 `<cwd>/python-venv/comfy-cli/…` 这个开发检出落点
  - 对策：**判据看设置项而不是环境变量**：「设置 → 创作后端 → comfy-cli 解释器」填一个装好 comfy-cli 的 Python 绝对路径 → 保存 → 点「重试」。`COMFY_CLI_PYTHON` 只是这一项的**默认值**（与 `COMFYUI_PATH → comfyuiPath` 同形），填了设置页就以设置页为准。行上的「建议」按形态分叉：桌包指设置页那一项，开发检出给 venv 三条命令（`src/lib/comfyui/comfy-cli-python.ts`，判据是 `pnpm-lock.yaml` 在不在）。见 §7.6

- 症状：**影片一直停在「生成中」（`GENERATING`）：进度不动也不判失败；或停在「合成中」（`COMPOSING`），连界面上的「重新合成」都点不动**
  - 根因：监看循环 `void watchFilm()` 只活在当前进程里，Next 重启（dev 热编译 / 桌包重启）就把它弄丢，而镜头对应的任务还在库里由执行侧推进 —— 没人监看就是永不收口。`COMPOSING` 那一格另有原因：`composeFilm` 一见到 `COMPOSING` 就早退，唯一出口被自己的状态挡住了
  - 对策：5-A 之后由 `src/instrumentation.ts` 里**唯一一处** `resumeStalledFilms()` 在起表后续跑：`GENERATING` 接回监看（行日志留痕「进程重启后续跑监看」）、`COMPOSING` 判 `FAILED` 并把「重新合成」接回来。dev 下 instrumentation 懒编译； 起 `register()` 只串行等产物搬迁与流捕获两步，五支启动分支（含 film 恢复）**并行踢出、不阻塞服务就绪**（分支耗时落进 app-runtime 日志的 `[boot]` 汇总行）
    ——编译完成前短暂看到旧行还在原状态属正常，不是没接上。同一部影片至多一条循环（在飞表在 `globalThis.filmWatchInFlight_v1`），判据见[执行器宿主指南](../guide-executor-host.md)与 ADR §19

- 症状：**桌包里任务其实已经跑完，界面却一直显示「生成中」，而且队列从此不再往前走**
  - 根因：终态那一次库写失败被咽掉了：`fireAndForget(fail(…))` 只留一行 WARN（且日志里只有 drizzle 的 `Failed query`，原因在 `error.cause` 上没落地），既不重试也没人接管 ⇒ 那一行永久 `RUNNING`、`pendingDispatch` 还占着槽位（并发上限 1）把整条队列一起卡住。写失败的来源通常是**另一个进程的写锁**（桌包里内嵌 server 与执行宿主同开一份 WAL 库，而两侧连接都没设 `busy_timeout`）
  - 对策：之后：① 日志里的原因带 `SQLITE_BUSY` 这类错误码了（`src/lib/sqlite/sqlite-error.ts` 沿 cause 链取值）；② 状态那一次写按 `TERMINAL_DB_WRITE` 退避重试（4 次、累计只等 280ms），只认锁族错误，`no such table` 一类真故障一次都不重试；③ 穷尽后 `forgetTaskClaimEntirely()` 把本进程对这一行的**四样足迹一次摘干净**并 kick 队列 —— 回收器那句「本进程没有足迹 ⇒ 真孤儿」读的是 `pendingDispatch` / comfy-cli
    子进程 / `executedWorkflow` / `settled`，**只归还槽位不够**（实测过：只归还时那一行停了 11 分钟、22 轮回收全打 `checked` 空转）；接管不需要再写一次库，写库正是失败的那件事。④ 库级 PRAGMA 四处同源（`src/lib/sqlite/sqlite-pragmas.ts`），等锁预算则走 `createClient({ timeout: 250 })` 只在宿主那一侧 —— 开机 PRAGMA 覆盖不到池里后开的连接（实测 11ms 秒抛），判据与量具都在
    `tests/sqlite-pragma-sites.test.ts`。自查顺序：先看宿主 stdout 有没有「写库撞锁，按预算重试」/「本进程不再认领这一行」，再看 `log/` 里两侧连接的写是否在同一秒；**执行链上所有库写捕获点**（领取 / 等待提示 / 两条回收器 sweeper / 续跑 kick / 七处收口异常）现在都自带 `（SQLite: CODE / 原因）`（`sqliteAwareErrorText`， 的第一步），拿不到码时明写「原因未取到」而不是留空白；若行一直停在 `RUNNING` 而 stdout 里已经有「不再认领」，
    先查回收器那句判据读的足迹还有哪一样没摘。见 §7.6

**hook 里一条脱离组件生命周期的游离 promise 链**：`src/components/studio/hooks/use-model-library.ts` 的 `listQ.refetch().finally(() => setLoading(false))` 在测试结束（jsdom 环境已拆）之后才 resolve，于是 setLoading 触发 React 更新调度、去读已不存在的 `window` → `ReferenceError: window is not defined`（`resolveUpdatePriority` /
`dispatchSetState`）。`cleanup()` 只卸载组件、**不会取消这条已发出的 promise**。谁被点名只取决于谁的 MSW handler 回包慢一拍 → 报错文件每次不同（实测 65 轮里 4 轮，约 6%） | 已修：hook 加 `aliveRef` 卸载标记，`.finally` 先判存活再 `setLoading`；回归 `src/components/studio/hooks/use-model-library.test.ts` 用「卡住回包 + 放行后记账」把偶发变**必现**（只统计更新调度栈的 window 读取，避开
react-query/tRPC 的 ambient 读取噪声）。反向验证：去掉 aliveRef 判定 → 本条挂（0 vs 10） |

- 症状：**双击桌包后窗口一直停在启动页，壳日志里没有 `[sidecar]` 行（或报 `standalone 载荷缺失`）**
  - 根因：standalone 那三层装配任一层断掉：① `tauri.conf.json` 没声明 `bundle.resources` → 安装目录里根本没有 `static/`；② 声明了但 `src-tauri/static` 是空的/旧的（没跑装配步）；③ 载荷在但 sidecar 找不到（打包器落 `node.exe` 在资源根，不是 `binaries/` 子目录）
  - 对策：看安装目录：`static\server.js` 与 `node.exe` 都在才算装配完整；缺任一件先跑 `node scripts/build-desktop.mjs` 再 `pnpm tauri build`。**改了壳侧路径必须重编壳**（硬规则 5，带 `--features custom-protocol`）。机制与实测证据见 §7.6

- 症状：**桌包页面正常打开、接口全 500，`/api/health` 回 `db:"empty"` 且 hint 写着「执行 pnpm db:push」**
  - 根因：首启没建表：载荷只带生产依赖，`drizzle-kit` **不在其中**，桌包用户既没有 pnpm 也没有检出（实测）。这不是业务 bug，是产物缺 `schema.sql`
  - 对策：判据一行：载荷根（安装目录的 `static\`）有没有 `schema.sql`。没有 = 装配步被跳过，重跑 `node scripts/build-desktop.mjs`；有而仍 500 = 看入口日志里 `schema bootstrap` 那一行是否报错（入口只在**零表**时应用 DDL，已有库不会被重建）。见 §7.6

- 症状：**桌包里 server 起不来，壳日志出现 `[sidecar] Error: Cannot find module '@swc/helpers/_/_interop_require_default'`（require stack 指向 `next/dist/server/config.js`）**
  - 根因：载荷**不是自包含的**：`.next/standalone/node_modules` 的顶层条目是指向仓库 store 的绝对软链，`cpSync({dereference:true})` 摊平后兄弟包失联——看起来像产物缺件，实际是布局语义没搬过来（§7.6 第 3 层）
  - 对策：判据：`static\node_modules\.pnpm` **还在** = §载荷实体化 被跳过。重跑 `node scripts/build-desktop.mjs`，它会在实体化后真解析三个启动路径上的模块、解析不到就构建失败（不会让你带着坏载荷出一个安装包）

- 症状：**壳日志出现 `[sidecar] Error: EISDIR: illegal operation on a directory, lstat 'F:'`（`path` 只有盘符）**
  - 根因：桌包把 `resource_dir()` 的绝对路径当**参数**交给了 node：Windows 上 `current_exe()` 返回 `\\?\` verbatim 路径，Rust 侧 `exists()` 正常、node 却在 `\\?\F:` 处断开。只在真桌包形态下才走到（开发检出走 prebuilt）
  - 对策：运行目标必须是**相对载荷根**的形态（`SIDE_REL_RUNTIME_ENTRY` / `SIDE_REL_SERVER`），`cwd` 已给到载荷根；判据在 `standalone_payload_tests`（把绝对路径再传一次即红）。见 §7.6 第 2 层

- 症状：**安装完成后双击图标没反应 / 窗口永远停在启动页，壳日志写着 `launch mode=""，跳过 standalone sidecar`**
  - 根因：第 6 层：`COMFYAPP_LAUNCH_MODE` 原本只在「壳自己编排」那条链里写，而那条链的判据要求项目根推得出来；安装目录里没有 `package.json` 与 `scripts\dev-launcher.mjs`，于是模式从未被写、standalone 分支被跳过
  - 对策：运行模式现在在 `run()` 里、**建启动页之前**定一次（幂等，见 §7.6 第 8 层）；判据 = Rust 用例钉住「写早于建窗」。自查：壳日志有没有 `launch mode=standalone` 与 `[sidecar]` 两类行；只看到 dev URL 相关行就是这一层

- 症状：**桌包日志一切正常（`[sidecar] boot pid=… port=1239`）、浏览器打开那个端口 `/api/health` 也 200，窗口却停在启动页 0%**
  - 根因：第 7 层：启动页在**第一轮**就把应用地址锁存了，而 standalone 的 sidecar 听的是现挑的空闲端口、在那之后才写回壳状态——页面每轮探测的是默认端口，一个没人听的端口
  - 对策：判据一行：日志里 `navigate_to_app called with url:` 的端口与 `[sidecar] boot … port=` 是否同一个（不同 = 这一层）。启动页每轮向壳重取 `get_app_url`，用例见 `tests/shell-self-launch.test.ts`。见 §7.6 第 7 层

- 症状：**一次健康的桌包启动，启动页上写着「项目根未推导出来…请回到 src-tauri/target/release/ 启动 / 用 build-standalone.ps1 构建」，壳日志里同一句 `COMFYAPP_PROJECT_ROOT 为空` 每 250ms 一条**
  - 根因：第 8 层：模式决定发生得太晚（原先排在 setup 末尾，而建窗到那一刻之间实测有 8 秒），启动页在这段窗口里只能按「环境问题」回答；而 standalone 的安装目录里「没有项目根」本来就是常态
  - 对策：空根时先判形态标记（`AppState::is_standalone`，由那次决定带进来），standalone 回「独立版没有编排器状态文件」且不报 WARN。两条契约由 `standalone_payload_tests` 钉住。见 §7.6 第 8 层

- 症状：**桌包启动后 2 秒，壳日志出现 `main first paint watch timed out (120s), splash kept`**
  - 根因：看护循环里「主窗 URL 还不是应用地址」那一支 `continue` 跳过了循环底部的 `sleep`，480 次探测在微秒内烧完——那句「120s」是假的，看护提前下班（第 6–8 层修好后重跑才看得见）
  - 对策：该分支自己 `sleep(PROBE_INTERVAL_MS)`；用例 `first_paint_watch_never_spins_without_sleeping`。见 §7.6 第 8 层末尾

- 症状：**桌包启动即报 `MissingEnvFileError`（提示还写着 `pnpm env:init`）**
  - 根因：分发产物按硬规则 17 **不含 `.env`**，而 `src/env.js` 判的是文件在不在。运行期配置由 `scripts/standalone-runtime.mjs` 装配；报出这一句说明壳起的还是 `server.js`（旧载荷 / 入口被剪掉），而不是入口
  - 对策：判据：载荷根有没有 `scripts\standalone-runtime.mjs`；壳日志里 `boot pid=... port=...` 那一行在不在。修法：重跑装配并确认 `RUNTIME_SCRIPTS` 登记了入口（§7.6 第 5 层）

- 症状：**`pnpm test` 在仓库根新建 `log/` 并写入日志**（CI 上从无到有、开发者本机悄悄多几行，其中含用例的密钥标记行）
  - 根因：**用例直连真实日志路径**：`src/lib/core/pino-contract.test.ts` 的镜像用例 import 真实 `APP_RUNTIME_LOG` 用 `slice(before.length)` 读增量，`generate.test.ts` 的业务里程碑日志也落真实文件；镜像/日志是**真实写盘**副作用，不隔离就会写字
  - 对策：已修：`createPinoLogger({ mirror })` 支持注入镜像目标，两处用例都落到自己的 mkdtemp 目录；删掉 `log/` 跑 `pnpm test` 不再重建目录

- 症状：**双击 `run-local.ps1`（及其它任何走 `Invoke-Entry` 的入口）在打开逻辑脚本之前就报** `Invoke-Entry: …\tools\start\run-local.ps1:32` + `无法检索变量 '$NodeScript'，因为尚未设置该变量。`
  - 根因：**入口公共库引用了一个从未声明的变量**（的跨平台重构留的坑）：`scripts/entry-common.ps1` 的 `Invoke-Entry` 里有一处 `if ($NodeScript) { … }`，而 `$NodeScript` 只是注释里的一个 `.PARAMETER` 说明——**从未进过 `param()` 参数表，也从未被任何入口传过**。本库顶部是 `Set-StrictMode -Version Latest`，这一档会把「引用不存在的变量」从 `$null` 升级成**终止性错误**；而这条判断在主路径上（不是 else 分支），于是
    `run-local.ps1` / `verify-quality.ps1` / `run-tests.ps1` / `generate-docs.ps1` / `sync-lint.ps1` / `register-comfyapp-protocol.ps1` 等**每一个**走 `Invoke-Entry` 的双击入口都在调起逻辑脚本之前炸掉（报错还是英文函数名 + 内部变量名，用户完全看不出该做什么）。它躲过了所有门禁：`.ps1` 引用未声明变量**在解析期不报错**，只在实际执行到那一行才炸，而 `pnpm lint` / `tsc` / 结构门禁 R7-R8
    都读不到它
  - 对策：已修：删掉这条从未接线的 分支与配套的 `Invoke-NodeEntry`——本库只认 PowerShell 逻辑脚本，要调 `.mjs`（如启动编排器 `scripts/dev-launcher.mjs`）的入口各自做薄壳（`scripts/dev-launcher.ps1` 是参考形态），在 `param()` 之外新增一个没人传的开关只会再养出一个同类地雷。库头注释补上「为什么不在这里支持 `.mjs`」。回归测试 `tests/entry-common-strict-mode.test.ts`：静态核 `param()`
    声明的变量覆盖函数体引用的每一个变量（反向验证：还原旧文件即失败），并在有 PowerShell 的环境里**真跑**一次 `Invoke-Entry`，断言它走到自己的「未找到逻辑脚本」出口而不是被 StrictMode 终止

- 症状：**打开设置页时「安装形态」徽标迟迟不出现**：路径明明配好了，徽标却要等十几秒才冒出来；「端口 / 启动参数」输入框也在这段时间里亮着，随后才被隐藏
  - 根因：**形态判定与运行态探测挤在同一个响应里**：`setting.comfyStatus` 先 `await getComfyUiStatus()`（进程表查询 + 端口探测 + 解释器反查；本机空载实测进程表一步 0.5s，负载下整条链到 10s 级，见 07 章 §7.14.2），而形态是纯文件系统判定（10 次 `existsSync`，实测 ≈1.4ms）却排在它后面，于是被整条链拖着走 —— 每 10s 一次的重探测会再拖一遍
  - 对策：已修：拆出独立查询 `setting.comfyInstance`（`src/lib/comfyui/instance-kind.ts` 的 `describeComfyInstance`，fs-only，含「路径是否已配」），设置页与首屏 `setting.get` 同批拉它（毫秒级），改路径 / 启动参数保存后 refetch；`comfyStatus` 只管运行态。回归：`src/app/(main)/settings/hooks/use-settings-page.test.ts`（让 `comfyStatus` 一直悬着 → 形态仍已就绪）与
    `src/lib/comfyui/instance-kind.test.ts`

- 症状：**`pnpm exec tsc --noEmit` 红在 `.next/dev/types/routes.d.ts(120,1): error TS1128: Declaration or statement expected`（`validator.ts` 同批），并把 pre-commit 的组 A 一起拦下 —— 而这两个文件谁都没碰过**
  - 根因：**上一轮收 dev server 用了硬杀**（`taskkill /T /F`）。Next 正在写的那两个类型生成物被截成半截文件，而 `tsconfig` 的 include 把生成物纳进同一棵类型检查树 —— 于是「缓存里的半截产物」以「源码编译错误」的面目出现，报错行号还随写入进度漂移，看着像别人把 tsc 改坏了。同一条通道也会顺手造第二条假线索：`pnpm build` 的产物层用例（数 `.next/standalone` 的那几组）会拿着**上一次中断构建留下的脏产物**判红（`不含测试文件 / 不含变更碎片 / 不含文档目录` 一起红），
    而它们在同一条链跑完整之后全是绿的
  - 对策：先按 §13.6.2 复算：在干净 `origin/master` 上跑同一条 `tsc`，同样命中即是别线的红，**不许为它放宽判据**；这条现在**门槛会当场点破** —— 组 A 失败时 `scripts/gates/check-tsc-artifact-hint.cjs` 发现报错全在 `.next/` 下就打印成因与处置命令（方案 3；它只做定性，不解决共写）；确认后把损坏的 `.next/dev/types` 整目录移走（Next 下次启动自行重建），`tsc` 立刻干净 —— 别去改代码，也别删整棵 `.next`。**别再往「换 distDir」
    的方向找根治**，两条实测已把它否掉（已按此关单）：① `**/*.ts` 不进点开头目录，生成物能被检查**纯粹因为 `include` 里显式列着那两个生成目录**（同一份语法错文件放 `.next/probe/x.ts` 与非点目录各一份，只有后者报 TS1110）—— 所以删那两条不持久、也不是减法，Next 自己会写回来；② 给第二实例换 `distDir` 时 **Next 会把那个目录追加进受版本控制的 `tsconfig.json`**（实测多出 `.<dist>/types/**/*.ts` 与 `.<dist>/dev/types/**/*.ts` 两条，
    并顺手把 `lib`/`paths` 的重排成多行），同时把全检出共享的 `next-env.d.ts` 的 import 改写成指向它 —— 那个实例的半截 `validator.ts` 仍进组 A，共写没消除，只是从生成物搬到两个所有人都改的文件上，且实例目录一旦被删，悬空 import 在 `skipLibCheck` 下**一声不响**（实测全量 tsc 退 0），从「当场红 + 一条命令处置」退化成「静默失去路由类型校验」。同理，「收法改温和」在 Windows 侧也没有可用原语：`windowsKillArgs()` 恒发 `/T /F`，
    `reap-process.mjs` 的 `--force` 只在 POSIX 分叉 SIGTERM/SIGKILL（写「优先用不带 --force 的回收更温和」会误导）。⇒ 现在可执行的只有**纪律**：别在同一目录双开 `next dev`，要并行验证走 `git worktree`（§13.6.2）或直接复用已经在跑的实例；可见性由门槛那条提示负责（`scripts/gates/check-tsc-artifact-hint.cjs`）。产物类用例红时先复跑一次完整 `pnpm build`，再判它是真故障还是脏产物

- 症状：**干净检出（`git worktree` / 新 `clone`）上 `tests/storybook-tsc-input.test.ts` ④ 恒红，报 `.storybook/preview.tsx(…) error TS2882: Cannot find module or type declarations for side-effect import of '../src/app/globals.css'`；本机（跑过 `pnpm dev` / `pnpm build` 的检出）却是绿的**
  - 根因：**根目录还有一份「现生成、不入库」的输入：`next-env.d.ts`**（`next dev` / `next build` 由 Next 自己的 `writeAppTypeDeclarations` 写，整文件 gitignore）。它头两行 `/// <reference types="next" />` / `next/image-types/global` 才把 `node_modules/next/types/global.d.ts`（`declare module '*.css' {}` 在那里）拉进类型程序 —— 缺了它，任何对 `.css` 的
    side-effect import 就是 TS2882。两个各自正确的决定叠起来：`tsconfig.json` 显式 include `next-env.d.ts`（它在点目录之外，不列反而会被 `**/*.ts` 扫到，但那正是「文件进了检查面」这一半的成因），而它是生成物。**注意别按直觉把 `.next/dev/types/**` 当成同一件事**（实测分开量过）：`next-env.d.ts` 尾部那两条 `import "./.next/..."` 的目标**整目录不在时 tsc 退 0**（缺件不报错、`skipLibCheck` 下更静），
    所以四种组合里只有「`next-env.d.ts` 不在」会红
  - 对策：先按 §13.6.2 复算（干净检出上同样红即别线的红，**不许为它放宽判据**）。**本行就是这条实例的落点**（`next-env.d.ts` 属 Next 生命周期、不是 Storybook 的产物，所以不并进 §11.13.1 那张表；那张表只留「别拿自己保证不了的生成物当地基」这条一般原理）：修法**不是**去补那份生成物、**也不是**把 `next-env.d.ts` 纳入暂存面（挪它 = 组 A 的 `tsc` 与组 B 的 `eslint` 同时遍历它，与那条「只许挪 json、目录必须还在」的注释是同一个坑），而是**让判据不再需要它** ——
    判据用 Next 自己的导出 `writeAppTypeDeclarations()` 现造一份到自己的暂存目录、窄 `include` 指过去（零手抄声明）。暂存点仍落 `node_modules/.cache/`（仓库内同卷、git 与类型程序都不展开），但**必须把窄项目继承来的 `exclude` 覆写成「仓库那份去掉 `node_modules`」** —— 否则判据自己造的输入会被那条 `exclude` 挡在程序外、`include` 成摆设（实测踩过）；**不要图省事写 `exclude: []`**，那会把全仓 `src/**` 拉回来、收窄白做。
    判据收窄后必须补在场证明（`--listFilesOnly` 点名三个被引方**与那份现造的声明**），否则它会静默空转；实测读数与三条反证（TS2307 / TS2882 / 在场证明）见 `tests/storybook-tsc-input.test.ts` 文件头

- 症状：**`pnpm build` 里 `next build` 已经成功（实测 2.2min 编译通过），却死在后半段 `scripts/build/build-executor-host.mjs`：`[ERROR] esbuild is not resolvable from this script`；同一台机器同一天的 `pnpm test:coverage` 里 `tests/lockfile-diff.test.ts` 报一条真红**
  - 根因：**同一个条件的两种表现：本检出的 `node_modules` 落后于 `pnpm-lock.yaml`**。实测对账：仓库锁文件 13076 行 vs `node_modules/.pnpm/lock.yaml` 12915 行、SHA256 不同；`package.json` 声明的 devDependency `esbuild 0.25.12` 在 store 里有包，但顶层 `node_modules/esbuild` 链接不存在，从仓库根与 `scripts/` 两处 `require.resolve("esbuild")` 都
    MODULE_NOT_FOUND。`lockfile-diff` 那条用例**的职责正是抓这件事** —— 它红是它在正常工作，不是它写坏了
  - 对策：先看 `pnpm` 的提示自己怎么说（那句 `Run pnpm install` 是对的），再确认 dev server 已停（硬规则 9：dev 跑着时装原生模块会 EPERM 连锁）→ `pnpm install`（实测 1 分钟补上 `esbuild 0.25.12`）→ 复跑 `pnpm build` 应走完全链，并配 `pnpm check:standalone` 数产物。**装完 `git status` 必须仍然干净**：`pnpm-lock.yaml` / `package.json` 若被改动，那是另一件事，别混在本次排查里提交

- 症状：**`pnpm test:coverage` 退出 1，但日志里一个百分比都没有（连 `All files` 表都不印）—— 既不知道覆盖率是多少，也不知道门槛差多少**
  - 根因：vitest 的 `coverage.reportOnFailure` 缺省为 `false`：只要有用例失败，报告器与阈值判定**整段跳过**。表现是「红只剩用例那一条，覆盖率数字凭空消失」，容易被误读成覆盖率没跑或配置丢了
  - 对策：需要数字时加 `--coverage.reportOnFailure=true`（**只改报告开关，门槛与判据一字不动**）。另有两条与本行独立、但都会在这张表里被误读的既知事项：① 出现过某个测试文件**整份没跑** —— 汇总行照写「`Test Files 460 passed (460)`」，看着像全绿；但运行器**并不静默**，同一份日志里有 `⎯⎯ Unhandled Error ⎯⎯` + `Error: [vitest-pool]: Failed to start forks worker for test files …` +
    `Caused by: Timeout waiting for worker to respond`，还附一句「This might cause false positive tests」。**判成败看退出码与 Unhandled Errors 段，别只读汇总行**；核对收集到的文件数只是复核手段，不是唯一防线（要不要再为它加一条机器判据，取决于「只有 unhandled error、没有用例失败时退出码是否非 0」的实测归因 —— 我那几次跑同时有门槛不达，归不到它头上，所以先不加重复判据，见）。（本机是在满规模并行 + v8 插桩下撞到，该文件
    `--no-file-parallelism` 串行重跑 33/33 全绿；当时**只观测到一次、未做隔离复现**，别当成已定因。**第二次观测把成因坐实了一半**：一轮 `vitest run --coverage --maxWorkers=4` 在全量跑到一半时被人并发插了两次 Playwright，结果是 worker 成批崩 —— 日志里 160 段 `⎯⎯ Unhandled Error ⎯⎯` + `Error: [vitest-pool]: Worker forks emitted error.` +
    `Caused by: Error: Worker exited unexpectedly`，而汇总行写的是 **`Test Files 327 passed (327)`（0 失败）**，另外约 150 个测试文件根本没执行；连带把 `src/lib/process/**`、`shell/**`、`workflow/**` 这些**本次没碰的目录**一起报成「覆盖率不达标」的假红。所以：① 全量带覆盖率**必须独占跑**（别和浏览器/构建/另一个 vitest 并发），② 判废读的是一行 `Errors 160 errors`（它就在汇总块里，比数文件名省事）而不是
    `Test Files … passed`，③ 崩掉的轮次**不能当门槛结果**，也不许为了让数字好看去降门槛。这轮**仍然答不了**上面留的那个问题（只有 unhandled error、没有用例失败与门槛不达时退出码是否非 0）—— 本轮同时有门槛不达，归因不干净， 的这条继续挂着。）② `vitest.config.ts` 按目录设的覆盖率门槛在 Windows 上有一组拿不到（`src/lib/process/**` 这类 POSIX-only 分支根本不执行，`kill-process-tree.windows.test.ts` 里就有
    `it.skipIf(process.platform === "win32")`），master 基线与改动分支的失败集合实测一致（11 组，diff 为空）—— 口径待判，登记为

- 症状：**`cargo test` / `cargo build` 中途死在 `error: failed to build archive at …\app_lib.lib: 磁盘空间不足。(os error 112)`（或链接器临时文件写一半失败）——看着像代码 / 判据红**
  - 根因：**开发盘被构建产物吃满**（现场：G: 剩余实测 0.48GB）。`src-tauri/target` 的 debug + release 两份产物全量常驻、只增不减；`node_modules` 有 `pnpm deps:prune`，target 没有对等入口
  - 对策：先量余量（`powershell "(Get-PSDrive G).Free"`）→ `pnpm target:prune`（默认只清各 profile 的 `incremental/`，删了只影响下次编译速度）→ 不够再加 `--release`（release 产物整棵清，按硬规则 5 现重建）/ `--all`（= `cargo clean`，全量重编）。**「磁盘不足」与「判据红」是两件事**：先腾空间复跑，别照着红改代码，也别为它放宽任何判据
