# UI 改动怎么截「改后真实运行」图

> 对应规范 [§13.12](../standards/ship-diagnosis-and-replies.md#1312-ui-改动改完要截图在诉求单里回复)（硬规则 31）。
> 这条纪律的承重处在「**看得见**」：本仓现有判据（tsc / lint / 构建 / 门禁）一次也看不出
> 「构建期全绿、画布上看着有点不对」那一类缺陷 —— 那些事故都是逐张看截图才抓到的。

## 一句话

```bash
pnpm screenshot /settings      # 起应用 → 无头 chromium 打开 /settings → 明暗两态各截一张
```

## ⚠️ 侧栏 view 名不是路由（ISSUE #6394）

第一个位置参数只认**应用内路由**。本仓多数「屏」是 `/workspace` 上切 view
（`WorkspaceViewStack` 按 `NavItems` 的 view id 切组件），**没有自己的 URL**：

| 想拍的屏             | 侧栏 view 名                    | 照它写会怎样                 | 正确形状                                                                                     |
| -------------------- | ------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------- |
| 所有项目             | `works`                         | `/works` 是 404 空态         | `pnpm screenshot /workspace --click "button:has-text('项目')"`                               |
| 历史 / 队列 / 控制台 | `history` / `queue` / `console` | 同上，404 看起来「渲染正常」 | `pnpm screenshot /workspace --click "button:has-text('<侧栏项名>')"`（历史 / 队列 / 控制台） |
| 设置                 | `settings`                      | 被拒并念出真路由             | `pnpm screenshot /settings`（它是真路由）                                                    |
| 工作区首页           | `home`                          | `/home` 同样是 404           | `pnpm screenshot /workspace`                                                                 |

`pnpm screenshot works` 这类写法**不会静默拍一张 404**：脚本在起应用之前就拒绝
（退 2），并把它认出的可复跑命令打出来。名字表与点击选择器只有一处出处：
`scripts/screenshot-view-routes.mjs`（与 `src/components/studio/panels/NavItems.tsx` 由
`tests/screenshot-view-routes.test.ts` 对账）。

拍完请**打开图看一眼**：404 空态不会让任何读数变红（这正是本单的现场）。

Windows 上也可以双击 `tools\start\take-screenshot.ps1`（逻辑是同一份 `scripts/devtools/screenshot.mjs`）。

> **Git Bash（MSYS）注意**（ISSUE #4161）：以 `/` 开头的路由参数会被 MSYS 路径
> 转换翻成 Windows 路径（实测 `/settings` → `D:/Program Files/Git/settings`，
> 导航到非法 URL）。出口任选其一：`MSYS_NO_PATHCONV=1 pnpm screenshot /settings`；
> 路由以 `//` 开头（双斜杠不参与转换）；或去掉开头斜杠（`pnpm screenshot settings`）。
> 脚本对能识别的改写形状会自动恢复，恢复不了会给指向本注记的报错。

## 前置（一次性）

干净容器里**先跑这两条**，再跑 `pnpm screenshot`：

```bash
pnpm env:init                                              # ① 生成 .env（应用启动时要读它）
pnpm exec playwright install chromium chromium-headless-shell   # ② 两个下载物都要装
```

| 需要什么             | 怎么装                                                          | 缺了会怎样                                                                   |
| -------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Node + pnpm + 依赖   | `pnpm install`                                                  | 脚本起不来                                                                   |
| 本地 `.env`          | `pnpm env:init`                                                 | **应用起不来**（dev server 的环境预检会直接退出，不会「先打印 Ready 再崩」） |
| 浏览器二进制（两件） | `pnpm exec playwright install chromium chromium-headless-shell` | 脚本会把这条命令原样打出来（它不自动下载）                                   |

两道前置**各报各的、都指得到出口**（脚本按「`.env` → 浏览器」的顺序各问一次，缺哪个就
只报哪个，不让你起完服务再撞第二道）：

```
$ pnpm screenshot works
[screenshot] ✗ 环境配置未就绪（应用起不来，截图也就无从谈起）：
找不到 /workspace/.env —— 应用启动时必须读它。
[screenshot]   补齐：pnpm env:init（只补缺失的键，不覆盖已有配置）

$ pnpm env:init && pnpm screenshot works      # 装完 .env 之后轮到第二道
[screenshot] ✗ 浏览器不可用：
[e2e] ✗ Executable doesn't exist at …/chromium_headless_shell-1248/…/chrome-headless-shell
[e2e]   补它：pnpm exec playwright install chromium chromium-headless-shell
```

> **为什么是两个下载物**：无头档要的是 `chromium-headless-shell`（Playwright 的
> headless 档专用包，落点是 `chromium_headless_shell-<revision>/`），与完整 `chromium`
> （`chromium-<revision>/`）是**两个独立下载物** —— 只装 `chromium`，无头截图仍然报
> `Executable doesn't exist`，而报错里那串路径属于另一个目录名，容易被读成「装过了」。
> 判据本身只有一份：`e2e/support/preflight-browser.mjs` 的 `BROWSER_INSTALL_HINT`
> （e2e 与截图入口共用）。

> 仓库里**本来就有**这套能力：`@playwright/test` 是 devDependency、e2e 那 20 多份 spec 天天在用。
> 此前缺的只是「把某一屏拍下来」这一格入口，于是每次 UI 改动都以「当前无可用的图形化运行与截图环境」收场。

## 常用姿势

```bash
pnpm screenshot /settings                      # 默认：明暗两态各一张
pnpm screenshot /settings --theme dark         # 只截暗色
pnpm screenshot / --out D:\tmp\home.png        # 指定落点（一个文件放两态没意义 ⇒ 只截一张）
pnpm screenshot /workspace --full-page         # 整页而不是只截视口
pnpm screenshot /settings --wait-for "text=本地模型"  # 等某个元素出现再截（首屏数据落定的可靠信号）
pnpm screenshot /workspace --click "button:has-text('模式契约')"  # 加载后点开某个控件再截（非路由的 sidebar view）
pnpm screenshot / --no-server                  # 应用已经在跑，别自己起
pnpm screenshot /history --allow-blank         # 这一屏本来就是空态/骨架 ⇒ 显式放行（缺省不放行）
pnpm screenshot --help                         # 全部选项
```

**设置页分区直达**（ISSUE #4163）：`/settings` 支持用 hash 指向某个分区
（与分区节的 DOM 锚点同形），不用再写一次性脚本点击 + 滚动：

```bash
pnpm screenshot "/settings#settings-comfyui"   # 直达「创作后端」分区
pnpm screenshot "/settings#settings-sizePresets" --theme dark  # 直达「尺寸配置表」
```

分区 id 见 `SETTINGS_SECTIONS`（`use-settings-page-types.ts`）：appearance /
sidebar / appUpdate / llmLocal / llmRemote / comfyui / database / backup /
dataLocation / sizePresets / exit / logs。

> Git Bash 下 `/` 开头的路由会被 MSYS 路径转换改写（#4161）：加
> `MSYS_NO_PATHCONV=1`、把路由写成 `//` 开头、或去掉开头斜杠均可；
> 脚本对能识别的改写形状会自动恢复。

**非路由的 sidebar view**（ISSUE #5867）：工作区里像「模式契约」「控制台」这类屏不是 URL
路由，而是 `NavItems` 的 view id（`WorkspaceViewStack` 按 id 切组件）。用 `--click` 在页面
加载后点开对应导航项再截，不必再写一次性 Playwright 脚本：

```bash
pnpm screenshot /workspace --click "button:has-text('模式契约')" --theme both
pnpm screenshot /workspace --click "button:has-text('控制台')" --theme dark --out log/screenshots/issue-5867.png
```

路由与点击的搭配口径：**能直接到的那一页就用路由**（`/settings`、`/workspace`），
**到不了的那一屏就路由 + `--click`**（侧栏 view 一律落在 `/workspace` 上，`/` 是
启动页、不保证有侧栏）。

点击在 `--wait-for` 之后、截图之前发生；同名多项时取第一项（侧栏与页头各有一枚同名按钮
也不会报 strict 错）。点开后再选一个具体条目（例如某个模式行）可配合第二个 `--click` 用法
或 `--settle` 等待状态落定。

- **路由**就是应用内地址（`/settings`、`/workspace`、项目页等）。
- **视口**缺省 1440×900（`--width` / `--height` 可改）。
- **等多久**：默认等「网络空闲」+ 静置 2s（`--settle`）。首屏是异步加载时（转圈那种），
  用 `--wait-for` 点名要等的那个元素 —— 那比猜「加载完了没」可靠。
- **图落本机**：`log/screenshots/<路由>-<主题>.png`（`/log/` 已被 `.gitignore` 忽略 —— 截图是交付读数，不是仓库产物）。
- 应用没在跑时脚本会**自己起**（`scripts/dev.mjs`，与 `pnpm dev` 同一条入口），截完**收掉自己起的那棵进程树**。

## 拍到的不是真界面：失败读数与 `--allow-blank`（ISSUE #6470）

工具此前只会在失败时打一句 playwright 的 `waitForSelector: Timeout` —— 而「路由点错了 /
页面停在骨架 / 后端报错」三种处境在读者眼里完全一样（#6467 的现场：真实原因是开发库
schema 落后导致列表查询 `no such column`，工具全程没念日志，只能自己去翻 `db.sqlite`）。
现在两处都补上了：

**① 失败时念现场**（`scripts/devtools/screenshot-diagnostics.mjs`，判据由
`tests/screenshot-diagnostics.test.ts` 钉住）：

```
[screenshot] ✗ 截图失败（/workspace）：page.waitForSelector: Timeout 60000ms exceeded.
[screenshot] ── dev server 日志末 30 行（本次自己起的应用；后端报错通常就在这里）──
  ⨯ DrizzleQueryError: Failed query: select * from workflow_template
  no such column: origin
[screenshot] ⚠ 这段日志里有「开发库 schema 落后于当前检出」的形状：
  no such column: origin
[screenshot]   出口：跑一次 pnpm db:push（或 pnpm db:migrate）把本地库对齐 schema.ts，再重跑本命令。
[screenshot] ── 浏览器 console / pageerror（error 级 0 条）──
[screenshot] · 浏览器侧 0 条 error 级 —— 更可能是路由 / 选择器写错，而不是页面真抛错。
```

复用的是**已在跑**的应用时没有那段日志（它不在本进程里），工具会明说这一点，
而不是装作「日志里没有」。「复用的应用没有输出」与「输出里没有报错」是两件事。

**② 骨架态不许报 ✓**：没给 `--wait-for` 时，截完先取一次读数 —— 本仓 `Skeleton` 基元的
标记（`data-slot="skeleton"`）还在场，或可见文本 0 字 ⇒ **不报 ✓、退 1**，并给三条出口：

```
[screenshot] ⚠ 这张图疑似不是真界面：页面上还有 2 个 loading 骨架（data-slot="skeleton"）—— 首屏数据没落定
[screenshot]   这一张**不算**交付截图：骨架/空态不是「改后真实运行」（规范 §13.12）。
[screenshot]   出口：① 给首屏数据落定的信号 --wait-for "<选择器>"
[screenshot]         ② 先 --settle 5000 拍一张，看界面停在哪
[screenshot]         ③ 确认这一屏本来就是空的 ⇒ 加 --allow-blank 显式放行
```

图**仍然落盘**（可以先打开看一眼），只是不给成功读数。给了 `--wait-for` 就不判骨架 ——
调用方已经点名了「什么算落定」，那比启发式可靠。判据只认 `data-slot="skeleton"`，
不认 `animate-pulse` / `role="status"` 这类到处都在的类名与角色（`role="status"` 在
`src` 里有 72 处，按它判会把健康页判成骨架）。

## 明暗两态

本仓主题走 `next-themes`（`<html>` 上的 `dark` class，持久化键 `theme`，见 `src/app/ThemeProvider.tsx`），
脚本在首帧前就把 `localStorage.theme` 写成目标态 ⇒ 渲染出来就是那一态，不必等用户点切换。

规范 §13.12.2 要求：**改了暗色 / 主题 / 状态色，明暗两态各一张**；改了交互，截到能看见交互结果那一帧
（展开的面板、选中态、hover、报错提示），别只截静止首屏。能点开的面板与选中态用 `--click`
在脚本里点开再截；hover 与纯瞬时提示脚本仍点不出来，那种帧用系统截图工具补那一张。

## 传到诉求单

上传走现成命令（**不新造第二套**，形状见 `cnb-upload-attachment` skill）：

```bash
pnpm exec cnb issues upload-image --repo moon-read/comfy-app-t3 --file "<上面打印的路径>" --number <诉求单号>
pnpm exec cnb issues comment --number <诉求单号> --body "改后截图：<asset_link> · <改了哪、请核什么>"
```

- 发到**本次诉求那张 Issue**（任务派发者发起的那张单），不是另开一帖、不是只贴进 PR 描述。
- 正文带一句人话：改了哪一处、哪几张对应哪态、希望对方核什么。
- `upload-image` 返回 `asset_link` 即上传成功；**别在发之前用 GET 回读探活**（那一跳恒 404，是「还没发布」不是「上传失败」）。

## 发不出图时怎么办

按 §12.18「先找现成出口」，按顺序试：

1. `pnpm screenshot`（本仓自己的无头截图，**首选**）；
2. 应用已经在跑 ⇒ `pnpm screenshot /路由 --no-server`；
3. 浏览器没装 ⇒ 脚本会打出安装命令（两件都要装），装完再试；
   3.1 缺 `.env` ⇒ 脚本会提示 `pnpm env:init`，补完再试（干净容器里这一步最先撞到）；
4. 本机根本没有可运行环境（容器 / 无头 CI / 缺 `.env`）⇒ **如实写明「本次截不了图 + 原因 + 建议怎么人工复核」**，
   不拿文字描述冒充截图、不跳过这一格。

兜底那一档不是「交付完了」，是「这一格没做」—— 交付总结里要写出来。

## 什么不算 UI 改动

见规范 §13.12.1：判据是「用户看不看得见」，不是「改了哪个目录」。纯逻辑 / 数据层 / 脚本 / 文档 /
配置 / 门禁 / 依赖升级（没动到渲染结果）不算；拿不准就按「算」处理 —— 贴一张的成本远低于漏贴后返工一轮。
