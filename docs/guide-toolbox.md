# 独立工具台（`pnpm toolbox`）

> 一句话：**不进主应用**的本地小页面 —— 按分组列出本仓的开发工具，显示每个工具的
> 文件头注释与真实命令，点一下就能跑、实时看输出。给不熟项目的人用。
>
> 它和应用内「控制台」的分工：控制台在应用里、是**自由命令行**（预设只是快捷方式）；
> 工具台独立启动、是**按目录浏览**（请求只收工具 id，不收任意命令）。

## 启动

### Windows：双击即用（推荐给不熟项目的人）

双击 `tools\start\toolbox.ps1`：启动工具台，并在监听成功后**自动用系统默认浏览器
打开**它打印出来的地址 —— 不用先开终端，也不用手动复制 URL。停止时回到那个
PowerShell 窗口按 `Ctrl+C`（会先回收在跑的命令）。

> 首次使用前需把「双击 `.ps1`」关联成运行：右键
> `scripts\devtools\enable-ps1-double-click.ps1` →「使用 PowerShell 运行」。
> 浏览器没能自动打开不是启动失败：窗口里会打印地址与原因，手动打开即可。

### 终端（全平台）

```bash
pnpm toolbox
# 默认端口由系统分配，启动后打印：
# [toolbox] 工具台已启动：http://127.0.0.1:<port>/
```

要固定端口（调试 / 书签）：

```bash
pnpm run toolbox -- --port 4319
```

要在终端启动时也自动打开浏览器（双击入口内部就是这么传的）：

```bash
pnpm run toolbox -- --open
```

浏览器打开打印出来的 `http://127.0.0.1:<port>/` 即可。`Ctrl+C` 结束；结束前会先回收
正在跑的命令。

## 它从哪读工具

| 来源 | 说明 |
| ---- | ---- |
| `tools/**/*.ps1` | 用户入口（`tools/start` / `tools/build` / `tools/docs` / `tools/shadcn-registry` / `tools/database-studio`）。说明取文件头 `<# … #>` 注释；`tools/scripts/**` 与 `*.logic.ps1` 是逻辑件，不进目录 |
| `package.json` 的精选脚本 | 清单在 `tools/toolbox/catalog.ts` 的 `SCRIPT_GROUPS`（质量门禁 / 设计审计 / 环境诊断 / 文档 / 测试取证 / 构建 / 数据库）。说明优先取目标脚本文件头注释，取不到才用兜底短句 |

- **设计审计**：`design:audit` / `design:audit:json` / `design:audit:render` 都在「设计审计」组。
- **`.ps1` 的跨平台等价**：文件头写了 `跨平台等价：pnpm …` 的（如 `doctor.ps1`），
  非 Windows 上直接显示并运行等价命令；没写的标「仅 Windows」，运行按钮禁用。
- **Windows 命令形态**：自动解析 `pwsh`（回退 `powershell`），构造
  `pwsh -NoProfile -ExecutionPolicy Bypass -File tools/...ps1`，与双击语义一致。

## 怎么用

1. 左侧顶部用**分类下拉**切大类（选项带各分类工具数，默认「全部」）。切到某类后列表
   只显示该类，并自动选中该分类第一条，右侧详情随之更新；不用再滚过长列表。
2. 需要找具体工具时用搜索框：**输入即回到「全部」**并按关键词跨分类筛（工具名 / 说明 /
   命令 / 来源都匹配）。
3. 选好工具后，右侧先读**说明**（文件头原文）、命令与来源路径。标了「会改文件 / 库」的
   工具还会列出**具体写入 / 影响目标**（目录 / 文件 / 数据库 / 注册表）；点「运行」时的
   确认框也逐条写出同样的目标，而不是只给一句泛化提示。
4. 点「运行」。标了「会改文件 / 库」或「长驻 / 分钟级」的会再确认一次；
   标「长驻」的通常要自己点「停止」结束。
5. 输出实时显示（stdout / stderr 按到达顺序），结束时给退出码；可「停止」（回收整棵进程树）
   或「清空输出」。
6. **输出按工具分开记**：切到别的工具只显示它自己的日志（没跑过就是空面板）；
   正在跑 / 已跑完的工具切回来，仍能看到它自己的输出与结论。「清空输出」只清当前工具那一份。
7. **输出里的下一步命令可直接执行**：工具在输出里写了 `→ pnpm …` 的，会在输出上方给出
   「下一步命令」区。多条是下拉（命令 + 说明），单条直接显示命令；点「执行」并确认后，
   命令用同一个执行器跑，输出**追加**在当前工具下面（原诊断不丢）。
   可执行的只有三类：`package.json` 里真实存在的脚本、`pnpm install`、`scripts/**.mjs` ——
   服务端按白名单校验，客户端只回传工具 id 与选项下标。

执行面复用应用内控制台的同一个执行器（`src/lib/console/console-run.ts`）：
同一时刻只跑一条、单条 10 分钟上限、输出 20 万字符上限、停止 / 断开都回收整棵进程树。
若应用内控制台已经有一条在跑，工具台会收到同样的 409（「已有一条命令在运行」）。

## 边界与安全

- **只绑 `127.0.0.1`**（`scripts/lib/endpoints` 的 `LOOPBACK_HOST`），没有鉴权；
  **谁能连上谁就能跑目录里的工具**。别把它暴露到局域网 / 反代后面。
- 运行请求只收**工具 id**；执行「下一步命令」只收 `{ toolId, index }`。命令行由服务端从
  目录 / 上次输出里取，建议命令还要过「真实脚本 / `pnpm install` / `scripts/**.mjs`」白名单，
  客户端不能传任意命令行。
- 目录只含开发工具，不含业务端点；`.ps1` 入口与 `package.json` 脚本仍按各自原有语义执行。
- 它是**开发工具**：需要本仓检出、`node_modules`（`tsx` 来自 devDependencies）。分发产物不带它。

## 加一个工具

- **`.ps1`**：按 `tools/<分类>/` 约定加入口，文件头写 `<# 文件名 — 一句话作用 … #>`；
  有跨平台等价就写 `跨平台等价：pnpm …`。下次启动自动出现，无需改代码。
- **`package.json` 脚本**：在 `tools/toolbox/catalog.ts` 的 `SCRIPT_GROUPS` 加一行
  `{ name, fallback }`；说明会自动从脚本目标文件头取。契约用例
  `tests/toolbox-catalog.test.ts` 会核对真仓库里 `design:audit` / `doctor.ps1` /
  `fetch-daily-shell.ps1` 等条目在场且说明非空。

## 相关文件

- 服务入口：`tools/toolbox/server.ts`（`pnpm toolbox`）
- 目录解析：`tools/toolbox/catalog.ts`
- 静态页面：`tools/toolbox/public/`（`index.html` / `app.js` / `style.css`）
- 执行器：`src/lib/console/console-run.ts`（与应用内控制台同一份）
- 用例：`tests/toolbox-catalog.test.ts`
