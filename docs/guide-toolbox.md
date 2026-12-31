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

- **唯一入口元数据**：`tools/tools.registry.json`。`pnpm tools:sync` 按现有 `.ps1` 薄入口与 `package.json` 脚本刷新/生成注册表与薄入口；`pnpm tools:check` 校验注册表、薄入口与实际脚本一致（当前口径见命令输出，如 `92 条工具、27 个薄入口一致`）。
- **工具台读取顺序**：`tools/toolbox/catalog.ts` 的 `buildToolCatalog()` 优先走 `catalog-registry.ts` 的 `buildRegistryGroups()` 读取注册表；只有在没有注册表时才回退到旧扫描（`catalog-parts.ts` 的 `SCRIPT_GROUPS` + `tools/**/*.ps1` 扫描）。
- **注册表里有什么**：脚本项来自 `package.json` 脚本（分组 / 说明 / danger / longRunning / targets 等元数据）；Windows 薄入口来自 `tools/**/*.ps1`（排除 `tools/scripts/**` 与 `*.logic.ps1`）。说明优先用注册表里的 `description`，脚本项缺省时回退到脚本目标文件头注释。
- **回退路径（不是日常登记位置）**：`catalog-parts.ts` 的 `SCRIPT_GROUPS` 只作“无注册表回退”的兜底清单；`catalog.ts` 里的 PS1 扫描与 danger/targets 表也属于回退路径。日常新增/修改入口不要只改它们。
- **`.ps1` 跨平台等价**：文件头写了 `跨平台等价：pnpm …` 的（如 `doctor.ps1`），非 Windows 上直接显示并运行等价命令；没写的标「仅 Windows」，运行按钮禁用。
- **Windows 命令形态**：自动解析 `pwsh`（回退 `powershell`），构造 `pwsh -NoProfile -ExecutionPolicy Bypass -File tools/...ps1`，与双击语义一致。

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

- **新增 / 修改 `.ps1` 薄入口**：Windows 双击入口由 `scripts/devtools/tools-registry.mjs` 根据
  `tools/tools.registry.json` 生成（薄入口文件头会标注“请勿手改”）。新增时在注册表里登记条目
  （`id` / `groupId` / `label` / `description` / `entry` / `kind=ps1` 等），再运行
  `pnpm tools:sync` 生成/刷新 `tools/<分类>/xxx.ps1`，最后 `pnpm tools:check` 校验。不要手改
  生成出来的薄入口，也不要只改 `catalog.ts` / `SCRIPT_GROUPS`。
- **新增 / 修改 `package.json` 脚本入口**：先在 `package.json` 加/改脚本，再运行 `pnpm tools:sync`
  更新 `tools/tools.registry.json`（补分组、说明、danger/longRunning/targets 等元数据），最后
  `pnpm tools:check` 确认注册表与实际入口一致。`catalog-parts.ts` 的 `SCRIPT_GROUPS` 只作
  无注册表回退，不是主登记表。
- **校验**：`pnpm tools:check` 会检查薄入口与注册表一致；契约用例
  `tests/toolbox-catalog.test.ts` 仍核对目录构建/回退路径等关键行为（含 `design:audit` /
  `doctor.ps1` / `fetch-daily-shell.ps1` 等条目）。

## 相关文件

- 入口注册表：`tools/tools.registry.json`（唯一入口元数据；`pnpm tools:sync` / `pnpm tools:check`）
- 服务入口：`tools/toolbox/server.ts`（`pnpm toolbox`）
- 目录解析：`tools/toolbox/catalog.ts`（优先注册表；无注册表时回退扫描）
- 注册表读取：`tools/toolbox/catalog-registry.ts`
- 回退清单/解析：`tools/toolbox/catalog-parts.ts`（`SCRIPT_GROUPS` 仅回退）
- 静态页面：`tools/toolbox/public/`（`index.html` / `app.js` / `app-ui.js` / `style.css`）
- 执行器：`src/lib/console/console-run.ts`（与应用内控制台同一份）
- 用例：`tests/toolbox-catalog.test.ts`
