# 01. 工作区与导航（FR-WS）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.1 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-WS-01 工作区容器与 28 视图注册表

- 状态：已上线
- 需求：产品主体是一个全屏工作区容器；所有主界面以「视图」在其中切换，
  视图清单只有一份注册表（侧栏 / 页签 / 顶栏标题 / 命令面板都读它）。
- 行为与验收：`src/components/studio/panels/NavItems.tsx` 的 `NAV_ITEMS` + `PROJECTS_ENTRY`
  是唯一注册表（`WorkspaceView` 共 28 个：全局项 21 + 项目页签 6 + 项目入口 1；
  侧栏列 19，配置面 20，见 `docs/product/overview.md` §4.1）；
  新增视图不同步登记它 = 该需求被破坏（入口会缺）。屏内页头标题
  统一取 `pageHeaderTitle(view)`，视图内不再出现第二个名字
  （回归：`tests/page-name-single-source.test.ts`）。侧栏按 `NavItem.group`
  分「创作 / 运行 / 配置」三组（#5907）：组间只加分隔与间距，入口顺序与名称
  不变，配置类入口弱化一档字色。
- 落点：`src/app/workspace/page.tsx`、`src/components/studio/panels/NavItems.tsx`、
  `src/components/studio/shell/AppShell.tsx`、`WorkspaceViewStack.tsx`

#### FR-WS-02 视图页签（多开 / 切走保留 / 瞬时页签 / 一项目一页签）

- 状态：已上线
- 需求：视图以页签打开，可同时开多个；切走再切回来保留编辑态；
  哪些界面切走即关由配置面逐项决定（见 FR-WS-10）。
  **一个项目只占一个页签**（ISSUE #4765）：项目级视图（主页 / 画布 / 工坊 /
  资源库 / 产出 / 成片）全部折叠到该项目唯一的那个页签，页内去哪一屏由
  左侧列表分区切换，不再各开一页。
- 行为与验收：`isTransientView(view, config)` 只认**生效配置**（项目默认 + 本机覆盖），
  注册表不再写 `transient` 标记（ISSUE #3798）；不变式是「最多只有当前页可以是
  transient」（`withTransientPruned`）。画布 / 工坊这类有编辑态、跑长任务的视图
  出厂**不得**设为切走即关。项目页签的键是 `project:<id>`（`projectTabKey`），
  旧版「一项目多行页签」的存量数据解析时折叠为一条、不整份作废；切到某个项目
  页签时活跃项目跟着切（画布 / 工坊内部读写的是活跃项目）。
- 落点：`src/lib/shell/shell-tabs-store.ts`、`src/components/studio/shell/ShellTabs.tsx`、
  `workspace-tabs.ts`、`src/components/studio/project-workspace/project-sections.ts`

#### FR-WS-03 命令面板（打开全局视图）

- 状态：已上线
- 需求：命令面板可搜索并打开全部全局视图，与侧栏、「+」菜单同一份数据源。
- 行为与验收：面板列表由 `globalNavItems()` 派生（非第二份清单）；
  搜索命中项与侧栏可见项一致（设置不在侧栏但可被搜到）。
- 落点：`src/components/studio/shell/CommandPalette.tsx`

#### FR-WS-04 项目界面与项目视图入口（页内左侧列表切换）

- 状态：已上线
- 需求：项目类视图（主页 / 画布 / 工坊 / 资源库 / 产出 / 成片）只在项目界面
  出现；一个项目一个页签，项目内的去处在项目页**左侧列表**里选
  （ISSUE #4765）：概览 / 画布 / 工坊六阶段（剧本 · 角色卡 · 场景分镜 ·
  镜头生图 · 视频生成 · 成片合成，编号 1~6）/ 资源库 / 产出 / 成片，界面
  全部在项目页内切换。没有活跃项目时不放项目类入口。
- 行为与验收：左侧列表是 `ProjectSectionRail`（分区注册表在
  `project-sections.ts`，阶段状态与项目主页同一份 production 派生）；
  已到访的分区保持挂载（CSS 显隐），工坊六段共用一个受控的
  `WorkshopPipeline` 实例（内部阶段轨道隐藏）。「+」菜单只列项目「主页」
  一页（旧版列六页）。侧栏「项目」行支持右键「编辑名称」（ISSUE #4808）：
  改名对话框预填当前名、重名自动 `_2/_3` 后缀并预览，本地项目与只在服务端的
  项目都同步改名，侧栏行即时更新。侧栏「项目」行右键菜单还支持「删除项目」
  （ISSUE #4836）：红色危险态菜单项，点击弹危险态确认框，确认后走与项目页
  左列表同一条删除链路（本地与服务端一并删、关该项目页签、刷新活跃项目）
  并 toast 回执。侧栏「项目」面板的行内悬停反馈只认本行
  （行级组 `group/row`，ISSUE #4812），悬停同面板其它行不点亮别的行。
- 落点：`src/app/workspace/page.tsx`（「+」菜单清单）、`NavItems.tsx`、
  `src/components/studio/shell/AppShell.tsx`（项目行右键菜单 / 行级悬停组）、
  `src/components/studio/panels/RenameProjectDialog.tsx`、
  `src/lib/project-canvas/canvas-store.ts`（`renameProject`）、
  `src/components/studio/project-workspace/ProjectWorkspace.tsx`、
  `src/components/studio/project-workspace/ProjectSectionRail.tsx`

#### FR-WS-05 明暗主题

- 状态：已上线
- 需求：全应用明暗两态，两态共用同一套设计 token，不为暗色单写一套色。
- 行为与验收：主题切换不重载应用；取值冲突以 `src/app/globals.css` 为准
  （设计契约见 `docs/DESIGN.md`，样式判据见规范 03 章）。
- 落点：`src/app/layout.tsx`（`ThemeProvider`）、`src/app/globals.css`

#### FR-WS-06 日志面板（分类开关 / 虚拟列表）

- 状态：已上线
- 需求：应用内可查看运行日志；日志列表虚拟化；可按分类显隐。
- 行为与验收：分类开关持久化在本地（写失败仅内存态，不崩）；
  长日志滚动不卡（虚拟列表）；日志落盘布局见规范 07 章。
  行距三档（紧凑 / 标准 / 宽松）、文字大小三档（小 / 标准 / 大，ISSUE #4746）
  与精简列（隐藏时刻等级别列时连行首类别前缀一并隐藏）是本地显示偏好
  （ISSUE #4716 / #4717）；换行行高按内容实测回填，不留估高空行（ISSUE #4715）。
  字号档的行盒与折行容量随档位同步（虚拟估算与实际同口径，行内上下留白对称）。
- 落点：`src/components/studio/logs/`（`LogProvider` / `LogPanel` /
  `VirtualLogList.tsx`）、`src/lib/log/app-runtime-log.ts`

#### FR-WS-07 陈旧实例提示（长开期间拉到新代码）

- 状态：已上线
- 需求：应用一直开着、期间拉到新代码时，应用内主动提示「界面比代码旧」
  并给出一次修好的办法，不等用户撞上白屏。
- 行为与验收：构建号变化被检测到即有提示；处置办法见
  `docs/guide-stale-code.md`。
- 落点：`src/app/layout.tsx`（`CodeUpdateWatcher`）、`docs/guide-stale-code.md`

#### FR-WS-08 全局状态面（消息中心 / 浏览器状态栏）

- 状态：已上线
- 需求：全局挂载消息中心与状态栏，承载应用级提示与连接状态；系统资源读数
  （CPU / 显存 / 内存）由右下角「执行总控」悬浮面板承载。
- 行为与验收：两者挂在根布局、不随视图卸载；不承载业务交互
  （业务提示走各视图内的 toast / 错误条）；底部状态栏不再显示显存/内存，
  悬浮按钮显示 CPU，展开面板显示 CPU / 显存 / 显存·ComfyUI / 内存。
- 落点：`src/app/layout.tsx`（`MessageCenterPanel` / `BrowserStatusBar`）、
  `src/components/studio/queue/QueueFloatingPanel.tsx`、`src/lib/comfy/cpu-usage.ts`

#### FR-WS-09 UI 控件总览页（/ui-kit）

- 状态：已上线（#5946 补导航当前分区标记与图标档）
- 需求：把项目里全部可视化基元摆到同一屏，让「控件颜色 / 背景色错档」
  在明暗两态下都能一眼看出来（ISSUE #3525）。
- 行为与验收：`/ui-kit` 地址栏可直达；页内含语义 token 墙（表面 / 文字 /
  边框 / 品牌 / 状态五组）、「基元 UI 速览」专区（核心基元各取一态的紧凑总览，
  置于 token 墙之后、功能分区之前，ISSUE #4110）与六个功能基元分组，全部走语义
  token 类名（`theme:check` 判 0 写死色值）；速览与功能分区是同一批基元的两档视图
  —— 前者一眼扫「有哪些基元」，后者看全 variant / 尺寸矩阵，逐 prop 形态仍归 Storybook。
  页头大标题改为仅读屏可见（`srTitle`）—— 顶栏已在说屏名，可见 h1 不重复；
  左侧有固定的大类导航（八个分区锚点，点击跳到对应分区，ISSUE #4125），
  当前分区锚点带 `aria-current="location"` 与 `u-selection` 选中态（复用
  设置页的 `useSectionScrollSpy`）；导航与主题开关图标统一 16px（#5946），
  窄屏下自动隐藏。补全了此前未展示的基元（Icon / Separator / TruncatedText /
  StepperInput / SelectMenu / MultiSegmentPopover / FilePickerButton /
  MediaThumbnail / StatusButton / PageHeader），全库可视化基元基本覆盖。
  右上角开关切换的是应用全局主题
  （与设置页同源）；命令面板（⌘/Ctrl+K）「其他」组有「UI 控件总览」
  入口；工作区里以 `uiKit` 视图页签打开（ISSUE #3726）；页签档位按项配置
  （ISSUE #3798）。**现行出厂档**：`uiKit` = `shared`（切走即关）—— 这一档是 #5003 对
  #3798 当时「切走保留（`independent`）」验收的**反转**，同批把 `models` 一并改为 `shared`，
  并把 `model-adapters` / `model-test` / `mode-contract` 反向改为 `independent`；
  固化 #3798 验收的那条 e2e 已随反转对齐现行档（PR #5023），所以「代码 + 单测 + e2e」三处
  现在说的是同一件事（原始记录是 ISSUE #5024，本段即现行口径）。
  根节点自带**独立滚动容器**：工作区页签形态撑满父级
  高度（`fillHeight`），独立路由形态用视口档，两处都能用滚轮看到全部基元
  （ISSUE #3798 —— 此前内容被外层 `overflow-hidden` 裁掉、看不全）。
  逐 prop 的形态矩阵归 Storybook。
- 落点：`src/app/(main)/ui-kit/page.tsx`、
  `src/components/ui/ui-kit-gallery*.tsx`、`src/components/studio/shell/CommandPalette.tsx`、
  `src/components/studio/canvas/WorkspaceViewStack.tsx`

#### FR-WS-10 界面页签行为（切走保留 / 切走即关，按项配置）

- 状态：已上线
- 需求：工作区的每个全局视图，点开后是**切走保留**（常驻，切走不关）还是
  **切走即关**（切走就关、不在页签条上留位置），按项配置；配置落在 JSON 里，
  并可在设置中修改（ISSUE #3623 / #3798）。非侧栏的常驻界面（设置、UI 控件总览）
  同样受这一份配置管 —— 入口在顶栏菜单 / 命令面板，不改变「行为该能配」这件事。
- 行为与验收：配置面 = `configurableTabViews()`，即首页以外的**全部 20 个全局视图**
  （首页是固定页签，不在配置面内）；判据 `isTransientView()` 只认配置面，项目默认
  为每一屏都显式写了档位：`uiKit` 出厂 `shared`（切走即关；#5003 起反转 #3798 的
  `independent` 档，同批 `models` 也转 `shared`、`model-adapters` / `model-test` /
  `mode-contract` 转 `independent`，现行档以本段为准）、`settings` 出厂
  `shared`（读过即走）。注册表不再保留 `transient` 标记，避免「设置里配了、界面
  却不认」。两档行为对每一项都可选，当前生效值在界面上看得出来；改动即时生效 ——
  已经开着的页签按新规则在下次切换时生效。设置页的出口：本机覆盖是
  **改一档即存**（落 `data/`，开发版与正式包都能用；ISSUE #3948 去掉了「保存」那个
  按钮 —— 配好就落盘，改完没点就切走不该等于白改）；「还原默认」只在真有本机覆盖
  时出现。项目默认那份入库 JSON 运行期只读不写（ISSUE #5001）—— 改它走改代码 /
  提 PR 那条路。
  项目默认那份 JSON 恰好覆盖配置面内的每一项（漏登记由用例拦下）。
- 落点：`src/components/studio/panels/NavItems.tsx`（配置面清单 + 判据）、
  `src/components/studio/canvas/workspace-tabs.ts`（状态规则）、
  `src/lib/shell/sidebar-tab-behavior.ts`（纯函数层）、
  `src/lib/shell/sidebar-tab-defaults.json`（项目默认）、
  `src/lib/shell/sidebar-tab-behavior.server.ts`（落盘）、
  `src/server/api/routers/sidebar.ts`、
  `src/app/(main)/settings/components/SidebarTabSection.tsx`

#### FR-WS-11 启动耗时可视化（逐阶段）

- 状态：已上线
- 需求：启动过程中能看出「耗时都花费在了哪里」，为后续启动优化提供跨运行可比的
  读数（ISSUE #4185）；应用内要有**独立**的查看入口，不挤占日志面板（ISSUE #4522）。
- 行为与验收：启动页进度条下有**逐行**的启动耗时分解——每行「阶段名 + 比例条 +
  秒数 · 占比」，按耗时降序点名 ≥0.1s 的前 3 行，其余段收进末行「其余 N 段共 X s」
  并给**墙钟合计**（随每次进度快照边等边刷新，进行中的段实时补时长并标注
  「（进行中）」；#4327：此前的 12 色密彩条分不清每段是什么，改逐行可读）；
  应用内入口默认在**顶栏右上角应用菜单的「启动耗时」项**，点开独立的「启动耗时
  时间线」弹窗（ISSUE #5420 起入口落点可配：在「设置 → 界面页签」里可选
  **收进右上角菜单**（默认，老用户不变）或**侧边栏常驻**；两处入口共用同一份
  面板状态，一个动作只留一个可见入口）（#4522：不再放在日志面板顶部，避免影响正常看日志）——弹窗内
  全部阶段按**开始顺序**铺成甘特式时间线（左缘 = 该段起点占合计、宽 = 该段
  时长占合计，并行段各占一行直接可读），行首徽标区分**前端 / 后端**（首页编译
  为前端侧，编排器与服务进程各阶段为后端侧），图例给两侧小计（并行段分别累计，
  两侧之和可能大于墙钟合计）；无读数（纯浏览器开发 / 读数未生成）时给空态说明。
  数据源 `GET /api/dev/launch-timings`，启动页关闭后仍可查；`dev-launcher.log`
  的「启动耗时分解」一行给出逐段秒数与墙钟合计（成功 / 超时 / 失败路径都打）；
  `run/launch-status.json` 与 `run.json` 带 `timings` 字段（后者随运行包归档，
  供跨运行对比）。阶段划分与出口见规范 launch-and-build.md §3.3「耗时时间线」行。
- 落点：`scripts/launcher-core/timeline.mjs`（唯一实现）、
  `scripts/dev-launcher.mjs`（埋点与分解行）、
  `scripts/launcher-core/{startup-gates,shell-stage,dev-boot}.mjs`（分段计时）、
  `splash.html`（逐行耗时分解渲染）、
  `src/components/studio/panels/TopBar.tsx`（应用菜单入口）、
  `src/components/studio/panels/SidebarLaunchTimingsButton.tsx`（侧栏常驻入口）、
  `src/components/studio/logs/launch-timings-entry-store.ts`（入口落点偏好，#5420）、
  `src/components/studio/logs/LaunchTimingsPanel.tsx`（应用内时间线面板）、
  `src/lib/shell/launch-timings.ts`（读数解析 + 前后端侧别归类）、
  `src/app/api/dev/launch-timings/route.ts`（应用内读数端点）

#### FR-WS-12 侧栏品牌图片（左上角图片可自定义替换）

- 状态：已上线
- 需求：工作区侧栏左上角是一个**矩形**品牌位，位里展示品牌图；图片**点击回主页**
  （悬停提示「主页」，且无悬停背景框），换图入口在「设置 → 外观」；首页导航项与其它项同一选中口径。
  **默认品牌图就是应用图标本身**（`public/app-icon.png`，取自 `src-tauri/icons/icon.png`
  的 128px 下采样，与任务栏 / 托盘 / 安装包上那一枚同源，#6346）——不再是一张带 `COMFY`
  字样的宽扁字标，用户不必再猜「哪个才是这个应用」；用户自定义图不重新着色。
- 行为与验收：矩形位定高、占满侧栏可用宽（`h-12 w-full`），图在框内居中并且不撑高框子
  （换过宽扁图时下面导航项不会被推走）；折叠成图标轨时退到 `size-8`。默认展示应用图标；
  在「设置 → 外观 → 品牌图」选本地图片后即时替换并持久化到本机（localStorage），刷新后仍保留；
  「恢复默认」回到应用图标并清掉自定义。侧栏图随广播即时更新，但点击只回主页、
  不再打开文件选择框。首页是固定落点；当前视图停在该页时，首页导航项与其它视图一样显示
  选中态（`isActive` / `data-active`），切到别的视图后不亮（#5689）。图片不上传服务端、不入库。
- 落点：`src/components/studio/panels/SidebarBrand.tsx`、`src/components/studio/shell/AppShell.tsx`、
  `src/app/(main)/settings/components/AppearanceSection.tsx`、`src/lib/appearance.ts`、`public/app-icon.png`

#### FR-WS-13 首页项目区（继续大卡 / 空态 / 加载 / 失败）

- 状态：已上线（#5809）
- 需求：首页「最近项目」区回答「接着做哪个项目 / 起一个新的」：有项目时保持
  继续大卡 + 小卡栅格；**没有项目**时给可操作空态（标题「还没有项目」、
  新建画布项目主按钮、查看全部项目 / 去历史次按钮），不再用无字骨架卡冒充；
  空态在内容列内垂直居中并放宽到可读宽度（#5907），加载 / 失败 / 有项目三态
  保持原有布局；
  **加载中**才显示带 `role=status` 与「正在加载项目」可访问名的骨架；
  **读取失败**显示可读原因与「重试」，失败不落成永久骨架。
- 行为与验收：最近项目来自 `canvas-store`（localStorage），挂载后一 tick 落定；
  失败原因经 `errorText` 翻译，重试重新读取并在成功时恢复列表（`HomePage.projects.test.tsx`）。
- 落点：`src/components/studio/panels/HomePage.tsx`、`src/app/workspace/page.tsx`、
  `src/components/studio/canvas/WorkspaceViewStack.tsx`

#### FR-WS-14 新手引导（分步开箱流程，#5862）

- 状态：已上线（仅手动入口，ISSUE #5881）
- 需求：从「刚装好」到「能生成第一张图」的分步引导。**不自动弹**（自动弹出的版本还没做好，
  会把没准备好的人拦在第一屏），只在首页「最近项目」标题行留一个「新手指南」按钮，
  想走一遍的人自己点。
- 行为与验收：① 进工作区**不弹任何引导**，首页也没有「点了就弹」以外的自动触发；
  ② 首页标题行有「新手指南」按钮，点开弹窗从第一步开始（每次打开都回到第一步）；
  ③ 弹窗内分步显示真实配置状态（ComfyUI 配置 / 运行态、模型数、工作流数），
  「去配置」直达对应设置分区并关闭引导；④ 关闭（跳过 / 完成）**不写任何本地标记** ——
  没有自动弹的那一侧之后，标记没有读者，下次仍然是手动点开。
- 历史验收中已撤下的部分（随自动弹窗下线）：无标记自动打开一次、完成/跳过写
  `comfyapp:onboarding:v1`。
- 落点：`src/app/workspace/page.tsx`（挂载 + 打开状态）、
  `src/components/studio/panels/HomePage.tsx`（按钮入口）、
  `src/components/studio/onboarding/`（弹窗与取数 hook）；
  回归：`OnboardingWizard.test.tsx`、`HomePage.projects.test.tsx`、
  e2e `critical-flows.spec.ts` 的「不自动弹 / 点按钮才打开」。
