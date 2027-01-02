# 功能需求详述（Feature Specs）

> 与 [feature-catalog.md](feature-catalog.md) 同编号同标题。
> 每条四格：**状态 / 需求 / 行为与验收 / 落点**。「行为与验收」写的是
> **怎么判做到**——能跑命令、能指路径；不写不可判的词。
> 做改动前读对应条；改行为同批改本文件（规则见 [README.md §5](README.md)）。

---

## 1. 工作区与导航（FR-WS）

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

---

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

## 2. 账号与访问（FR-AU）

#### FR-AU-01 邮箱注册 / 登录

- 状态：已退役（登录页与邮箱注册 / 登录流程已按裁决移除，应用无需登录即可使用）
- 需求：登录页与邮箱注册 / 登录流程已删除，应用无需登录即可使用。
- 行为与验收：不存在 `/login` 路由与登录表单；访问应用直接进入工作区，
  不要求账号登录。
- 落点：`src/app/workspace/page.tsx`、`src/lib/auth-server.ts`

#### FR-AU-02 GitHub OAuth（桌包内不可用）

- 状态：已退役（无登录页与登录流程，GitHub OAuth 登录入口已按裁决移除）
- 需求：无登录页与登录流程，不再提供 GitHub OAuth 登录入口。
- 行为与验收：应用内无 OAuth 登录入口；无需第三方登录即可使用。
- 落点：`src/server/better-auth/config.ts`（历史配置保留，界面入口已移除）

#### FR-AU-03 本机单用户（无需登录）

- 状态：已上线（ISSUE #3827 调整）
- 需求：应用无需登录即可使用；无会话时统一回落演示用户。
- 行为与验收：`src/lib/auth-server.ts` 为唯一判决点；无会话请求不返回 401，
  tRPC / REST 按演示用户或已有会话用户处理。
- 落点：`src/lib/auth-server.ts`、`src/server/api/trpc.ts`

#### FR-AU-04 会话与端点限流

- 状态：已上线
- 需求：会话落 `session` 表；鉴权端点限流（auth 端点 10s/100 次、
  邮箱登录 10s/5 次、忘记密码 60s/3 次）。
- 行为与验收：超限返回可感知的错误而非无限等待；会话解析在 tRPC 上下文
  统一完成。
- 落点：`src/server/better-auth/config.ts`（rateLimit）、
  `src/server/api/trpc.ts`

---

## 3. 项目画布（FR-CV）

#### FR-CV-01 画布项目增删改查（先命名后创建，服务端镜像）

- 状态：已上线
- 需求：画布项目（`proj_*`）可创建 / 重命名 / 删除 / 切换；**新建先输入项目
  名称、确认后再创建**（名称必填，重名自动加 `_2/_3` 后缀），本地不再留
  「未命名」草稿项目（ISSUE #4765）；数据本地即时、服务端镜像（nodes / edges
  JSON）。项目列表（所有项目屏 / 侧栏）**只显示服务端已有的项目**，本地还没
  同步上去的行不再列出（新项目由「首次推送成功」事件带回列表）。
  项目**删除**有两个入口：「所有项目」屏的逐卡删除，与项目页左侧列表底部的
  「删除项目」（确认后本地与服务端一并删、该项目页签关闭回落首页）。
  项目**新建**入口只在「所有项目」屏与首页（#6390：侧栏「项目」分组里那条重复
  入口已撤）；「所有项目」屏的按钮与空态文案都叫「新建」、说明句不再把项目说成
  「画布项目」（项目里同时装画布、工坊内容、素材与成片）。
- 行为与验收：本地 store 是交互真值、服务端是持久真值；
  项目 id 客户端生成、服务端 upsert 不重发 id。
- 删除级联（#4737）：删项目 = 删掉它在库与盘上的全部痕迹——production
  （工坊内容面）、工坊会话、成片（含镜头与 `films/<id>.mp4`）、任务（含产物图
  与日志）及任务产物目录（`generated/<媒体类型>/<模型名>/<模式码>/<taskId>/`）一并清理，不留孤儿行；
  他人 / 不存在的项目一行不动、仍回 ok。删除确认弹窗明示该范围。
- 落点：`src/lib/project-canvas/canvas-store.ts`、
  `src/components/studio/panels/CreateProjectDialog.tsx`、
  `src/server/api/routers/project.ts`、
  `src/server/project/delete-project-cascade.ts`

#### FR-CV-02 生成单元节点（8 种 kind）

- 状态：已上线
- 需求：项目画布上的节点是生成单元：`image` / `video` / `script` /
  `agent` / `workflow` / `text` / `picture` / `movie`；产出直接是素材。
- 行为与验收：节点 id 由 `makeNodeId()` 生成（`n_*`）；类型判别看
  `data.kind`（ glossary §3 字段级判别）；节点可连成创作流程。
- 落点：`src/lib/project-canvas/canvas-types.ts`、
  `src/components/studio/canvas/ProjectCanvas.tsx`、
  `src/components/studio/project-canvas/`

#### FR-CV-03 子工作流节点（折叠 / 展开下钻）

- 状态：已上线
- 需求：画布上可放「一份可展开工作流」的节点：折叠态是卡片，展开态下钻。
- 行为与验收：折叠 / 展开不丢内部状态；展开态复用工作流编辑器画布
  （不是第二套渲染）。
- 落点：`src/components/studio/canvas/WorkflowSubgraphNode.tsx`、
  `SubgraphHeader.tsx`

#### FR-CV-04 服务端对账（索引并集 / 打开服务端项目先拉回本机）

- 状态：已上线
- 需求：侧栏项目列表 = 本地索引与服务端的并集；「服务端有、本机没有副本」
  的项目，打开时先拉回本机再落画布，不落闸门。
- 行为与验收：并集取数只有一个实现（侧栏与「所有项目」同一支）；
  拉回失败有可见出口。
- 落点：`src/components/studio/hooks/use-sidebar-projects.ts`、
  `use-open-server-project.ts`

#### FR-CV-05 从工作流库落到当前项目画布（入口已退役）

- 状态：**已退役**（入口已撤：工作流库详情的「导入画布」与整条 `pendingCanvasWorkflow` 载荷链已删）
- 需求：原「在工作流库点『导入画布』→ 该工作流作为节点落到当前项目画布」的
  入口已从详情头部移除，整条 `pendingCanvasWorkflow` 载荷链一并删除（不留零消费
  孤儿）。画布仍可通过右键菜单新建 workflow 节点、再从节点上选用工作流。
- 行为与验收：工作流库详情头部不再出现「导入画布」；页面侧不再有一次性
  pending 载荷跳转。画布自身的节点创建与工作流选择不受影响。

#### FR-CV-06 项目内资源库视图

- 状态：已上线
- 需求：项目内可管理本项目资源（素材 / 中间产物）。
- 行为与验收：资源库是项目页签之一（`library`），只在项目界面出现；
  内容与「产出」视图区分（资源是输入 / 中间态，产出是成品）。
- 落点：`src/components/studio/library/ResourceLibrary.tsx`

---

## 4. 工坊（FR-WP）

> 链路流程（阶段图 / 分叉 / 失败出口）以
> `docs/guides/feature-workshop-flow.md` 为功能方向口径；本节只钉需求与验收。

#### FR-WP-01 六阶段流水线

- 状态：已上线
- 需求：工坊以六阶段组织创作：① 剧本 → ② 角色卡（含定妆照）→
  ③ 场景分镜 → ④ 镜头生图 → ⑤ 视频生成 → ⑥ 成片合成。
- 行为与验收：阶段定义只有一份（`STAGE_DEFS`），阶段标题与导航同源；
  每阶段有独立编辑面与完成度记账（`computeStageRatios`）。
- 落点：`src/components/workshop/stage-config.ts`、
  `src/components/workshop/WorkshopPipeline.tsx`

#### FR-WP-02 阶段导航与缺失素材提示

- 状态：已上线
- 需求：阶段顺序是**推荐流不是闸门**；右栏提示下游阶段缺失的素材。
- 行为与验收：缺前置素材时给温和提示（如「先在剧本阶段编写」），
  **不静默阻断也不放行造假**：确需前置的操作（如剧本为空就提取角色）
  按钮禁用 + 原因文案。
- 落点：`src/components/workshop/WorkshopStageRail.tsx`、
  `WorkshopAside.tsx`、`stagePrereq`

#### FR-WP-03 本地生成通道（ComfyUI 工作流）

- 状态：已上线
- 需求：镜头生图 / 视频生成可走本机 ComfyUI：入口
  `generate.generate`（tRPC）→ 写 task 行 → 入队 → SSE 回写。
- 行为与验收：本地通道**无内置模板**，唯一可执行来源是工作流库
  （没选工作流时给阻断文案）；进度与执行日志经 SSE
  `/api/tasks/:id/stream`；未落到端口的输入在发起前提示（哪些设置本次未生效）。
- 落点：`src/lib/workshop/generation-client.ts`（`startLocalGenerate`）、
  `src/server/api/routers/generate.ts`

#### FR-WP-04 API 直连通道（远端模型 relay）

- 状态：已上线
- 需求：同一两阶段可走远端模型：`POST /api/workshop-api/generate` relay，
  异步任务靠轮询推进。
- 行为与验收：分叉只发生在镜头生图 / 视频生成两阶段；密钥只在服务端
  （浏览器只见脱敏视图）；远端 API 未配置时通道按钮标注「未配置」并给引导。
- 落点：`src/app/api/workshop-api/generate/route.ts`、
  `src/lib/workshop/generation-client.ts`（`apiGenerateImage` 等）

#### FR-WP-05 草稿持久化（本地 + 服务端镜像 + 项目索引）

- 状态：已上线
- 需求：任何阶段编辑都持久化；清缓存 / 隐私模式 / 存储重置都不丢内容；
  人 / AI 共写同一份生产数据时，谁也不整片盖掉对方写的内容。
- 行为与验收：600ms 防抖写 localStorage（`comfyapp.workshop.draft.<项目id>.v1`）
  与服务端镜像（`workshopDraft` 表）；卸载时立即落盘；切项目先落盘当前再读目标；
  服务端真值优先但只覆盖「本地为空」的项目；**服务端镜像不含**工坊选定的
  `workflowId` / `videoWorkflowId`（本机设备选择，只落本地）。
  写穿到 `production` 表（画布物化的那一份）时**只发相对挂载基线真改过的字段**：
  缺键的列不动，于是界面里没有的角色卡 / 场景 / 分镜不会把 AI 侧写入的清空
  （#5147）。整份快照写入带 `baseUpdatedAt`，库里更新时跳过并回 `stale`
  （界面提示「服务端内容已更新」）；挂载时若服务端严格更新则采纳其内容
  （本机设备选择保留）。stale 提示条附**可读差异摘要**：采纳前列出哪些区块不同
  （剧本字数、角色卡 / 场景分镜 / 镜头条数或内容不同、已出图镜头数），
  采纳 / 忽略仍是显式动作，不自动覆盖（#5530）。
- 落点：`src/lib/workshop/draft-store.ts`、
  `src/app/api/workshop/draft/route.ts`、`src/server/workshop/draft-repository.ts`、
  `src/lib/production/payload.ts`（窄写入与采纳判据）、
  `src/app/api/production/route.ts`

#### FR-WP-06 定妆照与镜头参考图上传到 ComfyUI 输入目录

- 状态：已上线
- 需求：角色卡的定妆照可上传并供本机生图引用；镜头生图支持多张参考图
  （首张为主图，1~16 张，#4355）。
- 行为与验收：上传把本机图放进 ComfyUI 输入目录再引用
  （`prepareShotReferences`：镜头级多选优先，留空回落出场角色的定妆照）；
  失败有错误条，不静默丢图。多参考图按契约槽位逐张下发，张量图片入口由
  执行期图增强自动补 LoadImage，不针对单个工作流做特殊处理。界面手动生图与自主 run
  共用 `buildShotReferenceInput`（`src/lib/workshop/reference-roles.ts`）：参考图来源顺序、
  逐槽职责注解与默认禁带项、角色 LoRA 同源；远端通道上限 8 张，截断时在生成面板列出
  被忽略的参考图，超过本地 16 张槽位上限同样给出提示。
- 落点：`src/app/api/workshop-local/prepare/route.ts`、
  `src/lib/workshop/`（shot references）、
  `src/lib/comfyui/reference-loader-augment.ts`

#### FR-WP-07 服务端编排（5 阶段 orchestrator）

- 状态：已上线（MCP 驱动，与 run 引擎同一条链路）
- 需求：服务侧有一条 5 阶段编排（脚本 / 角色 / 分镜 / 生图 / 生视频）+ 成片合成，
  由 MCP 工具调用；媒体阶段与界面、自主 run 共用同一套服务端函数。
- 行为与验收：编排是纯函数流水线（`src/server/workshop/orchestrator.ts`）；
  会话落 `workshopSession` 表。媒体阶段是薄封装：
  ① 生图与界面 / run 共用 `planShotImage` 提示词、参考图、LoRA、负向词与种子口径，
  经 `workflow-run.server` 入队应用任务系统（不再直连 ComfyUI 或外部 API 通道自轮询）；
  ② 生视频走应用成片管线（`createFilmFromProject` + `startFilm`），镜头记 `film:<id>`，
  查询 / 取消读同一张任务表与影片表；
  ③ 同一张分镜经 MCP、界面、run 生成的提示词、参考图、负向词与种子一致。
  成片入口 `workshop_compose_final` 复用应用内成片管线
  （`src/server/film/workshop-compose.ts` → `composeFilm`）：默认只写合成清单，
  `render:true` 时可指定 `resolution`（`1k`/`2k`/`4k`，别名 `720p`/`1080p`/`1440p`/`2160p`/`4K`，缺省 16:9 1080p）
  与 `fps`（1–120，缺省沿用项目规格 / 24 fps），并可显式指定 `encodeProfile`（`master` / `review`）与
  `interpolate`；统一转码、保留并混入音轨/字幕/BGM、走 ffprobe 质量闸与交付自检；
  缺镜默认 `strict:true` 不建片不产出并列出缺镜镜号与原因；提交前同步预检零镜头与结构缺镜，
  失败直接回可行动错误且不建后台任务；会话 `stage` 只由内容推导（有分镜才可能进 `final_edit`），
  零镜头会话不会因调用 `compose_final` 被推进到 `final_edit`。
- 落点：`src/server/workshop/orchestrator.ts`、`src/server/workshop/orchestrator-media.ts`、
  `src/server/workshop-media/shot-media.server.ts`、`src/server/workshop-media/shot-media-status.server.ts`、`src/lib/workshop/shot-media-plan.ts`、
  `src/server/mcp/workshop-mcp.ts`、`src/server/film/workshop-compose.ts`

#### FR-WP-08 AI 自主执行 run（项目主页操纵台）

- 状态：已上线（自主 run 全链路；分镜致命项阻断、花费记账与超限停点、片段级审批与合成前停点）
- 需求：项目主页提供 AI 自主成片操纵台：启动 / 暂停 / 恢复 / 审批 /
  取消，以及文本评审与单镜重生成。
- 行为与验收：① run 生命周期有服务端真值（`production.run` 列）；
  控制面齐全（`run` router：status / start / pause / resume / approve /
  cancel / reviewShot / reviewCharacter / regenerateShot）；界面只投影不私存；
  ② 分镜致命项（无分镜 / 全部镜头无角色 / 时长之和为 0 / 角色引用不可达）在逐镜生图前阻断并落可读错误；
  ③ 片段级审批：成片镜头决定默认 pending，可逐镜批准 / 驳回并写理由，被驳回镜头只重出该镜，
  全部批准后停在合成前独立停点；`approvalMode=auto` 可自动跳过人工停点但保留人工驳回；
  ④ run 记账 `spend`（任务耗时归集、单价折算或本机 GPU 秒），付费动作前超上限落
  `awaiting_approval` 并说明原因，操纵台可追加预算继续或停止；花费条与机器面状态同形。
- 落点：`src/server/api/routers/run.ts`、`src/server/agent/run-engine.ts`、
  `src/server/agent/run-engine-tick.ts`、`src/server/agent/run-spend.ts`、
  `src/lib/film/clip-approval.ts`、`src/lib/production/run-spend.ts`、
  `src/server/api/routers/film.ts`、`src/components/agent-run/RunControlBar.tsx`、
  `src/components/studio/film/FilmStudioShotFields.tsx`、`src/components/studio/project-home/`

#### FR-WP-09 剧本导入双入口

- 状态：已上线
- 需求：剧本阶段支持把本机 `.md` / `.txt` 剧本文件导进来：点「导入剧本」选文件，
  或直接把文件拖到剧本页 —— 两个入口走同一个漏斗，失败一律保留现有剧本。
- 行为与验收：① 两个入口共用 `useScriptImport` 的 `handleScriptFile`
  （`src/components/workshop/hooks/use-script-import.ts`）；「导入剧本」按钮打开
  `scriptPicker`，拖拽区由 `useDropZone` 提供（与工作流库导入同一份）；
  ② 扩展名守卫：非 `.md` / `.txt` 不覆盖当前剧本并给提示；
  ③ 空文件（trim 后为空）与读取失败都提示原因并**保留现有剧本**，不静默清空；
  ④ 拖拽高亮沿投放区既有形状（`outline` + 文档流内提示条），不造绝对定位覆盖层。
- 落点：`src/components/workshop/hooks/use-script-import.ts`、
  `src/components/workshop/WorkshopStageBody.tsx`；
  回归：`src/components/workshop/script-drag-import.test.ts`

#### FR-WP-10 生成模型选择统一

- 状态：已上线
- 需求：工坊所有用模型的入口统一用同一个级联选择器（先选模式、再选模型），
  候选与「测试模型」页同一份；本地 ComfyUI 工作流以「本地模型」候选出现。
- 行为与验收：① 提取 / 定妆照 / 镜头生图 / 视频等入口共用 `ModelCascadeSelect`
  （`src/components/workshop/ModelCascadeSelect.tsx`），不另立第二套选择器；
  ② 候选经 `useModelCatalog` 装配，本地工作流取 `wf::<id>`、远端取模型名，
  文本（`chat`）无模式维度只显示模型下拉；
  ③ 无候选时给可行动提示（窄栏用 short 版文案）；
  ④ 选中值随工坊草稿持久化。
- 落点：`src/components/workshop/ModelCascadeSelect.tsx`、
  `src/components/workshop/hooks/use-model-catalog.ts`；
  回归：`src/components/workshop/model-cascade-wiring.test.ts`

#### FR-WP-11 角色卡组成

- 状态：已上线
- 需求：角色卡由两块组成 —— 「角色描述」与「角色定妆照」，卡内各自成节；
  角色提取或新建后引导去生成定妆照。
- 行为与验收：① 角色卡编辑面有「角色描述」与「定妆照」两个小节标题
  （`CharacterDesigner` 一族拆件后仍各在其位）；② 定妆照区挂
  `CharacterPortraitStudio`，可生成 / 导入 / 从候选中挑选；
  ③ 提取或新建角色后给出生成定妆照的引导；
  ④ 界面提取与自主 run 共用同一角色提取 schema 与提示词（字段含年龄 / 性别、外貌、服装、性格、气质、风格标签），
  动画项目的 `appearance` 要求逐项写明发色 / 发型 / 瞳色 / 体型 / 标志性服饰，且可被角色特征标签提取器解析出发色与瞳色；
  ⑤ 定妆照提示词带固定立绘约束（角色设定图、单人、全身站姿正面、纯色背景、无文字水印），
  不把性格 / 气质写成 `mood:` 词；界面、自主 run、MCP 服务端角色生图统一默认竖版 `2:3`（可显式覆盖），
  不跟成片画幅，与 `characterPortrait-v1` 的「单人主体 / 全身立绘构图」评审维度对齐。
- 落点：`src/components/workshop/CharacterDesigner.tsx`、
  `src/components/workshop/CharacterCardEditor.tsx`、
  `src/components/workshop/CharacterPortraitStudio.tsx`、
  `src/lib/workshop/character-extract-prompt.ts`、`src/lib/workshop/portrait-prompt.ts`；
  回归：`src/components/workshop/model-cascade-wiring.test.ts`、
  `src/lib/workshop/character-extract-prompt.test.ts`、`src/lib/workshop/portrait-prompt.test.ts`、
  `src/lib/workshop/shot-media-plan.test.ts`

#### FR-WP-12 剧本阶段聚焦视图（ISSUE #5395）

- 状态：已上线（ISSUE #5395）。
- 需求：剧本阶段界面信息过载——AI 自主成片横条、右侧「缺失素材 / 生成模型 / 资源库」与剧本写作无关。参考
  Arc Studio / Final Draft 的 Focus Mode：当前阶段只留所需面板，其余默认隐藏。
- 行为与验收：① 剧本阶段默认只保留顶栏（项目身份 + 进度）、阶段轨道与中间剧本内容；
  ② `RunControlBar` 与 `WorkshopAside` 在该阶段隐藏，网格同步退掉 308px 空列；
  ③ 提供「显示完整视图 / 聚焦剧本」开关，纯视觉、不写草稿，隐藏的能力随时可取回；
  ④ 其它五个阶段恒为全量视图，切换阶段自动恢复；⑤ 按硬规则 31 附真实运行截图（明暗两态）回帖。
- 落点：`src/components/workshop/WorkshopPipeline.tsx`（`focused` 派生 + 两处条件渲染 +
  网格列数分支），`src/components/workshop/script-stage-focus.test.ts`（源码契约）。

#### FR-WP-13 共享阶段页框架 + 镜头生图商业化样板（ISSUE #5398）

- 状态：已上线（ISSUE #5398）。
- 需求：工坊 UX 参照 Arc Studio / Final Draft / Runway / Adobe 这类专业创作工具——强信息层级、
  单一主 CTA、克制留白、上下文引导；先把镜头生图阶段做成样板，其余阶段按同一框架后续推广。
- 行为与验收：① 新增纯展示外壳 `StageFrame`，统一标题 / 说明 / 段位胶囊 / 提示区 / 内容的层
  级与 DOM 层数，六段共用且段级标题档位全工坊唯一；② 镜头生图工具栏收成「配置（模式 + 模型 +
  模型适配）→ 参数（尺寸 + 折叠的高级）→ 唯一主 CTA（批量生图）」三层，主操作放在镜头列表之前；
  ③「下一阶段」降为 ghost 并移到收尾行，与状态说明同级但不同权重；④ 空态保持引导文案与前置阶段
  提示，不新增第二主操作；⑤ 六段生成逻辑、阶段名、提示文案、可访问名与现有测试契约不变。
- 落点：`src/components/workshop/StageFrame.tsx`（纯展示）、`WorkshopStageBody.tsx`（套壳）、
  `ShotStudioToolbar.tsx`（三层排布）、`ShotStudio.tsx`（收尾行与根布局）、
  `workshop-heading-structure.test.ts`（段级档唯一位置改指外壳）。

#### FR-WP-14 长剧本按场景分批提取与评审

- 状态：已上线
- 需求：长剧本不再按 8000 / 4000 字符静默硬切，角色提取、分镜提取、镜头评审都按场景取上下文，
  超长时向用户与 run 日志明确交代处理范围。
- 行为与验收：① `src/lib/workshop/script-parser.ts` 提供 `splitScriptScenes` /
  `planScriptExtraction` / `runScriptExtraction`，按场景标题切块并按 8000 字预算装批（不拆场景）；
  ② 界面提取、服务端 orchestrator、自主 run 的 `execCharacters` / `execStoryboard` 都逐批调用并合并，
  每批带上一场两句前情摘要；③ 单场超预算时只送该场前 8000 字并停止后续场景，
  回包（`notice` / 状态）、`logger.warn` 与 run 步骤摘要点名「第 N 场之后未处理」「只处理了前 N 个场景」；
  ④ 镜头评审与重写按镜头 `sceneHeading`（或 `sceneId` 反查）取所在场景块，角色评审按角色名筛选出现场景，
  整本剧本评审与改写不再切 8000 字；⑤ 20000 字符 6 场剧本两条提取通道都能拿到第 6 场角色与镜头。
- 落点：`src/lib/workshop/script-parser.ts`、`src/lib/workshop/character-extract-prompt.ts`、
  `src/lib/workshop/storyboard-prompt.ts`、`src/components/workshop/hooks/use-character-flows.ts`、
  `src/components/workshop/use-storyboard-extract-flow.ts`、`src/server/workshop/orchestrator.ts`、
  `src/server/agent/run-engine-execs-script.ts`、`src/server/agent/review-parts.ts`、
  `src/server/agent/review.ts`；回归：`src/lib/workshop/script-batches.test.ts`、
  `src/server/agent/review-script-context.test.ts`。

---

## 5. 工作流库（FR-WF）

> 链路流程以 `docs/guides/feature-workflow-library-flow.md` 为功能方向口径。

#### FR-WF-01 列表与本地磁盘扫描

- 状态：已上线
- 需求：库列表 = 已入库工作流 + 本地磁盘扫到未入库的「待载入」占位行。
- 行为与验收：待载入行的 id 由绝对路径 sha1 派生（`pendingId`），记住
  `sourcePath`；扫描根来自设置里的 ComfyUI 路径推导，不在库里另配一份。
- 视图页签（#6471 / #6551）：左栏顶部「全部 / 最近使用 / 收藏 / 未载入」四个互斥视图，选择本地持久化。
  「未载入」页签（#6551）把此前内联在「全部」树上方那块磁盘待载入项，提升为与最近使用 / 收藏**同级的独立页签**
  —— 计数徽标常驻顶部，比会滚出视野的块更可发现（仍满足 #5634「别让人以为本地工作流没了」）；点它只看未载入项，
  载入动作仍只挂右侧按钮（整行不可点，沿用既有约定），无未载入项时给空态文案。
- 存放位置提示（#3625）：工作流有**两个**落点 —— 原件在用户自己配的磁盘目录
  （`LOCAL_WORKFLOWS_PATH` / ComfyUI workflows 目录）、导入后的记录在
  `workflowTemplate` 表；列表顶部挂两枚「存放位置」徽标说清这件事（换机器时两样
  都要搬，只搬一样会变成「有记录没有原件」，见 FR-ST-05）。
- 工具栏层级（#5908）：来源 / 类型 / 模型筛选与排序同一行，排序方向收进同一枚
  浅底胶囊；导入相关动作在右侧独立分组，主按钮「导入工作流」保留描边，
  「管理模型」「漫剧工作流包」「导入自定义节点」降为幽灵档。列表头的存放位置
  行只报「共 N 个」，用途分堆由树的分组标题承担，完整明细留在悬浮说明里。
  **来源 / 类型是可多选下拉**（#6534，`ui/multi-select-menu`）：每项一个 checkbox + 计数徽标，
  默认全勾 = 显示全部、取消某项即隐藏该项、只显示勾选集合；模型标签仍是单选。
- 筛选口径（#4465 / #6534）：待载入项没有 taskType / 模型标签 —— 来源把它们计入
  `local`、类型只计入 `all`（不进具体分类）；**类型被收窄（没勾满三档）/ 来源没勾磁盘 /
  模型筛选激活时，待载入区块整块隐藏**（`filterPending`），列表与页签计数同一套约定。
  `filterWorkflows` / `filterPending` 的入参是**勾选集合**（`sources` / `types` 数组），
  全勾 = 该维不筛（等价旧「全部」）。
- 列表行就绪标记：绿 ✓ = **对外参数已配置**且**模型已配置**（已挂模型标签）两条件同时成立
  （`workflowListReadiness`）；缺模型时回落黄 ！，悬停提示写明「模型未配置：未挂模型标签，
  先在详情里挂一个模型标签」，两类都缺时一并列出；`usable` 为假仍是「无可执行内容」分支。
- 树分组标题：模式值为空（`taskType` 空 / 只有空白）的分组显示「未配置模式」（按来源 / 按用途
  两种布局同源，列表头用途分堆同一句文案），不再出现空标题的分组行。
- 落点：`src/server/api/routers/workflow-list.ts`、
  `src/lib/comfyui/local-workflows.ts`、`src/components/studio/workflow-library/workflow-list-readiness.ts`

#### FR-WF-02 三条导入路径

- 状态：已上线
- 需求：① 粘贴 JSON / 拖入文件；② 本地待载入项「⤓ 载入」；
  ③ 已有行编辑（改模式 / 标签 / paramMap）。
- 行为与验收：三条路径都落到 `workflowTemplate` 行；导入只认
  ComfyUI **RAW**（导出工作流格式），逐字落 `rawJson`，**不做格式互转**；
  API 格式（导出 API）明确不支持导入。
- 落点：`src/components/studio/workflow-library/hooks/use-workflow-import.ts`、
  `src/server/api/routers/workflow-mutations.ts`

#### FR-WF-03 只认 ComfyUI RAW 格式

- 状态：已上线
- 需求：库里承存的只有 RAW 原件；任何「猜格式 / 互转」的顺手转换都不做。
- 行为与验收：识别链是 `isRawWorkflowJson`；非 RAW 给可读的拒绝原因，
  不静默导入一份半成品。
- 落点：`src/lib/workflow/`（RAW 识别）、`workflow-mutations.ts`

#### FR-WF-04 详情页签

- 状态：已上线
- 需求：打开一条工作流的详情以页签组织，顺序即渲染顺序：
  **编辑对外参数**（默认）/ **IO 预览** / **画布**（原「实际使用」，#5351 改名）/
  **说明** / **对比** / **源文件**（页签集合以 `DETAIL_TABS` 为准；「参考图装载」
  按是否配置参考图槽位显隐）。App Mode 不再有独立页签（#5666）：引脚选择自动
  从 rawJson 的 `extra.linearData` 读取，来源徽标在「IO 预览」里显示。
  源文件入口只保留页签内嵌查看器（头部按钮 #5351 删除，
  「下载」仍在头部）。
  「工坊封装」页签 #5345 起删除：执行流程测试与「测试模型」视图的统一入口重复
  （废弃）；必填 / 可选与落点状态并入「编辑对外参数」的卡片头。
- 行为与验收：默认页签 = 编辑对外参数（画布引擎按懒分块下载，首次打开付一次）；
  「编辑对外参数 / 画布」共用同一常驻实例，切页签只切视图模式，
  表单值与运行态不丢。
- 头部「测试」：把这条工作流送到「测试模型」页并预选它（`wf::<id>`），按它声明的
  模式摆放。**本地就判得出的两条原因就地提示、不跳转**：没挂模型标签、没完成工坊
  封装 —— 这两种情况下测试页里选不到它，跳过去只是一次空跳；提示在详情页头部下方
  （样式与测试页横幅同源），可关闭、换一条工作流即清，按钮本身不置灰。挂好标签 /
  配完对外参数后再点照常跳转；「候选里没有它」仍是测试页判的第三条。
  判据与文案收在一处（`modelTestPrecheckForWorkflow`），详情侧与测试页的落位判据
  共用同一份，不各写一遍。
- 落点：`src/components/studio/workflow-library/workflow-library-detail-config.ts`
  （`DETAIL_TABS` / `DEFAULT_DETAIL_TAB`）、
  `src/components/studio/workflow-library/WorkflowLibraryDetailView.tsx`、
  `src/components/workshop/model-test-open-target.ts`

#### FR-WF-09 详情 IO 预览页签

- 状态：已上线
- 需求：工作流库主界面提供「IO 预览」页签，不打开工作流编辑器也能查看并调整
  已暴露参数的显隐 / 默认值 / 必填 / 显示名 / seed 行为（ISSUE #3632）。
- 行为与验收：显示源是 `workflow.detailFull` 富化后的 workflowIO，落库以模板
  原始 DB 列为底稿（富化字段不写回）；每次编辑即时经 `workflow.update` 的
  `workflowIO` 整列 PATCH 落库并失效 detail / detailFull 缓存；模式行与编辑器
  IO 预览同一形式（ISSUE #3800）：读工作流**真实** modes（不做 `[taskType]`
  兜底），页签右侧挂「选择模式」就地增删模式（落库走 `patchModes`），没配模式
  时与编辑器同句提示、不渲染参数表单；与编辑器 IO 预览共用
  `src/lib/workflow/workflow-io-edit.ts` 的变换规则。seed 口的「控件后行为」默认值
  会把工作流原件的 `control_after_generate`（折算为 fixed / increment / decrement /
  random）带过来：`resolveEntrySeedMode` 按「模式覆盖 → 作者显式 seedMode → 工作流
  `defaultSeedMode`」解析，IO 预览与实际使用表单、工作流库运行下发都能显示和带上；
  编辑器内「IO 编辑模式」的提示条位于顶栏下方、不叠在画布上。
  参数行右侧**常驻显示来源节点名**（`entry.nodeTitle`，弱化色、过长截断，截断后悬停看
  全文）：「必填 / 可选」徽标左侧那一格，同名的参数（如两行 `image`）不必再靠悬停区分；
  悬停提示仍是 `#节点ID · 节点标题 · 原始参数名`，节点标题为空时不留孤立的 `·`。
  该展示只在工作流库这两处打开（「IO 预览」与「编辑对外参数」的宿主卡片），
  画布节点 / CreatePanel 等复用同一行组件的场景保持原样。
- 落点：`src/components/studio/workflow-library/sections/WorkflowLibraryIoPanel.tsx`、
  `src/lib/workflow/workflow-io-edit.ts`、
  `src/components/studio/workflow-editor/WorkflowEditorCanvasOverlays.tsx`

#### FR-WF-05 工作流参数与 IO 编辑

- 状态：已上线
- 需求：可编辑工作流对外暴露的参数（paramMap）与输入 / 输出端口映射
  （workflowIO）。
- 行为与验收：参数编辑在「编辑对外参数」页签的画布上做（落点 ↔ 端口）；
  IO 映射含节点内建 IO；改动即时进 `workflowTemplate` 行。工作流**没有配置
  模式**时参数落点不能连线是正常口径（落点必须归属一个模式），页签画布上方
  给一句可操作的提示（到编辑器「编辑 IO」配置模式，#4550），不静默禁用；
  此时「对外参数 / 对外输出参数」两列**不渲染**（#5658）—— 落点无处归属，
  两列只是不能连线的空壳，配置模式后自动恢复；中间的工作流表单与提示照常显示。
  画布上三列节点**都不可拖动**（固定布局，拖了也不会有去处；不出现可拖动的指针
  与位移反馈）；画布本身的拖动平移与滚轮缩放保留，节点内的输入框、按钮、
  参数行改名 / 必填切换、端点拖线连接与点选删除不受影响。
  **尺寸来源只由工作流指定**（`paramMap.sizeSource.mode:<模式>`，词表 `SizeSource` =
  `first-frame` / `last-frame` / `reference-image`），模式契约不配置这一项：
  编辑对外参数页签上，可当尺寸来源的图片类卡片（首帧图片 / 尾帧图片 / 参考图）
  **卡片内部底部**各有一个尺寸来源开关：视频类模式措辞「作为视频尺寸」、生图类模式措辞
  「作为图片尺寸」（`sizeSourceToggleLabel(isVideoMode(mode))`）；打开即把该图设为该模式
  的尺寸来源（多图互斥，写 `from: "<图片口 id>"`），关闭则删除该模式声明。来源生效时**尺寸卡整卡置灰**（无效，不接受落点连线与恢复默认），
  卡内底部只读显示「使用首帧图尺寸」/「使用尾帧图尺寸」/「使用第一张参考图尺寸」，
  不再放开关；工坊与测试界面不再提供尺寸选择器，尺寸区只读
  展示该图的实际像素；提交不下发尺寸值，也不把「尺寸未连线」报成配置缺失。未声明时按
  原口径由外部尺寸值驱动 / 工作流图内默认值兜底，不做「有参考图线且没尺寸线就自动推断」
  的猜测。生效来源由 `sizeSourceForMode` 统一解析，封装状态派生、载荷组装、测试页只读
  展示、编辑对外参数尺寸卡全部读它；测试模型的尺寸区按来源口取真实图片
  （`reference-image` 取参考图首张、`first-frame` / `last-frame` 取对应输入值），只读
  展示「W × H（取自首帧图）」/「上传首帧图后自动显示生成尺寸」。
  参考图是**数组形态的同一个对外参数**（#4973）：编辑页里 `reference-image` 及带序号槽
  合在一张卡里，每个槽一行一颗端点；连上一条线后同卡自动冒出下一个参考图端点（上限 16），
  不必去模式契约页手动加口。新槽会写回该模式的契约（本机覆盖，按项目默认落差集），
  使运行期按契约 id 落点、按 `referenceImages` 数组下发；写回失败给可读出口，
  不静默变成「画了线但运行时不生效」。一张卡的 ↺ 撤销整组槽位。
  中间宿主卡片的参数行右侧常驻显示来源节点名（节点标题，弱化色、过长截断，排在类型
  标签左侧）—— 同名参数（如两行 `image`）不必再靠悬停区分；悬停提示保留。
- 落点（提示）：`src/components/studio/workflow-library/WorkflowCanvasNodePreview.tsx`。
- 落点：`src/lib/workflow/workflow-param-mapping.ts`、
  `src/lib/workflow/workflow-size-source.ts`、
  `src/lib/workflow/workflow-io-types.ts`、`io-exposure.ts`

#### FR-WF-06 磁盘跟踪（校验和重链 / diskDirty / diskMissing）

- 状态：已上线
- 需求：库与磁盘文件是「跟踪」关系：文件被重命名 / 移动能自动重链；
  内容变了提示同步；文件没了如实说。
- 行为与验收：按内容校验和自动重链重命名文件；`diskDirty` → 「↻ 同步」入口；
  `diskMissing` → 「文件已不存在」；三种态都不静默。
- 落点：`src/lib/comfyui/local-workflows.ts`、
  `src/server/api/routers/workflow-mutations.ts`（`resync`）

#### FR-WF-07 就地运行（画布页签，单一入口）

- 状态：已上线
- 需求：不跳画布，在库内直接运行选中工作流；入口 = 「画布」页签的 ▶ 生成
  （#5345 起「工坊封装」页签及其执行流程测试删除——与「测试模型」视图的统一
  入口重复），共用同一份运行态。
- 行为与验收：运行登记表在客户端（`workflow-run-store`，localStorage 写穿，
  上限 32 条运行 / 300 行日志）；运行日志有弹窗（`WorkflowRunLogModal`）。
  生成载荷按生效落点组装（原流程测试的「尺寸初值跟随图内默认」判据
  `workflowDefaultSizeSpec` 保留在 `workflow-io` 一侧）；seed 口的默认「控件后行为」
  取工作流原件的 `control_after_generate`，随表单显示并随运行下发。
- 落点：`src/lib/workflow/workflow-run-store.ts`、
  `src/components/studio/workflow-library/WorkflowRunLogModal.tsx`

#### FR-WF-08 模式与模型标签

- 状态：已上线
- 需求：工作流可按内容类别分栏（`modes` / `defaultMode`）；可打模型标签
  并可按标签筛选。模式清单以 `src/lib/workflow/workflow-types.ts` 的
  `ALL_WORKFLOW_TYPES` 为单一事实源：新增模式只在该表加一条（code / label /
  category / isGenerative，能力字段 `capabilities` 声明对外口、适配器输入与
  名字关键词），契约模式全集、对外口、远端适配器默认输入、旧工作流名字推断
  均从它派生，不再各写一份清单 / 正则 / switch。图像类新增「风格迁移 ST2I」
  （参考图提供画风、提示词描述内容，默认 1 张参考图）。
- 行为与验收：模式与标签落在 `workflowTemplate` 行与
  `workflowModelTag`（显式 m2m）；标签库是用户级全局（`workflowModel` router）。
  模型名可重命名（#4986）：标签库弹窗每行有可见的铅笔按钮（也支持双击 /
  Enter / F2），点它就地编辑、Enter 提交；改名按标签 id 更新，已绑定工作流
  不改引用、读侧立刻显示新名；新名与本人已有标签撞名报冲突，与他人同名放行。
  绑定唯一性（ISSUE #4102）：一条工作流只绑**一个**模型标签；同一
  「标签 × 模式」只能被一条工作流占用 —— 服务端 CONFLICT 拦截，报错点名
  已占用的工作流；同标签、模式不相交的多条工作流各绑各的，不冲突。
  标签库按「配置了几个模式」计数（不再显示「几个工作流」），悬停模式
  胶囊显示占用它的工作流名与本地/在线来源；「已落点 X/Y 个契约口」的计数
  随工坊封装页签删除（#5345），落点状态改由详情卡片列的连线与徽标表达。
  标签分两类（#5695）：**应用内置**（`src/lib/workflow/builtin-model-tags.json`
  注册表里的名称，随代码库发布）与**用户编辑**（本机数据库）。读列表时按用户
  补种缺失的内置标签（名称大小写不敏感判重，已有同名标签不插第二条）；列表
  返回 `builtIn` 与 `builtinEditable`。界面按「应用内置 / 用户编辑」分组，
  内置行带「内置」徽标；正式包不可改名 / 删除（服务端 rename / delete 同批拒绝），
  开发检出（#5848）可对内置标签改名 / 删除：改名原子换掉注册表名字并按 id
  更新数据库行（已绑定工作流的引用跟着迁），删除先移除注册表项再删行（外键
  cascade 解绑），写注册表失败时回滚；两步都只对开发检出开放，正式包大声拒绝。
  开发检出另多一枚「增加内置」入口，把当前名称原子写入注册表并补种；判据统一
  为 `builtinEditable`（有 `scripts/dev-launcher.mjs`），正式包入口隐藏。
- 落点：`src/server/api/routers/workflow-mutations.ts`、
  `src/server/api/routers/workflow-model.ts`、
  `src/lib/workflow/builtin-model-tags.ts`、
  `src/lib/workflow/builtin-model-tags.server.ts`、
  `src/components/studio/models/ModelTagManager.tsx`、
  `src/components/studio/workflow-library/sections/MetaEditor.tsx`
- 工作流库左栏树（#5869）：「按来源」布局的**磁盘 / 官方 / 云端**三大类恒定
  渲染，某类无数据时该类下显示「暂无工作流」空态，不再整类消失；一级分组头
  与二级用途分组头拉开视觉层次（一级带边框 + 更亮字 + 胶囊计数，二级轻量缩进）。
  官方工作流的身份由**版本库固件目录**（`src/lib/workflow/builtin-workflows/`）
  里的 id 判定，不是宽泛的 `origin=official`（本机另存出的 official 行不算固件）：
  开发检出把本地工作流「存为官方版」时整行内容原子写回固件目录、随版本库发布，
  改过的固件行也在保存时写回；正式包对固件行的 `update` / `delete` /
  `updateFromJson` / `convertToOfficial` 一律 `PRECONDITION_FAILED` 拒绝，
  不靠 UI 藏按钮（服务端闸门）。
  同名工作流（#5895）：列表项保持单行（名称 + 类型 + 状态徽标 + 来源），文件名 /
  修改时间 / 标识这三项低频信息移到点开后的详情头部显示，同名徽标仍在列表上提示
  有几份、tooltip 指向详情。对比页签对长文本
  widget（如 MarkdownNote 的整段正文）做**行级差异** —— 只列改动行与两行上下文、
  相同行折叠并提示省略数，短值仍是单行 `前 → 后`。

#### FR-WF-10 调试运行（只跑到指定输出）

- 状态：已上线
- 需求：工作流执行出错时，可在「画布」页签勾选部分输出节点，只执行这些
  输出及其依赖子图（comfy-cli v1.24.0 `--output-node-ids`，可重复指定），
  把大工作流拆成「只跑可疑输出分支」逐条二分定位故障。
- 行为与验收：勾选清单来自工作流的对外输出；子图内部条目按
  「宿主id:内部id」拼成 comfy-cli 展开后的节点 id（`cliOutputNodeId`）。
  不勾选 = 整图执行，行为与从前逐字一致。提交后任务日志可见
  「部分执行：只跑输出节点 …」与完整命令行；comfy-cli 回报
  `partial_execution_targets_ignored`（服务端忽略目标按全图执行）时，执行
  日志以 warn 落出。id 不存在或不是输出节点时，由 comfy-cli 提交前报
  `invalid_output_node_ids`。排查顺序（validate → 部分执行 → jobs 跟踪）
  见 `docs/guides/comfy-cli-debug.md`。
- 落点：`src/components/studio/workflow-library/WorkflowPreviewUsePanel.tsx`、
  `src/lib/comfyui/executor-cli.ts`、`src/lib/comfyui/executor-cli-stream.ts`、
  `src/lib/workflow/workflow-generate-input.ts`

#### FR-WF-11 磁盘工作流另存为官方 / 云端快照（复制语义）

- 状态：已上线（#5634 改语义）
- 需求：来源为「磁盘」的工作流（绑定磁盘文件、开发版）可另存为两种在线
  形态：**官方**（随应用预装、跟随仓库的固件，`origin=official`）或
  **云端**（存用户数据库，`origin=cloud`）。两者都是**复制语义**：本地行
  原地不动、继续跟踪磁盘文件，官方 / 云端只是同名快照；同一名字可以同时
  出现磁盘 + 官方 + 云端三行，供「对比」页签切换。
- 行为与验收：两颗快照入口统一命名「存为官方版」/「存为在线版」（从前叫
  「转为官方」/「推送到在线」，#5664），位置紧挨；两者共用同一套复制实现，
  且**仅开发构建可见**（正式分发包没有源码基线，controller 用 `NODE_ENV` 内联
  收口，与 `devTimeout` 同款）。详情面板还要求 `source === "disk"`。点击后按
  目标 origin 做同名在线行 **find-or-create**：
  - 无同名在线行 → 新建并逐字拷贝 rawJson / positions / paramMap /
    workflowIO / 模式 / 默认模式；模型标签不拷；
  - 已有同名在线行 → 走 #4377 同一套 remap（在线行落点 / IO 底稿尽量保留，
    消失端口摘线并上报），rawJson / positions / 模式以本地行为准。
    本地行的 `sourcePath` / `sourceMtime` / `sourceChecksum` **保持原样**，
    磁盘文件仍是已载入状态（不会落入 localPending）。内容以库中当前版本为准，
    **不重读磁盘文件**（避免覆盖编辑器里追加的分组 / 便签 / 布局）。对已是在线
    的行重复触发幂等（`converted: false`）；本地行没有 RAW 原件时 `BAD_REQUEST`。
- 落点：`src/server/api/routers/workflow-mutations.ts`（`convertToOnline` /
  `convertToOfficial`）、`src/lib/workflow/workflow-copy-to-online.server.ts`
  （复制语义唯一实现，与 `publishToOnline` 共用）、
  `src/components/studio/workflow-library/sections/DetailHeader.tsx`、
  `src/components/studio/workflow-library/hooks/use-workflow-actions.ts`

#### FR-WF-12 参考图装载预设（多参考图动态建链 / 扇出）

- 状态：已上线
- 需求：多参考图工作流（如 MiniMax H3 的 `image_0..image_4`）的参考图装载链
  （LoadImage → ResizeImageMaskNode → … → image_N）不必逐张工作流手工连线：
  每条装载链可存成**预设**，执行时按预设为每张参考图动态生成装载子图，
  并把同一张图扇出到它该到达的所有端口。
- 行为与验收：
  - 「参考图装载」页签（#4526 起独立成页签，原在「工坊封装」内）的参考图槽位行
    可配**装载预设**（缺省 = 裸 LoadImage 直连，即 #4355 行为）；
    绑定随模式存放，写回 `paramMap` 的 `referenceLoaders` 命名空间。
    「同一张图除主落点外再喂给的端口」（追加端口，扇出）已随 #4547 移除，
    由**参考图挂载节点**承担（见下）。
  - **参考图上限**（#4537）：页签内可按工作流配置「参考图上限」N（1~16，空 =
    跟随模式契约槽位数），存 `paramMap.referenceLoaders.maxReferences`（工作流级，
    跨模式生效）。生效后：工坊喂图超出 N 张时只有前 N 张参与装载（组载荷与装载
    计划同一份截断口径）；参考图装载页签与详情卡片列的参考图
    槽位收敛到前 N 个。不配置时行为与现状一致。
  - **参考图挂载节点**（#4534；多选修复 #4547）：工作流编辑器顶栏「参考图挂载」
    按钮进入编辑态（仅顶层视图），点击画布节点即标记 / 取消**多参考图挂载点**
    ——可标记**多个**节点，连点逐一累积，高亮与顶栏计数即时反映；标记写回
    `paramMap.referenceLoaders.mountNodeIds`（工作流级，先同步编辑器本地 paramMap
    再即时落库，点「保存」不会以旧名单覆盖回库）。装载计划
    按 `image_0..N` 命名规律（`images.image_0..4` / `images.image1..2` 等，数字
    后缀定序）把没有作者连线的参考图槽位按序自动接到挂载节点的这些口上——
    多参考图工作流的消费口不必逐口手连。
  - **挂载口的候选是全图的图片族连线口**（#4405 口径的存续面）：不要求作者
    先把端口勾选暴露进 workflowIO —— 多参考图工作流的消费口（如 MiniMax H3 的
    `images.image_0..4`）通常是未暴露的张量连线口。挂载口由详情载荷的
    `imageInputPorts`（从 rawJson 输入元数据现收）按挂载节点名单 +
    `image_0..N` 命名规律筛选，装载计划按对象解析 nodeId / name，
    不静默丢目标。
  - 预设库弹窗（参考图装载页签「管理预设」）可新建 / 编辑 / 删除预设：名称 +
    装载链（LoadImage 之后串哪些处理节点，节点类从 ComfyUI object_info 目录
    按关键词搜索追加）。控件值就地编辑，**有候选的控件出下拉**（#4404）：
    旧候选形状（首项数组）与新 V3 形状（候选在 options 键）都认；动态 COMBO
    （`COMFY_*COMBO*`）的候选 = `options[].key`，按选中项展开子输入（值以
    「父名.子名」点号键存进预设，换选即清旧值）；MATCHTYPE 等连线口不渲染
    部件框；选中项带连线型子输入时提示「生成时该端点回落裸装载」。
  - 执行期（comfy-cli 提交前）：计划命中的端点按预设实例化
    `LoadImage → 处理链 → 端口` 子图，文件名写入新 LoadImage；同文件多端点
    各自成链（扇出）；`widgets_values` 按 comfy-cli 转换器的配对口径摆位
    （连线口不占位、动态 COMBO 展开选中项的部件子输入），API 格式的动态
    COMBO 子输入以点号键随图提交（后端 `finalize_prefix` 的官方线格式）；
    MASK 目标首跳喂 LoadImage 的 MASK 口、MATCHTYPE 出口可当 MASK 出口
    （跟随链入类型）；目录不可用 / 类缺失 / 预设已删 / 选中项要连线的端点
    回落裸 LoadImage。
  - 已知边界：预设链为**线性串接**（覆盖 LoadImage → Resize → … → 端口的
    完整流程）；链内分支不在本版量程。绑定只作用于工坊生成链路（画布单图
    通道维持裸 LoadImage 行为）。
- 落点：`src/lib/comfyui/reference-loader-chain.ts`（执行期建链）、
  `src/lib/comfyui/reference-loader-catalog.ts`（object_info 归一）、
  `src/lib/comfyui/workflow-detail-raw.ts`（`collectGraphImageInputs`：全图图片族
  连线口候选，#4405）、
  `src/lib/workshop/reference-loader-preset*.ts`（预设存储）、
  `src/server/api/routers/reference-loader.ts`（路由）、
  `src/components/studio/workflow-library/reference-loader/`（预设库弹窗与绑定区）、
  `src/lib/workshop/reference-loader-plan.ts`（载荷计划构造）

#### FR-WF-13 工作流更新（在线从 JSON 更新；IO 连线保持与断线提示）

- 状态：已上线
- 需求：工作流支持更新。本地工作流已有「同步」（磁盘文件变更后重新导入）；
  在线工作流（粘贴 / API 导入、无磁盘文件）此前无法更新。无论本地还是在线，
  更新后作者编辑过的 IO 连线要**尽量保持**（不要一更新就全断），不能保持的
  要逐条提示哪里断了、提示重新配置。
- 行为与验收：
  - 在线工作流详情面板显示「更新」按钮 → 弹窗粘贴新版本的完整工作流 JSON
    （ComfyUI「导出 (工作流格式)」）→ 提交到 `workflow.updateFromJson`：
    rawJson 替换为新图；布局坐标保留（存活节点不跳位）。
  - **连线保持**：`paramMap` 的落点线 / 输出取值行、`workflowIO` 的逐口编辑，
    凡目标端口（ioKey）在新图里仍存在的**原样保留**；装载绑定只含预设 id
    （#4547 起追加端口已移除），不含图连线，整列原样透传；
    新图里已消失的端口，连线摘除并逐条上报（`broken` / `droppedIOKeys`）。
    作者显式断开的线（null）保持断开；子图内部端口不在判定量程（原样保留）。
  - **断线提示**：更新 / 同步完成后，界面逐条列出断开的连线
    （`[模式] 槽位 ⇢ 端口`）并提示到「编辑对外参数」页签重新配置。
  - 本地工作流的「同步」走同一套保持 / 断线报告；在线工作流的更新入口对
    本地工作流拒绝（提示用「同步」）；非法 JSON 拒绝（BAD_REQUEST）。
- 落点：`src/lib/workflow/workflow-update-remap.ts`（连线保持 / 断线报告纯模块）、
  `src/server/api/routers/workflow-mutations.ts`（`updateFromJson` / `resync`）、
  `src/components/studio/workflow-library/UpdateJsonModal.tsx`（更新弹窗）、
  `src/components/studio/workflow-library/hooks/use-workflow-update-from-json.ts`

#### FR-WF-14 工作流编辑器画布（节点参数值按 widget 槽展示）

- 状态：已上线
- 需求：工作流编辑器画布上，ComfyUI 节点的标量 / 枚举参数取值要像 ComfyUI
  原生 widget 一样有**独立的值槽背景**，且各行的值槽**左缘对齐**（不随标签
  长短漂移），让人一眼扫出一列参数值（ISSUE #4533）。
- 行为与验收：节点的 widget 参数行 = 左侧参数名 + 右侧值槽；值槽是深底、
  细描边、圆角的「凹陷井」，铺满标签列之后的整格，文字在槽内**左对齐**、
  超长省略（完整值悬停可见）；标签列固定占比，各行值槽共享同一起点 x；
  **已连线（含边界连线）的行不再渲染值槽 / textarea** —— 数值由连线传递，
  本地 `widgets_values` 只是过期的默认值，显示出来会误导（ISSUE #4548），
  该行退化为「标签 + 端点」的连接行；未连线的行保留值槽，STRING 多行参数
  维持既有的堆叠文本框形态。与子图节点（SubgraphWidgetRow）的值框同一套视觉。
- 落点：`src/components/studio/canvas/FlowNodeWidgetRows.tsx`（widget 行）、
  `src/components/studio/canvas/SubgraphWidgetRow.tsx`（子图行，既有形态基准）

#### FR-WF-15 详情「说明」页签（note 节点正文清单 + 翻译成中文）

- 状态：已上线
- 需求：不打开工作流编辑器就能在工作流库详情查看工作流内 note 节点的说明正文
  （ISSUE #4963）。note 说明常含模型用法、参数含义等关键信息，且可能是英文，
  需要在同一页签里翻译成中文，并可复用已翻译结果。
- 行为与验收：详情新增「说明」页签（默认不选中），列出该工作流所有 note 节点，
  每条展示「剥掉 `Note:` 前缀的标题 + 原文正文」；页签显示当前生效翻译模型
  （模型名 + 本地/远程），未配置时就地给出“去设置”指引。点「翻译成中文」用已配置的
  LLM 把正文译成中文，节点名 / 参数名 / 模型名等技术标识符原样保留；翻译成功后
  译文按原文 hash 随工作流行持久化（`noteTranslations`），后续打开可直接切换
  「原文 / 中文」查看，不再重复调 LLM。原文变更（hash 不匹配）时不展示旧译文，
  需重新翻译；翻译中给 loading，失败给带模型名的可读原因与重试出口，不静默吞；
  没有 note 时给空态。note 数据与已存译文来自 `workflow.detailFull`，翻译复用
  现有 `/api/llm` 链路（非流式返回模型元信息），不另起基础设施。
- 落点：`src/components/studio/workflow-library/sections/WorkflowNotesTab.tsx`、
  `src/components/studio/workflow-library/hooks/use-workflow-note-translation.ts`、
  `src/lib/workflow/workflow-note-translations.ts`（hash/解析/写回）、
  `src/lib/llm/prompts.ts`（翻译 system prompt）、
  `src/lib/llm/browser.ts`、`src/app/api/llm/route.ts`、
  `src/components/studio/workflow-library/workflow-library-detail-config.ts`（`DETAIL_TABS`）

#### FR-WF-16 App Mode 作为 IO 主配置（自动判定来源）

- 状态：已上线
- 需求（#5666）：工作流文件里的 ComfyUI App Mode 引脚选择
  （`extra.linearData`）是 IO 暴露面的**第一事实源**；没有这份选择时才回落到
  应用内勾选的 `workflowIO`。不再需要把工作流导出成副本、在原生前端勾选后再
  手动「读回」。
- 行为与验收：
  - 读取侧统一调 `resolveEffectiveWorkflowIO`：`linearData` 的 inputs / outputs
    任一非空 ⇒ 来源判为 **App Mode**，按节点图映射成暴露面（输入按 `inputs[]`
    判 widget / param，输出取首槽位名，ioKey 与编辑器 `toggleIO` 同拼法）；
    两者都空或字段缺失 ⇒ 来源判为**应用内配置**，原样使用 `workflowIO`。
  - 同名条目的显示名 / 必填 / seed / 模式默认值 / 排序等作者元数据从
    `workflowIO` 原样保留（不因自动映射丢失）；App Mode 决定暴露面 ⇒ 历史
    `modeOverrides.visible=false` 被摘掉，避免把 App Mode 选中的引脚又藏起来。
  - 「IO 预览」页签头部显示来源徽标（**App Mode 配置** / **应用内配置**）。
    App Mode 模式下不提供显隐眼睛与拖拽排序，保留显示名 / 必填 / 默认值 / seed
    等参数级编辑；空态按来源给对应说明。
  - 详情富化、`prepareWorkflowRun` 入队、`executor-finalize` 产物节点判定用同一份
    解析结果，不出现「预览按 App Mode、运行还按旧勾选」。
  - 详情不再有「App Mode 选引脚」页签；`exportForAppMode` / `appModeInfo` /
    `applyAppModeSelection` 与面板 / hook 一并删除，不再有手动导入链路。
  - 验收：导入一份已在 ComfyUI 里配过 App Mode 的工作流，不点任何「读回」，
    IO 预览即显示这些引脚并标「App Mode 配置」；删掉 `linearData` 后回落到应用内
    勾选并标「应用内配置」；作者改名 / 必填 / 模式默认值在两者间切换后仍保留。
- 落点：`src/lib/workflow/workflow-io-effective.ts`（来源解析唯一实现）、
  `src/lib/workflow/workflow-app-mode.ts`（linearData 纯映射）、
  `src/lib/comfyui/workflow-detail.ts`（详情富化）、
  `src/lib/workshop/workflow-run.server.ts`、`src/lib/comfyui/executor-finalize.ts`、
  `src/components/studio/workflow-library/hooks/use-workflow-library-detail.ts`、
  `src/components/studio/workflow-library/sections/WorkflowLibraryIoPanel.tsx`、
  `src/components/studio/workflow-library/workflow-library-detail-config.ts`（`DETAIL_TABS`）

#### FR-WF-18 在线 / 本地同名双轨与「存为在线版」

- 状态：已上线
- 需求：在线行 = 数据库里的稳定版、本地行 = 跟踪磁盘文件的开发版，两者允许同名；
  本地行验证可用后一键推送到同名在线稳定版（复制语义，本地行原地不动）。
- 行为与验收：
  - 唯一性由**应用层承**（`publishToOnline` 在 keyed mutex 内 find-or-create）：
    drizzle-kit 0.31 的 SQLite push 读不到索引 WHERE 子句，partial index 在其
    diff 里永不收敛，schema 不声明该索引；旧的全量唯一索引由 migration 0016
    （`DROP INDEX wt_user_name_uniq`）与启动自动同步收敛——`DROP INDEX` 已入
    自动应用白名单（#5358：删索引不丢用户数据）。
  - 双击重复导入的防重改由**内容校验和**承接：本地文件导入时同校验和的行已存在
    → 幂等返回既有行（#3934 的原目的不靠名字）。
  - 「存为在线版」（详情头部，仅本地行、仅开发构建）：目标是同名 **cloud** 行（官方行不参与，
    #5634）——存在 → 走 #4377 同一套 remap（在线行的落点 / IO 底稿尽量保留，
    消失端口摘线并上报），rawJson / positions 以本地行为准；不存在 → 新建在线行
    并逐字拷贝封装底稿（paramMap / workflowIO / 模式），模型标签不拷。
- 落点：`src/server/db/schema.ts`（partial index）、
  `src/lib/core/repository-workflow-template.ts`（findOnlineTwinForUser /
  findBySourceChecksum）、`src/server/api/routers/workflow-mutations.ts`
  （`publishToOnline` / 本地导入幂等分支）、详情头部按钮（`DetailHeader`）。

#### FR-WF-19 在线行一键转本地编辑副本

- 状态：已上线
- 需求：想修改在线稳定版的人，先把它落盘为 ComfyUI 用户工作流目录里的文件并建
  同名本地行（跟踪磁盘），在 ComfyUI 原生界面编辑后经「↻ 同步」取回，再
  「存为在线版」回写（#5338 的闭环末段）。
- 行为与验收：
  - 复制语义——在线行原地不动；新本地行逐字拷贝封装底稿
    （paramMap / workflowIO / 模式），模型标签不拷；同内容校验和的本地行已存在
    → 幂等改挂新文件。
  - 转本地前先检查本机同名磁盘行（sourcePath 非空，排除自身）；有冲突弹出差异窗口，
    展示任务类型 / 模式、对外参数、连线 / 输出、paramMap 关键配置、RAW 摘要差异；
    用户明确选择「覆盖 / 另存为新名 / 取消」，默认不覆盖、不无脑重复落盘（#5659）。
  - 服务端 `workflow.localConflicts` 返回同名本地行与差异；`exportForLocalEdit`
    的 `mode` 缺省 `block`，同名本地行返回 CONFLICT；`overwrite` 更新既有本地行，
    不创建第二条同名磁盘行；`rename` 生成不重复的新名（`name (n)`）。
  - 落盘文件沿用 ComfyAPP- 前缀命名；默认不覆盖；仅在用户明确选择「覆盖」时覆盖
    既有本地文件 / 行；同名在线行不参与本地冲突判定，不影响磁盘行。
- 落点：`src/server/api/routers/workflow-mutations.ts`（`localConflicts` /
  `exportForLocalEdit`）、`src/lib/workflow/workflow-local-diff.ts`、
  `src/lib/workflow/workflow-name-conflict.ts`、`LocalConflictDialog`、
  详情头部按钮（`DetailHeader`，仅在线行）。

#### FR-WF-20 同名工作流（磁盘 / 官方 / 云端）结构化差异对比（ISSUE #5339 / #5634）

- 状态：已上线（ISSUE #5339；#5634 扩展到三来源同名）。
- 需求：推送 / 另存前先看「这次会改什么」，主要场景是**同名工作流**在
  磁盘 / 官方 / 云端之间的差异。rawJson 逐字落库、不做执行期互转；对比读两份原件。
- 行为与验收：① 工作流详情「对比」页签返回当前行的全部同名其他**来源**版本
  （`variants`：磁盘 / 官方 / 云端；**排除同来源副本**——同名磁盘行有多条时
  也不列另一条磁盘，同源互比只会得到 0 差异，ISSUE #5682），横排成可点选的 chip；
  当前行是磁盘时默认对官方版，官方默认对云端，云端默认对官方（没有则依次回落，
  同来源不参与回落）；只剩同来源版本时 `variants` 为空、页面说明「同来源的副本不参与对比」；
  ② 按节点 id 聚合新增 / 删除 / 改动；每条都显示节点标题与类型（标题 / 类型变化
  给前后箭头），内部 id 退为次要信息；改动节点先给「改了哪些字段」摘要，再给
  widget 槽位值与连线元组差异；长文本用真正的行级 LCS（只列改动行 + 少量上下文，
  相同行折叠），成对改动行再叠词级差异标出具体改了哪个词（#6246）；
  ③ `pos` / `flags` / `last_node_id` / 子图 UUID / 数组顺序等编辑器噪声不进语义结果；
  ④ 大 JSON（数百节点）不卡——语义 diff 走服务端 O(n) Map 比对、只回稀疏结果，
  文件级 diff 只回 hunk 行（行数超 20k 标「过大未计算」），不把两份原件送过线；
  ⑤ 「文件差异（原始 JSON）」区给**左右分栏**：左「当前文件」、右「对比文件」，
  相同行两侧同显、删除只左、增加只右、成对改动两侧各一行；每个 hunk 标归属节点
  （标题 / `#id` / 类型）或顶层字段名，长行折叠、改动行叠词级高亮；行距按紧凑档
  （#6227 的统一 diff，#6246 改分栏 + 归属 + 词级高亮）；
  ⑥ 入口**只在「对比」页签**（对所有来源常驻可见）；头部那颗「对比」按钮已移除
  （#5664）—— 它唯一动作是切页签，与页签重复，还把两颗快照按钮隔开；
  ⑦ API 仍接受显式 `targetId` 供跨名对比，UI 不再要求手输 id；
  ⑧ **应用侧元数据一起比**（ISSUE 6931）：RAW 差异看不见作者配置，「对比」页签在
  三组 RAW 读数之外再给三组——「模式与默认模式」（`modes` 清单增删 / 顺序 / 默认模式
  变更）、「对外参数连线」（`paramMap` 的 `source` / `output` / `referenceLoaders` /
  `sizeSource` 键空间，逐 `模式 × 槽位`，**键缺失与值为 null 是两种读数**：没画 vs
  作者显式断开）、「参数配置」（`workflowIO` 条目整行：默认值 / 必填 / 控件后行为 /
  显示名 / 顺序等，`modeOverrides` 按模式扁平成「文生图 · 必填」这类读数；
  `classType` / `nodeTitle` / `options` 属富化派生面，不参与）。差异同样由服务端纯函数
  算成稀疏结果；「磁盘当前内容（未同步）」这一伪目标只比 RAW——连线 / 模式 / 参数配置
  住在库里，磁盘文件不携带（`reimportFromSource` 的 `paramMap` 恒为 null），页面直说
  该目标不参与元数据对比，不拿「无差异」骗人。
- 落点：`src/lib/workflow/workflow-json-diff.ts`（语义纯函数）、
  `src/lib/workflow/workflow-file-diff.ts`（文件级 unified diff + hunk 归属 +
  左右分栏行）、`src/lib/workflow/text-line-diff.ts`（行级 LCS + 词级差异）、
  `src/server/api/routers/workflow-detail.ts`（`diff` 只读 procedure，
  复用 `findOnlineTwinForUser` 判据）、`src/components/studio/workflow-library/`
  的 `hooks/use-workflow-diff.ts` + `sections/WorkflowDiffTab.tsx` +
  `sections/WorkflowFileDiffSplit.tsx` + `sections/WorkflowNodeChanges.tsx` +
  `sections/WorkflowMetaChanges.tsx`（元数据三组）与 `src/lib/workflow/workflow-meta-diff.ts`
  （元数据稀疏纯函数，读边界复用 `parseWorkflowParamMap` / `parseWorkflowIOMap` /
  `parseModesJson`）。
  语义投影仍不交给通用 JSON diff；文件级只在 pretty JSON 上算行差异（`diff` 包的
  `structuredPatch`），噪声字段不参与语义判定。

#### FR-WF-21 导入期高耗时参数预检（ISSUE #5148）

- 状态：已上线（ISSUE #5148）。
- 需求：MiniMax H3 文生图的 caption 扩写（TextGenerateV2）开着 thinking 时，单条出图从 ~1 分钟
  涨到 5~11 分钟且极易撞执行超时；用户不该等跑一小时才发现。导入时就把钉死的高耗时参数提示出来。
- 行为与验收：① 导入工作流（粘贴 JSON / 选文件 / 拖入 / 本地文件四条路径）时扫 RAW 与子图，
  按 `inputs[].widget.name` ↔ `widgets_values[]` 配对；② 命中 TextGenerateV2 的 `thinking` 真值
  或 `max_length >= 4096` 即在既有「导入提示：」黄条给一条中文警告；③ 纯函数扫描、不抛、不阻断导入；
  ④ 与 `zero-output-reason.ts` 的「thinking / max_length」口径一致。
- 落点：`src/lib/comfyui/workflow-param-risks.ts`（唯一纯函数 + 用例）、
  `src/lib/comfyui/import-source.ts` 的 `warnings.push`、既有 `useWorkflowImport.importWarn` 与
  `WorkflowImportPanel` 黄条。**不改** `COMFY_JOB_TIMEOUT_MS`（分档超时另见 ISSUE #5378）。

#### FR-WF-22 在线工作流数据随仓库走（ISSUE #5377）

- 状态：已上线（ISSUE #5377）。
- 需求：关键默认在线工作流的 RAW 与配置此前只存在本机被 gitignore 的 `db.sqlite` 里，
  thinking=false 这类性能修复随会话消失、别人检出拿不到。在线工作流要作为应用内内置工作流，
  其对外参数连线、模式清单、每模式默认值、多参考图端点数据都随仓库走。
- 行为与验收：① 一条或多条固件以 JSON 存在 `src/lib/workflow/builtin-workflows/`，编译期 import，
  随代码走；② 固件读边界 + 一致性校验为纯函数，判 RAW / 对外参数连线 / 模式 / 默认值齐全且
  caption 扩写 thinking 关闭；③ 工作流库首次读时按**稳定 id 补缺**：缺的才插，用户已改的名字
  / 连线 / 默认值一律不动；④ 四类数据本就住在 `paramMap` / `workflowIO` 两列，整行固件带走即覆盖，
  不另造 schema；⑤ 固件预留 `timeoutMs` 字段（分档超时见 ISSUE #5378）。
- 落点：`src/lib/workflow/builtin-workflows/registry.ts`（唯一读边界与校验）、
  `ensure.server.ts`（服务端一致性门 + 补种入口）、`WorkflowTemplateRepository.ensureBuiltIns`
  （`onConflictDoNothing` 幂等）、`workflow.list` 读路径。产品口径沿用「工作流库唯一来源」，
  不恢复旧的通用内置模板。

#### FR-WF-23 按工作流独立配置执行超时（ISSUE #5378）

- 状态：已上线（ISSUE #5378）。
- 需求：全局 10min 执行超时对 MiniMax H3 这类 caption 扩写偏紧；单一全局值意味着为一条工作流
  放宽会连带所有模型。超时要能按工作流独立配置，且在线工作流的配置随仓库走。
- 行为与验收：① 优先级 **仓库固件 > 行内 `paramMap.timeoutMs` > 全局 `COMFY_JOB_TIMEOUT_MS`**，
  固件值优先保证改仓库 JSON 即对已存在的老行生效（#5377 的「只补缺不覆盖」仍成立）；
  ② 入队时（tRPC 生成 / 工坊成片编排）解析一次写进 `task.params.timeoutMs`，执行链不再回查模板；
  ③ 正数有限毫秒才生效，0 / 负数 / NaN / Infinity / 字符串一律回退 10min；
  ④ `--timeout` = 任务值/1000 秒（四舍五入），WS 看门狗 = 无活动窗口（任务值，进度事件续期），
  comfy-cli 看门狗 = `retry-policy` 的绝对上限；首帧等候同样按无活动窗口续期并受绝对上限约束，
  不再使用固定墙钟；⑤ 用户侧 UI 编辑见 FR-WF-24。
- 落点：`src/lib/workflow/workflow-timeout.ts`（唯一解析纯函数）、`builtin-workflows/registry.ts`
  的 `builtinTimeoutMsForId`、`generate.ts` 与 `workflow-run.server.ts` 的入队写值、
  `executor-dispatch.ts` / `executor-cli.ts` / `executor-ws.ts` / `firstframe.ts` 的按任务取值，
  `retry-policy.ts` 的 `firstFrameWaitFor` 派生。`LOCAL_TASK_TIMEOUT_MS`（UI 30min 安全阀）不动。

#### FR-WF-24 开发版就地覆盖在线工作流超时（ISSUE #5386）

- 状态：已上线（ISSUE #5386）。
- 需求：正式版的用户侧配置跟仓库走（#5377/#5378）；开发版需要在工作流详情里临时改超时并写回本机库，
  不必为试一个值去改仓库固件 JSON 并提交。
- 行为与验收：① 仅 `NODE_ENV=development` 提供入口，正式构建（含桌包）不渲染、不可写；
  ② 详情头部显示「超时 Nmin / 固件默认」胶囊，点开输入正整数分钟提交，写进本机库
  `paramMap.timeoutMs`，整列透传（保留对外参数连线 / 模式默认值 / 多参考图端点）；
  ③ 开发版优先级变为**行内 > 固件 > 全局**，非法值回落到固件 / 全局；正式版优先级不变（固件 > 行内 > 全局）；
  ④ 入队解析一次写入 `task.params.timeoutMs`，执行链仍按任务取值、不回查模板；不改 DB schema、
  不新增 tRPC 字段；⑤ 按硬规则 31 附真实运行截图（明暗两态）回帖到诉求单。
- 落点：`src/lib/workflow/workflow-timeout.ts` 的 `nodeEnv` 注入位与 dev 分支、
  `use-workflow-library-detail.ts` 的 `devTimeout`（复用 `patchParamMap`）、`DetailHeader.tsx`
  的 dev-only 胶囊与弹层、`WorkflowLibraryDetailView.tsx` 透传。

#### FR-WF-25 工作流启用 / 停用开关（ISSUE #5676）

- 状态：已上线（#5676）。
- 需求：给工作流加启用开关；关闭后该工作流**无法使用**，**其他界面也无法选用**。
- 行为与验收：① `workflowTemplate.enabled` 布尔列，默认 `true`（存量行迁移后自动启用）；
  ② 详情头部 `<Switch>` 切换，`setEnabled` 只翻这一列，不碰 RAW / 连线 / 模式 / 磁盘文件；
  ③ **统一出口在服务端 `workflow.list`** —— 默认只返启用行，工作流库管理页显式
  `includeDisabled: true` 才看得到停用行并重新开启（仿 `skill.list` 的 `includeInactive`）；
  ④ 绕过 list 的按 id 直接执行（generate / 工坊运行 / 角色库 / 系列生成）由
  `hasExecutableWorkflow` 一次收口：停用行返回 false、报前置条件失败；
  ⑤ 行下发 `enabled`，`deriveFormatFlags` 的 `usable` 合成按「启用且 RAW 有内容」，
  停用行即使带 `usable=true` 也不复活；⑥ 历史任务按已落库 id 取详情，不受开关影响。
- 落点：`src/server/db/schema.ts`（`workflowTemplate.enabled`）、`drizzle/0018_*.sql`、
  `src/server/api/routers/workflow-list.ts`（默认过滤 + `includeDisabled`）、
  `workflow-mutations.ts`（`setEnabled`）、`src/lib/comfyui/execution-shape.ts`（执行硬闸）、
  `sections/DetailHeader.tsx`（开关 + 已停用徽标）。

#### FR-WF-26 工作流库多选与批量操作（#5733）

- 状态：已上线
- 需求：工作流库支持多选（行勾选 / 批量模式点行），可「全选当前筛选」与「清空」；
  批量动作覆盖：启用 / 停用、删除、补模型标签、下载可读清单、导出 JSON 清单。
- 行为与验收：① 选择集在筛选 / 滚动后保持，全选只作用于当前筛选结果；
  ② 批量删除先二次确认，并明确只删库记录、不删磁盘原件；逐条汇总成功 / 失败，
  失败项不当作已删；③ 批量打标签为「并入」原标签，不覆盖；④ 下载 / 导出清单
  含名称、用途、来源、启用态、模型标签与 id；⑤ 批量动作进行中按钮禁用；
  ⑥ 网格视图与列表树同口径 —— 卡片渲染勾选框（批量模式点卡片 = 勾选）、收藏 / 置顶控件、
  状态徽标（可执行 / 封装完备度 / 同步）与本地化标签（用途 / 来源中文名，不输出原始码）。
- 落点：`src/components/studio/workflow-library/hooks/use-workflow-batch.ts`、
  `src/components/studio/workflow-library/WorkflowBatchBar.tsx`、
  `src/components/studio/workflow-library/WorkflowListItem.tsx`、
  `src/components/studio/workflow-library/WorkflowGridView.tsx`、
  `src/components/studio/workflow-library/WorkflowRowParts.tsx`、
  `src/components/studio/workflow-library/WorkflowLibraryList.tsx`

#### FR-WF-27 工作流历史版本与还原（ISSUE #6355）

- 状态：已上线（ISSUE #6355）。
- 需求：磁盘工作流点「同步」= 用磁盘最新内容**单向覆盖**库里的那一份（在线工作流
  「从 JSON 更新」同理），覆盖之后上一版没有任何地方留着 —— 用户在 ComfyUI 里改坏了
  文件、或同步完才发现新版本跑不通时没有回头路。要求：覆盖前自动留底，并且能还原回
  之前的版本。
- 行为与验收：
  1. **覆盖前留一份**：`workflow.resync` 与 `workflow.updateFromJson` 在写库之前把
     「即将被顶掉的那一版」存进 `workflowTemplateVersion`（RAW 原件逐字 + `positions`
     - `paramMap` + `workflowIO` + `sourceChecksum` + `sourceMtime` + `taskType`），
       `reason` 记下是哪个动作顶掉它的（`resync` / `update-json` / `restore`）；
       快照与主表写入在**同一个事务**里，不留「新版进去了、旧版没留住」的半态。
       没有 RAW 原件的行不留快照（顶掉它不丢任何东西，也不占上限名额）。
  2. **上限与裁剪**：每条工作流最多 20 份（`WORKFLOW_VERSION_LIMIT`），**写入时**裁剪，
     库体积不随使用时长膨胀。
  3. **详情「历史版本」页签**：逐条列出「同步前的版本 · N 个节点 · 3 小时前」，给「还原」
     与「删掉这一版」两个动作；没有历史版本时给空态说明「什么动作会产生版本」，
     不笼统说「没有」。
  4. **还原 = 整行还回去**：RAW、布局坐标、对外参数连线、对外 IO 编辑、校验和与 mtime
     一并回填（只回 RAW 会让连线指向已不存在的端口，也会让界面挂一个假的「磁盘有更新」
     标记）；还原**之前**先把当前版存成一份 `reason=restore` 的快照，所以还原本身可撤销。
  5. **边界**：删历史版本不动工作流本身；删工作流带着它的历史一起走（FK cascade）；
     版本读 / 还原 / 删除按 `userId` 鉴权，别人的版本读不到也还不了。
- 落点：`src/server/db/schema-workflow.ts`（`workflowTemplateVersion`）、
  `drizzle/0021_workflow_template_version.sql`、
  `src/lib/core/repository-workflow-template-version.ts`（快照 / 裁剪 / 清单）、
  `src/lib/workflow/workflow-version.ts`（词表 / 上限 / 摘要纯逻辑）、
  `src/server/api/routers/workflow-mutations.ts`（两处覆盖前快照）、
  `src/server/api/routers/workflow-versions.ts`（`versions` / `restoreVersion` /
  `deleteVersion`）、`src/components/studio/workflow-library/hooks/use-workflow-versions.ts`、
  `src/components/studio/workflow-library/sections/WorkflowVersionsTab.tsx`

#### FR-WF-17 漫剧推荐工作流包（分析 + 显式推荐目录）

- 状态：已上线（只读分析、工作流库「导入」面板入口、显式可下载推荐目录、local_check 与一键设为项目默认）。
- 需求：首次使用门槛降低——不恢复内置模板、不改工作流库唯一来源的前提下，对用户**自己导入**的
  RAW JSON 给出导入前提示；同时提供一份**显式可下载**的推荐包目录（图像 / 视频 / 对口型 / TTS），
  让全新安装也能知道该装什么，而不是把模板偷偷种成内置固件。
- 行为与验收：① 识别 T2V / I2V / FLF2V 三种模式（`meta.mode` 优先，节点名兜底）；
  ② 按模式点名最小必需节点，缺件逐条列出，不静默放过；③ 列出 checkpoint / LoRA / 模型依赖
  供人确认，**不自动下载**；④ 脏 JSON 按「无法判定」返回，不让一个坏文件打断整批扫描；
  ⑤ 推荐目录每个包都标许可证、显存、模型总大小与必需节点，并给 `local_check`
  （`runnable` / `missing_nodes` / `missing_models` / 显存 / 磁盘 / 安装指引），按
  comfy-mcp 同口径保守判定（探针不可用不冒充通过）；⑥ 用户点「下载并导入」后才落工作流库，
  可选同一步写入项目默认工作流；⑦ run.start 缺省取项目默认（图像 / 视频 / 对口型 / TTS），
  缺图类或视频类、或 id 指向已删除 / 停用 / 他人工作流时在写 run 前抛可行动错误，列出缺类与
  选择入口，不再跑到中段才失败；TTS 工作流同样按「入参 → run 现值 → 项目默认」解析并随 run 落库，
  建片时落到逐镜 `ttsWorkflowId` / `ttsParams`（音色取角色 `voiceId`），自主成片因此默认有配音。
- 落点：`src/lib/workshop/anime-workflow-pack.ts` + 同目录用例；
  `src/server/api/routers/workflow-anime.ts`、`src/server/api/routers/project.ts`（项目默认读写）、
  `src/server/agent/run-start-workflows.ts` 与 `src/server/workshop/run-start-workflows.ts`（启动前校验）、
  `src/components/studio/project-canvas/ProjectWorkflowDefaultsSection.tsx`、工作流库面板；
  扫描沿用 `scanLocalWorkflowRoots`，落库沿用既有工作流导入口（工作流库唯一来源）。

---

## 6. 生成与任务（FR-GN）

#### FR-GN-01 统一生成入口

- 状态：已上线
- 需求：所有生成（画布 / 工坊 / 就地运行）走同一个入口：写 task 行 + 入队。
- 行为与验收：入口只有一个（`generate.generate`）；调用方不自己拼
  `<rev>:<path>` 逐条 rev-parse（取证走 `merged-side-loss-git` 层，
  回归见 `tests/merged-side-loss-git.test.ts` 末组）。
- 落点：`src/server/api/routers/generate.ts`

#### FR-GN-02 任务状态机

- 状态：已上线
- 需求：任务五态：`QUEUED` → `RUNNING` → `SUCCEEDED` / `FAILED` /
  `CANCELLED`；终态集合只有一个出处。
- 行为与验收：`TERMINAL_TASK_STATUSES` 是终态判据单一出处；服务端 SQL 侧
  派生与客户端同源（`repository-task.ts` 的 `TERMINAL_STATES`）；
  取消是终态（不是「即将消失的中间态」）。
- 落点：`src/lib/task-state.ts`、`src/lib/core/repository-task.ts`

#### FR-GN-03 SSE 进度与执行日志

- 状态：已上线
- 需求：任务进度与执行日志实时到端；日志含节点级进度；生图进行中的进度
  除百分比外可读步数、已用、预估剩余与速度。
- 行为与验收：`GET /api/tasks/:id/stream` 是唯一进度通道；断线不猜状态
  （重连后以服务端真值为准）；远端通道的进度靠轮询（响应式不同，
  不冒充 SSE）。进度明细（采样步数、已用时长、预估剩余、平均速度）在
  项目画布节点、工坊测试面板与队列「跑动中」卡展示 —— 数据取结构化
  progress 帧（value/max）与开始时刻，算不出的项不显示、不编数。
  执行日志弹窗（队列 / 历史 / 工作流库 / 测试模型大屏共用 `TaskLogTimeline`）
  与画布执行日志面板（`GlobalStepLogPanel`）的筛选栏支持关键词搜索：大小写
  不敏感匹配正文与来源，与级别筛选 AND 组合、级别计数随搜索收窄，正文命中
  `<mark>` 高亮，无匹配时显示「没有匹配的日志」空态并可一键清空搜索与级别筛选。
- 落点：`src/app/api/tasks/[id]/stream/route.ts`、
  `src/components/studio/logs/TaskLogTimeline.tsx`、`LogSearchInput.tsx`、
  `log-search.ts`、`src/components/studio/project-canvas/GlobalStepLogPanel.tsx`

#### FR-GN-04 任务取消

- 状态：已上线
- 需求：在跑 / 排队任务可取消；取消后状态回 `CANCELLED`，素材侧提示
  「已取消，可重新生成」。
- 行为与验收：取消经 `task.cancel`；取消后不留在「假在跑」态
  （reaper 对账兜底，见 FR-QE-04）。
- 落点：`src/server/api/routers/task.ts`

#### FR-GN-05 历史列表

- 状态：已上线
- 需求：任务历史分页 / 按日分组 / 筛选 / 排序。
- 行为与验收：分页一页 100 条（`PAGE_SIZE`）；排序 newest / oldest **下推服务端**
  （`task.list` 的 `order`，#5701）：按最近活动时刻
  `COALESCE(finishedAt, claimedAt, createdAt)` 排序，分页 cursor（skip）与 ORDER BY
  在同一顺序上推进，前端不再对已加载行二次排序；切排序会换查询键从第一页重拉，
  旧任务不会在加载下一页时突然插到前面。日期分组使用同一活动时刻列。
  列表在「历史」视图，不占独立路由。行级动作含「详情」（打开任务详情弹窗）
  与「复制去重投」：后者把该次提交的**全部参数**折成 JSON 复制到剪贴板
  （ISSUE #4769）——载荷形状 `{ mode, inputs }`（模式码 + 模式契约口 → 值），
  与详情弹窗的「工坊参数」表同一套派生；粘贴侧是测试模型的 JSON 输入模式
  （FR-LM-07）。缩略图点开走统一查看器：图片进图片查看器（原尺寸 / 缩放 / 拖拽），
  视频进视频查看器（原生控件播放 / 进度 / 音量 / 全屏，标题带尺寸与时长，可缩放 / 拖拽平移）；
  「详情」是独立按钮，点图不再弹任务详情。
  行级动作还有「重试」（#4841 起为**带参预填**，防误触）：点击不再直接复投，
  而是取详情 + 模式契约、按 `buildModelTestRetryPayload` 折成载荷
  （`{ mode, inputs, sourceTaskId, workflowId? }`），工作区带到「测试模型」页——
  按任务模式切模式页签、契约口值预填进统一输入表单、等工作流清单 settle 后
  补选同款工作流；用户确认后点「生成」才真正重跑。预填是表单值的**兜底层**：
  换模型不丢（重试换模型再跑是常态），用户改任意输入 / 贴 JSON / 选文件即退场。
  原直复投端点（`task.retry`）随唯一的消费方（历史页直调）一并退役。卡片相对时间、排序与日期分组一律按**最近活动时刻**（finishedAt → claimedAt → createdAt），不再停在提交时刻。历史只查终态任务，**不做定时轮询**（#5700）：↻ 刷新与窗口聚焦只重置当前筛选到第一页（1 个请求，不重取已加载的 N 页），切页签 / 重连不自动重取；历史页也不注册模拟进度定时器（没有 RUNNING 任务）。状态筛选下推服务端（按该状态取行与 cursor），角标仍取终态全集计数；「计数有、当前页没有」时空态保留「继续加载」入口，不再卡死（ISSUE #5076）。卡片封面右上角显示**产物数量**（#5702）：多产物「N 张」、视频「N 个」，单产物不显示；`outputCount` 来自列表已装载的 `task.images` 行数，不新增请求。终态卡片另显示**生成耗时**（ISSUE #5115）：
  `claimedAt → finishedAt`，旧行无 `claimedAt` 时退 `createdAt`（含排队时间，角标
  `title` 如实说明），未完 / 中断不显示空盒子；派生与格式与详情弹窗、队列页共用
  同一出口，读数为 `42s` / `2m17s` / `1h02m`。
  显示偏好（#5415）：卡片网格的「每行」是一条 **1–4 的滑动条**（档位点标出四档，
  当前值由滑块位置表达），旁边一枚「自动」chip（按窗口宽度：≥1024 两列、否则一列），
  默认自动。固定档按「能放下几张最小卡」收敛（单卡最小 250px + 间距 12px，故 4 列需约
  ≥1036px；历史页 `wide` 容器内宽约 1136 能放下 4 列），而不是与容器无关的固定断点。
  另有「悬停显示错误与按钮（实验）」开关：开启后错误条与底部动作排默认**不占位**，
  悬停或键盘聚焦到该卡时才以不透明面板浮出；内容全程留在 DOM 与无障碍树里，
  键盘聚焦走 focus-within 同样能唤出。触屏设备没有 hover，动作区常驻卡内。
  历史列表的几何与交互（用户反馈）：文档列改用不封顶宽度档（`width="full"`，保留左右内边距），
  宽屏 4 列时网格吃满可用宽度，不再被 `wide` 的 1200px 封顶在两侧留白（#5604）。
  虚拟行高估计按悬停档取实测值——常规档 242px、悬停档 151px；旧值 210px 在 4 列悬停档
  每行多算 59px，累积成组尾空块（#5605）。状态筛选 / 显示偏好那一行独立 `sticky top-0`，
  负边距把不透明背景铺到左右内边距，滚动时不被卡片从缝里穿过（#5606）。
  关键词 / 项目 / 媒体 / 日期筛选（#5706）：关键词搜提示词、工作流名与模型标签名
  （大小写不敏感，`%` / `_` 按字面匹配，不当 LIKE 通配符），日期范围按**最近活动时刻**
  取本机零点（今天 / 近 7 天 / 近 30 天），可与状态任意组合；四个条件全部下推服务端并
  贯穿分页（媒体类型按应用层判据在服务端迭代补页），不是只筛已加载页。筛选行与状态
  chip 同处吸顶容器，每个条件可单独改、一键「清除筛选」清空全部，空结果给同一出口。
  媒体筛选下的总数是 SQL 口径、不含媒体判据，界面退回「已加载」口径而不拿一个对不上的
  总数充数。
  悬停显示错误与按钮时不再撑高卡片：错误条 + 动作排收进绝对定位面板，悬停 / 键盘聚焦时
  以不透明背景盖住下方格子，卡片本体高度固定 151px；两档共用同一份 JSX（#5607）。
  展开面板的层级与拼接（用户反馈：面板被下一行挡住、上下圆角直角割裂）：提层落在
  **虚拟行 div** 上（`hover:z-base` / `focus-within:z-base`，卡片自身的 z-index 困在
  `transform` 造出的行内层叠上下文里，跨不过兄弟行）；卡片 hover 时去掉底部圆角与底边框，
  面板补左右/下三边边框、`-inset-x-px` 对齐、背景跟随 `group-hover:bg-subtle`，上下拼成
  一张连续的圆角卡片，中间由动作区自带的 `border-t` 分隔。
  卡片元数据（用户反馈）：有参考图的任务（含单图生视频 / 图生图）把参考图铺在**提示词上方**，
  最多三张、多余的折叠成 `+N`，每张走同一个可放大查看器；提示词框定高从 h-24 压到 **h-16**
  （仍块内滚动 + 全文弹窗），腾出的位置给参考图。尺寸与视频时长作为一行短标签直接可读
  （`1:1 · 1MP` / `1920×1080` / `6s` / `150 帧`），缺哪项就不显示哪项，不臆造。
  三项派生收在 `src/lib/history/task-card-meta.ts`，`task.list` 与详情弹窗共用同一份；
  `duration` 是秒数，`frames` 有 fps 才换算成秒，否则如实报帧数。视频任务的口径再补一层
  （#5615）：单图生视频的输入图落在 `params.firstFrame`，历史卡片把首 / 尾帧也算参考图
  （详情弹窗的参考图口保持原语义）；尺寸认 `size` / `video_size` / `image_size` 及
  `{width,height}` 对象，时长认 `durationSec` / `durationMs` / `videoDuration` / `seconds`
  及同名 workflowInputs。读不到仍不臆造。
  多选与批量（#5704）：卡片左上角原生勾选框；工具条提供「选择已加载 / 选择当前
  筛选结果 / 清除选择」。批量动作删除任务记录与对应产物目录（磁盘文件会移除；
  确认弹窗明确告知不可恢复，默认焦点落在取消）、加入资产库、
  复制参数（一次写 JSON 数组到剪贴板）、打开输出目录；选择集合按任务 id 跨页保持，
  刷新不丢。结果条汇总成功数与失败项（逐条点名），失败项保持选中可直接重试；
  勾选框与批量按钮均为原生可聚焦控件，键盘可完成选择与操作。
  详情产物网格的「下载 / 下载视频」链接默认透明，键盘 `focus-visible` /
  卡片内 `focus-within` 时立即可见并带焦点框；触屏 / 无 hover 环境默认可见
  （#5703）。
  视频卡片默认**静态封面**（#5705）：不自动播放、不循环，虚拟列表视口外的
  视频不会解码；点开统一查看器后由用户主动播放。减少动态效果用户同样不需要
  额外停止入口。
- 落点：`src/components/studio/history/HistoryList.tsx`、
  `src/components/studio/history/hooks/use-history-list.ts`、
  `src/components/studio/history/HistoryTaskCard.tsx`、
  `src/components/studio/assets/AddToAssetLibraryDialog.tsx`、
  `src/components/studio/history/HistoryDetailModal.tsx`、
  `src/components/studio/history/history-detail-derive.ts`（`buildReprintPayload` /
  `buildModelTestRetryPayload`）、`src/lib/history/task-card-meta.ts`（参考图 / 尺寸 / 时长派生）、
  `src/server/api/routers/task.ts`（`task.list` 随行返回三项元数据）、
  `src/components/workshop/hooks/use-model-test.ts`（`applyReprintPrefill` +
  预填兜底层）、`src/app/workspace/page.tsx`（一次性载荷过页签栈）

#### FR-GN-06 任务详情弹窗

- 状态：已上线（#4841 起回归**纯查看**）
- 需求：任务详情在历史列表内的弹窗查看（产物网格 + 参数表 +
  comfy-cli 原始输出 + 打开目录）。
- 行为与验收：详情是弹窗不是独立路由（「在这里点开就显示详情」）；
  产物行带 `localPath` / `mediaType` / seed / 宽高，每张产物都可点开查看
  （图片进图片查看器看大图，视频进应用内统一视频查看器，可缩放 / 拖拽平移）；
  `raw-cli` 是 comfy-cli 完整原始输出（排障用，不加工）；
  打开目录走 FR-OP-05 的闸门（`setting.revealPath`，不依赖协议助手）。
  参数按来源分块：**工坊参数**按该任务模式的生效契约口枚举（配置里删掉的口
  不再显示，值从本次提交的 params / workflowInputs 解析）；**工作流参数**以
  当前工作流 IO 的**全量输入端口**为行（与 IO 预览同一份拆分），本次有提交
  值就覆盖、没有就显示 IO 默认值并标注「默认值」，展示名取 IO 作者标签
  （如 `replace` 口显示为 `prompt`，原始 pin 名留在悬停提示里）。IO 源必须是
  `workflow.detailFull` 的富化结果（ISSUE #5118）：轻量 `workflow.detail` 只给
  落库的原始勾选列、label 为空，历史会退回 `replace` / `aspect_ratio` 这类 pin 名，
  且没提交值的端口整行缺失；切到富化 IO 后名称与 IO 预览逐字一致、全量端口都在。
  工作流已删 / 详情未回时如实回落 pin 名，不编。头部另显示与卡片同口径的
  **生成耗时**（ISSUE #5115）。提示词这类
  长文案行定高 + 纵向滚动，完整文案始终在 DOM 里。
  弹窗内**没有编辑性入口**（#4841）：评分 / 收藏行与「放大 / 局部重绘」面板
  已撤走（分别见 FR-QA-08 / FR-QA-09；带修改的重跑入口现位于镜头编辑器
  「局部重绘与放大」分区），重试走任务卡（FR-GN-05 的带参预填）。
- 落点：`src/components/studio/history/HistoryDetailModal.tsx`、
  `src/components/studio/history/history-detail-derive.ts`

#### FR-GN-07 任务删除与工作流快照下载

- 状态：已上线
- 需求：任务可删除（限流）；可下载该任务当时的工作流快照。
- 行为与验收：删除是限流 mutation（防误触连点）；快照来自任务的
  `workflowSnapshot`（执行时固化，不随后续库编辑变）。
- 落点：`src/server/api/routers/task.ts`（`delete` / `workflow`）

---

## 7. 队列与执行（FR-QE）

#### FR-QE-01 队列监视视图

- 状态：已上线
- 需求：独立「队列」视图看在跑与排队的任务。
- 行为与验收：与 ComfyUI 内部队列对账展示（不另造一份假队列）；
  切走再切回保留滚动与筛选。
  左栏有「用途 / 模式 / 模型」候选树（ISSUE #5019：与测试模型页同一份
  候选装配 `useModelTestTree`，含布局切换）——选中一片叶子即按那个模型
  过滤跑动中 / 排队中 / 最近结果三段列表（位次保持真实队列序），再点同一片
  取消筛选，筛选态有明示与清除入口。列表逐条带**模型徽标**（来自工作流上挂
  的模型标签），当前在队列中的是哪些模型一眼可见。排队 / 最近行可**就地展开
  看输入参数**（展开才拉 `task.detail`，经 `queue-task-params` 纯派生成
  中文标签键值行；内部键剔除、长值截断）。
  任务列表按服务端游标分页；offset 游标不随队列增删自动重取已加载页，只在翻页与
  手动整表刷新时取数，手动刷新从第一页重建，避免队首变化造成跳行或重复。
  「全部 / 进行中 / 已结束」走服务端状态筛选，
  搜索覆盖已加载任务的工作流名、提示词、模型、编号与错误，并明示匹配数；
  未加载范围不会被搜索伪装成空结果。顶部四格来自全局统计，今日完成 / 失败按
  `finishedAt` 归属本地当天；**点「今日完成 / 今日失败」卡同时进入「仅今日」
  时间范围**（列表查询带今日 0 点起的 `dateFrom`，与统计同一口径），顶部出现
  可清除的「仅看今日」条件；再点同一张卡 / 清除条件 / 点其它状态 chip 都会退出
  今日范围。今日无结果时写「今日没有跑完的任务」并给「查看全部时间」出口；排队位次来自完整提交顺序，不按当前页子集重编号，
  快照未命中时显示「排队中」。手动刷新同时重读任务、全局统计与 ComfyUI 真值，
  顶部显示三者最近一次成功同步时刻；任一来源失败时保留上一次成功快照、明确提示
  「不代表实时队尾」并给成功 / 失败反馈，不把部分回包冒充完整同步；ComfyUI 的
  过期回包只丢弃、不更新同步时刻，主动刷新不得把被后续请求取代的旧回包报成成功。终态行展示实际耗时；
  窄屏下动作组换行，分页与筛选状态保留在当前视图内。
  验收：`queue-monitor-config.test.ts`、`use-queue-monitor.test.ts`、
  `QueueMonitor.test.tsx` 与 `task.test.ts` 覆盖分页合并、状态参数、完成时间、
  完整队列位次、空位次降级和三源刷新。
  顶部操作区还有生图**暂停 / 恢复**（播放 / 暂停图标随状态切换，暂停后当前任务
  跑完即不再领生图任务，状态落库重启不丢；暂停期间排队任务行写一条「生图已暂停」等待提示，侧栏「队列」行
  也显示「暂停」角标——卡住这件事在任务行与页签上都要看得见，ISSUE #5143）与**取消全部**（危险色按钮 + 二次
  确认，一键取消当前用户所有非终态任务，含正在生成的那一条；他人任务与终态
  任务不动，部分失败如实报数）。顶部四张统计卡（运行中 / 排队中 / 今日完成 / 失败）一律取**服务端按状态分组的全量计数**，不受列表 `take` 上限截断，与「还有 N 个在排队」的操作条 / 横幅同一口径；列表仍限量展示，挤满排队行时统计卡不得偏小（ISSUE #5073）。跑动中卡片可展开「统一输入 / 请求信息」：统一输入与测试模型页同源（完整可读），请求面板复用同款读数组件显示提交时落库的本地任务输入；模型适配器翻译后的上游请求是实时预览、未随任务落库，面板如实标注不编造（ISSUE #5075）。展开区同时给出生成进度条、就地执行日志与请求返回读数，不另跳弹窗才能看（ISSUE #5093）。排队行可**提前执行**：行上「提前」按钮把该条挪到队首，只改排序值、不改提交时刻；运行中 / 终态没有该动作，行在这期间被领走时如实回报「已开跑无法调整」，不假装成功。
- 落点：`src/components/studio/queue/QueueMonitor.tsx`、
  `src/components/studio/queue/QueueMonitorView.tsx`、
  `src/components/studio/queue/hooks/use-queue-monitor.ts`（查询与动作编排）、
  `src/components/studio/queue/hooks/use-queue-model-tree.ts`（左树与过滤）、
  `src/components/studio/queue/queue-monitor-config.ts`（纯派生）、
  `src/components/studio/queue/queue-task-params.ts`（参数派生）、
  `src/server/api/routers/task.ts`（全局统计与队列位次）
  `src/components/studio/queue/queue-task-params.ts`（参数派生）、
  `src/server/api/routers/task.ts`（`reorder`）、
  `src/lib/core/repository-task-impl.ts`（领取顺序）

#### FR-QE-02 执行器 inline / host 两档

- 状态：已上线（桌包默认 host，inline 显式回退）
- 需求：ComfyUI 执行可分两档：inline（应用进程内调度）与 host（独立宿主进程）；
  桌包（`standalone-runtime.mjs`）默认 host，显式 `COMFY_EXECUTOR=inline`（或空串）
  回退；dev 入口默认 inline，显式 `COMFY_EXECUTOR=host` 开启。
- 行为与验收：开关只认进程环境变量（桌包含壳进程继承的环境变量；载荷无 `.env`）；
  不设开关时桌包走 host、dev 走 inline；派发循环只有一个实现
  （`executor-dispatch.ts`），不存在两条 pull；host 侧宿主是
  `scripts/executor-host.mjs`，由 `scripts/launcher-core/executor-host-supervisor.mjs`
  监督——宿主退出即按退避重启并写重启读数，新宿主 boot 后按 promptId 向 ComfyUI
  接管在飞 `RUNNING` 任务（成功恢复产物、失败落终态、仍在跑保持 RUNNING 逐拍复核），
  不降级回 inline；`pnpm check:executor-host-stability` 按三态出勤形状读最近 N 天
  宿主启动与 host 片任务收口（默认 3 天；0 出勤 / 1 缺勤 / 2 未校验）。
- 落点：`src/lib/comfyui/executor-mode.ts`、
  `src/lib/comfyui/executor-dispatch.ts`、`scripts/executor-host.mjs`、
  `scripts/launcher-core/executor-host-supervisor.mjs`、
  `scripts/gates/check-executor-host-stability.mjs`、`docs/guide-executor-host.md`

#### FR-QE-03 任务归属

- 状态：已上线
- 需求：任务记录由谁执行（`claimedBy` ∈ `inline` / `host`）与何时认领。
- 行为与验收：NULL 归 inline（判决在 `executor-mode.ts` 单点）；
  归属可见（排障时能回答「这条任务谁在跑」）。
- 落点：`src/server/db/schema.ts`（`task.claimedBy` / `claimedAt`）、
  `src/lib/comfyui/executor-mode.ts`

#### FR-QE-04 陈旧任务回收（reaper）

- 状态：已上线
- 需求：卡死的任务被回收：`QUEUED` 超 30s 无 promptId → `FAILED`；
  `RUNNING` 拿 ComfyUI `/history` + `/queue` 对账定终态。
- 行为与验收：inline 侧（`src/instrumentation.ts`）与 host 侧
  （`scripts/executor-host.mjs`）各一处显式启动，加载零副作用；
  死信规则只收「没有任何宿主片会领」的行；回收幂等（跳过安全，下轮重跑）。
- 落点：`src/lib/comfyui/reaper.ts`、`src/lib/comfyui/lifecycle-*.ts`

---

## 8. 产出与成片（FR-OP）

#### FR-OP-01 产出网格

- 状态：已上线
- 需求：项目产出以网格汇总，大数量不卡。
- 行为与验收：列表虚拟化（`@tanstack/react-virtual`）；产物行来自
  `taskImage`（含封面 / 排序）；空项目有空状态。
- 落点：`src/components/studio/canvas/ProjectOutputs.tsx`

#### FR-OP-02 视频队列弹窗（只读）

- 状态：已上线（批量提交已退役）
- 需求：视频类任务的队列可集中查看；4s 轮询刷新。
- 入口：队列屏顶部操作条「视频队列」按钮（ISSUE #6165）。
- 行为与验收：**只读**——批量提交草稿页签已整格撤掉（#2169），
  本弹窗不再承担提交；点任务进详情（入口以历史视图为准，
  见 #2422）。
  顶栏「刷新」为 24×24 命中区图标按钮（WCAG 2.5.8，#5976）；
  加载失败以 `ui/alert` 错误块呈现：发生了什么 + 可能原因 +
  根因详情 + 「重试」直连重新拉取，成功后清掉旧错误；
  空态走 `ui/empty-state`，说明本队列只显示已提交的 VIDEO 任务、
  新视频在创作台「视频」模式生成（#5976）。
- 落点：`src/components/studio/VideoQueueModal.tsx`、
  `src/lib/media/video-queue-client.ts`

#### FR-OP-03 成片项目

- 状态：已上线
- 需求：成片是独立项目实体：自由建片 / 从统一项目建片；逐镜管理；
  可起跑 / 取消。
- 行为与验收：`filmProject` ↔ `filmShot` 一对多；逐镜关联
  `production.shots[].id` 与 taskId；从项目建片不复制素材、
  只建关联。项目级成片规格存 `ProjectMeta.output` / `production.output`
  （缺省 16:9 / 1080p / 24 fps），项目画布设置可改，建片与自主 run 缺省取它。未接编辑历史前不露出播放 / 撤销 / 重做空操作；时间线明确
  标注只读示意；镜头属性按来源只读展示；底部状态栏只报可核实的
  ComfyUI 连接、视频工作流与 ffmpeg 条件（#5957）。空项目不拿样例冒充产出：
  项目来源且镜头数为 0 时左栏给空态（含去工坊「镜头生图」的出口）；剧本来源的
  样例逐行标「示例」、不出现真实状态徽标（#6100）。
- 落点：`src/server/api/routers/film.ts`、
  `src/components/studio/film/FilmStudio.tsx`

#### FR-OP-04 成片合成（服务端 ffmpeg + BGM）

- 状态：已上线
- 需求：成片可合成出 mp4；可配 BGM。
- 行为与验收：合成走服务端 ffmpeg（`compose-film.ts`）；缺 ffmpeg 时
  **如实提示**「本次仅产出合成清单」，不静默降级；工坊 MCP 的
  `workshop_compose_final(render:true)` 也走同一条 `composeFilm` 管线（`workshop-compose.ts`），
  支持分辨率/帧率并复用已有镜头片段；
  BGM 入口 `/api/film/bgm` 同时提供上传（POST）与曲库列表（GET：内置 `preset:dusk` / `preset:night`
  程序化预设 + 上传曲目，带名字 / 时长 / 标签 / 循环点）；成片持久化 `bgmName` / `bgmVolume` /
  `bgmFadeIn` / `bgmFadeOut` / `bgmLoop`，混音时循环输入（`-stream_loop -1`）、音量、淡入淡出进入滤镜图；
  自主 run 建片未显式指定 BGM 时默认使用程序化配乐 `preset:dusk`；成片视图右栏可选曲、调音量 / 淡入淡出、设循环。
- 字幕轨与样式：字幕文本只来自镜头台词（`dialogue`），没有台词时不出字幕且交付自检只记一条告警，
  绝不回退场景标题或生图提示词；独立字幕轨按「一句台词一条」生成，时间轴优先按 TTS / 配音词轴对齐，
  缺词轴时按句长在镜头时长内分配（源码 `src/lib/film/subtitles.ts`）。成片级统一烧录并写出整片 SRT
  （`film.subtitleSrt` 读 `generated/films/<id>.srt`）；样式预设位于 `src/lib/film/subtitles.ts`
  （白字描边底部安全区 / 黄字黑边 / 竖排），经 `force_style` 下发。字幕烧录失败不再回退无字幕：
  影片记录「字幕未烧录」并把交付自检判失败。成片视图右栏提供「字幕」页签，可改文本 / 起止时间 /
  样式并保存，保存后「重新烧录字幕」只重跑字幕烧录段（读 `<id>.base.mp4` 底片，不重新编码镜头）。
- 成片规格与母版档：缺省交付 16:9 1080p / 24 fps（逐镜视频模型仍按 16 fps / 49 帧生成，成片用 `fps` 滤镜做帧保持；只有显式 `interpolate` 才走 `minterpolate` 插帧）。项目级规格 `{ ratio, clarity, fps }` 存 `ProjectMeta.output` / `production.output`，CLI / MCP 的 `size` / `fps` 可覆盖；9:16 竖屏项目逐镜按竖屏出图与生成，成片不加黑边。重编码显式写 x264 预设：母版档 `-crf 17 -preset slow`、审片档 `-crf 20 -preset medium`（`src/lib/film/film-output.ts`）；镜头画幅与成片比例不一致时合成前写 warn 日志并按黑边兜底，不静默放行。
- 跨镜一致性：成片首帧合成按 `buildShotReferenceInput` 复用角色参考图职责（表演代表帧 / 三视图 / 定妆照回落）与注解，角色定妆照随 `referenceImages` 下发；同角色同场景稳定首帧种子由 `stableShotSeed` 派生（逐镜 `params.seed` 可覆盖），自主 run 逐镜生图与成片首帧同源。视频工作流同时接收角色参考图、接力尾帧与表演参考视频；`reviewShotVideo` 抽首帧 / 25% / 中帧 / 75% / 末帧五帧对照定妆照做多模态评审，先写 ffprobe 实测时长、首帧与定稿图 dHash 汉明距离、帧间差分闪烁分，再把角色漂移写 `videoQC.characterDrift` / `identityScore` / `distortionScore` / `motionAlignment` 与 `reviewPass` 并进入 `IDENTITY_DRIFT` / `REVIEW_FAILED` 返修队列，同时保留 `videoReview` 判定。
- 超时语义：`retry-policy.ts` 只定义「无活动窗口」（缺省 10min，按工作流 `params.timeoutMs` 覆盖）与「绝对上限」（缺省 25min）两个数。WS 执行器按无活动窗口续期，CLI 看门狗读绝对上限；首帧等候每次读到进度变化就续期，连续无活动窗口或达到绝对上限才判超时并补偿撤单。执行器超时落任务终态 `TIMEOUT`，成片监看把镜头标 `TIMEOUT`、原因写超时，run 的逐镜重试摘要与失败文案也如实写「超时」；未知任务状态记一条 warn 后按排队处理，不静默吞掉。
- 选段与时间轴：成片归一化、对白混音、字幕游标、质检期望时长与交付清单时长统一按同一「有效镜头时长」
  （有选段取 `end - start`，否则取整镜时长；源码 `src/lib/film/shot-timing.ts`），选段裁剪后不再逐镜漂移；
  选段镜头的对白音轨按原片 `[start, end]` 区间裁剪并偏移到选段起点，词级字幕同步平移并裁到选段窗口内。
  工坊镜头检查器「生成选段」分区支持片段预览、拖动定位滑杆与「入点取当前 / 出点取当前」回填秒数；
  第一段仍为成片采用段，起止与用途也仍可手填。
- 连续性与五锚：建片时逐镜 `params.characterIds` 写入出场角色 id（与合成前连续性核对共用
  `src/lib/film/shot-params.ts` 的键名常量），核对可取得真实角色数据，相邻两镜出场角色完全不同
  或五锚冲突时给出只读提示。自主 run 拆分镜每镜写入 `anchors` / `dialogue` / `continuityFromShotId`：
  同场景相邻镜五锚逐字继承上一镜、场景切换采用模型新值，缺键由场景标题 / 光线 / 角色服装补齐；
  尾帧接力只在同一场景内 + 同角色 + 前一镜到本镜为硬切时自动把 `continuityFromShotId` 指向上镜
  （首镜留空；run 的 `relay: "off"` 可关闭）；建片只透传 id，生成时 `generateVideoShot` 现场读同片
  前序镜的 `videoPath` 抽尾帧，来源未完成时等待、不回落定稿图，抽帧失败 / 未产出才回落并把
  `continuityNotice` 记在镜头 params 与影片日志（源码 `src/lib/workshop/storyboard-continuity.ts`、
  `src/server/film/tail-frame.ts`、`shot-launch.ts`）。
- 落点：`src/server/film/compose-film.ts`、
  `src/server/film/orchestrator.ts`、`src/app/api/film/bgm/route.ts`

#### FR-OP-05 产物寻址与打开

- 状态：已上线
- 需求：产物落盘规则可预期、可按语义维度整体迁移；打开产物目录有闸门。
- 行为与验收：路径规则唯一出处 `output-paths.ts` / `output-layout.ts`：
  - 任务产物一律 `generated/<mediaType>/<模型名>/<modeCode>/<taskId>/`，
    三级分类由 `artifact-taxonomy.ts` 从库里已有事实派生（媒体类型取产物首项，
    模型名取工作流模型标签、缺则回落工作流名，模式码取工作流默认模式 / 任务类型），
    每段安全化；`TaskImage.localPath` 写对应的 `/api/generated/...` 完整层级地址。
    项目归属只留在 `task.projectId`，不再单独占一层目录。
  - 另有 `generated/materials/`、`assets/`、`character-library/`、
    `films/<id>.mp4`、`films/bgm/` 五个固定子层，形状不变。
  - 删除 / 打开产物目录从库里的 `localPath` 反推，不与写侧各拼一遍；
    打开目录优先 `setting.revealPath`（闸门：存在 + 在检出目录内），
    `comfyapp://` 深链是老路（见 FR-MC-02）；读产物经 `/api/generated/...`。
  - 历史平铺目录的一次性迁移已完成，对应迁移脚本已退役；新库一律直接按三级分类写入。
  - **交付物识别**（`executor-outputs.ts`）：只认**编辑 IO / App Mode 勾选为
    output 的节点**（`workflowTemplate.workflowIO`，子图条目按 `hostNodeId`
    拼成 `host:inner`）；没勾选的节点整格不算产物——images / 视频 / 音频 /
    text / 兜底文件一律不下载落库。IO 配置缺失 / 无勾选时维持旧行为收全部
    输出，避免在没有事实的时候丢产物。日志分别报「有输出的节点 N 个」与
    「可下载产物 M 份」，不用节点数冒充产物数。
- 落点：`src/lib/media/output-paths.ts`、`output-layout.ts`、
  `src/lib/history-detail-actions.ts`

---

## 9. 模型库（FR-MD）

#### FR-MD-01 模型扫描与列表

- 状态：已上线
- 需求：扫描 ComfyUI 模型目录，列出模型（按目录分组）。
- 行为与验收：扫描可重扫（`model.sync`）；条目唯一键是
  `fileName + folder`；扫描根来自设置里的 ComfyUI 路径。
- 落点：`src/server/api/routers/model.ts`、`src/lib/models.ts`

#### FR-MD-02 按目录浏览

- 状态：已上线
- 需求：模型库页面按 ComfyUI 的模型目录浏览 —— 左侧一列目录，选中后右侧显示该目录的模型。
- 行为与验收：所有 ComfyUI 模型目录默认启用（与 ComfyUI 默认状态一致），不再有
  每目录启用 / 停用的配置，也不再提供「模型目录配置」入口；扫描以
  `GET /api/models` 返回的目录清单为准；目录名即模型类型；搜索只在当前目录内生效。
  收录判据（#3368）：非模型用途的目录（custom_nodes，节点代码有专门的管理面板）
  整目录排除；目录内文件按模型扩展名过滤（ComfyUI 对目录列的是全部文件，插件
  仓库的源码 / 文档不算模型）；过滤后没剩文件的目录不出现在目录列。
  空库时按设置里是否填了 ComfyUI 路径分别提示「ComfyUI 还没有配置」或「模型库里还没有模型」，
  两种空态各带一个可点出口：未配置给「去设置」，已配置给「重新扫描」（先跑一轮全目录
  sync 再回读，`retry` 只回读数据库不算扫描）；搜索无结果给「清空搜索」（#5928）。
- 落点：`src/server/api/routers/model.ts`（`configList`）、`src/lib/models.ts`、
  `src/components/studio/models/ModelLibrary.tsx`、`src/components/studio/hooks/use-model-library.ts`

#### FR-MD-03 模型收藏

- 状态：已上线
- 需求：模型可收藏，便于快速找回。
- 行为与验收：收藏落 `favorite` 表（用户级）；收藏不改变启用态。
- 落点：`src/server/db/schema.ts`（`favorite`）

#### FR-MD-04 模型详情、路径动作与引用

- 状态：已上线（#5817）
- 需求：模型行可选中并打开右侧详情：完整路径、体积、类型、可用性与最近扫描时间；
  行内 / 右键菜单可复制文件名、复制完整路径、打开所在目录、在文件管理器里定位；
  显示被哪些在线工作流引用，删除前列出引用并禁用入口；可按名称 / 大小 / 可用性排序，
  排序不改变当前目录与搜索条件。
- 行为与验收：路径与体积由服务端按 ComfyUI 的模型根（含桌面实例的共享目录）定位后随
  列表下发，文件不在盘上时显示「未找到」而不是让列表失败；最近扫描取同步写入的
  `model.scannedAt`；引用按工作流 `rawJson` 里的文件名匹配；删除先查引用，有引用一律
  拒绝（前后端同一条判据），无引用时删除磁盘文件再删库行，文件已不存在时只删库行。
  「打开目录 / 定位文件」的白名单是解析出的模型根（不走设置页的检出目录白名单），
  越界路径默认拒绝。排序（名称升序 / 体积降序 / 可用在前）只作用于筛选后的列表。
- 落点：`src/components/studio/models/ModelLibrary.tsx`、`src/components/studio/hooks/use-model-library.ts`、
  `src/lib/comfyui/model-files.server.ts`、`src/server/api/routers/model.ts`

> 2026-10-26 #2424：`/models` 路由的**浏览版**实现（`src/components/model/**`）
> 已退役，路由页改挂工作区管理版 —— 模型库只有 `src/components/studio/` 一份
> 实现，FR-MD 各条的 UI 落点以它为准。

---

## 10. 控制台（FR-CS）

#### FR-CS-01 预设与动作八组

- 状态：已上线
- 需求：控制台提供预设：AI 成片（动作型）/ 质量门禁 / 数据库 / 启动与端口 / 版本库（只读）/
  诊断 / 规范与文档 / 端到端与产物等八组。
- 行为与验收：预设清单唯一出处 `console-catalog.ts`；版本库组全部只读
  （不提供写操作的预设）；动作型预设（`kind: "action"`）没有 `command`、不经过
  `parseConsoleLine`，点击直接触发应用动作（如 `run.start`）。
- 落点：`src/lib/console/console-catalog.ts`、
  `src/components/console/ConsoleView.tsx`

#### FR-CS-06 应用内发起自主成片

- 状态：已上线
- 需求：不写代码的用户在控制台顶部最小表单里选项目、写一句话创意、选择是否自动评审后
  一键发起自主成片，并跳到项目主页操纵台看进度；`run` 在服务端推进，不受单条命令
  10 分钟上限与切走视图回收影响。
- 行为与验收：发起走 tRPC `run.start`（不是控制台命令），成功跳到所选项目主页；
  左侧「AI 成片」动作型预设与表单走同一条发起路径，不进入命令解析。
- 落点：`src/components/console/ConsoleAgentFilmForm.tsx`、
  `src/components/console/hooks/use-console-agent-film.ts`、
  `docs/guide-non-developer.md`

#### FR-CS-02 执行与 SSE 输出

- 状态：已上线
- 需求：命令执行后实时看输出：`start` → `out` → `exit` 三段事件流。
- 行为与验收：`POST /api/console/run` 回 SSE；退出码原样回传
  （不把非零念成「没跑」）；忙时（已有命令在跑）拒绝并说明。
  历史命令 chips 命中区 ≥24px（`size="xs"`）；输出空态写全「还没有输出」标题、
  「标准输出和错误会实时显示」说明与「怎么开始」下一步；行内图标统一 16px、
  空态主图 20px（#5944）。
- 落点：`src/app/api/console/run/route.ts`

#### FR-CS-03 四道安全闸与执行边界

- 状态：已上线
- 需求：执行前四道闸：监听地址（本服务是否只绑回环）/ 请求头回环 / 会话 /
  入参形态（不经过平台 shell）；
  执行有边界：命令长度上限、时长上限（10 分钟）、忙时拒绝、
  断开即回收整棵进程树。
- 行为与验收：四道闸缺一不可；**非回环监听下整条控制台路由关闭**（403 并说明
  当前监听地址与恢复办法）—— `Host` / `Origin` 是客户端自报的，局域网内任何
  客户端都能伪造成回环，请求头判据只挡浏览器那一族；**刻意不做**危险命令黑名单
  （黑名单是会静默失效的清单）；进程回收走
  `killProcessTree()`（整树，不单杀 leader）。
- 落点：`src/app/api/console/run/route.ts`、`src/lib/console/console-guard.ts`、
  `docs/guide-console.md`

#### FR-CS-04 输入框边界（不是 shell）

- 状态：已上线
- 需求：输入框只接受「一条预设或其参数形态」，不是任意 shell。
- 行为与验收：入参经 `parseConsoleLine` 形态校验；不接受管道 /
  重定向 / 多命令串；边界写在输入框附近（用户看得见）。
- 落点：`src/app/api/console/run/route.ts`（`parseConsoleLine`）

#### FR-CS-05 输出工具条（复制 / 下载 / 搜索 / 只看错误 / 换行）

- 状态：已上线（#5819）
- 需求：输出区当「可检索、可带走的文本资产」用：复制全部、下载 `.log`、
  关键词搜索并上一处 / 下一处跳转、只看错误、自动换行开关。
- 行为与验收：搜索命中高亮并定位；搜索与「只看错误」只改展示，复制 / 下载
  仍拿完整原文；清屏前可先下载；长输出搜索不阻塞输入（防抖 / 延迟值）。
- 落点：`src/components/console/ConsoleOutput.tsx`

---

## 11. ComfyUI 后端管理（FR-CU）

#### FR-CU-01 后端控制视图

- 状态：已上线
- 需求：ComfyUI 有**自己的屏**：运行状态、启动 / 关闭 / 打开查看、
  卸载模型 / 卸载模型和执行缓存、每次启动的日志。与「设置 → 创作后端」
  （改配置）分开。
- 行为与验收：归全局视图（与「当前是哪个画布项目」无关）；
  切走再切回保留滚动与全屏日志态；探不到时说出候选与原因。
  状态区与日志区上下排布（间距 24px），日志滚动区铺满下方可用高度、
  不浪费空白；状态圆点运行中带呼吸、文案加粗、地址等宽降亮；按钮层级为
  「打开查看 / 在浏览器打开」主题紫实心主按钮、「启动」幽灵档、
  「关闭」危险档（浅红底），避免误触；「卸载模型 / 卸载模型和执行缓存」
  走 outline 档，只在明确运行中可点，卸载进行中两颗互斥禁用，结果经提示条
  反馈（对应 ComfyUI `POST /free` 的 `unload_models` / `free_memory` 两档）。
  **关闭与卸载都先二次确认（#5818）**：关闭说明会中断当前生成、已生成文件不受
  影响；卸载说明后续任务需重新加载 / 重新编译；动作进行中确认按钮保持 pending，
  不重复发请求。运行 / 排队中有任务时在「关闭」旁显示「当前有 N 条在跑 · M 条
  排队」，确认文案同步带上数量。
  **强制关闭（#6228）**：关闭旁另有独立「强制关闭 ComfyUI」，仍要显式二次
  确认。普通关闭定位不到 PID、或实例不是本应用 / 配置路径启动时，用户可显式
  请求 `force`；服务端仍要求 `probeComfyUi` 已确认 ComfyUI 正在响应，常规
  PID 定位失败后按实际监听端口反查 PID，再经 `killProcessTree` 终止整棵进程树
  （POSIX 用 `SIGKILL`，Windows 用 `taskkill /T /F`）。**不把“任意占端口
  进程”当作 ComfyUI**；目标未确认、PID 仍未定位、进程表查询失败、权限不足、
  反向代理或启动器拦截等情况如实返回原因。已生成文件不受影响；队列中的任务
  会被中断。
  启动日志逐行的 `[out]` / `[err]` 是标准输出 / 标准错误**流标记**、不代表是否
  出错（INFO 级日志也可能走 stderr），界面常驻一行释义；每行写入时间戳可
  一键隐藏 / 显示，隐藏只改展示、不改落盘原文与滚动跟随。
  运行中状态区另起一行显示当前实例的**启动命令行原文**（解释器 + main.py +
  参数），用于判断实例归属与排查端口占用；端口-only 且进程表定位不到时如实
  显示「未知」，不编造（#5647）。
  **ComfyUI 视图内的日志界面 ↔ 网页界面切换（#6294）**：在顶栏「ComfyUI」标题
  右侧放一枚切换按钮，在「ComfyUI 日志界面」（本页）与「ComfyUI 网页界面」（内嵌
  iframe 页签）之间一键来回，不必为看网页另外占一个临时页签。这一枚只在侧栏选中
  ComfyUI 这一视图时出现（不是所有界面都显示），ComfyUI 网页页签也不再进侧栏
  「临时页签」组。按钮文案说的是**按下去会去哪**（停在日志页上是「打开 ComfyUI
  网页」，停在网页上是「返回 ComfyUI 界面」）；页还没开过时这一按会当场把页签开
  出来（与「打开查看」同一份页签参数、同 id 不叠重复页签），后端未运行则该按钮
  禁用并说明「先启动 ComfyUI」。浏览器 / dev 形态没有内嵌页签可切，按钮不渲染。
- 落点：`src/components/studio/comfyui/ComfyuiControl.tsx`、
  `src/components/studio/panels/ComfyuiViewSwitch.tsx`（切换按钮，挂在 `TopBar` 标题右侧）、
  `src/lib/shell/comfyui-view-switch.ts`（去处 / 文案 / 动作三档判据）、
  `src/components/studio/logs/RuntimeLogBox.tsx`、
  `src/lib/comfyui/client.ts`（`freeComfyMemory`）

#### FR-CU-02 就绪探测与 ensure

- 状态：已上线
- 需求：用前确保后端就绪：探测 / 确保 / 停止 / 打开 / 状态查询。
- 行为与验收：`probeComfyUi()` / `ensureComfyUiReady()` 等是唯一入口；
  启动中不重复拉起（globalThis 单飞锁）；失败有退出报告
  （`lifecycle-exit.ts`），不静默。
- 落点：`src/lib/comfyui/lifecycle.ts`、`lifecycle-derive.ts`、
  `lifecycle-launch.ts`、`lifecycle-exit.ts`

#### FR-CU-03 队列与统计面

- 状态：已上线
- 需求：后端队列与统计可查（在跑 / 排队 / 系统状态），队列变化可订阅。
- 行为与验收：REST 面在 `/api/comfy/*`（ensure / liveness / queue /
  stats / state / queue events）；消费方不各自拼 ComfyUI 地址
  （端点收口见规范 12 §12.14）。
- 落点：`src/app/api/comfy/*/route.ts`

#### FR-CU-04 创作后端配置

- 状态：已上线
- 需求：设置里可配：安装路径 / 端口 / 启动参数 / comfy-cli Python 解释器 /
  CPU 档位 / 是否自动启动。
- 行为与验收：配置落设置分区「创作后端」；改端口不与 dev 端口族相撞
  （端口契约见规范 §1.1）；改路径后下次启动生效并有权威提示。
  安装路径填了无效内容（目录不存在 / 不是 ComfyUI 安装）时行上有红色提示，
  按目录是否存在分两种说法，且状态文案不再念「已配置」（#4138）。
- 落点：`src/server/api/routers/setting.ts`（`comfy*` procedures）、
  `src/app/(main)/settings/`

#### FR-CU-05 真出图前提（comfy-cli 解释器）

- 状态：已上线（带边界）
- 需求：桌包里要真出图，还需一个装好 comfy-cli 的 Python 解释器
  （百 MB 级环境，不随包）。
- 行为与验收：解释器路径填在「设置 → 创作后端」；留空时行上的错误
  与建议可读（指向指南第 4 点），不静默失败。
- 落点：`docs/guide-executor-host.md`、设置「创作后端」分区

#### FR-CU-06 ComfyUI 视图内日志界面 ↔ 网页界面切换

- 状态：已上线（落点修正：从窗口标题行移到顶栏标题右侧、收窄到只在 ComfyUI 视图）
- 需求（#6294）：在侧栏选中 ComfyUI 后，于顶栏「ComfyUI」标题右侧放一枚切换按钮，
  在「ComfyUI 日志界面」（主应用里的 FR-CU-01 那一屏）与「ComfyUI 网页界面」（内嵌
  iframe 页签）之间一键来回，不必为看网页另外占一个临时页签。
- 行为与验收：这一枚只在侧栏选中 ComfyUI 这一视图时出现（不是所有界面都显示），
  ComfyUI 网页页签也不再进侧栏「临时页签」组 —— 日志界面与网页界面都收在 ComfyUI
  视图内部来回切。按钮文案说的是**按下去会去哪** —— 停在日志页上是「打开 ComfyUI
  网页」，停在网页上是「返回 ComfyUI 界面」；按钮永远指向另一个去处，不存在按了
  原地不动的档。页签已开着时按下去只切页签、不重探内嵌策略、不重载 iframe；页还没
  开过时当场开页签（与「打开查看」同一份页签参数，同 id 只刷新、不叠重复页签）。
  后端未运行且页也没开过 ⇒ 按钮禁用并说明「先启动 ComfyUI」，不是按下去才报错；
  后端在不在跑不影响「返回 ComfyUI 界面」这一档。浏览器 / dev 形态没有内嵌页签可切，
  按钮不渲染。
- 落点：`src/components/studio/panels/ComfyuiViewSwitch.tsx`（按钮，由 `TopBar` 按
  `active === "comfyui"` 条件挂载）、
  `src/components/studio/hooks/use-comfyui-view-switch.ts`（取数与动作）、
  `src/lib/shell/comfyui-view-switch.ts`（去处 / 文案 / 动作三档判据）

---

## 12. LLM 与模式契约（FR-LM）

#### FR-LM-01 LLM 配置

- 状态：已上线
- 需求：LLM 可配 provider（`local` / `remote`）、baseUrl、模型、密钥；
  远端配置以「供应商」为单位（#3501）——每个供应商一套 Base URL / API Key，
  模型挂在供应商下，不再共用全局密钥；接口格式挂在**模型**上（#3517），
  同一供应商下文本 / 图片 / 视频模型可以各用一套协议。
- 行为与验收：provider 是收紧的 enum（不接受任意字符串）；Base URL 按 **#3656
  新口径**填写——不带版本段（如 `https://api.example.com`），版本段由应用统一
  拼（唯一出处 `joinApiUrl()`）：Base 已带版本段（历史行 / 本地 Ollama 默认地址
  `…:11434/v1`）时不重复补，动作路径自带版本段（Anthropic `/v1/messages`）时
  Base 的版本段让位；接口格式三选一（Chat Completions `/v1/chat/completions` /
  Anthropic Messages `/v1/messages` / Responses `/v1/responses`），在
  「添加 / 编辑模型」弹窗里选择并显示拼出的最终请求地址（Base URL 取所属供应商）；
  「测试连接」固定探 `{版本段}/models`（Base 不带版本段时探 `/v1/models`，
  #3656），Base URL 末段是资源段（`/images` 这类）时先归一再探；左侧供应商清单
  卡片只显示必要内容
  （#3618）：不显示 Base URL，第二行念「已启用 N/M」（没有模型念「暂无模型」）；
  供应商详情**没有保存按钮**——名称 / Base URL / API Key 失焦即落库
  （与库里无差异不写、字段不合法只报错不写）；
  供应商与模型的增删改走 `providersGet` / `providerSave` / `providerDelete` /
  `modelSave` / `modelDelete` / `modelToggle`；密钥脱敏——客户端只看到「有没有配」，
  不回明文，保存表单三态（留空不改 / 显式清除 / 写入新值），读侧解密后再交给
  运行时；连通性测试走 `/api/llm/test`（带 `providerId`，服务端取保存的地址与
  密钥发起）——供应商级测试按「该供应商下各模型用到的格式 → 供应商默认」逐个试
  （一条格式信息都没有时才试全三种），网络层失败立即终止、HTTP 非 2xx 才换下一种；
  模型行**没有单独的「测试连接」**（#3618：同一供应商下每个模型的探测都是同一条
  `GET {base}/models`、同一份供应商密钥，逐模型按钮没有增量信息）——连通性与
  模型目录同步由供应商级「测试连接」一并完成；模型行历史 `baseUrl` 覆盖不参与
  任何探测（#3517 的现场就是它把 `apihub` 换成了旧域名）；
  探测失败给可读归因（#3517）——上游返回 HTML 页面时明说「这不是接口响应」并
  指向 Base URL（不再把整页 `<!DOCTYPE …>` 截一段灌进提示），401/403 与 404
  各补一句归因，提示里点名实际探测的地址；
  #3612 起再加一层「已核实厂商的端点指路」：Base URL 落在已知厂商的官网 /
  控制台域（清单在 `provider-types.ts` 的 `knownApiEndpointHint`，只收当面
  验证过上游行为的条目）时，字段下面与失败归因之后各补一句「接口端点在
  <API 端点>，请把 Base URL 改成 <推荐 Base>（不带 /v1）」——只提示、不改写，
  清单外的域不开口；
  历史遗留 `remoteModel`（`providerId` 为空）在首次读供应商列表时迁入「默认供应商」，
  密钥与模型名不变。
  图像 / 视频模型的弹窗按**用途**分叉（#3618 补充；#3656 改判）：「API 格式」
  下拉换成按用途给词表的「接口端点」**下拉**（#3656：词表
  `REMOTE_MEDIA_ENDPOINT_OPTIONS`——图像 `/v1/images/generations`、视频
  `/v1/videos`，与文本协议三词表无关），选择落库在模型级适配器存档
  （`workshopAdapters` envelope 的 `endpointPath` 一格，#3622/#3659 的同一份
  存储，不另开列；按行用途白名单收窄），**没选 = 用途默认第一项**；下拉的
  触发框与选项只念词表路径段本身（`/v1` 起那段，#3671），按 Base URL 拼出的
  最终请求地址由字段下方「实际请求地址」提示承担（供应商还没 Base URL 时
  提示先去填），同一信息不念两遍；「智能配置」「上下文窗口」「最大输出 Token」「高级配置」
  全部不出现——图像 / 视频模型没有文本协议那些高级配置；工坊生图 / 生视频的
  远端定向同一口径（#3622 的模型级端点 + #3656 的版本段拼装）：显式配置的
  动作路径经 `joinApiUrl` 拼（Base 带版本段不重复补），缺省按类别惯例推导
  （图像 `/v1/images/generations`、视频 `/v1/videos`，版本段缺则补 /v1）；
  模型行摘要同批分叉：文本模型念「上下文 / 输出 / 接口格式」，图像 / 视频
  模型念自己的端点路径（`图像端点 /v1/images/generations` 这类）。
- 落点：`src/server/api/routers/llm.ts`、`src/lib/llm/provider-types.ts`、
  `src/lib/llm/provider-form.ts`、`src/lib/core/repository-user.ts`、
  `src/lib/llm/types.ts`、`src/app/api/llm/test/route.ts`

#### FR-LM-02 本地候选与远端独立模型

- 状态：已上线
- 需求：本地候选模型（纯名字串）与远端独立模型（挂在供应商下，可带模型级
  baseUrl / apiKey / 接口格式）分开放。
- 行为与验收：本地候选在 `llmConfig.extraModels`；远端独立模型在
  `remoteModel` 表（`providerId` 指回 `llmProvider`）；拆分逻辑单点
  （`splitExtraModels()`）。模型级 `apiFormat` 为空 = 跟随供应商默认
  （历史行），生效值由 `resolveApiFormat(model, provider)` 统一回落，
  运行时与设置页视图共用同一份；供应商上的 `apiFormat` 只作为历史行与
  新建模型的默认值，详情页不再编辑它。远端模型名全局唯一（运行时与工坊
  按名解析）；停用的模型保留配置但不进工坊下拉；整份清单保存只动历史遗留行
  （`providerId` 为空），不覆盖、不删除供应商名下的模型；模型配置含启用状态、
  接口格式、上下文窗口、最大输出 Token、输入类型、输出类型、能力、推理等级
  与参数映射（图像 / 视频行另有接口端点路径 `endpointPath`，#3656），
  「智能配置」按模型 id 预填窗口 / 输出上限 / 输入类型 / 输出类型。
  #3577 起新增两条：
  ① **模型目录导入**——供应商「测试连接」成功后，服务端把探测到的模型清单
  补进该供应商名下（`syncProviderCatalog`）：已有名字一行不动（不重置启停
  与已配字段），缺的名字插成**停用**行、用途按模型名推断（video/image
  关键词），反复探测幂等；验收 = 探测成功后模型列表出现全部服务端模型且
  默认停用，启用 / 配置在列表项上完成。
  ② **实际调用测试的密钥解析带供应商链兜底**——「测试生成」的连接解析顺序
  为 弹窗填的 → 条目已保存的 → 所属供应商的（独立于全局配置直查一轮，规避
  `getLLMConfig` 读库失败被吞后静默丢密钥）→ 全局配置；密钥全空且模型确属
  某供应商（又未配密钥）时报「供应商未配置 API 密钥」而不是把无鉴权请求发往
  上游。
- 落点：`src/server/db/schema.ts`（`llmProvider` / `remoteModel`）、
  `src/lib/llm/types.ts`、`src/lib/llm/provider-form.ts`、
  `src/lib/llm/provider-types.ts`、`src/lib/llm/usage-test.server.ts`
  （`resolveUpstream`）、`src/lib/core/repository-user.ts`（`syncProviderCatalog`）

#### FR-LM-03 按任务温度

- 状态：已上线
- 需求：不同任务类型可用不同温度（`txt2img` / `img2video` / `chat` /
  `code` / `creative`）。
- 行为与验收：映射表是 `TASK_TYPES` → `temperatureByTask`；
  未配置任务回落默认温度，不报错。
- 落点：`src/lib/llm/types.ts`

#### FR-LM-04 模式契约注册表

- 状态：已上线（模式级增 / 删 / 改名与两种保存形式已补齐）
- 需求：每种生成模式声明统一输入（契约），是工作流配落点的依据；模式本身可在界面上增删改中文展示名。
- 行为与验收：契约可读可写（`modeContractsGet` / `modeContractsSave`）；
  「模式契约」是全局瞬态视图（与当前项目无关）。编辑器里的修改**修改即自动
  保存**，只落本机覆盖（`data/workshop-mode-contracts.json`，不入库，正式包
  与开发检出都可用），且**只落与成品配置有差异的模式**。入库的
  `src/lib/workshop/mode-contract-defaults.json` 是**完整基线**（#3603：全部
  生成类模式的口清单 / 必备口都显式在文件里，读取侧不再有「代码推导」这一
  出处；推导只承担迁移生成源与手改缺模时的兜底），运行期**只读不写**
  （ISSUE #5001）—— 改它走改代码 / 提 PR。开发检出里为此给一个**交回代码库**
  出口（ISSUE #5879）：编辑器把「基线文件该有的全文」生成出来供复制 / 下载，
  由人贴回 `mode-contract-defaults.json` 随一次提交回库；正式包没有源码可写，
  该块整块不渲染。生效顺序是 本机覆盖 → 项目默认 JSON（完整）→
  推导兜底，**逐模式**合并（本机覆盖存的是差集，拿它整份替换注册表会让其余
  模式回落推导）。「已改」徽标判的是内容（与本模式成品配置深比较），不是
  「覆盖文件里有没有」；改过的模式可一键「还原默认」（从本机覆盖移除，
  生效值回落默认），还原 / 切模式 / 撤销 / 重做之后「最近变更」那笔读数
  随之归零 —— 它只描述它记录的那一版（ISSUE #5879）。
  界面层级（#5898）：左栏模式树收进轻量面板；右栏顶部是模式身份条（名称 /
  模式码 / 已改或默认 / 使用量 / 输入口数）；输入口行以序号 + 主次信息分层，
  表单预览宽屏两列、窄屏单列；正文与辅助说明走可读档，明暗两态都保持对比。
  评审收敛（#5943）：自动保存状态常驻编辑卡顶部（正在保存 / 已保存 / 有修改待保存 /
  失败 + 重试），不再沉在长编辑器底部；「还原默认」只保留历史区那一个带内联确认的
  出口（编辑区底部不再重复）；输入口的选择 / 调序 / 删除图标走 lucide 16px。
  编辑一致性收敛：参考图槽可连续追加并显示已有数量；自定义参数按类型展示可选配置并
  校验数值范围，取消 / 添加后重置类型；预览控件明确只读 / 禁用并标注示例值与输入口顺序；
  LoRA 强度说明统一为 0~2。保存失败只归到失败模式，其它模式仅给轻提示与左栏标记；
  批量应用 / 还原 / 导入与自动保存共用串行整表基线，外部注册表变更会使旧基线失效，
  批量还原包含当前模式时立即清掉未落盘草稿，批量操作给忙碌态与失败反馈；左栏提供
  「批量管理」复选框入口、选中集合随搜索 / 删除自动清理、零结果给空态与清空入口；
  切换模式重置局部选中 / 自定义表单 / 还原确认；新增成功后自动收起创建表单；非法 JSON
  不带条目序号，导入成功 / 失败给可见反馈；影响面以当前生效契约为对比基准、区分新增
  模式，使用量读取失败时显式报错并可重试。
- 模式级增删改（两种保存形式共用同一份模式清单）：
  - **新增模式**：左栏「新增模式」就地表单填模式码（字母开头，只含字母 / 数字 /
    `_` / `-`，大写归一且不可重复）、中文展示名与类别（图像 / 视频 / 音频）；
    按类别给一套基础输入口（图像含尺寸，视频含时长，音频不含尺寸），左栏按所选
    类别归入对应分组并立即选中。
  - **删除模式**：每行删除按钮带行内确认；至少保留一个模式；删掉项目基线里的
    模式时，本机覆盖以删除墓碑记录，生效清单与左栏导航立即移除该模式，
    「还原默认」可把它带回。
  - **改中文展示名**：编辑区顶部的模式名称输入框失焦或回车即改名；模式码保持
    不变（不影响已有工作流 / 模型适配 / 运行记录），左栏与标题同步生效。
  - **两种保存形式**：① 自动保存到应用本机覆盖（`data/workshop-mode-contracts.json`，
    正式包与开发检出都可用）；② 开发检出下「保存到项目仓库」把当前生效清单
    （含新增、改名与删除）写回 `src/lib/workshop/mode-contract-defaults.json`，
    写完即生效，提交仍走代码评审；正式包没有源码基线，该出口整体不渲染。
- 编辑区的分区：输入口 / 参数库 / 影响面 / 表单预览 / 历史 /
  保存到项目仓库 / JSON 各是一段，段与段之间靠一条分隔线与一档更大的留白分开，
  容器**只在最外层画一次边框** —— 此前每段各套一张同底同边的卡，段间距等于
  段内间距，读者分不出哪一块是哪一块（规范 03 §3.14.2 的近接判据）。
- **没有「输出类别」这一格**（#4072）：模式本身已按类别区分（工作流类型表里
  的类别，契约编辑器左栏就按它分组），再让用户为每个模式挑一次是重复选择，
  且会与模式本身矛盾（把文生图挑成「视频」）。产物类别由**模式码**唯一决定，
  不进可配置契约：契约类型、入参 schema 与基线文件里都没有这一格；存量文件
  / 存量客户端仍带着 `output` 时，读侧与 zod 各自把它剥掉，不打回、不落盘。
- 改基线即生效：项目默认由服务端**现读**磁盘上那份文件（开发检出），
  基线随代码更新后**不必重启进程**即读得到新口径；基线文件就是模式清单的权威出处
  （按界面所见写入，新增与改名照留、删除不复活）。写回基线走契约编辑器
  「保存到项目仓库」的**显式动作**（仅开发检出生效、内容相同跳过；正式包没有
  源码可写，该出口整体不渲染）—— 提交仍走代码评审那条路。正式包载荷里
  没有这份源码 ⇒ 回落编译进产物的那份基线。
- 输入口**至少保留一个**（#3637）：服务端入参对 `inputs` 有 `min(1)`、归一化
  侧也丢弃空条目 —— 空清单的契约存不下来。编辑器在源头拦住：删到最后一口时
  移除按钮禁用并提示「至少保留一个输入口」，空清单根本发不出去；保存失败
  （服务端打回 / 网络故障）必须有用户可见文案，不许只静默转圈。
- 口 id 的悬停类型说明（#3762 引入；#3778 改排版）：**类型一行、描述另起
  一行**，类型值用英文（`text` / `number` / `image` / `size` —— 与口 id
  同一语言，不再中译一层「文本 / 数字」）。
- 必填 / 可选用**徽标**标出，且徽标就是开关（#4072）：此前那一格是「勾选框
  - 一句固定的『必备』」—— 勾上写「必备」、没勾也写「必备」，读的人看不出
    「没勾 = 可选」。徽标形态与工作流库详情卡片列那一枚同源（共用
    `ContractRequiredBadge`，两处不各写一份胶囊类名）。
- **seed 口带「控件后行为」四态**（#6514）：像 ComfyUI 那样，种子口不再只是一个数字，
  可配 固定值 / 递增值 / 递减值 / 随机值（映射 ComfyUI 的 `control_after_generate`；前端
  `random` 下发时折算成 ComfyUI 词表的 `randomize`，其余三个逐字一致）。四态是**模式级
  默认**：存在契约（`ModeContract.seedMode`）里、随成品配置基线入库（默认 `random`）、
  `modeContractsSave` 的 zod 入参一并校验、归一化只在契约真有 seed 口且值合法时保留、进
  「已改」判据。编辑器在 seed 那一行挂画布同款 `SeedModeButton`（复用现成控件，不另造）。
  生成下发：工坊 / 测试模型这条本地通道（`buildLibraryWorkflowInput`）在 seed 口连线到
  节点时补一条 `control_after_generate`——工作流 IO 里作者给这一条 seed 口自己配的
  `seedMode` 或工作流原件自带的 `defaultSeedMode` 压过契约默认；没连线 / 取不到契约 /
  非法值则不发（交回工作流图内自带值，不阻断生成）。测试模型页的工作流默认值播种也
  会把 seed 的默认后行为带入 `seed-mode` 表单值，显示与下发同源。四态词表（类型 /
  合法值 / 校验 / 折算）收成唯一出处
  `src/lib/workflow/seed-mode.ts`，画布 `seedModeOverrides` 与契约层同用它。消费层（测试
  模型界面逐次选择）见 #6458。
- 落点：`src/components/workshop/mode-contract/ModeContractView.tsx`、
  `src/lib/workshop/mode-contract-defaults.json`（完整基线）、
  `src/lib/workshop/mode-contract-registry.ts`（三层合并与差集）、
  `src/server/api/routers/llm.ts`

#### FR-LM-05 模型适配器

- 状态：已上线（#5941 收敛还原确认 / 图标档 / 空态出口）
- 需求：每个远端模型 × 每个模式可配字段映射（统一输入 → 接口字段名）。
- 行为与验收（#3622 改版后；#3631 收口）：适配器存档是**模型级 envelope** —— 一格
  模型级端点路径（该模型所有模式共用；留空时请求侧按图片 / 视频惯例按
  Base URL 形态推导，旧版裸数组存档兼容读取）+ 每模式一份字段映射
  （`workshopAdaptersGet` / `Save`）。端点路径**不在「模型适配」页显示或编辑**
  （#3631）：它由「设置 → 远程模型」的接口端点下拉配置（#3656，同一份存储），
  本页保存入参省略这格，服务端按「省略 = 保住既有」处理（不会被适配页冲掉）。
  模型清单是左侧分组树（图像 / 视频分组、
  已配置的标「已配」）；同一时刻只显示一个模式的编辑卡（模式 chip 即切换
  页签）；删除模式要过二次确认；输入映射含「分辨率」统一输入（1k/2k/4k
  档位随请求下发，#3622）；保存成功后失效存档与概览查询（页签往返不丢
  刚配的模式）。「还原默认」只在有未保存改动时可用，并走二次确认（#5761/#5941）；
  增删操作的图标走 lucide `X` / `Plus`，不再用随字号缩放的 `✕` / `＋` 文本字形；
  左栏没有远端模型时用中性表面并给「去设置 → 远程模型」入口（#5941）。「模型适配」是全局瞬态视图。适配器另有**官方基线**（#3951）：
  入库在 `src/lib/workshop/model-adapter-defaults.json`、跟代码走；生效档 =
  官方基线与 DB 存档**逐模式合并**（DB 同名模式压过、端点路径 DB 非空优先）
  ——编辑器播种、概览与工坊生成链路读的都是生效档。
- 两种保存档（#5401，与工作流库「官方 / 云端」来源口径对齐）：
  **保存适配器** = 用户编辑存档，落本机数据库（云端档，随库迁移）；
  **保存为官方预制** = 开发期把当前草稿写进入库基线 `model-adapter-defaults.json`
  （官方档，跟代码走、提交/发版才随包到别人机器）。官方预制**仅开发检出可写**
  ——正式包不渲染这颗按钮，服务端写入入口在同情形下大声失败；写完界面提示
  「记得随代码提交」。模型清单按来源标「官方 / 云端」（两档可同时有），
  概览下发每模型的来源与 `officialEditable`。此前 #5001 撤掉的是「编辑即静默
  写基线」那条隐式路径，本档是显式的开发期动作，不是回退。
- 添加模式按模型类别收窄（#5897）：左栏「＋ 添加模式」只列与当前模型类别一致的
  生成模式 —— 图像模型只能加图片类模式、视频模型只能加视频类模式，不再出现
  视频模型误选「文生图」这类跨类别错配。
- 存放位置提示（#3625）：本页配置的适配器落在 `remoteModel` 表的
  `workshopAdapters` 列，页头挂「存放位置」徽标（数据库），悬浮说明给出落点与
  迁移办法（FR-ST-05）。
- 落点：`src/components/workshop/ModelAdaptersView.tsx`、
  `src/components/workshop/hooks/use-model-adapters.ts`、
  `src/lib/workshop/remote-model-adapter.ts`（envelope 与统一输入词表）、
  `src/server/api/routers/llm.ts`

#### FR-LM-06 远端生图 / 生视频接入

- 状态：已上线
- 需求：远端模型除 chat 外，还承担画图 / 视频生成。
- 行为与验收：统一走 FR-WP-04 的 relay（不另开通道）。生图：按请求里的
  `model` 在 `remoteModel` 表按名直连，适配器把统一输入翻译成接口字段、
  产物按 `outputField` 提取（`resolveTarget` + `bodyFromAdapter`）；端点按
  模型级配置（FR-LM-05，#3622），未配置时按 Base URL 形态推导
  images/generations 惯例。
  视频（#3590 补齐）：`submitVideoViaApi` 同样按 `model` 定向
  （`resolveVideoTarget`，无适配器回落 OpenAI 兼容惯例 `/videos`），
  轮询按该条目 + 模型级提交端点的目录段构造候选（Agnes 系
  `/agnesapi?video_id=…` 与 REST `/videos/{id}`，`buildVideoPollUrls`），
  鉴权用条目自己的密钥；未带 `model` 的工坊镜头链路保持全局通道设置与
  既有失败语义。
- 落点：`src/lib/workshop/api-channel.server.ts`、
  `src/lib/workshop/api-channel-core.ts`、`src/lib/llm/types.ts`

#### FR-LM-07 测试模型能力

- 状态：已上线
- 需求（ISSUE #3590）：主界面左侧有入口，能简单测试已配置的模型 ——
  所有配好工坊适配的远端模型都能用，输入与输出都是工坊同款。
- 行为与验收：工作区侧栏全局项「测试模型」（瞬态页签，`navId=model-test`）。
  用途分图片 / 视频 / 对话（#4080；音频等通道接入后再加页签）。
  左栏的用途 / 模式 / 模型合并成**一棵就地展开的树**（#4916 / #4952）：默认按用途，
  可切按来源 / 按模型且偏好本地持久化；同一模型同一模式下按来源再分目录，磁盘 / 官方
  / 云端工作流互不覆盖；候选只显示**模型名**，不显示工作流名，未绑定模型标签的工作流
  不进入测试候选。
  左栏顶部有**「来源 / 用途」多选筛选**（#6534，`ui/multi-select-menu`）：每项一个 checkbox
  - 全量计数徽标，默认全勾 = 显示全部，取消某项即从树里隐藏该档（两维取交集，`applyModelTreeFacets`），
    只显示勾选集合；偏好本地持久化（`comfyapp:model-test:tree-facets`），坏数据回落全勾。
    筛选把候选全藏起来时给「放宽来源 / 用途」的空态提示，而不是「还没有可测的模型」。
    两枚下拉排在**同一行**（#6566，`ModelTestFacets.tsx` 的 `ModelTreeFacetBar`：不折行、各 `flex-1` 平分宽度）。
    按用途布局的层级（#5896）：**对话用途**没有模式层，二级目录直接用供应商
    （`providersGet` 的供应商名，无归属时回落「本地 / 远端」），三级直接是模型，不再有
    「远端 / 本地」中间层；**图片 / 视频用途**维持用途 → 模式 → 模型名，单一来源时
    来源收成一片可点叶（四级直接显示「官方」，点它即选中该工作流），不再多出第五级；
    多来源（同模型同模式有磁盘 / 官方 / 云端多副本）仍按来源分层消歧。按来源 / 按模型
    布局保留来源层。
    候选按**供应商总开关**过滤（#5891）：设置页每个供应商有独立启停开关，关掉后
    该供应商下所有模型不进测试候选与工坊下拉；与模型级 enabled 是两道独立的闸，
    两道都开才进候选。历史遗留（无供应商归属）的模型不受影响。
    未完成工坊封装的工作流同样**不进候选树**（#5713）：选择阶段就拦下，而不是
    填完参数、点生成才报错；左栏另给「N 个工作流未完成工坊封装」提示与逐条
    「去封装」直达入口，点击切到工作流库并选中该条（默认停在「编辑对外参数」）。
    库内补完映射后切回本页时自动重取工作流清单，候选无需刷新页面即可恢复。
    点叶子一次回填用途 / 模式 / 模型三态，树的分组节点保留「N 模型」与「N 生成中」
    读数。搜索 / 收藏 / 最近使用（#5717）：树上方即时搜索模型名 / 来源（中英文）/
    用途，命中路径自动展开（搜索始终落在完整树上，与当前页签无关）；当前选中模型
    可一键收藏；最近使用按真实选择更新，收藏与最近使用**各有独立页签**
    （#6361：「模型 / 最近使用 / 收藏」，见左栏顶部三枚 chip，页签带模型数），
    两块条目**互斥**且不再出现在完整树里 —— 同一模型在页面上只有一个入口；
    最近使用页签内可一键清除，空页签给各自的引导文案；三块偏好（页签 / 布局 /
    最近使用与收藏清单）均本地持久化，不改候选协议。
    读数。计数按语义分开（#5712）：用途 / 模式 / 模型组数**不同模型名**——同一
    模型的磁盘 / 官方 / 云端来源副本只算一个模型；来源组数来源变体（磁盘 / 官方 /
    云端 = 去重后的工作流数，远端 / 本地 = 去重后的模型数），行上带「模型 / 工作流」
    单位；「N 生成中」仍按实际运行取值去重，不随来源副本虚增。
    单选组键盘契约（#5714）：整棵树只有一个 Tab 停点（当前选中叶子；没有
    可见选中时第一片可见叶子兜底），方向键（Up / Down / Left / Right）在可见叶子
    之间移动并**同时选中**（选择跟随焦点），Home / End 到首尾；分组展开 / 折叠
    按钮不在单选组集合里，仍按 Tab 顺序可达，方向键不抢它们的焦点。
    模型候选分**本地 / 远端**两类显示（#4080）：本地 = 设置「本地模型」（Ollama）
    的候选（extraModels 里的字符串条目，只能做对话测试）；远端 = 「远程模型」条目
    按用途过滤（图片 / 视频仍只列远端）。对话测试走 LLM 补全（本地模型用设置里
    配置的本地服务，远端模型按名解析连接参数），产物为模型回复文本与耗时。
    候选 = configGet 下发的
    启用条目按用途过滤（baseUrl 为空的不进，那种条目按名解析会回落全局通道，
    测试对象就不再是这个模型），**再按所选模式收窄**（#3778：只列配了该模式
    适配器的模型 —— 不支持这个模式的不出现在下拉里，与模式页签徽标的
    「N 模型」同一份读数；该模式一个模型都没有时给可读空态并指向
    「模型适配」）。候选取数失败不再冒充空态（#5709）：configGet / 本地工作流
    清单 / 模式契约三份来源各自记失败读数 —— 一条候选都没有且取数失败时，
    左栏显示「候选模型没有加载出来」+ 失败原因 + 重试，不再显示「还没有可测的
    模型」；已有候选可用时顶部给「部分数据没加载出来」提示并保留候选（远端候选
    不被工作流失败清空）。重试只重取三份查询，用途 / 模式 / 选中模型与表单原样
    保留；错误文案经 `errorMessage` 翻成人话，不直接端网络原文。选中模型 → 选模式 → 输入行**来自该模式的模式契约**
    （#3778 改口径：契约是「统一对外参数」的权威来源，行序 = 契约口序，
    每行带**必填 / 可选**标识（随契约 `required` 的生效集）；必备且通道承接
    得住的行空着会在本地拦下并逐行点名，不再等上游打回；适配器只负责把它们
    翻译成接口字段 —— 通道承接得住但适配器没映射的行在统一输入顶部用一条汇总
    提示列出输入名，明示「本次生成不会带上」并指向「模型适配」补映射，不静默丢；
    通道未承接的类型显式标
    「未承接」并禁用，不静默丢弃）→ 生成走 `/api/workshop-api/generate`
    （与 ShotStudio / VideoStudio 同一条链），生图 / 视频通道**承接 seed**
    （#3778 / #3783：统一输入新增种子口端到端下发，无适配器时按通行字段名
    `seed` 直带），视频任务制自动轮询（3s 一轮 / 10 分钟上限），产物用
    `MediaThumbnail` 就地展示并给原链。尺寸选择器与工作流库**同一个** `ShotSizePicker`
    （#3778：比例 / 像素（分辨率 · 百万像素）/ 倍数一段不缺；倍数段只在选中
    百万像素档时出现 —— 分辨率档宽高由场景尺寸表给定，倍数没有意义）。
    时长 / 首帧图片 / 尾帧图片是**视频模式专用**，只在 `*2V` 模式派生与下发，图像模式
    一律不用（#4856）：参考图已全部经 `reference-image(-n)` 口落下的图生图工作流不再
    被误报「首帧未生效」；给了图却没有任何 `reference-image` / 首帧口接住时如实报
    「参考图」，不静默丢图，也不拿视频语义的「首帧」充当丢失项。
    生成过程可见（#3791；#3799 改即时）。**未点生成也有预览**（#3949 需求 8；
    #3995 修正）：「请求详情」面板在生成前就显示两行 ——「本地提交」（前端发给
    中继的统一输入请求体）与「实际请求」（服务端 dry-run 按**同一套**解析与
    适配器翻译现算出的上游请求，端点 + 请求体）；预览请求必带 `kind`（缺它会被
    路由的 kind 校验 400 拒掉、预览整块不出现 —— #3995 的根因），预览行徽标是
    「准备请求 / 未发送」，不冒充真实 HTTP 读数。点「生成」**立即**显示「本地提交」行
    （relay 端点 + 本次组装的统一输入请求体，长值截断），生成中该行走秒显示
    已过时间；relay 把**实际发出的每一笔请求**（端点 / 请求体（长值截断）/
    HTTP 状态 / 耗时 / 响应摘要；视频轮询逐候选上报）随响应带回 —— 成功与
    失败都带（上游 4xx/5xx 时最需要看到发出了什么），追 加在本地提交行之后
    在「请求详情」面板展示；响应摘要是**结构化截断**视图（与请求体同一套
    截断），面板默认**格式化**显示、可切回原始单行；密钥在请求头、不进读数。
    工坊链路不带 debug 旗标，relay 行为不变。产物：图片点开进**图片查看器**
    （缩放 / 适应窗口，标题栏显示原始宽高，#3791）；「打开原始产物」统一走
    服务端 `setting.openExternal` 交给系统浏览器（桌面壳内 `target=_blank`
    会被壳的 shell ACL 拦下成 Runtime Error，#3791），结果有反馈位。
    适配器新增「固定值」栏：每次请求原样带上的请求体键值
    （如 Agnes 视频必填的 `mode:"text"` / `size:"720P"`），先常量后输入映射、
    同名字段输入赢。**输入方式可切**（ISSUE #4769）：「统一输入」表单 ⇄
    「JSON 输入」互切 —— JSON 模式粘贴历史「复制去重投」复制的载荷
    （`{ mode, inputs }`），点「生成」解析并写回当前格表单值、随同一次点击
    按这些值重跑（解析失败 / 缺 `inputs` / 没有当前模式可用的键都会在反馈位
    给错并拦下，不发起生成；只丢一部分时逐键列出被忽略的键与原因 —— 未知 /
    当前模式不支持 / 类型不符 / 空值 —— 点键名定位回 JSON 对应位置，已知参数
    保留在预览里，默认**不**继续，用户点「仍按已识别参数生成 / 应用」确认后
    才生效（#5710）；解析成功自动切回统一输入，填进去的参数可见）。提示词框
    高度有上限、超长内容在框内滚动，不再把整页撑出滚动条；左栏候选树内容
    未溢出时不应出现滚动条。工作流原生 IO 测试：选中本地工作流
    候选时输入方式另给「原生 IO」—— 直接按该工作流的 `workflowIO` 表单（同一个
    `DynamicWorkflowForm`，含模式默认值 / 可见性 / 必填 / seed 四态）填写并生成，
    `workflowInputs` 由原生表单值直接组装、不经模式契约 / 适配器映射；缺必填原生
    参数时本地拦下并点名；请求预览、执行日志、产物、取消与运行记录复用本地工作流
    测试链路。非工作流候选不出现该入口。「按来源」布局与「按用途」同款
    分组为磁盘 / 官方 / 云端 / 远端 / 本地，组内保留用途 → 模式 → 模型；
    「按模型」布局为模型 → 模式 → 来源 → 模型叶，各来源带数量角标（ISSUE #5092 / #5670）。
    **生成中的模型在左栏可见**（ISSUE #4838）：运行态按格隔离、多模型可同时
    测试，全部格的生成中状态聚合成一份索引（`summarizeGeneratingSessions`）——
    用途页签对该用途下生成中的模型**去重**计数（「N 生成中」徽标）、模式列表
    在「N 模型」旁叠加该模式的「M 生成中」、模型下拉给正在生成的模型挂
    「生成中」徽标（选中项在触发器上同样可见）；生成结束各处读数即归零。
    **参考图可点击放大查看**（ISSUE #4840）：参考图缩略图是「查看大图」按钮
    （`ViewableImage`，与历史任务卡 / 工作流库预览同一份组合）—— 点击打开
    图片查看器（缩放 / 适应窗口 / 原始宽高标题），键盘可达；「移除」按钮的
    位置与行为不变。
    **生成队列总览就在本页**（ISSUE #5010）：页面中栏底部有「生成队列」卡 ——
    与「队列」页（FR-QE-01）**同一份数据**（tRPC `task.list` 逐条 +
    `/api/comfy/queue` 富读数对账，不另造第二份队列真相），工坊 / 画布 /
    工作流库 / 本页发起的任务都在：四格指标（运行中 / 排队中 / 今日完成 /
    失败）+ 跑动中富卡（进度 / 已跑 / 预计剩余 / 当前节点 / 主模型）+
    排队位次列表（带模型名徽标）+ 最近结果（含失败原因）。任意一条可**就地
    展开**查看输入参数（`task.detail` 的 `workflowInputs` / 顶层参数派生，
    长值截断）；取消与执行日志大屏（同 FR-LM-08 那份弹窗）就地可用。排队 /
    最近各铺前 5 / 4 条，尾数指回「队列」页；队列详表的分页与全局统计见 FR-QE-01。
    纯函数测试：`src/components/studio/queue/queue-task-params.test.ts`。
    每次测试生成结束都留下**有界运行记录**（每个 sessionKey 各保留最近 30 次，
    其他模型的历史不得逐出当前格记录），记录成功 / 失败 / 取消、耗时、端点、错误分类、
    当次参数与参考图快照；可清空；点「按此参数重跑」把该次用途 / 模式 / 模型、参数与
    参考图快照恢复到表单并提示「确认后生成」，真实调用仍由用户再点「生成」，
    恢复动作不产生任何上游请求；参考图为空时清空当前参考图组。勾选任意两次逐项比较参数与
    参考图组差异，长参数按原始值判断、展示时再截断，内嵌文件只显示体积摘要。
    运行记录 localStorage 写穿（#6527）：关掉应用窗口再打开仍恢复本格记录（含「按此参数
    重跑」可用），清空会落盘、坏存储内容静默丢弃、跨窗口按 `storage` 事件同步——与工作流库
    运行记录同一套持久化地基（`~/lib/browser-storage`）。
    对话、图片与视频的取消信号都会传到上游请求；即使上游忽略取消并迟到返回成功，
    写结果前仍检查取消状态，不得回写当前模型格。单会话执行日志
    最多保留 300 条，避免长跑无界增长。结果失败是明确状态，并显示端点、耗时与
    HTTP 状态摘要；取消与失败分别显示「已取消」/「执行失败」和不同状态色。
    验收：`ModelTestRunHistory.test.tsx`、`use-model-test.test.ts`、`llm.test.ts`
    覆盖参数差异、重跑、取消传播、迟到结果隔离与运行记录。
    多模型并排对比（#5716）：勾选 2–4 个同模式候选，用当前输入**并行**触发；
    并排格各显示状态 / 产物或回复 / 耗时 / 错误，每格可单独取消，不影响其他格；
    页面明示远端按上游计费、本地占用 ComfyUI 队列。运行记录可在「当前模型 /
    全部模型」间切换，跨模型对照同一份参数与结果。回归判据：
    `ModelTestComparePanel.test.tsx` 与 `model-test-runs.test.ts` 的
    `runsForScope`。
    多格隔离与稳定性收口：
    - 并排对比按各格 `sessionKey` 反解目标用途 / 模式 / 模型生成，请求体与运行记录归属都落在目标模型；用途或模式切换后对比面板的已选 / 已启动状态清空，失效候选不参与计数与触发。
    - 输入方式、JSON 文本、表单值与异步读图结果按会话格保存与合并：切格不串状态，读图完成不覆盖等待期间的用户修改；查看历史记录不改当前格生成中状态，按参数重跑先清空旧结果再恢复参数。
    - 工作流库「测试」直送按全量工作流候选落位，可跨用途切换并预选目标工作流；工作流不在清单时区分 `workflow-unavailable` 原因，不再误报没挂模型标签；候选目录把适配器查询失败纳入错误读数与重试，适配器索引未就绪时不放行远端候选。
    - 本地工作流首帧 / 必填参考图上传失败立即中止，非必填参考图失败给出显眼提示后继续；30 分钟超时会退订并取消服务端任务。
    - 运行记录持久化剥离 data URL 与截断长字段、按整段体积预算淘汰旧记录，写入失败 / 体积淘汰 / 大图省略都有面板提示；面板在当前范围无记录时保留并给出切换入口，清空需二次确认且按当前模型 / 全部模型范围删除。
    - 预览 dry-run 失败只回写发起请求的会话格，旧请求迟到的结果不覆盖新一轮读数。
- 按名解析的连接参数（#3778）：远端模型按名直连时，Base URL / 密钥按
  「条目自己的 → 所属供应商的」折算（#3501 起两者以供应商为单位，模型行
  两格为空是常态）—— 模型在但两处都没填地址时给**定向**报错（点名模型），
  不再套「通道未配置」的通用文案。
- 模型测试增强（ISSUE #5719 / #5720 / #5721）：
  - 对话回复可复制；图片 / 视频可直接下载并保留系统浏览器打开；请求详情可复制
    无密钥、已沿用截断策略的 JSON；复制失败有可读提示。
  - 对话测试支持系统提示词、Temperature、Top P、最大 Token；参数进入请求预览、
    运行记录与 A/B 对比；支持保存 / 应用 / 删除预设和恢复默认；不支持的系统消息 /
    Temperature / Top P / 最大 Token 能力显式禁用并说明；不传 `systemPrompt` 时行为不变。
  - 中栏输入与右栏结果固定重复当前模型名、来源与模式；长名截断并保留 tooltip；
    JSON 模式下身份仍保留；切换模型同步更新。
- 视觉层级与图标（#5942）：唯一实心主操作仍是统一输入卡的「生成」；多模型
  对比的并行入口降为 outline 并写明「会计费」，选择 2–4 个候选留在对比卡内前置。
  卡头图标统一 16px，引导卡正文改用与「三步开始」同义的图标（不再复用卡头
  Compass）；重试预填的任务 id 悬停可看完整值。
- 落点：`src/components/workshop/ModelTestView.tsx`、
  `src/components/workshop/hooks/use-model-test.ts`、
  `src/components/workshop/model-test-config.ts`、
  `src/components/workshop/ModelAdaptersView.tsx`（固定值编辑器）、
  `src/components/workshop/ModelTestRunHistory.tsx`（运行记录与参数对比）、
  `src/components/workshop/model-test-runs.ts`（有界记录与错误分类）、
  `src/components/studio/queue/queue-task-params.ts`（参数派生）、
  `src/lib/workshop/model-mode-contract.ts`（constants）

#### FR-LM-08 测试模型执行日志体验

- 状态：已上线
- 需求（ISSUE #4743、#4754）：测试模型页的执行日志要能控制自动滚动、能打开与
  历史记录同款的「大屏」查看，并把日志里的生成进度可视化出来（此前只有一个
  整体百分比条）；进度要能看到时间——整轮已运行多久、每个节点花了多久。
- 行为与验收：
  - 执行日志卡头部有「自动滚动」勾选框，默认开启：开启时新日志到达即滚到底部；
    关掉后日志照常刷新、视图停在用户翻到的位置，不被拉回底部。
    组件测试：`src/components/workshop/ModelTestResultPanel.test.tsx`。
  - 实时播报（#5711）：日志容器是 `role="log"` + `aria-live="polite"` +
    `aria-relevant="additions"` 的活区 —— 只播报新增行，历史行不重读；关掉
    自动滚动只停滚动跟随，不改 live 语义、不抢焦点。生成失败 `role="alert"`
    （assertive）立即打断；「已取消」与成功 / 一般通知 `role="status"`（polite），
    不冒充错误抢读。组件测试：`ModelTestLiveRegions.test.tsx` 与
    `ModelTestResultPanel.test.tsx`。
  - 本地工作流任务入队后（会话按格登记任务 id），日志卡头部出现「大屏查看」
    按钮，点击打开与队列 / 历史记录**同一份**执行日志大屏（`QueueTaskLogModal`：
    级别筛选 / 虚拟列表 / 加宽收窄 / 查看完整输出，SSE 回放全量历史）；远端
    与对话通道没有本地任务 id，不出现该按钮。
  - 日志卡上方有「生成进度（分节点）」区：解析日志里 `[comfy-cli 原始]` 的
    comfy-cli `progress` / `executing` / `executed` / `execution_cached` 事件，
    **按执行顺序列出全部节点**并渲染进度条（节点名 + 已完成/总量 + 百分比；
    运行中高亮、完成打勾；缓存跳过的节点也列出、标「缓存跳过」且不画进度条，
    #4757；不截断）。无进度事件（对话 / API 中继）时不渲染。时间维度（#4754）：
    头部实时显示整轮「已运行」（最早 → 最新日志事件，日志每帧到达即刷新，
    完成后定格为总耗时）；每行显示该节点耗时（已完成 = 收尾 − 开始，运行中 =
    最新事件 − 开始），文案走 `formatDurationMs`（`42s` / `2m17s` / `1h02m`）。
    解析唯一实现：`src/lib/workshop/task-log-progress.ts`（同目录单测覆盖
    minimax-h3-image 真实事件形状、时间维度与缓存节点登记）。
  - 每个用途 / 模式 / 模型格的执行日志最多保留最近 300 条；运行失败时日志卡与
    运行摘要同时给出端点、耗时与 HTTP 状态。取消显示独立的「已取消」状态与警告色，
    不冒充红色「执行失败」；大屏查看仍复用
    `QueueTaskLogModal`，不另写第二份日志查看器，也不把请求头或密钥写入摘要。
  - 运行记录的「查看」除恢复参数 / 参考图 / 产物 / 结束状态外，同时恢复该次运行的
    执行日志（最多 300 条）、实际请求行、本地提交行（工作流含 `workflowInputs` 落点清单）、
    响应读数与本地任务 id：中栏「执行日志」、右栏「查看请求 / 响应」（含已发送态）与
    分节点进度 / 大屏查看入口复现该次运行现场，且不发起新生成；旧记录缺少这些字段时
    按空恢复，不残留当前会话的其他运行现场。
- 落点：`src/components/workshop/ModelTestView.tsx`、
  `src/components/workshop/TaskProgressPanel.tsx`、
  `src/components/workshop/ModelTestResultPanel.tsx`、
  `src/components/workshop/model-test-runs.ts`、
  `src/components/workshop/hooks/use-model-test-restore-run.ts`、
  `src/components/workshop/hooks/workflow-model-test.ts`（onTaskId 上抛）、
  `src/components/workshop/hooks/use-model-test-generate.ts`（会话登记 taskId 与运行现场）、
  `src/lib/workshop/task-log-progress.ts`

#### FR-LM-09 代码库预置供应商 / 模型

- 状态：已上线
- 需求（#5660 / #5880）：远端模型分两种来源——**代码库预置**与**用户配置（存数据库）**。
  预置项按供应商组织（一套 Base URL / 接口格式 + 名下模型清单）随应用发布，
  用户只需要填一个 API Key 就能用；不再要求每次手工添加供应商与模型。
- 行为与验收：
  - 数据住在入库基线 `src/lib/llm/builtin-providers.json`（#5880 起）：
    每家供应商一条（slug / 名称 / Base URL / 接口格式）加模型清单，**只存差异
    字段**（窗口 / 输出上限 / 输入类型 / 能力仍按模型名推断，上游规则一变不用
    跟着改一整份文件）。三种读者过同一把归一化的尺
    （`parseBuiltinProvidersDoc`）：开发检出现读磁盘 / 桌包读静态打进包的快照 /
    「保存为预置」写回前的反向生成（`builtinProvidersToDoc`）。写库之前先自检
    （id 与名称大小写不敏感唯一、Base URL 必须是 http/https、接口格式与用途在
    白名单内），不一致直接抛「预置供应商注册表不一致：…」，不静默跳过。
  - **开发版界面上可编辑并保存为预置**（#5880）：预置供应商详情头部有一颗
    「保存为预置」，把**界面上这一条**（含还没失焦落库的草稿：改名、改 Base URL、
    加删改模型、启停）写回那份入库基线，提示「记得随代码提交」。它与失焦即保存
    是两档不同的落点——前者跟代码走、要随代码提交才到别人机器；后者只落本机库。
    显隐与写入同一条判据（`isDevCheckout` ⇔ `providersGet` 下发的
    `presetEditable`）：正式包里那颗按钮不渲染、服务端同情形大声失败。
    写完现读即生效（不必重启）；升级时仍只补缺，不会覆盖用户自己那份。
    只有基线里的供应商可写回；写回的是差异字段形状，不会长出「与推断结果逐字
    相同」的陈旧副本；按 id 只换这一条，其余供应商原样保留。
  - **稳定 id 前缀就是「预置」的判据**：供应商 `builtin:provider:<slug>`、
    模型 `builtin:model:<供应商>:<模型名>`；不新增数据库列。视图层
    `providerView` / `modelView` 据此给出 `builtIn` 布尔。
  - 首次读供应商列表（`providersGet`）时补种（`ensureBuiltinProviders`）：
    **只补缺、不覆盖**——稳定 id 已存在（用户改过 Base URL / 配过密钥 /
    停用过模型）⇒ 不动；与用户已有供应商大小写不敏感重名 ⇒ 跳过该供应商
    及其模型，绝不把预置模型塞进用户配置；模型重名（大小写不敏感）同理跳过。
    历史遗留无供应商模型先迁入「默认供应商」（FR-LM-01），再补种预置，
    两者不互相抢行。反复读幂等；写操作返回状态时不重复补种。
  - 预置供应商不可删除（删除接口拒绝并提示「不需要时停用其下模型即可」），
    预置模型不可删除（可停用、可改窗口 / 能力等运行参数）；模型行与供应商
    卡片 / 详情带「预置」标记，删除入口隐藏，详情给出「填 API Key 即可用」
    的说明。
  - 验收：空库首次打开「远程模型」即列出预置供应商（Agnes / OpenAI /
    Anthropic / DeepSeek）及各自模型；只需在供应商详情填 API Key 后
    「测试连接 / 测试生成」可用；第二次打开不产生重复行；用户先建同名
    供应商时以用户配置为准、不出现第二份；预置供应商删除被拒、其模型可停用。
- 落点：`src/lib/llm/builtin-providers.json`（数据）、
  `src/lib/llm/builtin-providers.ts`（形状 / 解析 / 自检）、
  `src/lib/llm/builtin-providers-path.ts`、
  `src/lib/llm/builtin-providers-presets.server.ts`（现读 / 写回）、
  `src/lib/llm/builtin-providers.server.ts`、`src/lib/core/repository-user.ts`
  （`insertBuiltIn`）、`src/server/api/routers/llm.ts`、
  `src/app/(main)/settings/components/LlmRemoteSection.tsx`、
  `ProviderDetail.tsx`、`ProviderModelRow.tsx`

#### FR-LM-10 测试模型的 Token / 费用 / 延迟读数（#5718）

- 状态：已上线
- 需求：测试模型页在「能不能跑通」之外给出成本 / 性能决策信息：对话测试展示
  上游返回的输入 / 输出 / 总 Token、缓存命中与首 Token 延迟；配置本机单价后
  估算费用；运行记录与并排对比也带用量读数；模型身份行补充已声明的能力。
- 行为与验收：① 上游有 usage 时如实展示，缺字段显示占位、不补零；② 首 Token
  延迟来自真实请求，非流式拿不到时明确「未提供（非流式）」；③ 单价按每 1M
  Token 本机配置，未配置时显示「未配置」，不编造金额；④ 历史记录与对比面板
  显示 Token 短读数（配置单价时同时给估算费用）；⑤ 模型身份行有声明能力时
  追加「能力：…」，未声明不伪装。
- 落点：`src/server/workshop/llm.ts`（usage 透传）、`src/server/api/routers/llm.ts`、
  `src/components/workshop/ModelTestUsageReadout.tsx`、
  `src/components/workshop/model-test-usage.ts`、`ModelTestResultPanel.tsx`、
  `ModelTestRunHistory.tsx`、`ModelTestComparePanel.tsx`

---

## 13. 设置（FR-ST）

#### FR-ST-01 十四个设置分区

- 状态：已上线（#5945 收敛触控目标、备份行主次与图标档）
- 需求：设置十四分区：外观 / 界面页签 / 应用更新 / 本地模型（Ollama）/ 远程模型 /
  创作后端 / 数据库 / 备份与恢复 / 数据存放位置 / 尺寸配置表 / 项目回收站（见 FR-ST-10）/
  退出与后台服务 / 日志 / object_info 缓存（见 FR-ST-09）。
- 行为与验收：分区表唯一出处（`SETTINGS_SECTIONS`）；外壳三态
  （首帧 loading / 失败降级 / 就绪）；同一份实现挂两个点
  （工作区设置页签 + `/settings` 路由），只差视口高度。外观分区按
  「主题 / 品牌图 / 字号与圆角 / 字体」四个子分区组织，字体输入排在
  平台查看过滤之前，字体文件失败文案带出底层原因（#5959）。界面页签配置
  未取回时显示同形骨架与读取提示，失败给原因与重试；启动耗时入口单独成卡
  （#5960）。应用更新有可用版本时以「下载并更新」为唯一主操作，重启只在
  安装完成待重启时出现；本地更新检测按钮保留 28px 触控目标（#5961）。
  本地模型分区按「连接 / 服务 / 模型 / 温度」四个子分区组织，每组有标题、
  作用范围与分隔边界（#5962）。远程模型分区的读取失败有原因与重试，加载态
  保留双栏骨架，供应商 / 模型空态都带就地新建入口（#5963）。项目状态读取失败
  时主区显示错误与重试，左侧阶段栏与制作阶段都显示占位，不再冒充「进行中」
  （#6038）。删除项目后首页「最近项目」立即移除该卡片并重读本地索引（#6039）。
  创作后端分区按
  「安装路径 / 运行偏好 / 自动行为 / 只读诊断与出口」四组组织（#5964）。
  数据库分区的 Drizzle Studio 运行时以「打开查看」为唯一主操作，状态查询失败
  给原因与重试，日志行头按钮保持 24px 触控目标（#5965）。备份分区的恢复确认
  跟在被点行下方并自动聚焦，清单读取失败给原因与重新读取，加载态铺同形骨架，
  「含应用数据」只按真实配对标注（#5966）。数据存放位置总表的迁移正文与落点
  同用 12px，存放位置徽标可键盘聚焦查看细目（#5967）。尺寸配置表会标出已改
  格子与已改数量，恢复默认前弹二次确认（#5968）。退出与后台服务分区说明
  「新设置只对下次拉起的实例生效」，纯说明行用「说明」徽标与开关行区分
  （#5969）。日志设置按「显示的日志来源 / 日志行距 / 显示元信息列」三组给标题
  （#5970）。「远程模型」分区是
  左侧供应商列表 + 右侧供应商详情（Base URL / 接口格式 / API Key / 模型列表），
  供应商与模型的增删改都在这一屏完成（#3501）。全页低频动作（打开日志面板、
  重新读取、用备份恢复、恢复推荐温度、模型行动作）命中区 ≥24px；备份列表行的
  待恢复动作不升实心、保持 outline + disabled；行内图标统一 16px、Spinner 用
  基元默认档（#5945）。
- 落点：`src/app/(main)/settings/hooks/use-settings-page-types.ts`、
  `src/components/settings/SettingsView.tsx`、`SettingsShell.tsx`

#### FR-ST-02 备份与恢复

- 状态：已上线
- 需求：数据库可备份 / 恢复；保留最近 3 份；恢复下次启动生效。
- 行为与验收：备份走 `VACUUM INTO` + `integrity_check` 验证，落
  `<应用根>/data/backups/`；一份完整快照含数据库、本机应用数据、共享 CAS / 产物
  对象与快照清单，清单记录数据库大小 / 表数 / sha256、应用数据逐文件 sha256 与
  对象引用；恢复前逐项校验清单与实物，不一致拒绝登记 / 恢复。缺清单只在真正的
  旧备份（无快照元数据目录、无 CAS 对象）上保留带警告的兼容通道；轮转后自动清理
  未被剩余快照引用的 CAS 对象并报告释放量，清单损坏时拒绝清理并报出原因。
  恢复**只写标记**，真正换文件在下次启动（`applyPendingRestoreAtBoot`）；
  **刻意不提供**就地换文件（运行期多进程持有该库）；换文件前必先留退路。
- 落点：`scripts/db/db-backup-core.mjs`、
  `src/server/api/routers/setting.ts`（`backup*`）、
  `docs/guide-database-backup.md`

#### FR-ST-03 退出与后台服务

- 状态：已上线
- 需求：退出应用时杀掉后台拉起的服务（ComfyUI / Ollama）；有任务正在运行或排队时，
  退出前先二次确认。
- 行为与验收：退出即杀（不等自然超时）；杀整棵树（平台判据收两处，
  见 AGENTS 硬规则 3）。**退出前确认只在有在跑任务时出现**：主窗关闭（未开
  `closeKeepTray`）与托盘「退出」在在跑任务数 > 0 时先弹确认框（「继续运行」默认
  聚焦 /「仍然退出」），点「仍然退出」才退出；没在跑任务保持原语义（关窗即退 /
  托盘退出直接退，零打扰）。在跑任务数 = 队列快照的 `running`（记 1）+ `queued` +
  `comfy.pending`。确认框 2 秒内未收到前端回声则壳自动放行退出（页面挂了不许把
  关窗变成关不掉）。口径见 `launch-and-build.md` §1.9。
- 落点：`src/server/api/routers/setting.ts`（exit 区）、
  `src/lib/process/kill-process-tree.ts`；退出前确认：`src-tauri/src/lib.rs`
  （`ExitGuardState` / `intercept_exit_for_running_tasks`）、`src/lib/shell/exit-guard*.ts`、
  `src/components/exit-confirm/ExitConfirmGuard.tsx`（`layout.tsx` 根布局挂载）

#### FR-ST-04 数据库工具

- 状态：已上线
- 需求：可从这里起停 Drizzle Studio、在浏览器打开。
- 行为与验收：起停有状态回显（不假装「已起」）；端口不撞 dev 端口族。
- 落点：`src/server/api/routers/setting.ts`（`dbStudio*` procedures）

#### FR-ST-05 数据存放位置提示

- 状态：已上线
- 需求：每类数据都配一枚图标标明**存在哪儿**，并在该类数据被配置的地方显示
  这枚图标；知道存在哪儿之后，迁移这一部分数据才知道怎么操作。
- 行为与验收：① **落点登记是唯一出处**（`src/lib/data-location/data-locations.ts`：
  数据种类 × 存放位置 → 类别 / 图标 / 落点 / 迁移办法），界面上的徽标与总表都
  从这儿取，不存在第二份落点字面量；② **图标按「存放位置类别」配**（数据库 /
  本机应用数据 / 项目代码库 / 本机磁盘 / 浏览器存储），同一落点上的数据用同一枚
  图标 —— 用户问的是「存在哪儿」，不是「是哪类数据」；③ 徽标落在该类数据被配置的
  地方（模型适配、模式契约编辑器、设置各分区、工作流库列表），悬浮说明里给出
  具体落点与迁移办法；④ 设置页「数据存放位置」分区按数据种类铺一张总表
  （每类数据一行，说清存在哪儿、迁移时怎么搬）；⑤ 本应用**不把数据托管到远端
  服务**，所以登记表里没有「远端服务」这一类（不预置空转的位置）；
  ⑥ **只在某一运行形态下成立的落点，按形态收**（ISSUE #5450）：落在项目代码库里的
  那几项（`repo-file` + `src/**`）登记了 `formats: ["dev-checkout"]` —— 免安装版 /
  安装版（standalone 分发）的载荷里没有 `src/`（只有编译进产物的快照），那个形态下
  徽标不画、总表不出行、也不留空节。形态由服务端给（`setting.runtimeFormat`，
  与「官方预制可不可写」同一条 `isDevCheckout`），前端不自己探测。
- 落点：`src/lib/data-location/data-locations.ts`、
  `src/components/data-location/`（徽标与总表）、
  `src/app/(main)/settings/components/DataLocationSection.tsx`、
  `src/server/api/routers/setting.ts`（`runtimeFormat`）

#### FR-ST-06 尺寸配置表（比例 × 分辨率）

- 状态：已上线（ISSUE #3948 补差集落盘；ISSUE #5001 起项目默认运行期只读）
- 需求：设置页「尺寸配置表」分区列出图片 / 视频两场景的「比例 × 分辨率」宽高表，
  改一格即用；本机覆盖**改一格即存**（落应用数据）；项目默认那份入库 JSON 跟代码
  走，运行期只读（ISSUE #5001）。
- 行为与验收：① 项目默认那份是**入库 JSON**
  （`src/lib/media/size-preset-defaults.json`），读侧现读磁盘、读不出来才回落
  编译进包的快照（写完即生效，不必重启进程）；② 本机覆盖落
  `data/size-presets.json`，读取侧逐格合并（缺行 / 缺档 / 坏值一律回退基准）；
  ③ 项目默认那份入库 JSON 运行期只读不写（ISSUE #5001：入库的 defaults 文件不是
  运行期写回目标），改它走改代码 / 提 PR 那条路；
  ④ 还原默认的基准是**当前项目默认**那份，不是编译进包的旧快照；
  ⑤ 本机覆盖**差集落盘**（ISSUE #3973）：覆盖文件只留与项目默认不同的格子
  （写侧对现读项目默认取差集）—— 项目默认后续改动能穿透到存过覆盖的机器，
  「改回默认」= 该格从覆盖里消失；读取侧逐格合并不变（缺行 / 缺档 / 坏值
  一律回退基准）；
  ⑥ 出图链路的宽高换算读**同一份生效表**（ISSUE #3972）：工作流库封装
  （客户端传水合表 / 服务端现读）、工坊 api・comfyui 通道、定妆照远端通道、
  成片合成画幅与 ffmpeg scale、MCP 生图的老口径尺寸反解 —— 设置里改的表
  改的是出图行为，不只是界面显示；「尺寸 · 分辨率档」端口的**档位反解**
  也按同一份生效表比对（ISSUE #4099），不与正向换算用两份表。
- 落点：`src/lib/media/size-presets.ts`（纯函数层 + 项目默认解析）、
  `src/lib/media/size-preset-defaults.json`（项目默认）、
  `src/lib/media/size-preset-fs.server.ts`（读侧：生效表，双宿主安全）、
  `src/lib/media/size-preset.server.ts`（写侧落盘）、
  `src/app/api/size-presets/route.ts`、
  `src/app/(main)/settings/components/SizePresetSection.tsx`

#### FR-ST-07 本地 Ollama 连接测试与模型发现（#5820）

- 状态：已上线
- 需求：设置 → 本地模型的 Base URL 提供「测试连接」：无论 Ollama 是否由本应用
  启动，都按当前草稿地址探测 `/api/tags`，成功即列出可用模型；失败给出可读原因。
- 行为与验收：① 点「测试连接」按当前 Base URL 探测，不要求先「启动 Ollama」；
  ② 成功后有模型走下拉选择，少于一个/无模型时保留手填并标「未经校验」；
  ③ 失败落到「未运行」并提示确认服务、端口与返回格式；④ 服务启动后
  原有探测仍会自动刷新下拉。
- 落点：`src/app/(main)/settings/hooks/use-settings-page-ollama.ts`、
  `src/app/(main)/settings/components/LlmLocalSection.tsx`

#### FR-ST-08 设置页表面层级（#5909）

- 状态：已上线
- 需求：设置页按「页底 → 卡片 → 行」三层分配边界：卡片一道实线外框 + 底色，
  行只靠灰底与卡片拉开一档，不再叠第三圈描边；卡片内分组改用分隔线，
  不再套「卡内卡」描边盒。
- 行为与验收：① 共享基元 `SettingsCard` 只留外框与底色、不投影（平铺页面上
  投影不增加层级）；② `SETTINGS_ROW_CLASS` = 灰底 + 圆角 + 内距，不含描边 ——
  可编辑控件自身仍有边框，行与纯文本的区分靠底色；③ 「本地模型」的温度分组用
  `border-t` 分隔而非内框；④ 状态提示仍保留 success / warning / danger 的语义表面，
  不为了「扁平」牺牲可辨识性；⑤ 不改主题预设与全局圆角 / 颜色 token。
- 落点：`src/components/ui/settings-card.tsx`、
  `src/app/(main)/settings/components/LlmLocalSection.tsx`

#### FR-ST-09 object_info 缓存查看（#6427）

- 状态：已上线
- 需求：设置页「诊断」组提供只读的 object_info 缓存查看：把编译期基线、本机
  快照、运行时内存三层缓存的统计与来源展示出来，供排查 COMBO 候选缺失 / 短标签
  派值 / 校验拦下入队。
- 行为与验收：① 概览展示三层各自的类数、基线播种的 ComfyUI 版本与生成时间、
  本机快照最近刷新时间、内存全量/按类缓存命中与负缓存状态；② 类清单按类名与
  python 模块搜索，每行标出生效来源（编译基线 / 本机快照，判据与合并时 `at`
  大者胜一致）、候选字段数与最近确认时间；③ 点开某类才按类读取完整 def 并用
  JSON 查看器展开，首屏不下发全量 object_info（实测 ~4.7 MB）；④ 缓存读取失败
  给用户可见的错误与重试，不静默；⑤ 基线入库 JSON 只保留消费方读取的 def 字段
  （input / input_order / python_module / name），并带播种版本 meta；同步脚本合并
  本机快照时对同名类候选的实质变化给出冲突提示，不静默覆盖。
- 落点：`src/lib/comfyui/object-info-disk-cache.ts`（只读 accessor）、
  `src/lib/comfyui/raw.ts`（内存缓存状态）、
  `src/server/api/routers/setting.ts`（只读 procedure）、
  `src/app/(main)/settings/components/ObjectInfoCacheSection.tsx`、
  `tools/scripts/object-info-baseline-sync.mjs`

#### FR-ST-10 项目回收站

- 状态：已上线
- 需求：应用受管的废弃文件不再默认逐条进系统回收站，而是收进项目内的
  `.comfyui-trash/`：按批次聚合（一批一个目录 + 一份清单）、可恢复、可看占用、
  可按批次清理。**严格分两类**：用户主动删的资产（素材）进回收站，可恢复；
  派生文件（任务产物 / 预览缓存 / 临时渲染 / 任务日志）不进，走各自的上限清理。
- 行为与验收：① 素材删除（`/api/materials` 的 `DELETE`）改为 `moveToTrash`：
  一次删除 = 一批（`<时刻>-<原因>-<随机后缀>`），整批一份 `manifest.json`
  （原路径 / 删除时刻 / 大小 / 文件数 / 原因 / 过期时刻），同卷 `rename`、
  跨卷回退复制后删源；搬不成时逐条记 warn 并回落原地直删（删除必须做成）。
  ② 恢复回原路径；目标被占时**不覆盖**，并列 `(恢复 N)` 并回 `conflict: true`。
  ③ 配额三件同时生效（保留天数 / 容量上限 / 文件数上限，默认 7 天 / 2 GB / 2 万
  文件）：启动时与本进程启动后每小时跑一次自动清理，过期优先、其后最旧优先，
  并回可读日志；手动「按配额清理」同一条判据（`selectEvictions`）。
  ④ 设置页「数据 → 项目回收站」显示占用、最近一次清理读数、批次与条目清单，
  提供恢复 / 彻底删除整批 / 清空（两次确认弹窗）；配额三格改完即时落库。
  ⑤ 废弃目录进 `.gitignore`、`next.config.js` 追踪排除与门禁扫描面排除，
  分发产物层逐条点名删除（不随包出去）。
- 落点：`src/lib/trash/trash-spec.ts`（批次命名 / 清单解析 / 配额淘汰 / 冲突命名）、
  `src/lib/trash/trash-store.server.ts`（搬入 / 恢复 / 彻底删）、
  `src/lib/trash/trash-clean.server.ts`（自动清理与读数）、
  `src/server/api/routers/trash.ts`、`src/app/api/materials/route.ts`、
  `src/app/(main)/settings/components/TrashSection.tsx`、
  `src/instrumentation.ts`（`trash-clean` 启动分支）。

---

## 14. 集成（FR-MC）

#### FR-MC-01 工坊 MCP

- 状态：已上线（会话与界面共享同一份 production；stdio / http 双入口有真实进程冒烟判据）
- 需求：外部 AI 客户端可经 MCP 端到端指挥工坊创作；工具清单以 `docs/workshop-mcp.md` 为唯一出处（不在这里写死数字）
  （会话 / 元信息 / 剧本 / 角色 / 分镜 / 生图 / 视频 / 合成 / 绑工作流 / 分析 / 状态 / 音频 / 系列与资产目录 / codefilm）。
- 目录发现（ISSUE 7632）：新增 `workshop_list_workflows(kind)`（`image` / `video` / `tts` /
  `lipsync`，返回 `id` / 名称 / 模型（主模型与模型清单）/ 参考口数 / 任务类型与可用模式）与
  `workshop_list_skills`（风格与技能 slug 目录，两者共用 skill slug，支持可选 `category` / `q`）；
  `workshop_list_voices` 增加 `voiceCatalog`（从 TTS 工作流 IO 音色枚举汇总 `{ id, name, workflowIds }`）；
  所有要求 id 的入参 `.describe()` 写明取自哪个目录工具，目录读取失败如实报错（`workshop_list_voices`
  在无媒体执行器时返回可行动错误，不再回落空数组）；`workshop_list_voices.ttsWorkflows` 与
  `workshop_list_workflows(kind="tts")` 共用 `isTtsWorkflowRow` 判据。
- 系列与资产目录面（ISSUE 7038）：`workshop_list_series` / `workshop_create_series` /
  `workshop_list_episodes` / `workshop_create_episode` / `workshop_list_series_assets` /
  `workshop_create_series_asset` / `workshop_link_series_asset` / `workshop_unlink_series_asset` /
  `workshop_promote_character_to_series` / `workshop_list_assets` / `workshop_add_to_asset_library`；
  `workshop_create_session` 与 `run.start`（含 `workshop_run_to_next_stop`）接受 `episodeId`
  把项目挂到集；`workshop_set_meta` 可写 `visualBible` / `negativeExtra`，重算角色与镜头提示词并
  并入生图 / 生视频 / 成片提示词，项目挂集时同步落系列级 `kind=style` 资产；`list_assets` /
  `add_to_asset_library` 读写的即界面资产库同一张表。
- 音频面：角色 `voiceId` 绑定音色（缺省回落 `voice.timbre`），新增
  `workshop_list_voices` / `workshop_set_shot_audio` / `workshop_upload_audio` /
  `workshop_set_bgm` / `workshop_set_subtitles`；逐镜 TTS 复用工作流库任务链并回写
  `shot.audioUrl`；会话级 BGM / 字幕配置落 `data/workshop-audio/<sessionId>.json`；
  `workshop_compose_final` 接受 `audio { dialogue, bgm, loudnorm }`（BGM 缺省沿用会话设置），
  合成后黑帧 / 冻结 / 静音观感自检读数随回包 `audit` 返回。
- 视觉面：`workshop_get_image` 按 `sessionId + shotId` / `sessionId + characterId` / `url`
  读取图片并回 MCP `image` 内容块（base64 + mimeType，默认最长边降采样到 1024）；`workshop_generate_image`
  支持 `returnImage: true` 单镜同步取回 image 块；ComfyUI 产物与首帧/定妆照引用统一为可取回的应用产物地址
  （`/api/generated/...`，回包引用可被 `new URL()` 解析）。
- 错误出口：三族 MCP 工具失败统一经 `src/server/mcp/mcp-tool-errors.ts`
  收口——回包一律 `isError: true` + JSON `{ code, error, ...原字段 }`；`error` 沿 `cause`
  取最底层原因并脱敏 SQL / 绑定参数，`code` 覆盖 `DB_SCHEMA_STALE` / `DB_QUERY_FAILED` /
  `LLM_NOT_CONFIGURED` / `NOT_FOUND` / `VALIDATION` / `EXECUTOR_UNAVAILABLE` / `CONFLICT` /
  `EXECUTION_FAILED`；每次失败落 `logger.error`；批量失败逐项保留执行器原始错误，取消失败与会话
  不存在的媒体 failed 载荷均带原因；SDK 入参校验失败同形返回 `VALIDATION`。
- 工具 annotations：`tools/list` 的每个工具都带 `annotations`（`readOnlyHint` / `destructiveHint` /
  `idempotentHint` 均为 boolean），常量与类型收口在 `src/server/mcp/mcp-tool-annotations.ts`；
  纯读工具标只读，删除 / 整幅覆盖 / `force` 重生成 / 取消与 run 控制标破坏性并在描述中写明覆盖、
  不可恢复与绑定项目范围；`src/server/mcp/workshop-mcp-inventory.test.ts` 经真实 `tools/list`
  对账只读与破坏性集合、要求每个工具都带完整 annotations，新增工具漏标即红。
- 写侧默认值：`workshop_set_characters` / `workshop_set_storyboard` 条目缺 `id` 时由服务端分配唯一
  `char_` / `shot_` 前缀 id（传已有 id 保持覆盖该条语义），分镜缺 `index` 时按数组顺序补 1..N
  （显式值保留，不要求从 1 连续）；入参 schema 的 `.describe()` 写明 id / index 语义，工具描述附
  最小可用条目示例；`src/server/mcp/workshop-mcp.test.ts` 经真实 `tools/list` 与 `callTool`
  判据，调用方无需也不应自造 id。
- 写面与单条 patch（ISSUE 7631）：整幅覆盖的写侧 schema 剥离服务端自有 / 产出字段（镜头
  `status` / `taskId` / `imageUrl` / `audioUrl` / `approved` / `review` / `videoQC` / `previewUrl` /
  `clipStatus` / `clipUrl` / `videoVia` / `lipSyncNotice` / `reworkHistory` / `clipTaskId`，角色
  `rev` / `humanVerdict` / `portraitUrl` / `performanceUrl` / `performanceFrameUrl` /
  `threeViewUrl` / `review` / `portraitReview` / `threeViewReview`；`portraits` 可显式写入候选参考图，省略时按旧记录保留），同 id 覆盖按旧数组回填保留
  媒体状态与评审 / 审批 / 重试账，新镜头默认 `status: "idle"`；新增 `workshop_patch_shot` /
  `workshop_patch_character`（按 `shotId` / `characterId` 局部更新，只改 `patch` 中显式创作字段，
  未给出字段与服务端状态保持不变；改 `description` / `shotType` / `characterIds` 清 `prompt` 覆盖，
  非空 `prompt` 置覆盖）；`set_characters` / `set_storyboard` 与两条 patch 写入前校验重复角色 id、
  重复镜头 id / 重复 index、悬空 `characterIds` / `sceneId`，不通过回 `VALIDATION` 错误且不落库；
  `workshop_set_*` 描述与 `destructiveHint` 写明整幅覆盖 / 省略即移除。回归用例：
  `src/server/workshop/orchestrator-write.test.ts` 覆盖同 id 回填、校验拒收与 patch 局部更新，
  `workshop-mcp.test.ts` 判默认读摘要（含 `description` 等创作字段）与写侧字段剥离。
- 行为与验收：两个 transport（stdio / http，`pnpm mcp:stdio` /
  `pnpm mcp:http`）；**只可达本机回环**；HTTP origin 逐条登记
  （`MCP_HTTP_ALLOWED_ORIGINS`，不做通配）。**调用方身份（同机多 AI 协同）**：HTTP 入口读
  `x-comfy-agent` 请求头、stdio 入口读 `COMFYAPP_AGENT_ID` 环境变量，归一化后带入本次请求：
  桥写审计 `actorId = agent:<名>` / `meta.agent = <名>`（不带时保持 `workshop-bridge`），
  含控制字符的头被 400 拒收，工具失败回包 / 冲突提示带 `[agent:<名>]` 前缀。会话绑定界面项目
  （`workshop_create_session` 可带 `projectId` 绑既有项目，缺省新建一对
  project + production 行；新建时 `title` / `type` / `tone` / `logline` 一并落
  production，绑既有项目按 patch 语义只改显式给出的字段；`type` 不在词表时
  `create_session` / `set_meta` 均报错）：**同一份 production**——AI 写入界面刷新即见、
  界面改动 AI 下一次 `workshop_get_session` 就能读到；桥之前的遗留会话
  首次写时桥接，只读不写的保持原样。`workshop_get_run_status` 的 run 读取同样走桥的
  `workshopDb`（只读写 `run` 列，不碰内容列）；MCP 是纯 Node 宿主，静态可达面内不许出现
  `import "server-only"`（由 `tests/lib-node-only-declarations.test.ts` 判），两个入口的
  `initialize + tools/list` 由 `tests/mcp-entry-smoke.test.ts` 起真子进程判。
- 三阶段创作上下文：`workshop_generate_script` / `workshop_extract_characters` /
  `workshop_build_storyboard` 的 LLM 入参统一带视觉圣经（角色识别色、场景、时段、禁止项）、
  额外负面清单与已有角色卡，冲突时以圣经为准；剧本标题统一为会话标题；回包带
  `visualBibleConflicts` 列出剧本 / 角色卡 / 镜头提示词与圣经识别色不一致处；同一上下文也接入
  自主 run 与界面剧本 / 角色 / 分镜提取通道。
- 落点：`src/server/mcp/workshop-mcp.ts`、`src/server/mcp/workshop-patch-tools.ts`、
  `src/server/mcp/mcp-tool-errors.ts`、
  `src/server/mcp/workshop-catalog-tools.ts`、`src/server/api/workshop-catalog-executor.ts`、
  `src/server/workshop/production-bridge.ts`（桥）、`src/server/workshop/write-validation.ts`、
  `src/server/workshop/orchestrator-write.ts`、`src/lib/workshop/write-input.ts`、
  `tools/workshop-mcp-stdio.ts`、`tools/workshop-mcp-http.ts`、`docs/workshop-mcp.md`

#### FR-MC-02 comfyapp:// 深链

- 状态：已上线
- 需求：经 `comfyapp://open?path=<产物目录>` 打开产物目录；未装协议助手时
  给可执行提示，不静默失败。
- 行为与验收：URL 由服务端产生（`task.openFolder`）；助手探测有判据
  （导航后 2s 内页面失焦视为 OS 已接管，否则提示安装）；
  注册入口跨平台（`register-comfyapp-protocol.ps1` /
  `install-comfyapp-helper.ps1` / `api/helper/{install,status}`）。
  审计结论（台账原 P3 卫生「helper 需单独审计」已据此划掉）：helper 只认
  `comfyapp://open?path=`，`GetFullPath` 归一后限定落在 `<root>\generated`
  （多检出共享产物根 `COMFYAPP_GENERATED_ROOT` 与 TS 侧 `generatedRoot()` 同形），
  越界即拒；白名单根与 `generatedRoot()` 的跨语言配对由
  `tests/artifact-layout-single-source.test.ts` 守着。
- 落点：`src/lib/external-open.ts`、
  `src/server/api/routers/task.ts`（`openFolder`）

#### FR-MC-03 revealPath（系统文件管理器打开）

- 状态：已上线
- 需求：在系统文件管理器里揭示产物目录；有闸门（路径存在 + 在检出目录内）。
- 行为与验收：队列面板等处的「打开目录」走它（未装协议助手时也有确定行为）；
  越界路径拒绝并说明。
- 落点：`src/server/api/routers/setting.ts`（`revealPath`）、
  `src/lib/history-detail-actions.ts`

#### FR-MC-04 应用更新端到端

- 状态：**已上线** —— 官方发布与自动更新仅支持 Windows（`bundle.targets` 为 `nsis` + `msi`，发布 workflow 只跑 `windows-2022`，更新清单只收 Windows NSIS / MSI；Linux 本地构建需显式 `--bundles deb,rpm,appimage` 且不进入发布或更新通道）；检查 / 下载 / 安装 / 重启链路在 `app-update-client.ts`（三出口 + 壳侧插件已注册 + 设置页入口），更新通道已配置（`src-tauri/tauri.conf.json` 的 `plugins.updater` 指向 GitHub 镜像 nightly Release 的 `latest.json`，minisign 公钥与 `requireSignedVersion` 在场，`bundle.createUpdaterArtifacts=true`）；发布 workflow 在有 `TAURI_SIGNING_PRIVATE_KEY` secret 时产出安装包 `.sig` 并生成 / 上传 `latest.json`，缺 secret 时直接失败，拒绝以未签名产物覆盖 nightly 更新资产；已签名发布前由 `scripts/build/release-version.mjs` 基于上次 `latest.json` 自动递增 patch 并同步三处版本号，保证定期发布的新包可被客户端识别为更新。
- 需求：应用可检查更新并完成下载 / 安装 / 重启；更新通道缺件时如实说明「未配置」。
- 行为与验收：① 检查（手动快捷键 + 自动开关，本地读数）与自更新客户端可用；
  ② 更新清单指向 HTTPS 地址，公钥为有效 minisign 公钥，`requireSignedVersion` 防版本错配；
  ③ `scripts/build/update-manifest.mjs` 从带 `.sig` 的 NSIS / MSI 安装包生成静态清单
  （`windows-x86_64-nsis` / `windows-x86_64-msi` + `windows-x86_64` 兜底），缺 `.sig` 或缺安装包时报错不产半份清单；
  ④ 空端点时 2.14.1 插件抛 `EmptyEndpoints`，客户端显示「更新通道未配置」而非「已是最新版本」；
  ⑤ 发布管理员持 minisign 私钥（本地标准落点 `~/.tauri/comfyapp.key`，只进 GitHub Actions secret，
  不入库 / 不落日志）；轮换需用旧私钥签一版带新公钥的桥接包后再切新密钥；
  ⑥ 自动回滚：安装更新前备份完整安装载荷（主可执行文件 + node sidecar + static/）并写带文件大小 / SHA-256 的备份清单与 pending；回滚点准备失败默认阻断安装，用户明确确认后才可继续，继续后警告在界面可见并持久化到下次启动，设置页展示完整的安装结果/警告文案，重启以「重启应用」按钮语义为准；新版本在 `run()` 早期（`Builder::build` 之前）计入启动尝试，连续启动达到失败阈值时由 Windows helper 恢复整份载荷并逐文件校验，回执确认恢复成功后才清除 pending，失败时保留 pending 供下次重试；状态文件原子写入，损坏文件隔离并留下诊断；页面壳挂载不再直接视为健康，前端需等待核心服务 `/api/health` 返回 200 且 `status=ok` 并经过观察期再次确认后才调用健康标记；清除前校验当前版本与待确认目标版本（或回滚前版本 + 成功回执），确认健康后删除 `updater-backup/` 备份目录与残留临时目录；探测超时/失败保留 pending；安装失败仅确认仍是旧版本运行时才清除 pending；
  ⑦ 定期发布版本：`scripts/build/release-version.mjs` 首次用当前版本、之后基于上次 `latest.json` 递增 patch（人工按 D7 升 minor / major 时直接用新版本），发布前同步写入三处版本号。
- 落点：`src/lib/shell/app-update-client.ts`、`src-tauri/tauri.conf.json`、
  `src-tauri/tauri.updater-off.conf.json`、`src-tauri/src/updater_rollback.rs`、`scripts/build/update-manifest.mjs`、
  `scripts/build/release-version.mjs`、`.github/workflows/package-desktop.yml`、
  `docs/guides/PRODUCTION-GAPS.md`（P0-2 / F9）

#### FR-MC-05 应用内运行反馈

- 状态：已上线
- 需求：底部状态栏有「反馈」按钮，点开一个界面填写问题描述、附加截图；
  一键把描述 / 截图 / 运行日志诊断包收成一份本机反馈包，并生成预填好的
  Issue 标题与正文（复制即粘、打开仓库新建 Issue 页即提）。
- 表单两步（#6107，先元信息再自由文本）：第一步只问「问题发生在哪个界面 /
  哪类问题 / 严重度 / 能不能复现」（不选界面不能进第二步），第二步才是描述、
  截图与诊断包；元信息随草稿进正文的「## 问题定位」段（契约
  `FeedbackDraft.meta` 可缺省，带了就四字段齐全才收）。
- 行为与验收：① 入口在 `src/components/studio/panels/BrowserStatusBar.tsx` 第 4 区
  （与消息中心 / 日志同栏，全局常驻）；② 落盘由
  `POST /api/feedback/export` 负责，文件名服务端按时刻自造、绝不采用客户端
  文件名，图片走 PNG / JPG / WebP / GIF 白名单（svg 拒收），落点在
  `log/exports/feedback-<时刻>/`（`issue.md` + `images/` + 可选 `diagnostics/`），
  回绝对路径与相对路径（回归：`src/app/api/feedback/export/route.test.ts`）；
  ③ 预填正文由 `~/lib/feedback/feedback-contract` 一处生成（浏览器复制与服务端
  落盘读同一份），含问题描述 /（带了元信息时的）问题定位 / 环境 / 附件说明
  （回归：`src/lib/feedback/feedback-contract.test.ts`）；④ 桌包**不内置** CNB
  凭证（硬规则 17）：运行时探测环境里可执行的 `cnb` cli（身份取进程
  `CNB_TOKEN` 或本机 `cnb login` 登录态），可用则「提交到仓库」一键建单并把
  `images/` / `diagnostics/` 上传到该 Issue 的附件评论（`POST /api/feedback/publish`，
  只收服务端自造的包名、拒路径遍历；回归：`src/app/api/feedback/publish/route.test.ts`、
  `src/server/feedback/cnb-cli.test.ts`）；不可用或失败一律保留「复制正文 +
  `setting.openExternal` 打开新建 Issue 页」回退，每格都有可见出口（硬规则 4）。
- 落点：`src/components/feedback/`（按钮 / 弹窗 / controller hook）、
  `src/lib/feedback/`（契约 + 网络层）、`src/app/api/feedback/export/route.ts`、
  `src/app/api/feedback/publish/route.ts`、`src/server/feedback/cnb-cli.ts`

---

## 15. 系列与剧集结构（FR-SR）

> 北极星「多剧集影视动漫」的结构承载（[overview §1.2 / §5.2](overview.md)）。
> **容器层已实现（#2477）**：`series` / `season` / `episode` 三表 + `episode.projectId`
> 外链 + tRPC `series` router + 项目主页「系列/季/集」面板。
> **系列角色库已实现（#2508）**：`character` / `episode_character` 两表 + 系列角色库 router
> （角色 CRUD / 本集关联）+ 项目主页「系列角色库」面板 + 与 `production.characters` 的
> 双向同步（提升 / 注入，按 `name` 幂等合并）。
> 项目内场景与镜头已拆入独立表（`scene` / `shot`，外键 + 双写 + 存量回填），
> 系列级风格锚 / 场景 / 镜头模板见 FR-SR-03 的 `seriesAsset` 实体表。

#### FR-SR-01 系列（Series）实体与层级

- 状态：已上线（容器层，#2477）
- 需求：一部作品 = 一个系列；层级为 **系列 → 季 → 集 → 创作链路**（剧本 / 角色 /
  分镜 / 镜头）。系列持有跨集共享的东西（角色库、风格锚、场景设定）。
- 行为与验收：① schema 里有 `series` 表，且 `episode` 经外键链到它（不是靠名字匹配）；
  ② 新建一集时可直接**引用**所属系列的角色与风格，不需要重新生成（角色引用已随 #2508 系列角色库
  落地：集经 `episode_character` 引用系列角色，不是拷贝）；
  ③ 删除系列时，其它系列的资产不受影响（`onDelete: "cascade"` 仅清本系列子树，不波及他系列）；
  ④ 现有数据可迁移：既有的 `project` / `production` 归入一个默认系列，迁移后**不丢**（未做自动回填，
  由用户在新面板手动归属，零数据风险）。
- 落点（现状）：`src/server/db/schema.ts`（`series` / `season` / `episode` / `character` /
  `episode_character` 表）、`src/server/api/routers/series.ts`、
  `src/components/studio/project-home/SeriesOrganizer.tsx`（系列 / 季 / 集面板）、
  `src/components/studio/project-home/SeriesCharacterLibrary.tsx`（系列角色库面板）

#### FR-SR-02 季（Season）与集（Episode）

- 状态：已上线（容器层）；季号 / 集号唯一约束已上线，单集目标时长已接入分镜与逐镜生图质量校验及界面偏差读数
- 需求：集有**季号 / 集号 / 排序 / 单集目标时长**；一集 = 一次完整创作链路 + 一部成片。
- 行为与验收：① 列表按 (季号, 集号) 排序（`seasons`/`episodes` 查询已 `orderBy`）；
  **季号与集号的唯一约束**已加（`season_series_number_uniq` / `episode_season_number_uniq`
  两个唯一索引，服务端按「现有最大号 +1」发号，唯一索引兜住并发与显式传号撞号）；
  ② 单集目标时长（`targetDurationSec`）已落并接入分镜与逐镜生图阶段：分镜提示词、质量检查
  与逐镜生图前校验读取项目归属集的目标时长，run 摘要给出「分镜总时长 / 目标时长 / 偏差」
  读数；系列面板可编辑或清空目标时长，镜头检查器「判据提示」显示总时长偏差；量级阈值沿用
  既有口径、不按「正好等于」阻断，目标时长不进入成片合成或 shots 表；
  ③ 集号可调整且调整后顺序与成片导出顺序一致（字段已支持）。
- 落点（现状）：`src/server/db/schema.ts` 的 `episode`（`seasonId`/`episodeNumber`/
  `targetDurationSec`/`status`）、`src/server/api/routers/series.ts`、
  `src/server/agent/review-script-target.ts`、`src/server/agent/run-engine-execs-script.ts`、
  `src/server/agent/run-images.ts`、`src/lib/workshop/storyboard-quality.ts`、
  `src/components/studio/project-home/SeriesOrganizerSections.tsx`、
  `src/components/workshop/ShotJudgementSection.tsx`

#### FR-SR-03 跨集资产复用（角色库 / 风格锚 / 场景库）

- 状态：已上线（角色库实体化 + 引用提示 / 反向查询；风格锚 / 场景 /
  镜头模板实体表与集引用已上线；项目内场景与镜头已迁移为 `scene` / `shot`
  独立表（双写期 + 存量回填脚本 + 镜头模板直接引用 `shot` 行）
- 需求：角色、风格、场景成为**可被多集引用**的实体（引用，不是拷贝）。
- 行为与验收：① 在 B 集引用 A 集的角色后，改 A 集角色卡时给出「该角色被 N 集引用」的提示，
  **不静默改**（改了别的集会跟着变，这件事必须让操作者看见）；**已达标**：角色库面板聚焦
  某角色即显示「该角色被 N 集引用（改动会影响这些集）：S1E1 …」，N 取自 `characterEpisodes`；
  ② 引用关系可查（能列出「这个角色被哪些集用了」）；**已达标**：`series.characterEpisodes`
  反向查询返回该角色被引用的集（含季号 / 集号 / 标题 / 在本集的定位），与正向的
  `episodeCharacters`（某集关联了哪些角色）互为反向；
  ③ **拷贝即失去一致性**：以「复制一份到本集」实现的复用不算本条达标。**已达标**：集经
  `episode_character` 引用系列角色实体，不复制 JSON；
  ④ 风格锚 / 场景 / 镜头模板的同等「可被多集引用」：**已上线**（ISSUE #5215）——
  `seriesAsset` 实体表（kind=style/scene/shot，带 `version` 与 `refCount`）+ `episode_asset`
  引用表；按 ①~③ 同口径验收：引用而非拷贝、反向查询 `seriesAssetEpisodes` 列出受影响集、
  正文变更版本递增且被引用时禁止删除。旧 `series.styleSlug` / `production.scenes` /
  `production.shots` JSON 列保留，逐项录入即可迁移，不自动改写存量。
  ⑤ 视觉圣经作为 `kind=style` 资产的 `data` 录入后，可通过 `film.create` 的 `visualBible` /
  `negativeExtra` 并入每镜正向 / 负向提示词（ISSUE #5283）——不新增 DB 列，与 `styleSlug` 风格锚可同时生效。
  ⑥ **MCP·CLI 可达（ISSUE 7038）**：系列 / 季·集 / 系列资产 / 资产库均有 MCP 最小集
  （列出 / 新建 / 引用 / 解除引用 / 角色提升 / 加入资产库）；会话 `visualBible` / `negativeExtra`
  经 `workshop_set_meta` 写入后并进提示词与成片；`create_session` / `run.start` / CLI `--episode`
  支持把项目挂到 `episodeId`，成片经 `episode.projectId` 归到集；`list_series_assets` 回的资产与界面资产库同源。
  ⑦ **项目内 JSON 列逐项迁移**：`production.scenes` / `production.shots` 的条目拆入
  `scene` / `shot` 独立表，带 `projectId` / `episodeId` / `sceneId` 外键，`shot` 的
  `index` / `approved` / `status` 等关键字段独立成列；写路径双写 JSON 与实体行，新读面从
  实体表还原并在尚未回填的项目回落旧 JSON；`pnpm db:backfill-entities` 回填存量项目并校验
  数量与字段逐项一致；`seriesAsset.kind = "shot"` 可直接保存 `shotId` 引用 `shot` 表同一行
  （引用而非拷贝，`task.shotId` / `filmShot.shotId` 同样是指向 `shot.id` 的外键）。
- 落点（现状）：`character` 实体表与 `episode_character` 关联表（`series` 级角色库，字段对齐
  `Character`）；系列角色库 tRPC router（`characters` / `createCharacter` / `updateCharacter` /
  `deleteCharacter` / `episodeCharacters` / `characterEpisodes` / `linkCharacter` /
  `unlinkCharacter` / `promoteFromProduction` / `injectToProduction`，
  见 `src/server/api/routers/series.ts`）、
  UI 面板 `src/components/studio/project-home/SeriesCharacterLibrary.tsx`；与 `production.characters`
  双向同步：提升 = 项目角色按 `name` 幂等并入系列库并关联本集，注入 = 本集关联角色按 `name`
  合并回项目（同名覆盖字段、不同名追加）。项目场景 / 镜头独立表见
  `src/server/db/schema-series.ts` 的 `scene` / `shot`、映射与同步
  `src/lib/core/production-entities*.ts`、回填 CLI `scripts/db/backfill-production-entities.ts`；
  系列资产镜头模板引用落 `seriesAsset.shotId`。

#### FR-SR-04 剧集级排期与批量（整季调度 / 断点续跑）

- 状态：已上线（#2836 落地，#4009/#4043/#4088 演进）
- 需求：能一次提交**整季 / 跨集**的生成任务，并能从断点继续。
- 行为与验收：
  - 一次提交 N 集 × M 镜：`seriesGeneration.batchGenerateSeason({ seasonId, workflowId })`
    沿季 → 集 → `production.shots` 遍历，按 `(projectId, shotId)` 的 task 存在性
    **幂等去重**——已 SUCCEEDED 的镜跳过、活跃（QUEUED/RUNNING）镜经
    `createQueuedForShotIfNoActive` 原子防重（与单镜生成共用同一事务守卫，
    跨入口不竞态重复入队），只入队失败 / 未生成的镜；返回
    `{ enqueued, skippedSucceeded, skippedActive, invalid }`（坏镜头计 invalid，
    不静默）。断点续跑不靠记忆：中断后重跑，已完成镜数量不变，只补未完成项。
  - 进度按集粒度：`seriesGeneration.seasonGenerationProgress({ seasonId })`
    返回每集 `{ episodeNumber, title, total, done, failed, running, pending }`，
    可读到「第几集 第几镜」。
  - 归属：两口都过 `assertSeasonOwner`（series-shared 共享版）。
  - 前端：`SeriesOrganizer` 剧集面板「整季生成」按钮（选工作流后批量提交），
    进度读 `seasonGenerationProgress`（`use-series-organizer.ts` 收口）。
  - 已知边界：项目内的逐镜批量循环（ShotStudio / VideoStudio /
    useStoryboardPlanner，并发上限 2）保留不动——它们是单项目模式；整季入口
    不改它们的语义。
- 落点：`src/server/api/routers/series-generation.ts`（两个 procedure）、
  `src/server/api/root.ts`（挂载）、
  `src/components/studio/project-home/SeriesOrganizer.tsx`（入口 UI）、
  `src/components/studio/project-home/hooks/use-series-organizer.ts`（取数收口）、
  `src/server/api/routers/series.test.ts`（行为用例）

#### FR-SR-05 剧集元数据与导出（交付清单）

- 状态：已上线（集级 `delivery` 列 + 只读 JSON/SRT 导出；同源 SRT 的多语派生与语版清单；剧集级交付清单 `series.exportDeliveryManifest` + 界面导出按钮 + 集级简介 / 封面编辑）。
- 需求：每集有标题 / 简介 / 封面 / 字幕，并能导出一份**交付清单**。
- 行为与验收：① 导出清单逐集列出：成片路径、镜头版本、字幕 stem、封面与简介；
  `series.exportDeliveryManifest({ seasonId })` 逐集（`episodeNumber` 升序，取 `projectId` → `filmRepository.findByProjectId` 成片）聚合 `{ title, synopsis, coverUrl, filmPath, resolution(film.size), durationSec(best-effort：sum shot.duration / framesPerShot÷fps), fileSizeBytes(fs.stat，不需 ffprobe), subtitleFile(同源 SRT) }`，**缺的字段 null 不臆造**，`seasonId` 归属校验；界面「导出交付清单」下载 JSON；
  ② 封面可指定（`episode.coverUrl`，`series.updateEpisode` 可写），缺省回落集行 coverUrl（空串也有确定行为）；`series.exportDeliveryManifest` 在 `delivery.coverUrl` 与集行 coverUrl 皆空时回落第一镜关键帧（`filmShot.params.firstFrame` / `inputImage`），不指定时确定有默认；
  ③ 字幕来自 `Shot.dialogue` 真对白（没有台词就不出字幕，不回退标题或提示词），与成片同源：`film.subtitleOn` 时按独立字幕轨烧录并导出同份整片 SRT（一句台词一条、毫秒时间轴，词轴优先），清单只记 stem、`generated/films/<stem>.srt` 现读；校对页可编辑并单独重烧字幕段，字幕烧录失败会标记「字幕未烧录」并令交付自检失败。
- 落点（现状）：`episode.delivery` 列 + `series.updateEpisode` 写入（含 `coverUrl` / `synopsis`）+
  `series.exportDeliveryManifest`（`src/server/film/episode-delivery.ts` + `src/lib/production/delivery-manifest.ts`）+
  `GET /api/episodes/[id]/delivery` 只读导出，
  成片落 `generated/films/<id>.mp4`（`src/server/film/compose-film.ts`）

---

## 16. 成片质量与一致性（FR-QA）

> 六阶段各一条质量口径。逐阶段的**完整契约**（输入 / 输出 / 人的用法 / AI 的用法 /
> 验收 / 当前状态 / 已知缺口 / 代码落点）在
> [pipeline-stages.md](pipeline-stages.md) 的同名阶段节 —— 本节只写「这一条要判什么」，
> 不重复那份契约。

#### FR-QA-01 剧本质量口径

- 状态：**已上线**——剧本评审闭环（`reviewScript` / `reviseScript`）与量表 `script-v2` 已落：在结构 / 具象 / 基调一致 / 台词之外新增**篇幅与节奏**（`lengthPacing`）、**重复度**（`repetition`）、**可拍性**（`filmability`）三维并作为硬维度；确定性分析（`src/lib/workshop/script-quality.ts`）先算 n-gram 段落 / 台词近重复、篇幅 / 场次 / 单场预算与拆场校验，作为评审分数上限并进入定向改写；类型 / 基调进入分镜系统消息、用户消息与逐镜提示词固定前缀；拆不出可用场景时在剧本阶段拦停并给出原因。
- 需求：剧本要**能被下游自动拆出场景**，且类型 / 基调要真的进入后续提示词；评审要能判出篇幅失控与重复段落。
- 行为与验收：
  ① 生成的剧本能被拆出 `Scene[]`，拆场最小判据为「场数 >= 1 且每场有可视觉化动作描述」；
  不满足时 `reviewScript` 判可拍性低分，run 规划器在剧本阶段返回 `awaiting_approval`（stage=`script`，原因含「剧本不可拆」），`execStoryboard` / 工坊 `buildStoryboard` 也直接拒绝，不再只等拆出 0 镜才报错；
  ② 改剧本的类型 / 基调后重跑分镜，分镜系统消息 / 用户消息与 `buildShotPrompt` 固定前缀变化
  （`src/lib/workshop/storyboard-prompt.ts`、`src/lib/workshop/prompt-builder.ts`；同一剧本标「热血」与「日常」产出的镜头提示词不同）；
  ③ 一份后半段重复的剧本经 `reviewScript` 得到重复度低分（<= 2）并强制 `pass=false`，低分维度与「重复度低」缺陷进入 `reviseScript` 定向改写；篇幅失控（超长、场次过多、单场过长）同样由 `lengthPacing` 低分判出并进入改写；
  ④ 确定性检查摘要随 `buildScriptReviewMessages` 交给模型，模型评分不得高于确定性上限；协作判据见 `src/lib/workshop/script-quality.test.ts`、`src/server/agent/review-script-quality.test.ts`、`src/server/agent/run-engine-script-quality.test.ts` 与分镜 / 提示词用例。

#### FR-QA-02 角色一致性口径

- 状态：已上线（定妆照锚定既有 + 视觉评审 #2479 + LoRA 绑定 #2622）
- 需求：同一角色跨镜、跨集可辨 —— 这是「多剧集能不能接上」的关键一条。
- 行为与验收：① 每个角色有且仅有一张**生效定妆照**（`portraitUrl`），缺锚定给出可见提示；
  ② 镜头按 `characterIds` 收集定妆照作为 `referenceImages` 上传，生图请求里能查到该字段；
  ③ **角色 ↔ 模型（LoRA）可绑定**（#2622 已落）：角色卡带 `loraName` / `loraStrength`
  （设计器下拉数据源 = 模型库 loras 目录）；提交时按镜头出场顺序收集全部绑定（同名去重），
  经标准契约口 `lora-name` / `lora-strength`（多槽依次 `-2`…）落到作者连线的 LoraLoader 端口——
  界面手动生图、自主 run 逐镜生图、成片逐镜视频共用同一份封装；工作流槽位不足时按序截断并回
  warnings，不静默丢；与 seed 口同款「连线才生效」口径，没连的工作流 unmatched 如实提示；
  ④ 视觉一致性评审可用（生图 rubric 对照定妆照）；定妆照评审量表 `characterPortrait-v1` 的单人主体 /
  全身立绘构图 / 无文字水印维度与生成端立绘约束（单人、全身站姿正面、纯色背景、角色设定图）同向对齐。
  ⑤ 自主 run 同样可达：拆镜时向模型要出场角色名，按已有角色名单匹配成 `characterIds`，
  匹配不到的名字在 run 日志点名；逐镜生图在镜头无自带参考图时按出场顺序注入各角色定妆照
  （identity 职责），镜头自带图时不抢槽位；建片时 `characterIds` 同步写入镜头 params 供连续性核对读取，
  拆出的分镜同时带齐五锚（同场景相邻镜逐字继承）、台词与尾帧接力来源（同场景 / 同角色 / 硬切才自动串链，`relay: "off"` 可关）。
  ⑥ 表演参考分图 / 视两路：生成表演参考视频时顺手抽中段代表帧写 `performanceFrameUrl`
  （旧数据只有视频时在角色定妆照阶段补抽）；逐镜生图只把代表帧按 `performance` 职责放进参考图槽，
  并在提示词标注「这是表演参考，只取神态与动作」，视频地址一律不进图片槽；
  成片逐镜视频阶段才拿整段视频走 `referenceVideos` 并带同一职责标注。
- 落点：`src/server/agent/run-engine-execs-script.ts`（自主分镜角色关联）、
  `src/lib/workshop/script-parse.ts`（角色名匹配共用规则）、
  `src/lib/workshop/acting-reference.ts` + `src/lib/workshop/reference-roles.ts`（定妆照收集与回落）、
  `src/lib/workshop/portrait-prompt.ts`（定妆照立绘约束与默认竖版 2:3 口径）、
  `src/server/agent/run-images.ts` + `src/lib/comfyui/firstframe.ts`（自主生图注入）、
  `src/server/film/acting-reference.ts` + `src/server/film/tail-frame.ts`（表演参考视频与中段代表帧）、
  `src/server/film/film-shot.ts` + `src/server/film/orchestrator.ts`（成片逐镜视频注入整段表演参考）、
  `src/lib/workshop/character-loras.ts`（按出场顺序收集 / 去重）、
  `src/lib/workshop/types.ts`（角色字段）、
  `src/components/workshop/CharacterDesigner.tsx` + `hooks/use-character-lora-options.ts`（绑定 UI）、
  `src/lib/workflow/workflow-exposed-params.ts` / `workflow-param-classes.ts`（契约口与多槽序号）、
  `src/lib/workshop/workflow-encapsulation.ts` + `workflow-encapsulation-loras.ts`（值映射与截断 warnings）、
  `src/components/workshop/ShotStudio.tsx` / `hooks/use-workshop-generation.ts` /
  `hooks/use-shot-studio-generation.ts`（提交收集）

#### FR-QA-03 分镜质量口径

- 状态：已上线（三条只读检查 + 低草图预览 + 审批停点；镜头级审批 UI 按钮：分镜阶段「批准/驳回」写回 `Shot.approved`，不触发提示词重算）。
- 提示词覆盖口径：「润色 / 手改」写入的 `shot.prompt` 带 `promptOverridden` 保留，改描述 / 景别 / 出场角色后恢复模板派生。
- 需求：镜头表可执行：指向存在的角色、提示词随输入变化、时长可用；正式生图前有廉价试错层与镜头级批准停点。
- 行为与验收：① 每镜的 `characterIds` 都指向存在的 `Character`（指向不存在 = 红）；
  ② 改场景 / 角色 / `skill` 任一输入后重跑，提示词必须变化（提示词与描述逐字相同 = 红）；
  ③ 镜头时长之和与成片目标时长同量级（全为 0 或空 = 分镜不可用）；④ 镜头顺序可回读不丢；
  ⑤ `Shot.approved === false` 的镜头不进正式生图，全部未批准时规划器停在 `storyboard` 等点头
  （缺省视为已批准，老分镜不突然停摆）；⑥ 每镜可出一张低草图（`previewUrl`，0.25M 预设），与正式图共用同一份提示词 / 角色标注 / 参考图 / 种子，种子写回 `Shot.params.seed`；已有草图且带种子时复用，旧草图缺种子则重出（重出失败清掉无法配对的旧草图）；失败只记缺失不影响正式生图；
  ⑦ 帧级评审（ISSUE #5502）：批注可锚到帧号 / 时间码 / 区域 / 台词，驳回与返修必须选原因模板并写必填说明，
  通过不需原因；结论写回 `Shot.review` 并驱动 `approved`（驳回/返修为 false）；评审报告可导出 CSV（逐镜结论 + 原因 + 未决批注数）。
  AI 只能提建议，终审由人签字（本机单用户形态下署名取当前操作者）；
  ⑧ 镜头版本（ISSUE #5503）：可「存一版」（原因必填、版本号严格递增）、锁定定稿（锁定版不能继续派生）、
  两版结构化 diff（提示词 / 参考图 / seed / 模型 / 结果图等键路径）、回滚（复制目标快照为新版本，不抹历史）、
  分支试拍（独立 branch 栈，不污染主线）。当前落本机版本库；项目内 JSON 列迁实体属 G-PROJ。
  ⑨ 自主链路的逐镜生图在昂贵出图前复核分镜质量，判据分 `blocking` 与 `warning`：无分镜、
  全部镜头无角色、镜头引用不存在的角色、镜头时长之和为 0、越轴与总时长量级偏差（与目标差 5 倍以上或不足 0.2 倍）
  属致命项 ⇒ 阻断本轮生图并把 run 落 failed，错误与日志逐条列出问题；提示词与描述相同、台词超语速、
  景别同档等仅记 warning、不阻断；界面手动路径仍只提示，不因质量口径被拦截。
  ⑩ 提示词覆盖：AI 润色或手改写入的 `Shot.prompt` 置 `promptOverridden: true`，
  后续重算（描述 / 景别 / 角色等任何 patch）保留该 prompt、仍重算 negative / params；
  改描述 / 景别 / 出场角色时清除标记并恢复模板派生；服务端 `rebuildShotPrompts` 与 MCP
  `workshop_set_storyboard`（仅在显式 `promptOverridden: true` 且带非空 `prompt` 时保留）同口径，
  最终生图请求使用覆盖后的 prompt。
  ⑪ 草图保真：草图只降清晰度（0.25M，保留正式目标画幅比例）、采样步数沿用工作流默认，
  不另换种子 / 参考图；审批界面写明清晰度与步数差异，避免「按草图批准、正式图却另一张」。
  ⑫ 镜号统一 1 起：自主 run 拆镜与界面 planner / 剧本拆分共用同一序位（`Shot.index` 从 1 起），
  界面、评审文本、导出与 MCP 回包一律经 `shotLabel` 取展示镜号；历史 0 号旧数据兜底为第 1 镜，
  不再出现「镜号 0」。
  ⑬ 分镜 schema 产出 `screenDirection` 与 `axisSide`（提示词要求逐镜填写；同场景相邻镜轴线侧保持一致、
  除明确叙事动机外不反转视线方向），解析与落库透传两字段，使 180° 轴线与景别判据有真实输入；
  `autoReview` 开启时，首版分镜若命中可修复问题（越轴、总时长量级偏差、相邻景别同档）带问题清单
  有界定向重拆一次并保留修正版，重拆后仍有阻断在 run 摘要写明；MCP 写分镜回包的质量结论与 run
  路径共用同一出口（含越轴与目标时长量级判据）。
  ⑭ 自主 run 拆镜不再写死空 `sceneId`：按场景标题匹配并传入场景，`row.scenes` 为空时从剧本解析场景并随
  分镜写回（生成 / 改写剧本同批写回 `scenes`）；先收口连续性五锚再拼提示词，`buildShotPrompt` 的
  空间段并入地理 / 时段 / 氛围锚、光线段采用光照锚、参考段并入服装锚，相邻镜锚一致时这三段逐字一致；
  回归用例断言 run 拆出镜头的 `sceneId` 非空率与场景标题可解析率均为 100%（`run-engine-script-quality.test.ts`
  与 `prompt-builder.test.ts`）。

#### FR-QA-04 生图质量口径

- 状态：已上线（视觉评审 #2479 + 原样重跑 #2481 + 自动优选 #2612）
- 需求：关键帧可复现、可追溯，且失败能只重跑失败项。
- 行为与验收：① 同一 seed + 同一工作流 + 同一参考图重跑产出一致（复现性可验；
  **本地 ComfyUI 通道**判此条，API 直连通道在上游声明同 seed 确定性时才判）；
  ② 每张图能追回 `taskId` 与参数快照；③ 只重跑失败镜，已完成的不被动
  （历史面的任务级重跑**已改防误触形态**：#2481 的 `task.retry` 曾按原行
  `execPayload` + 参数 / 参考图原样新建 QUEUED 行、只放行终态任务——
  #4841 起历史页「重试」改为把参数折成载荷带到「测试模型」统一输入预填，
  由人确认后点「生成」才真正重跑（见 FR-GN-05）；`task.retry` 端点唯一的
  消费方就是历史页直调，已随 #4841 退役；带修改的重跑见 FR-QA-09）；
  ④ **自动优选（抽卡 N 选 1）**可用（#2612 已落）：镜头卡「抽卡 ×N」（2~4）
  连发 → `run.autoselectShot` 逐张按生图 rubric 视觉评审 → 均分最高者上镜
  （服务端不直写 imageUrl/taskId，赢家经镜头草稿回写，字段所有权见 #2615；
  赢家判定落 `shot.imageReview`）。
- 落点（现状）：`src/server/agent/review.ts`（`autoselectShotImage` 编排 + 评审内核）、
  `src/components/workshop/ShotStudio.tsx`（抽卡入口）、
  `src/lib/production/run-client.ts`（封装）

#### FR-QA-05 生视频质量口径

- 状态：已上线（质检判据 / 返修队列 / 生视频后独立审批停点；实测读数与视频评审接进自主 run；口型通道与「口型与对白」质检项）；**片段级人审能否掉一条仍未实现**。
- 返修出口与 FR-QA-10 硬一致性门禁共用（`src/lib/workshop/qc-report.ts` 的 `groupQcReports`）。
- 需求：片段首帧即关键帧、时长与分镜一致、片段级可重试可审批；有对白的镜头嘴部运动由对白音轨驱动，而不是后期贴音。
- 行为与验收：① 首帧确实是 `Shot.imageUrl`（是图生视频，不是文生视频另起一张）；
  ② `clipStatus` 有终态、失败可单独重跑；③ 片段时长与分镜设定一致（差一个数量级 = 参数没传进工作流）；
  ④ 合成前所有镜头 `clipUrl` 非空；⑤ 片段级审批（人能否掉一条片段）⇒ 当前未实现；
  ⑥ 可量化质检项（首帧一致 / 身份相似度 / 闪烁 / 肢体畸变 / 运动符合度 / 时长偏差 / 口型与对白 / 视频评审结论）按阈值判；
  自主 run 的 `review_videos` 动作对每支片段落实测读数：ffprobe 时长、首帧与定稿图 dHash 汉明距离、
  相邻抽样帧差分闪烁分，并抽五帧做多模态评审补角色相似度 / 畸变 / 运动评分；外部评测读数仍可写 `Shot.videoQC`；
  ⑦ 缺读数落「没量到」——既不冒充通过、也不判失败，面板明示「未实现或尚未评测」，不用计划时长冒充实测时长；
  ⑧ 失败项进返修队列并阻断「去合成」，只有达标（没量到不阻断手动合成）才放行；自主 run 的视频质检闸对未通过
  或没量到的片段一律停在人工停点（`approvalMode=auto` 也不跳过），人工 approve 后按当前已评 rev 放行；
  ⑨ 生视频后有独立停点（`render_videos` / `review_videos`→`video`），与成片合成（`render_film`→`render`）分开；
  ⑩ **口型通道**：镜头有 `audioUrl` 且配置了口型工作流时，工坊 MCP、自主 run 与成片管线的逐镜
  生成都走口型通道（`Shot.videoVia=lipSync`，任务可追到 `{{audio}}` 音频）；缺对白、未配工作流
  或本镜关闭口型时回落图生视频，并在 `Shot.lipSyncNotice` / 影片日志里给出可见提示，不阻断后续阶段。
  口型工作流可按影片配置 `film.lipSyncWorkflowId`（成片视图下拉只列工作流库里带 `{{audio}}` 占位的视频
  工作流；缺省回落项目默认 / 全局 `lipSyncWorkflow`）；逐镜开关 `Shot.lipSync = auto | on | off`
  （缺省 auto = 有对白且配了口型工作流才走口型；off 强制走图生视频），成片右栏可逐镜切换。
  成片合成日志与交付自检汇总「N 镜有对白但未走口型通道」读数（交付自检同时给出口型覆盖 x/y）。
  「口型与对白」只在带对白的镜头上要求读数，缺评测分落「没量到」。

#### FR-QA-06 合成质量口径

- 状态：已上线（ffprobe 产物闸、逐镜配音混音、TTS 任务回写、项目默认 TTS / 角色 voiceId 贯通自主 run 建片、BGM 曲库与音量 / 淡入淡出 / 循环、统一 loudnorm 响度读数、交付承诺/观感自检、独立字幕轨（台词唯一来源 / 一句一条 / 词轴对齐 / 样式预设 / 校对页签 / 单独重烧）与烧录失败显性化）。
- 需求：成片可交付：能播、时长对、缺镜不可合成、有黑帧 / 静音校验；有配音的镜头对白轨按起点对齐、与 BGM 分开混，静音镜可缺席。
- 行为与验收：① 产出文件能播，时长按同一条转场时间线计算——默认每镜硬切，仅成片首镜淡入、末镜淡出各 0.5 秒（整片级，不是逐镜）；
  逐镜 `transition` 真正生效：`cut` 直接拼接、`dissolve` 相邻两镜 0.5 秒叠化（`xfade`，占下一镜开头）、`fade` 镜间插 0.4 秒黑场；
  尾帧接力链上的镜头强制 `cut`；硬切时相邻镜头之间无淡变黑场；
  ② **缺任一镜头的 `clipUrl` 时不可进入合成**（不是合成出一部缺镜的片）；
  ③ 合成失败能定位到「哪一镜没就绪」；④ 成片有基础校验（黑帧 / 静音 / 分辨率不符）；
  ⑤ 工坊阶段⑥（客户端清单）与 `film`（服务端 MP4）**两条链路不混用**，且⑥有「去成片」的出口指引；
  ⑥ 成片默认过 EBU 响度归一（`loudnorm`），自检用 `loudnorm` 回读整片 LUFS 并写进质检日志；
  有对白 / BGM 却缺音轨时交付自检硬失败。自主 run 建片透传项目默认 `ttsWorkflowId` 与角色 `voiceId`
  生成逐镜配音载荷，默认带程序化 BGM。
- 落点（现状）：`src/server/film/compose-film.ts`（真合成）、
  `src/components/workshop/FinalComposer.tsx`（清单）

#### FR-QA-07 质量评审与评分闭环

- 状态：已上线（评分地基 #2477 + 剧本闭环 #2478 + 图像评审 #2479）
- 需求：让 FR-QA-01 ~ 06 的静态口径**可执行**——评审产出**维度化数字评分**
  （每维度 1~5 分 + 分值锚点 + rubric 版本号），判定与每轮分数落库留痕，
  收敛条件是「分数阈值达线」而不是只有过 / 不过；剧本、角色、分镜、生图四环节
  用**同一套判定形状**（`ReviewVerdict` 扩展），剧本补上评审位（当前完全不在评审面）。
- 行为与验收：① `ReviewVerdict` 带 `scores`（维度 → 分 + 一句话依据）与 rubric 版本，
  旧数据（无 scores）读作「未评分」不报错（**#2477 已落地**：`review-types.ts` +
  `review-rubrics.ts`）；② `run.reviewScript` 可用，判定写回 `production` 的
  `scriptReview` 列（**#2477 已落地**：列 + 执行器 + 路由 + 轮次历史）；③ 剧本 /
  角色卡 / 分镜各有一张 rubric（每分值有锚点描述），评审温度走 `temperatureByTask`
  的 `review` 档（**#2477 已落地**：`TASK_TYPES.review` + 路由白名单 + 评审器接入）；
  ④ run 引擎按「低分维度定向改写 → 再评」
  迭代，有界收敛（复用 `REVIEW_MAX_RETRY` 的有界思路），每轮分数可回看（分数曲线可查）
  （**#2478 已落地**：引擎 `review_script` / `revise_script` 两动作——剧本指纹
  （`scriptDigestOf`）≠ 评审收口快照即待评审，人改剧本同判据触发（人机接力）；达标 =
  pass 且维度均分 ≥ `SCRIPT_REVIEW_SCORE_THRESHOLD`；改写前旧版留档到独立的
  `scriptRevision` 表（缺省保留最近 30 版，环境变量 `COMFY_SCRIPT_REVISION_LIMIT`
  可调，旧 `scriptReview.revisions` 的 JSON 留档首次访问一次性迁入）；分镜联动 = `storyboardScriptDigest` 落后即重排
  分镜（FR-QA-01「改剧本重跑分镜，镜头描述随之改变」的执行面）；工坊剧本面板
  「AI 评审剧本」入口（分数条 + 轮次曲线 + 按意见改写）；MCP 侧评估结论：本轮不暴露
  `workshop_review_script` / `workshop_revise_script`——MCP 工坊会话与 production
  统一项目仍是两套存储，评审执行器落在 production 列而 MCP 工具层只有 sessionId 语境；
  外部 AI 打磨走 run 控制面（`FR-AG-05` 的缺口另立））；
  ⑤ 视觉评审可用（#2479 · P8-2 已落）：生图后按生图 rubric 打分（与提示词对齐 /
  角色一致性对照定妆照 / 构图景别 / 画面瑕疵），判定写回 `shot.imageReview`；自动 run 的
  `review_shots` 升级为「文本 + 图」双裁判（图没过 = 不过），不合格自动走 `gacha` /
  `reprompt`：重出统一经 `applyShotRedo` 写入新的随机 `params.seed` 并清掉旧草图（草图与正式图仍共享本轮种子），
  连续抽卡不会再沿用旧种子复现同图；抽卡达 `REVIEW_MAX_RETRY` 上限后自动改写提示词重出一次，仍不过转人工；
  出图前文本评审前移：分镜拆完后、生图之前先跑 `review_storyboard`（文本评审）——
  通过记 `storyboardPassedRev` 后交给 `render_images`，出图后的 `review_shots` 对已通过
  的 rev 跳过重复文本评审、只做视觉评审；未通过先 `reprompt` 改写提示词并把新 rev 记入
  `storyboardReviewedRev` 再出图（`reprompt` 不再只吃文本意见：`revisePrompt` 合并
  `imageReview.issues`（优先）与 `review` 的缺陷及建议）；
  评审本身失败（文本 / 视觉抛错）记为未评审并停在人工停点，不冒充通过且写日志；
  ⑥ 评测量表数据化：`src/lib/production/review-rubrics/*.json` 带 `version` / `appliesTo` / 硬维度阈值，
  加载即校验；`type: "animation"` 默认选 `shotImage-anime-v1`（脸部完整度 / 线条 / 角色一致性 / 手部 /
  透视与背景美术 / 赛璐璐着色六维），硬维度（脸部 / 手部 / 角色一致性）低于阈值即判不过，旧判定的
  `rubricVersion` 仍可回看；**六个评审对象各有动漫专属量表**（`script-anime-v1` / `shot-anime-v1` /
  `character-anime-v1` / `characterPortrait-anime-v1` / `characterThreeView-anime-v1` / `shotImage-anime-v1`），
  都带 `appliesTo: ["animation"]` 与硬维度（剧本：篇幅节奏 / 可拍性 / 关键姿态；分镜：关键姿态 / 景别与机位角度；
  角色卡：设定具象度 / 配色；定妆照：脸部完整度 / 与角色卡一致；三视图：三视图比例 / 发型与瞳色），
  项目 `type = animation` 时各阶段按 `appliesTo` 自动选中，剧本评审入口的维度名也按项目类型取表；
  分镜的景别与机位角度**拆成两个字段**（`shotType` 景别 + `cameraAngle`：平视 / 仰拍 / 俯拍 / 顶拍 / 斜角），
  「低角度特写」可表达、可评审（老数据的 `poi` / `pod` 由归一器拆进 `cameraAngle`）；
  ⑦ 视觉评审不再回落主文本模型：`getVisionLLMConfig` 只选显式声明图片输入的启用模型，没有可用多模态
  模型时返回 null 并抛可行动错误（去「设置 → 模型适配」勾图片输入 + 示例模型），run 侧记为未评审并停在
  人工停点；角色卡文本评审作为 run 的 `review_characters` 动作（复用 `reviewContent(..., "character", ...)`），
  定妆照 / 三视图渲染后各跑一次 `characterPortrait` / `characterThreeView` 视觉评审，不过则走
  `redo_character` 有界重做，次数耗尽转人工；资产判定写回 `character.portraitReview` / `character.threeViewReview`；
  ⑧ 剧本历史版本：AI 改写前与回退覆盖前均写入独立 `scriptRevision` 表（`id / projectId / at / reason / markdown / reviewSnapshot`，
  缺省保留最近 30 版，上限可配）；工坊剧本阶段新增「历史版本」页签，列出版本列表与「当前 vs 选中版本」并排行级差异
  （增删高亮），可回退到任一版本；回退写回选中版本并作废当前 AI 评审与人工裁决（`scriptReview.invalidatedAt`、
  `review/history/humanVerdict` 清空，run 的剧本评审指纹清空待复评），且回退前版本已留档可「撤销回退」；
  `run.scriptRevisions` / `run.restoreScriptRevision`、`workshop.scriptRevisions` / `workshop.restoreScriptRevision`、
  MCP `workshop_list_script_revisions` / `workshop_restore_script_revision` 与 CLI
  `--script-revisions` / `--restore-script-revision <id>` 均可达同一份落库语义；
  验收：连续 4 次改写后 4 条版本记录都在（旧上限 3 不再截断），回退后剧本回到旧版且旧判定已作废、可再次回退撤销。
- 落点（现状）：`src/lib/production/review-types.ts`（判定形状 + `applyImageReview`）、
  `src/lib/production/character-asset-review.ts`（角色资产判定写回）、
  `src/lib/production/review-rubrics.ts` + `src/lib/production/review-rubrics/*.json`（默认量表、动漫专属 `shotImage-anime-v1` 与角色资产量表）、
  `src/server/agent/review.ts`（`reviewShotImage` / `reviewCharacterAsset` 执行器）、
  `src/server/agent/run-engine.ts` / `run-engine-execs-script.ts` / `run-character-refs.ts`
  （`review_shots` / `review_characters` 与角色资产评审接线）、
  `src/lib/llm/server.ts` + `src/lib/llm/vision-model.ts`（多模态 `messagesToWire` +
  `getVisionLLMConfig` 只选显式图片输入模型）、`src/lib/llm/prompts.ts` /
  `src/lib/llm/character-asset-prompts.ts`（视觉评审提示词）、
  `src/lib/production/run-types.ts` / `run-character-plan.ts`（剧本指纹与角色评审规划判据）、
  `src/components/workshop/ScriptReviewButton.tsx`（工坊评审入口）、
  `src/lib/production/script-revision.ts` + `src/lib/core/repository-script-revision.ts` +
  `src/server/agent/script-revisions.ts`（剧本历史版本纯逻辑 / 仓储 / 列表与回退服务）、
  `src/components/workshop/ScriptRevisionPanel.tsx`（历史版本页签与并排对比）

#### FR-QA-08 人工评分与校准

- 状态：已上线（#2480；角色卡裁决补于 #2623）
- 需求：人的判断**留痕且优先**——产物级人工评分 / 收藏，实体级人工裁决
  （approved / rejected + 理由）**优先于 AI 判定**；人评过的样本成为 AI 评审的校准基准。
- 行为与验收：① 镜头评审弹窗（`ShotReviewDialog` 内嵌 `HumanVerdictRow`）可直接
  给产物打分 / 收藏，评分可查（`taskImage.humanRating` / `isFavorite` 列；
  写侧端点 `task.setImageFeedback` 带归属校验——历史详情弹窗的评分 / 收藏入口
  **已撤**（#4841：任务详情回归纯查看），`ImageFeedbackRow` 与该端点随消费方
  一起退役，列与校准读数（读侧）保留）；② 人判废的镜头 / 剧本
  不因 AI 判过而放行进下一阶段（与 FR-AG-02「质量停点由人拍板」同口径）：人工裁决是
  **快照式**——镜头带 `rev`、剧本带内容指纹（`scriptDigestOf`），快照与当前内容一致
  才新鲜生效（人再改内容 → 裁决自然失效）；人通过且新鲜 → 定稿豁免 AI 评审，
  人否决且新鲜 → 即使 AI 已定稿也拉回评审循环（达 `REVIEW_MAX_RETRY` 上限保留，
  人的出路是改内容后重新纳入或点通过放行）（规划器 `run-types.ts` +
  引擎 `run-engine.ts`；端点 `run.setHumanVerdict` / `run.setScriptHumanVerdict`）；
  ③ 按维度聚合「人评分 vs AI 维度分」的偏差读数（只读）：人评 0~5 → 1~5 映射
  （达线口径 `HUMAN_PASS_THRESHOLD`），MAE / 判定一致率 / 按维度偏差
  （`review-calibration.ts` 纯函数 + `run.reviewCalibration` 端点，读数内嵌镜头
  评审弹窗），作为调 rubric 提示词的依据；④ 图像评审（FR-QA-07⑤）达上限转人工时，
  落到本条的裁决入口（`ShotReviewDialog` 内嵌 `HumanVerdictRow`）而不是无处可去。
- 角色卡裁决（#2623）：角色卡评审弹窗内嵌同一 `HumanVerdictRow`，否决时可选
  `reextract`（按剧本 + 角色名 + 理由重抽单张角色卡，清旧定妆照 / 表演参考 / 三视图）或 `rewrite`
  （据理由定向改写字段，保留人工微调）；两条都 `rev +1`，旧裁决随 rev 失效。
  视觉字段变化时所有派生资产一起失效并重置三视图完成位，避免旧脸三视图继续注入后续生图。
  规划器自动评审下把「人否决且快照新鲜」的角色纳入 `redo_character`，人通过且新鲜
  则跳过返工。端点 `run.setHumanCharacterVerdict`，写回
  `applyHumanCharacterVerdict`；角色 `rev` 由工坊编辑 / AI 润色递增。
- 边界：人工裁决覆盖**镜头、剧本与角色卡**；收藏复用 `taskImage` 字段，`favorite`
  表仍只挂模型库。
- 落点（现状）：`src/lib/production/review-types.ts`（`HumanVerdict` 形状 + 宽容解析 +
  `applyHumanVerdict` / `applyHumanRating` / `applyScriptHumanVerdict`）、
  `src/lib/production/review-calibration.ts`（校准纯函数）、
  `src/lib/production/run-types.ts`（规划器人工裁决优先）、
  `src/lib/production/review-calibration.ts`（校准纯函数）之前的落点不变，
  `src/components/workshop/HumanVerdictRow.tsx`（共享裁决 + 星评行；
  历史页评分 / 收藏组件 `ImageFeedbackRow` 与写侧端点
  `task.setImageFeedback`（含仓储方法 `patchImageFeedback`）已随 #4841 删除）

#### FR-QA-09 带修改的重跑（局部重绘 / 放大）

- 状态：**已上线**（入口在镜头编辑器「局部重绘与放大」分区，以及项目设置
  「成片规格」的「交付前放大到目标分辨率」；`task.parentId` 追溯链路保留）
- 需求：图「方向对、局部有瑕疵」时不必整张重抽——定稿图上可发起**局部重绘
  （inpaint）**与**放大（upscale）**，两者都是「带修改的重跑」，走既有 task 链路。
- 现状与验收：
  - 镜头编辑器对已有定稿图的镜头提供「局部重绘」（在图上拖框选区域 + 可选新提示词，
    生成黑白蒙版 PNG 并上传到 ComfyUI 输入目录）与「放大 2× / 4×」；工作流只从
    工作流库按声明模式选取（`Inpaint` / `Upscale`），不内置硬编码模板。
  - 新任务带 `parentId` 指回原任务，局部重绘带 `mask`（已上传文件名）与
    `maskRegion`，放大带 `upscaleFactor`；成功后新图写回镜头并把
    `parentTaskId → taskId` 记进 `Shot.reworkHistory`，原任务行不动。
  - 成片规格新增「交付前放大到目标分辨率」：勾选后合成阶段按 lanczos 重采样到
    当前规格的 `W×H`，交付自检（ffprobe 质量闸）核对成片分辨率等于该目标值。
  - 历史任务详情弹窗仍保持纯查看（重绘 / 放大入口在镜头编辑器，不在历史弹窗）。
- 落点：`src/lib/workshop/shot-rework.ts`（模式筛选 / 蒙版矩形 / 追溯入参 / 历史）、
  `src/components/workshop/ShotReworkSection.tsx` 与
  `src/components/workshop/hooks/use-shot-rework.ts`（入口与上传 / 任务观察）、
  `src/lib/film/film-output.ts` 与 `src/components/studio/project-canvas/ProjectFilmOutputSection.tsx`
  （成片交付前放大）、`src/server/film/compose-film-prepare.ts`（lanczos 合成）、
  `src/server/db/schema.ts`（`task.parentId`）与
  `src/components/studio/canvas/ProjectOutputsMetadataSheet.tsx`（来源任务展示）

#### FR-QA-10 硬一致性门禁与角色 / 场景 / 道具圣经

- 状态：部分实现：角色卡归一为圣经资产、生成前锚点检查、生成后色板直方图命中、
  提示词合规、面板与 MCP 只读读数已接；人脸 / 道具 / 画风 embedding 评测器未实现，读数与面板明示「未实现」。
- 需求：让视觉一致性从「看图打分」升级为可量化、可阈值化、可自动返修的硬门禁，防换脸 / 换衣 / 换道具 / 场景漂移。
- 行为与验收：① 角色 / 场景 / 道具圣经是结构化资产：三视图 / 表情包 / 服装套装变体 / 色号 / 道具正反面 / 场景空间图，
  可被系列 / 集 / 镜头**引用**（返回资产本体，不复制字段）；本轮角色卡经 `normalizeBibleAsset` 落资产与锚点，
  道具 / 场景实体化仍属后续；
  ② 生成前做约束检查：本镜声明使用哪些锚点，缺资产或数据模型已支持的结构锚点给可读提示并进返修队列；
  表情包锚点因数据模型无对应字段明示「未实现」，不按缺锚点阻断；
  ③ 生成后按色板直方图命中阈值评分（阈值可配置且版本可追溯）；角色人脸 embedding 相似度 /
  道具出现检测 / 画风 embedding 漂移尚无评测器，明示「未实现」，**不产出伪造分数**；
  ④ 不达标进返修队列，与 FR-QA-05 生视频质检**共用出口**（`groupQcReports`），结果按镜头可追溯；
  ⑤ 缺图 / 解码失败落「没量到」并附可读原因，与「未实现」分开表达，两者都不冒充通过也不判失败；
  ⑥ 分镜评审叠加 `promptLintIssues` 核对视觉圣经 / 额外负面词是否仍在提示词里；
  ⑦ 只读 MCP `workshop_check_consistency(sessionId)` 与界面面板消费同一份读数；纯函数判据与读数生产者均有单测。
- 落点：`src/lib/workshop/consistency-bible.ts`（资产 / 锚点模型与引用解析）、
  `src/lib/workshop/consistency-measure.ts`（色板直方图命中与能力缺口声明）、
  `src/lib/workshop/consistency-gate.ts`（锚点检查 + 阈值评分 + 队列）、
  `src/lib/workshop/qc-report.ts`（与生视频质检共用的报告 / 队列出口）、
  `src/lib/production/prompt-lint.ts`（提示词合规判据，接进 `src/server/agent/review-parts.ts` 的分镜评审）、
  `src/server/workshop/consistency-check.ts`（会话 / 项目读数生产者）、
  `src/server/mcp/workshop-consistency-tool.ts`（MCP 只读工具）、
  `src/components/workshop/ConsistencyPanel.tsx` 与 `ConsistencyCheckSection.tsx`（面板与挂载容器）。
  数据库圣经实体化属后续，不在这里暗改列。

---

## 17. AI 操作者（FR-AG）

> AI 与人是**对等的操作者**（[overview §2.2](overview.md)）。
> 与 `FR-WP-07 / FR-WP-08` 的分工：那两条是**工坊内**的服务端编排与自主 run；
> 本域是**跨入口**的 AI 操作者契约。

#### FR-AG-01 双操作者同一能力面

- 状态：已上线（#2482 补齐最后一格：MCP 会话绑定界面项目）
- 需求：人与 AI 读写**同一份状态与产物**，不存在第二套真值。应用内不再内置对话式指挥工具
  （原右下角「创作指挥 Agent」浮层 / `/api/agent/chat` / `lib/agent` 已移除，对应 #6935）：
  AI 指挥统一走对外暴露的 `pnpm agent:film` CLI 与工坊 MCP（stdio / HTTP），双操作者仍共享同一份真值。
- 行为与验收：① 人在界面改了镜头，AI 接着跑读到的是改动后的版本（同一 `production.id`
  两侧读出一致的 `shots`）；② AI 改了内容，界面刷新后可见（不需要重开应用）；
  ③ MCP 会话与界面**共享**：每个会话绑定一个 proj_*（缺省新建、可显式绑定既有项目），
  内容权威读在 production——`workshop_get_session` 读到的就是界面侧同一份；
  归属口径：userId 显式给必须存在，缺省落本机最早创建的用户。
- 落点：`src/server/workshop/production-bridge.ts`（桥：建/绑项目 + 内容读写）、
  `src/server/workshop/repository.ts`（get 读 production、update 写 production）、
  `src/server/mcp/workshop-mcp.ts`、`src/server/api/routers/run.ts`、
  `src/components/workshop/hooks/use-workshop-pipeline.ts`

#### FR-AG-02 自主编排含独立视频阶段与审批停点

- 状态：已上线——独立视频阶段、视频质检动作 `review_videos`、片段级审批停点与合成前独立停点均已落地；工作流选型决策日志与成本快照已上线
- 需求：自主成片的计划里有**独立的视频阶段**，并在关键节点有**人工审批停点**；
  AI 能全自动执行，但**不能自己判定质量**。
- 行为与验收：① 计划步骤里存在独立的 `render_videos`（不是合并进 `render_film` 一步触发），
  分镜规划后、生图前先有零成本的 `review_storyboard` 文本评审（未通过先改写提示词再出图）；
  `autoReview` 开启时对首版分镜的结构化质量问题（越轴 / 时长量级 / 相邻同景别）另做一次有界定向重拆，
  问题清单随重拆提示词下发；
  ② 三个停点（生图后 / 生视频后 / 合成前）各自可停：分镜批准停点、视频片段逐镜审批
  （默认 pending，可批准 / 驳回并写驳回理由；全部通过才推进，有驳回只重出被驳回镜头并回到审批）、
  片段全通过后停在 `render` 等一次合成前确认；`approvalMode=auto` 可自动跳过人工片段与合成前停点，
  但仍保留视频质检硬闸：片段未质检、未通过或没量到时停在 `video` 人工停点（reason 逐镜写明原因），
  人工 approve 写 `videoQcAcceptedRev` 放行当前已评 rev，重出片段后旧放行失效并重新质检；
  ③ 任一停点可「重出单镜」（`regenerateShot` / 成片 `retakeRejected`）而不回退整条链路；
  ④ 质量停点**默认停**（`approvalMode` 缺省 `stage`，不默认放行）；
  ⑤ 建片时把「用了哪个工作流、候选、来源（用户/推荐包）、帧数/fps/尺寸成本快照」写进影片日志与镜头参数，
  失败复盘可查，但不替用户改选、不内置模板；服务端入队时接不下去的参数（`unmatched`）
  写入任务参数 `warnings`，并透传到 run 摘要 / 影片日志 / MCP 回包，不静默沿用默认值；
  ⑥ `render_videos` 部分镜头失败时**复用同一条影片、只重跑失败镜头**（已成功镜头保留不重出），
  每镜最多 3 次尝试（含首次）、失败后指数退避 2s → 4s 自动重试；缺工作流 id / 缺首帧 /
  工作流不存在等前置条件失败一次判失败，错误写明镜头、原因与「不会自动重试」并保留影片；
  用满 3 次判失败并写明已达上限；失败原因落 `filmShot.params.videoError` / `videoNonRetryable`；
  ⑦ 片段决定随成片镜头 `params` 落 `clipDecision`（pending / approved / rejected）与
  `clipRejectReason`，成片工作室右栏逐镜批准 / 驳回 / 只重出这一镜，run 与成片仓共用同一套判据。
- 落点（现状）：`src/lib/production/run-types.ts`（`render_videos` / `review_videos`、`videoShotRev` / `videoReviewedRev` / `videoQcAcceptedRev` 与 `videoAttempts` 快照、视频质检闸、片段审批与合成前规划）、
  `src/server/agent/run-video-review.ts`（`review_videos` 实测 + 五帧评审写回）、
  `src/server/film/video-qc-measure.ts`（ffprobe 时长 / dHash 汉明距离 / 帧间差分闪烁分）、
  `src/lib/film/clip-approval.ts`、`src/lib/film/video-retry.ts` + `src/server/agent/run-video-retry.ts`（失败分类与重试判决）、
  `src/server/agent/run-videos.ts`（复用影片只补失败镜头、次数与退避、被驳回镜头重出）、
  `src/server/agent/run-engine.ts`（`execVideos` 起片不合成、`execFilm` 对同一份影片合成）、
  `src/server/film/orchestrator.ts` / `film-watch.ts`（`skipCompose` 透传、失败原因落盘与部分失败收口）、
  `src/server/api/routers/film.ts`（`setClipDecision` / `retakeRejected`）、
  `src/components/studio/film/FilmStudioShotFields.tsx`（逐镜片段审批）、
  `src/server/api/routers/run.ts`（`approve` / `reviewShot` / `regenerateShot`）

#### FR-AG-03 Skill 驱动的阶段策略

- 状态：已上线
- 需求：阶段的风格提示词 / 负向词 / 参数 / 评审阈值 / 重试与候选张数 / 定妆照张数由 **skill**
  决定；动作规划仍沿用现有 run 引擎状态机，skill 在参数层驱动各阶段执行器。
- 行为与验收：① 同一项目选两个不同 skill 跑 run，分镜提示词与逐镜生图负向词 / 画幅随 skill
  不同，动作序列不变（回归：`src/server/agent/run-engine-skill-policy.test.ts`）；
  ② 内置三条动漫阶段 skill（赛璐璐 TV 动画 / 三渲二 / 竖屏漫剧）携带风格模板、负向词、
  `reviewThreshold` / `maxRetry` / `candidateCount` / `portraitCount` 与画幅参数；新增一种风格
  **不改代码**（用户 skill 记录或导入 `SKILL.md` 后 run 立即可选可用，界面风格库提供导入 /
  导出入口），`run.start` / CLI `--skill` / MCP `workshop_run_to_next_stop` 贯通 `skillSlug`；
  ③ 阶段策略解析优先级为阶段覆盖 > skill 根配置 > 项目默认；未指定 skill、skill 缺失或未覆盖
  某阶段时 `source` / `fallbackReason` 明示回落原因，缺失 skill 写 warn 日志（生图同时进
  warnings），不静默用默认值；
  ④ skill 风格约束从剧本生成、角色提取、分镜规划 / 逐镜提示词、角色定妆照 / 三视图，
  到逐镜生图与成片风格锚（`styleSlug` 优先取 `skillSlug`）全链路注入；模型选择与评审阈值 /
  重试上限由策略覆盖（缺省仍回落既有默认）；
  ⑤ 技能包导入导出对齐 Agent Skills 开放规范（`SKILL.md` + YAML frontmatter
  `name` / `description` / `metadata.comfyapp` 与正文提示词），外部最简技能包也能安装；
  安装只创建用户 skill、不覆盖已有 slug（冲突 `CONFLICT`），导出产物可再次解析。
- 落点：`src/lib/production/skill-stage-policy.ts`（阶段策略纯函数，绑定链在 `skill-policy.ts`）、
  `src/server/agent/run-skill-policy.ts`（run 侧加载与回落）、
  `src/lib/skills/skills-seed-anime-stage.ts`（三条内置阶段 skill）、
  `src/lib/skills/skill-package.ts` + `src/server/api/routers/skill.ts`（`SKILL.md` 导入导出）、
  `src/server/agent/run-engine-execs-script.ts` / `run-images.ts` / `run-character-refs.ts` /
  `run-engine-execs-shot.ts` / `run-film-options.ts`（阶段执行器接入）、
  `src/components/agent-run/RunControlBarSections.tsx`（启动面板 Skill 选择）、
  `src/components/studio/styles/`（风格库导入 / 导出）

#### FR-AG-04 MCP 工具面覆盖六阶段 + 一键跑完

- 状态：已上线
- 需求：六阶段各有对应 MCP 工具；自主成片可**只用 MCP** 启动并全程管理（开始 / 状态查询 /
  有界等待 / 暂停 / 继续 / 批准 / 取消 / 重出单镜），一键运行复用既有 run 引擎；
  长片批量工具不再产生每镜两次以上的工具往返。
- 行为与验收：① 六阶段工具齐备（`workshop_generate_image` / `workshop_submit_video`
  支持 `shotIds` 批量与 `only: "missing" | "stale"` 过滤，`workshop_poll_task` /
  `workshop_poll_video` 支持批量，逐镜返回 `{ ok, failed: [{ shotId, error }] }`；
  视频提交回包 `taskId` 为成片 id 并带 `pollWith: "workshop_poll_video"`，
  `workshop_poll_task` / `workshop_get_task_status` / `workshop_cancel_task` 都能按该 id
  查询 / 取消（不再误报「任务不存在」）；`workshop_poll_video` 支持 `waitSeconds`（0–60）
  有界等待，`poll_task` / `poll_video` 超时回 `pending: true`、当前进度与 `nextPollSeconds`
  建议间隔（不是失败，可继续等）；
  ② 自主成片起 / 管：`workshop_start_run` 薄封装应用内 `run.start`（与界面 / CLI / tRPC
  同一份 run），入参覆盖 `approvalMode` / 图与视频工作流 / `skillSlug` / 视觉圣经 / 负向词 /
  画幅 / 帧率 / TTS / 预算等，默认立即返回 `runId`（兼 `handle`）与当前 run，不阻塞；
  带 `wait=true` 或 `waitSeconds`（1–60，默认 50）时复用有界轮询等到下一停点，超时回
  `pending: true`；`approvalMode=auto` + wait 可一键跑到终态。`workshop_control_run` 的
  `action` 覆盖 `pause | resume | approve | cancel | regenerate_shot`：前四者与 tRPC `run.*`
  共用 `runControlDecision` 写回同一份 `production.run`，`approve` 支持 `appendBudget`；
  `regenerate_shot` 需 `shotId` + `mode: gacha | reprompt`（可带 `newPrompt`），经应用媒体执行器
  转调同一重出执行器。`workshop_get_run_status` 保持只读并支持 `wait` / `waitSeconds` 续等；
  `workshop_run_to_next_stop` 与 `workshop_run_pause / resume / approve / cancel` 作为兼容入口
  保留：当前 run 仍在 `running` 时复用并继续等待，不重启 run、不清空审批停点 / 镜头裁决 /
  草稿与合成批准 / 视频重试账；到点未停回 `pending: true`，note 指向
  `workshop_get_run_status(wait=true, waitSeconds≤60)` 续等；stdio 经应用执行器启动同一份 run，
  应用内宿主拉起引擎；
  ③ `workshop_get_session` 支持 `include?: ("script" | "characters" | "scenes" | "shots")[]`
  投影（缺省只回镜头摘要：id / 序号 / 状态 / 有无图 / 有无片 / 有无音轨 / 评审结论，并含
  `description` / `sceneHeading` / `sceneId` / `shotType` / `cameraMove` / `dialogue` / `duration` /
  `characterIds` / `promptOverridden` / `motion` / `transition` / `lipSync` / `actionBeat` /
  `dialogueTiming` / `soundMood` / `notes` / `cameraFocalLength` 等创作字段），
  镜头支持 `shotOffset` / `shotLimit` 分页，`shotDetail: "full"` 才回镜头全文（含提示词与服务端状态）；
  ④ 工具清单与 `SERVER_INSTRUCTIONS` **一致**（含批量、投影与 `workshop_start_run` /
  `workshop_control_run` / `workshop_run_to_next_stop` 的推荐用法）；
  ⑤ 回归用例：`src/server/mcp/workshop-run-tool.test.ts` 覆盖 MCP 起 run → 状态工具看到
  running → 暂停 → 批准 → 终态 → 取消 / 重出单镜与 `wait` 续等；`workshop-mcp-batch.test.ts`
  覆盖 run 运行中再次调用 `workshop_run_to_next_stop` 不重启且保留 `runId` / 审批裁决 / 重试账。
- 落点：`src/server/mcp/workshop-mcp.ts`、`src/server/mcp/workshop-patch-tools.ts`、
  `src/server/mcp/workshop-mcp-parts.ts`、
  `src/server/mcp/workshop-run-tool.ts`、`src/server/mcp/workshop-run-input.ts`、
  `src/server/mcp/workshop-run-wait.ts`、`src/server/mcp/workshop-run-status-tool.ts`、
  `src/server/mcp/workshop-run-next-stop-tool.ts`、`src/server/mcp/workshop-session-projection.ts`、
  `src/server/mcp/workshop-media-batch.ts`、`src/server/workshop/orchestrator.ts`、
  `src/server/workshop/app-client.ts`、`src/server/api/routers/workshop.ts`

#### FR-AG-05 机器面可观测与干预

- 状态：已上线（控制面三入口对齐：界面 / CLI / MCP 同一组动词、同一份 run）
- 需求：AI 在跑什么、跑到哪、为什么停，人和外部 Agent 都**看得见、插得手**。
- 行为与验收：① `run` 控制面已提供 `status` / `start` / `pause` / `resume` /
  `approve` / `cancel` / `reviewShot` / `regenerateShot`（`src/server/api/routers/run.ts`）；
  ② 每个阶段有可读状态与停下的原因（不是只有一个「进行中」）；run 另带
  `currentStep` 活性状态（动作/开始时间/进度/说明）与 `source`（界面/CLI/MCP），
  界面可见「AI 正在做什么」；MCP 分阶段工具执行时上报 `liveActivity`（不改 run.status），
  同样在控制条/全局指示器可见；
  ③ MCP 侧提供 `workshop_get_run_status`（按会话绑定项目返回 run+action，含
  currentStep/source/log），可查运行中/停在哪一步/待审批/当前动作；控制面同批
  暴露 `workshop_run_pause / resume / approve / cancel` 四动词（转移裁决与
  tRPC 同一出处 `runControlDecision`，写回同一份 `production.run` 列；approve /
  resume 转入 running 后应用内宿主拉起引擎，stdio 宿主返回
  `engineKick=unavailable`，改走 CLI / 界面推进）；
  ④ CLI（`pnpm agent:film`）同批具备四个控制动词，与 `--idea` / `--status` 互斥；
  `--auto-approve` 在审批停点自动批准并继续观察（默认停点即退）；退码按终态可区分：
  `0`=done、`1`=failed、`2`=用法错误、`3`=超时、`10`=awaiting_approval、
  `11`=paused、`12`=cancelled；`--json` 输出始终带 `outcome` 字段；非 JSON 模式
  在停点直接打印「下一步该跑的命令」；
  ⑤ 干预只影响被干预的那一镜（不牵连已完成项）。
  ⑥ 系列 / 资产目录面与集归属接入机器面（ISSUE 7038）：`workshop_create_session` / `run.start` /
  `workshop_run_to_next_stop` 支持 `episodeId`（把项目挂到集，成片随集归档）；系列 / 集 /
  系列资产 / 资产库的最小 MCP 工具集与 CLI `--episode` 贯通，与界面共享同一份数据。
  ⑦ 成片参数贯通：`run.start` 接受 `visualBible` / `negativeExtra` / `styleSlug` /
  `size`（`{ ratio, clarity, multiple? }`）/ `fps` 并随 run 持久化（旧 run 行缺字段回落默认）；
  `execImages` 优先用 `run.size` 且把视觉圣经 / 负面并入逐镜生图提示词；`execFilm` / `execVideos`
  将这些参数传给 `createFilmFromProject`（风格锚并入逐镜提示词并落影片 `styleSlug`）；CLI 提供
  `--visual-bible-file` / `--negative-extra` / `--style` / `--size` + `--clarity` / `--fps` 与
  `--script-file`（起跑前直写项目剧本，跳过 `generate_script`）；`--idea` 超过 500 字符在本地先报
  可读错误。
  ⑧「从剧本直接建片」复用同一套分镜提示词 / schema（`storyboard-prompt.ts`）：`film.create`
  先建工坊项目记录并逐镜规划（保留 `dialogue` / 角色 / 逐镜描述，不再机械轮转机位词），再走
  `createFilmFromProject` 落片；模型失败时回落离线解析（不产生模板台词）并在影片日志记 warn。
  ⑨ 三入口能力矩阵（机器可读对照；`run.ts` procedure 为唯一能力源，用例逐行核对 CLI 解析器、
  MCP 工具注册表与 `run.ts` procedure 是否漂移）：

**三入口能力矩阵**

| 能力                 | tRPC procedure        | CLI 动词              | MCP 工具                     |
| -------------------- | --------------------- | --------------------- | ---------------------------- |
| 状态                 | `run.status`          | `--status`            | `workshop_get_run_status`    |
| 启动                 | `run.start`           | `--idea`              | `workshop_run_to_next_stop`  |
| 暂停                 | `run.pause`           | `--pause`             | `workshop_run_pause`         |
| 继续                 | `run.resume`          | `--resume`            | `workshop_run_resume`        |
| 批准                 | `run.approve`         | `--approve`           | `workshop_run_approve`       |
| 取消                 | `run.cancel`          | `--cancel`            | `workshop_run_cancel`        |
| 文本评审（剧本）     | `run.reviewScript`    | `--review-script`     | `workshop_review_script`     |
| 按评审改写剧本       | `run.reviseScript`    | `--revise-script`     | `workshop_revise_script`     |
| 文本评审（镜头）     | `run.reviewShot`      | `--review-shot`       | `workshop_review_shot`       |
| 视觉评审（镜头生图） | `run.reviewShotImage` | `--review-shot-image` | `workshop_review_shot_image` |
| 文本评审（角色卡）   | `run.reviewCharacter` | `--review-character`  | `workshop_review_character`  |
| 抽卡优选             | `run.autoselectShot`  | `--autoselect-shot`   | `workshop_autoselect_shot`   |
| 重出单镜             | `run.regenerateShot`  | `--regenerate-shot`   | `workshop_regenerate_shot`   |

> 说明：CLI 的评审 / 改写 / 重出经 `workshop.*` 薄执行器转调同一执行器并写回同一份项目；
> 启动默认 `--idea`，也可用 `--script-file` 直写剧本起跑。矩阵校验用例：
> `tests/fr-ag-05-capability-matrix.test.ts`。

- 落点：`src/server/api/routers/run.ts`、`src/lib/production/run-control.ts`、
  `src/lib/production/run-types.ts`、`src/lib/production/run-film-options.ts`、
  `src/server/agent/run-engine.ts`、`src/server/agent/run-images.ts`、
  `src/server/film/film-create.ts`、`src/server/mcp/workshop-mcp.ts`、
  `src/server/mcp/workshop-run-control-tool.ts`、`src/server/mcp/workshop-catalog-tools.ts`、
  `scripts/platform/agent-film.mjs`、`scripts/platform/agent-film-lib.mjs`、
  `scripts/platform/agent-film-options-lib.mjs`、`src/components/agent-run/*`

#### FR-AG-06 自主成片执行前预估 + 花费上限判定

- 状态：已上线（预估 + run 累计花费记账 + 循环内超限停点与追加预算）
- 需求：自主成片开跑之前能回答「这一集预计要跑多少次生成、大概多少钱」，
  并在花费将超上限时停住等审批 —— 与事后成本归集用**同一把尺**。
- 行为与验收：① 预估走 `estimateRunCost`（`src/lib/production/cost-ledger.ts`），
  与事后归集的 `costSummary` 共用 `priceCounts` 同一份单价口径；
  ② 缺单价落 `null` + `unmeasured` 原因，本机 GPU 档（`localOnly`）不编造远端价；
  ③ MCP 侧出口 `workshop_estimate_run`（`orchestrator.estimateRun`）只读、不起生成，
  按镜头数 × (1 + `REVIEW_MAX_RETRY`) 投影生图次数；
  ④ run 持有 `spend` 账本：按任务行 `claimedAt` / `createdAt → finishedAt` 归集实际 GPU 秒与
  API 调用次数，配了单价按同一把尺折算金额、否则按本机 GPU 秒记账；缺单价落 null + 没量到；
  ⑤ 每个付费动作前调 `runWouldExceedCap(已花, 下一动作预估, 上限)`，将超限则落
  `awaiting_approval` 并在 `awaitingReason` 写明预计超限；操纵台花费条显示已用 / 上限，
  可追加预算继续或停止，MCP 与 CLI 的 run JSON 状态同形带 `spend`。
- 落点：`src/lib/production/cost-ledger.ts`、`src/lib/production/run-spend.ts`、
  `src/server/agent/run-spend.ts`、`src/server/agent/run-engine-tick.ts`、
  `src/server/workshop/orchestrator.ts`（`estimateRun` / `controlRun`）、
  `src/server/mcp/workshop-mcp-parts.ts` / `workshop-run-control-tool.ts` /
  `workshop-run-next-stop-tool.ts`、`src/components/agent-run/RunControlBar.tsx`

#### FR-AL-01 资产库视图（公共 / 项目 + 目录树分类 + 大小滑块）

- 状态：已上线（#4868；#4943 起分类导航由左侧目录树承担；#5914 起大小滑块回到工具栏）
- 需求：跨项目沉淀生成结果的统一入口——侧栏「资产」进入；公共 / 项目两档归属、
  八个分类（参考素材 / 场景 / 分镜 / 风格 / 角色 / 特效 / 文档 / 音乐，目录树的固定根）、
  方形缩略图网格、工具栏右侧的大小滑块（大图 2 列 / 标准 4 列 / 小图 6 列，选择本地记忆）。
- 行为与验收：① 侧栏「资产」可点开（原占位项转正），页头显示「资产库」；
  ② 归属（公共 / 项目两档，无「全部」）/ 分类（树根）/ 目录（树节点，含其后代）/
  关键词过滤生效，树角标计数随过滤口径变化；
  ③ 滑块拖到不同档位，网格列宽随之变化且刷新后保持（localStorage）；
  ± 按钮与标签同义：放大 → 大图档、缩小 → 小图档，到端档时对侧按钮禁用（#5923）；
  ④ 空库 / 分类为空给出可操作空态（#5810）：标题按当前分类如实描述（不把
  「这个分类还没有资产」冒充全局空库）；公共 / 项目两档都提供「上传文件」，
  支持点选与拖拽图片，先由上传弹窗选择归属（公共 / 项目 → 所属项目）、分类与
  子目录再提交；次按钮「去历史页挑结果」保留。
  ⑤ 内容区用**不封顶**档（`width="full"`，#5002）：左侧目录树贴齐页面内容区左边距
  （只留统一容器的 `px-*`），不得被 1200px 居中窄栏推到中间、在宽屏留大片空白。
  ⑥ 图片缩略图点开进图片查看器；视频缩略图点开进应用内统一视频查看器
  （原生控件播放 / 进度 / 音量 / 全屏，标题带尺寸与时长，可缩放 / 拖拽平移，Esc 关闭）。
  ⑦ 身份类长文本（卡片「分类 · 子目录」、目录树的分类名与目录名）被截断时悬停出全文
  （`TruncatedText`，不用原生 `title`）；本屏行内图标统一 16px，空态图标保持基元 32px（#5929）。
  ⑧ 批量动作（多选移动 / 删除，#5811 / #6060 / #6061）沿用既定口径：**串行逐条**（桌面壳
  SQLite 单写者，不 N 条并发、无并发上限问题）+ **逐条点名失败**（id + 名称 + 原因）+
  **结果条**（成功数 + 失败明细，`AssetBatchReport`）+ **在飞期间不能重复提交**
  （`ConfirmDialog` `pending` + `useReentrancyLock` 单飞，批量删除 `removingMany`）。
  批量删除 `ConfirmDialog` 传 `pending`、在飞 `onConfirm` no-op；失败项不当作已删；
  未来若补服务端 `asset.batchUpdateSubdir` / `asset.batchDelete`（事务 + 逐条成败回报）
  再切换，但不破坏上述对外语义。
  ⑨ 项目档隔离与必需项目：项目档的列表 / 目录树 / 重命名必须带
  `projectId`，缺省即 `BAD_REQUEST`，不退化成跨项目全集；目录树查询、空目录声明键与
  重命名都按项目隔离，未选项目时显示「请先选择所属项目」空态；项目下拉列出全部
  非本地来源项目（不截断到侧栏 8 条，）；子目录路径统一规范化预校验（每段非空、
  不能是 `.` / `..`、不含控制字符、单段 ≤60、总长 ≤120，）。
  ⑩ 分页与刷新：列表每次取 120 条、累计上限 600 条，
  工具栏显示已载数量、网格底部「加载更多」，切换筛选 / 项目 / 搜索词即重置分页；
  列表搜索与树角标同用防抖后的关键词；刷新失败保留上一页数据并给可重试错误条，
  不闪空态；切换归属 / 项目时清理已不在当前视图的选择。
  ⑪ 卡片触屏可发现性：整卡是真实详情按钮，左上角独立勾选框只切选择不打开
  详情；操作按钮与目录行尾操作在无 hover 设备 / 触屏常驻可见，目录选中区另有一行
  「重命名」「删除空目录」文本入口。
- 落点：`src/components/studio/assets/AssetLibrary.tsx`（视图）、
  `src/components/studio/assets/hooks/use-asset-library.ts`（逻辑层）、
  `src/components/studio/assets/AssetFolderTree.tsx` + `hooks/use-asset-folders.ts`（目录树，见 FR-AL-05）、
  `src/components/studio/panels/NavItems.tsx`（导航转正）、
  `src/components/studio/canvas/WorkspaceViewStack.tsx` + `LazyViews.tsx`（渲染分支）

#### FR-AL-02 历史「加入资产库」

- 状态：已上线（#4868）
- 需求：历史任务卡一键把生成结果沉淀为资产；弹窗内选归属（公共 / 项目）→
  项目档选项目 → 选分类 → 可选子目录。
- 行为与验收：① 终态任务卡出现「加入资产库」按钮，点击弹窗；
  ② 项目档未选项目时不能提交；③ 入库把该任务**每张产物各存一条资产**，
  产物文件写入内容寻址对象库（CAS，`/api/generated/objects/sha256/<前两位>/<完整 sha256>`；删除原任务不影响资产，同内容只落一份对象）；
  ④ 部分产物入库失败时如实回报「成功 n 条、跳过 m 条」，不是静默全成；
  ⑤ 查重 → 入 CAS → 插行在同一写事务内：重复点击只落一行一份逻辑引用，插行失败时库行回滚、不删除共享 CAS 对象（物理清理由显式维护性 GC 负责）。
  ⑥ MCP 同源可达（ISSUE 7038）：`workshop_add_to_asset_library({ sessionId, shotId, category?, scope?, subdir? })`
  走同一 `asset.createFromTask` 把镜头已生成图入库；`workshop_list_assets` 回界面资产库同一张表，
  支持范围 / 分类 / 媒体类型 / 项目 / 关键词筛选。
- 落点：`src/components/studio/history/HistoryTaskCard.tsx`（按钮）、
  `src/components/studio/assets/AddToAssetLibraryDialog.tsx`（弹窗）、
  `src/server/api/routers/asset.ts`（`asset.createFromTask`）、
  `src/server/api/workshop-catalog-executor.ts`、`src/server/mcp/workshop-catalog-tools.ts`、
  `src/lib/media/asset-store.ts`（产物复制）

#### FR-AL-03 完整生成参数快照

- 状态：已上线（#4868）
- 需求：每个图片 / 视频资产随行保存**完整生成参数**（提交参数、模型、提示词、
  负向词、工作流名），保证任何时候都能按原样重新生成。
- 行为与验收：① 入库时把 `task.params` 原样快照进 `asset.params`；
  ② 资产详情弹窗把快照折成可读参数表（已知键译名、未知键保底原样）；
  ③ 「复制参数 JSON」把同一份快照送进剪贴板（与历史「复制去重投」同语义）；
  ④ 无参数的资产（如手工上传）如实显示「缺生成参数」，不编造；
  ⑤ 详情左侧预览与资产卡同口径：图片点开进图片查看器，视频点开进应用内
  统一视频查看器（原生控件播放 / 进度 / 音量 / 全屏，可缩放 / 拖拽平移）。
  ⑥ 参数快照里的内部键（如 `sourceKey`）不算生成参数：手工上传只有内部键时列表
  `hasParams` 为 false、详情判「缺生成参数」。
  ⑦ 当前工作流对不上或缺少必要参数时不承诺可复现：参数面板与详情徽标改为
  「暂不可直接复现」，重生成区不再消失而给出不可重生成原因块（可复制参数 JSON 手动
  重配或去「测试模型」页重选工作流）；读取重生成计划失败时错误态带「重试」。
- 落点：`src/server/api/routers/asset.ts`（`asset.detail`）、
  `src/components/studio/assets/AssetDetailModal.tsx`、
  `src/components/studio/assets/asset-categories.ts`（`deriveAssetParamRows`）、
  `src/lib/media/asset-params.ts`（内部键过滤与参数派生）

#### FR-AL-04 按参数一键重生成与资产手工上传

- 状态：已上线
- 需求：资产库的两条补录 / 复用入口 —— 把一份资产按它随行保存的参数快照送回测试模型
  预填再生成；以及把本机图片文件直接上传成一份资产（支持公共档与项目档）。
- 行为与验收：① 空态与工具栏的「上传文件」支持点选与拖拽图片，选中文件后由归属弹窗
  选择公共 / 项目（项目档必选所属项目）、分类与子目录，确认后写入所选归属与目录；
  用户当前筛选在公共 / 项目两档都可上传（`AssetUploadDialog`）；
  ② 上传只收图片、上限 20 MB、按来源键幂等（`asset.createFromUpload`，
  `src/server/api/routers/asset-procedures-create.ts`），项目档按所选 `projectId` 隔离；
  ③ 无参数快照的资产（如手工上传）详情如实显示「缺生成参数」，不编造、也不渲染
  重生成区；
  ④ 有生成参数的资产详情提供「按参数重新生成」区：逐字段展示「快照里的值 → 将要使用的值」
  （工作流、提示词、负向词、尺寸、种子等）；工作流已不存在或端口改名 / 未连线时，
  对应字段标缺失 / 接不上并复用服务端入队同一条未匹配读数（
  `buildEncapsulatedInputs` + `describeUnmatchedInputs`）；参考图不进静默预填、单独提示重选；
  ⑤ 「用此参数生成」与「换种子再出一张」把服务端 `asset.regeneratePlan` 折好的预填载荷
  交给「测试模型」既有预填通道（同款工作流预选 + 统一输入预填），换种子只替换种子值；
  预填提醒（工作流缺失 / 未匹配字段）在测试模型页就地展示；新任务经该通道生成的参数
  与资产快照一致（入库 → 详情点生成 → 封装/入队参数断言）；
  ⑥ 上传失败反馈：失败项不关闭弹窗，弹窗列出失败文件与原因（最多前三条）
  并提供「重试失败项（N 个）」，成功项照常入库；子目录非法时就地报错并禁用提交；
  拖拽区只接收图片，非图片给明确提示；
  ⑦ 加入资产库弹窗只在带 `taskIds` 或 `candidates` 时也能打开，批量模式同样校验
  项目与子目录、不豁免项目归属校验；
  ⑧ 不可直接重生成时的原因说明、徽标与重试见 FR-AL-03 ⑦。
- 落点：`src/components/studio/assets/AssetLibrary.tsx`、
  `src/components/studio/assets/AssetUploadDialog.tsx`、
  `src/components/studio/assets/AssetDetailModal.tsx` + `AssetRegenerateSection.tsx`、
  `src/components/studio/assets/hooks/use-asset-library-parts.ts`、
  `src/server/api/routers/asset-procedures-regenerate.ts`（`asset.regeneratePlan`）、
  `src/server/api/routers/asset-procedures-create.ts`（`createFromUpload`）、
  `src/lib/workshop/asset-regenerate.ts` + `asset-regenerate-snapshot.ts`（纯计划与字段对照）

#### FR-AL-05 子目录树形管理

- 状态：已上线（#4943；#5915 收敛新建入口）
- 需求：资产库左侧是文件夹式目录树——八个固定分类作根（不可增删改名），
  分类下可自建多级子目录（如 角色 → 少女 → 活泼），用于按年龄 / 性格 / 外观 /
  风格等维度组织角色库、场景库；归属筛选只留 公共 / 项目 两档（无「全部」）。
- 行为与验收：① 点分类根 = 该分类全部资产（含未入目录的）；点子目录 =
  该目录及其全部后代目录的资产；② 目录行可新建子目录 / 重命名 / 删除，
  删除只对「空且无下级」的目录开放（有资产先移走）；新建入口收在节点行尾
  （hover / focus 露出，分类根同样有），当前选中的分类 / 目录底部另有一条
  有形入口供触屏与窄屏使用，**整棵树最多一条**（#5915：不再每个分类常驻
  一行相同的「新建子目录」）；③ 重命名目录时，
  目录内资产的 `subdir` 前缀由服务端整体改写，公共 / 项目两棵树互不影响，
  目标路径已有资产时拒绝；④ 资产卡可「移动」到其他目录（含移回分类根）；
  ⑤ 空目录刷新后仍在（本地声明），有资产的目录以数据库为准，不丢数据；
  ⑥ 目录名不能含 `/` 与控制字符、同层级不重名、路径总长 ≤120；
  ⑦ 新建目录按完整树路径（资产 subdir ∪ 隐式祖先 ∪ 已声明空目录）查重，命中自身或
  已存在的子路径均拒；父目录不存在时提示「上级目录不存在，请先创建上级目录」，不造
  悬空路径；
  ⑧ 项目档目录树与重命名按 `projectId` 隔离：项目 A 重命名目录不改项目 B 同名目录，
  目录树只返回所选项目的声明与计数。
- 落点：`src/lib/media/asset-folders.ts`（路径 / 建树纯派生，两侧共用）、
  `src/server/api/routers/asset.ts`（`asset.folderTree` / `renameFolder` / `updateSubdir`、
  `list` 的 `subdirPrefix` 过滤）、`src/lib/core/repository-asset.ts`（前缀匹配与改写）、
  `src/components/studio/assets/AssetFolderTree.tsx`（树视图）、
  `src/components/studio/assets/hooks/use-asset-folders.ts`（目录逻辑层）、
  `src/components/studio/assets/AssetFolderNameDialog.tsx` + `AssetFolderPickerDialog.tsx`（弹窗）

#### FR-CL-01 角色库视图（描述 + 特征标签 + 立绘网格）

- 状态：已上线（#5009；#5931 收敛工具行层级与图标档）
- 需求：跨项目的二次元角色档案池，供动漫制作选角——侧栏「角色库」进入；
  竖版立绘网格 + 状态徽标（待生成 / 生成中 / 已就绪 / 失败）+ 关键词搜索
  （名字 / 原型 / 描述）+ 按特征标签筛选（多选取交集，标签带命中数角标）。
- 行为与验收：① 侧栏「角色库」可点开，页头显示「角色库」，出厂为切走保留
  （切走不关）；② 关键词 / 标签 / 状态三维过滤可组合，结果实时收窄；
  ③ 空库给出「先预置角色」的引导与动作按钮，不是白屏；④ 卡片上**所有特征标签尽量完整展示**
  （自动换行，不再只露前几枚加 `+N`），原型 / 职业与名字同行，长名字不把职业挤掉；
  ⑤ 卡片可勾选，勾选后的集合作为批量生图目标；选择模式提供「全选当前筛选 /
  反选 / 清空」与「已选 N / 当前 M」计数，Shift 点击按当前结果范围加选；
  选择集跨筛选 / 滚动保留，全选与反选只作用于当前筛选结果（#5815）。
  ⑥ 网格按 60 个一页分页，首屏只渲染当前页；筛选 / 搜索后回到第一页，
  分页条显示「第 X / Y 页 · 每页 60 个 · 共 N 个角色」（#5814）。
  ⑦ 工具行只留「批量生图」一枚实心主操作；质量打分 / 新建角色 / 预置角色降为
  ghost（文字链级），同步进度作为生成期状态出口保留 outline；全屏行内图标统一
  16px，空态 / 占位保持基元 32px（#5931）。
  ⑧ 新建角色弹窗走两步：第一步只问用途（主角 / 配角 / 场景用）与风格方向，
  第二步才是名字 / 原型 / 性别 / 详细描述（原型按用途预填、描述示例按方向变）；
  编辑角色没有第一步，直接给全字段（#6107）。
- 落点：`src/components/studio/characters/CharacterLibrary.tsx`（视图）、
  `src/components/studio/characters/hooks/use-character-library.ts`（逻辑层）、
  `src/components/studio/panels/NavItems.tsx` + `WorkspaceViewStack.tsx` + `LazyViews.tsx`（导航 / 渲染）

#### FR-CL-02 角色档案与特征标签自动提取

- 状态：已上线（#5009）
- 需求：每个角色一条档案——名字、原型 / 职业、性别、详细描述（外形 / 发色发型 /
  瞳色 / 服饰 / 配饰 / 性格 / 能力 / 背景）；**特征标签从描述自动提取**
  （发色 / 发型 / 瞳色 / 种族属性 / 服饰 / 配饰 / 性格 / 原型 / 题材维度），
  描述更新后标签同步重提。
- 行为与验收：① 提取是确定性规则（受控词表 + 发色 / 瞳色生成式匹配），
  同一描述反复提取结果一致，不依赖 LLM 可用性；② 单角色标签去重、封顶 16 枚；
  ③ 手工创建 / 编辑角色时服务端重提标签，调用方不必传；④ 提不出的描述不编造标签。
- 落点：`src/lib/character/tag-extract.ts`（提取器，纯函数）、
  `src/server/api/routers/character-library.ts`（`create` / `update` 调用点）、
  `src/server/db/schema-character.ts`（`characterProfile` 表）

#### FR-CL-03 预置角色批量入库（组合式生成器）

- 状态：已上线（#5009）
- 需求：内置组合式角色生成器（原型 × 外貌 × 服饰 × 性格 × 能力 × 背景的受控
  词表 + 带种子的确定性随机），一次预置 100~1000 个描述详尽、名字唯一的角色。
- 行为与验收：① 同一种子重跑结果逐字一致（可复现、可测试）；② 库内 (用户, 名字)
  唯一——同种子重复点击幂等跳过，不翻倍；③ 库容量上限 2000，超出拒绝并提示；
  ④ 预置角色 `source = seed`，与手工创建区分。
- 落点：`src/lib/character/roster-seed.ts`（生成器，纯函数）、
  `src/server/api/routers/character-library.ts`（`characterLibrary.seed`）、
  `src/components/studio/characters/CharacterSeedDialog.tsx`（弹窗）

#### FR-CL-04 批量生图（工作流库工作流）与生成对账

- 状态：已上线（#5009 / #5098）
- 需求：接工作流库（如 minimax_h3_image），对全部待生成（或点名的）角色逐个
  入队生图任务；产物复制进角色库自有目录；生成状态可追踪，失败不阻断其余角色；
  生成中的角色可在卡片或详情里单条取消。
- 行为与验收：① 入参封装与工坊批量同一条链（`prepareWorkflowRun` +
  `buildWorkflowRunParams`），提示词由角色描述折算（`buildPortraitPrompts`）；
  ② 自动模式只取 draft / failed，已就绪角色仅显式点名时重跑（新候选不覆盖旧图）；
  同一角色可用**同一模型或不同模型重复生成**多次：每次在弹窗重新选工作流并对
  指定 / 勾选的 ids 入队，新候选不覆盖旧图；③ 对账（`syncGeneration`）按任务终态
  回写：SUCCEEDED → 产物复制进内容寻址对象库
  `generated/objects/sha256/<前两位>/<完整 sha256>`、立绘入候选
  （最新在前）、状态 ready；FAILED / CANCELLED / 任务丢失 → 状态 failed（保留原立绘）；
  ④ 界面在存在生成中角色时每 5 秒自动对账，也可手动触发；⑤ **负面提示词两套**：
  工作流接负向口时走负向词表；不接负向口（如 minimax_h3_image）时不传负向，改把
  「除角色服饰上的装饰文字以外，其他地方不要出现文字 / 字幕 / 标题 / 人名 / 水印 /
  签名」以正向表述拼在正向提示词末尾，避免机械折成「无文字」误禁服饰装饰字。
  能力判据是作者是否把 `negative` 契约口连到工作流端口，不新增模型元数据；
  ⑥ 单条取消只对「生成中且带 taskId」的角色开放：点一次打 `cancelTask` 并立刻
  `syncGeneration` 对账（不等下一轮轮询），连点只发一次；列表带出当前 taskId 供入口判可用，
  失败给可见提示。
- 落点：`src/server/api/routers/character-library.ts`（`enqueueGeneration` / `syncGeneration` /
  `list` 带出 taskId）、`src/lib/character/portrait-prompt.ts`（提示词）、
  `src/lib/character/character-store.ts`（落盘）、
  `src/lib/core/repository-character-profile.ts`（状态机回写）、
  `src/components/studio/characters/CharacterGenerateDialog.tsx`（弹窗）、
  `src/components/studio/characters/hooks/use-character-cancel.ts`（单条取消）、
  `src/components/studio/characters/CharacterCard.tsx` + `CharacterDetailModal.tsx`（入口）

#### FR-CL-05 角色详情：候选历史与勾选删除（#5068）

- 状态：已上线
- 需求：每个角色图片的详情能看到该角色对应的**所有历史**生成记录，且生成内容可勾选删除。
- 行为与验收：① 详情列出全部候选立绘（最多 12 张，与落库上限一致），点选一张即显示其对应任务的
  模型名 / 工作流 / 状态 / 时刻 / 提示词摘要 / 错误，并可在历史列表里切换查看；查不到任务的历史项跳过，不报错；
  ② 候选可多选并「删除选中」，服务端只删命中的候选，若删掉当前展示图则把剩余第一张提升为新的主立绘，
  磁盘文件只删该角色目录内的对应文件（防路径穿越），不影响来源任务；③ 删除有非阻塞确认，成功后刷新详情与列表。
- 落点：`src/server/api/routers/character-library.ts`（`history` / `deletePortraits`）、
  `src/lib/character/character-store.ts`（单张安全删除）、
  `src/components/studio/characters/CharacterDetailModal.tsx`、`hooks/use-character-library.ts`

#### FR-AL-06 调研页成品入库

- 状态：已上线（#5114）
- 需求：脸库 / 风格库是找提示词与试画风的调研入口，真正要用的成品沉淀进资产库；
  两张结果卡都要有「加入资产库」动作，复用归属 / 分类 / 子目录弹窗与参数快照口径。
- 行为与验收：① 成品卡出现按钮，点击弹窗，可改归属 / 分类 / 子目录；
  ② 本地工作流通道带任务号，走 `asset.createFromTask`，提示词 / 负向词 / 参数快照由任务行提供；
  ③ 远端 API 通道没有任务行，带图片 URL + 提示词 / 模型走 `asset.createFromUrl`：
  服务端用统一 `safeFetch` 安全下载（SSRF 判据）、校验图片类型与大小、落进产物根后再复制进资产目录；
  ④ 同一张远端图 / 同一份上传重复点击按来源键幂等，只落一条资产一份文件；远端图片按限流读逐块累加、超限即取消上游流（#6063）；入库成功后资产列表缓存失效，两页立刻能看到新资产；失败有可读出口。
- 落点：`src/components/studio/faces/FaceLibrary.tsx`、`src/components/studio/styles/StyleLibrary.tsx`（按钮）、
  `src/components/studio/assets/AddToAssetLibraryDialog.tsx`（共用弹窗）、
  `src/components/studio/assets/hooks/use-asset-library.ts`（`addFromCandidate`）、
  `src/server/api/routers/asset.ts`（`createFromUrl`）、`src/lib/media/asset-store.ts`（远端缓冲落盘）。

#### FR-AL-07 参考素材库（姿势 / 服装 / 人像 + 三槽配方）

- 状态：已上线（#5331；#5812 补空态出口；#5930 补加载骨架与触控 / 长文本口径）
- 需求：参考素材库浏览本机 pose-gallery 导入的姿势 / 服装 / 人像三类素材，
  选入三槽后按 `referenceRecipe` 组装提示词并提交本机 ComfyUI。
- 行为与验收：① 三类可切换、可搜索、分页；② 空库区分「搜索无结果」与
  「本机没导入数据」，前者给「清空搜索」，后者给「刷新」「打开数据目录」并
  说明来源与目录口径（`asset` 表的 `pose-gallery/<kind>`）；③ 导入完成后点刷新
  重取列表；打开目录失败如实给出原因，不静默；④ 配方槽显示素材缩略图并可点开
  预览，配方区可「清空全部」「复制提示词」；⑤ 生成结果可下载、打开所在目录、
  用同配方再生成（#5813）；⑥ 载入中给与网格同形的骨架（`role="status"`，
  「正在加载参考素材」），素材名 / 槽内已选名被截断时悬停出全文，卡片槽位按钮与
  「清除」命中区 ≥24px，行内图标统一 16px（#5930）。
- 落点：`src/components/studio/reference-library/ReferenceLibrary.tsx`、
  `src/components/studio/reference-library/hooks/use-reference-library.ts`

## 18. 风格库（FR-SL）

#### FR-SL-01 侧栏风格库与可搜索画风列表

- 状态：已上线（#5069）
- 需求：侧栏「风格库」进入；画风提示词描述可搜索、可多选，结果并排对比。
- 行为与验收：① 侧栏有「风格库」入口且可点开（与资产库 / 角色库同族的全局视图）；
  ② 画风列表按名字 / 说明 / 标签模糊搜索，输入即时收窄；
  ③ 每条画风显示名字、说明与标签，可全选 / 清空，勾选数可见；
  ④ 已有画风来自 Skill 系统（119 条 `style` 分类种子：108 条日系动漫画风细分 + 3 条动漫阶段策略 +
  1 条作画术语与镜头语言 + 7 条原有风格模板），不在本页再抄一份数据；
  ⑤ 读取失败给「重试」出口（不写没有出口的「稍后重试」），载入中给与画风行同形的骨架，
  搜索无结果给「清空搜索」；画风名截断时悬停出全文，「全选 / 清空」命中区 ≥24px（#5932）。
- 落点：`src/components/studio/panels/NavItems.tsx`（入口）、
  `src/components/studio/shell/LazyViews.tsx` + `WorkspaceViewStack.tsx`（视图注册）、
  `src/components/studio/styles/StyleLibrary.tsx`（视图）、
  `src/server/api/routers/skill.ts`（`skill.list` 搜索）。

#### FR-SL-02 数据驱动的基础提示词拼接

- 状态：已上线（#5069）
- 需求：同一份基础提示词由用户输入 + 一个动漫角色形象 + 一个场景组成，可预览。
- 行为与验收：① 角色与场景是内置文字预设（各 8 条），按 id 选择，不选则不放进提示词；
  ② 拼接顺序固定为「用户输入 → 角色 → 场景」，空白项不进结果，页面显示拼好的预览；
  ③ 新增角色 / 场景只加一条预设数据，不改组件；用例钉住唯一 id 与拼接顺序。
- 落点：`src/components/studio/styles/style-presets.ts`（预设 + 纯拼接函数）、
  `style-presets.test.ts`（形状与拼接口径）。

#### FR-SL-03 多画风生图与画风扩展

- 状态：已上线（#5069 / #5098）
- 需求：对每个勾选画风用其提示词描述分别生图；只列支持文生图（T2I）的模型；
  用户能在界面新建画风，新增后立刻可选，不改代码；生成中的格子可单条取消。
- 行为与验收：① 模型候选经 `useModelCatalog("image", "T2I")` 收窄（本地工作流声明 T2I /
  远端模型配了 T2I 适配器），其他模式不出现；
  ② 本地走工作流封装 + `generate.generate` + SSE 观察取产物，远端走 `/api/workshop-api/generate`，
  两条链路都不新造；③ 画风模板含 `{subject}` 时替换主体，否则作为后缀，负向词去重；
  ④ 每格独立失败（一张失败不影响其他画风），有界并发 2；
  ⑤ 新建画风写 `skill.create`，保存后刷新列表并自动勾选，slug 重复给明确冲突提示；
  **标识不再由用户手填**：第一步只问用途（角色立绘 / 场景 / 特效）与风格方向，
  第二步填名字 / 说明 / 提示词 / 负向词 / 标签；标识由 `deriveStyleSlug(用途, 名字)`
  派生（正则校验仍在系统侧，中文名用确定性短哈希兜底）（#6107）；
  ⑥ 本地工作流通道在结果上记 taskId，单格「取消生成」打 `cancelTask` 后退订 SSE 并落到已取消；
  远端模型通道不产生任务行，按钮禁用并明确说明，不能假装取消成功。
- 落点：`src/components/studio/styles/hooks/use-style-library.ts`（编排，规范 17 ②）、
  `src/components/studio/hooks/use-library-selection.ts`（勾选态）、
  `src/components/studio/hooks/library-image-task.ts`（SSE 退订与取消落定）、
  `src/lib/workshop/generation-client.ts` + `generation-api-client.ts`（既有生成链路）、
  `src/lib/async-pool.ts`（有界并发）。

## 19. 角色脸库（FR-FL）

#### FR-FL-01 侧栏脸库与可搜索的脸部形象列表

- 状态：已上线（#5087 / #5098）
- 需求：侧栏「脸库」进入；脸部形象提示词可搜索、可多选（全选 / 清空）后批量入队。
- 行为与验收：① 侧栏有「脸库」入口且可点开（与资产库 / 角色库 / 风格库同族的全局视图）；
  ② 列表按名字 / 说明 / 提示词 / 标签模糊搜索，空词回全部；
  ③ 每条显示名字、中文说明与标签，选中态可见，可勾选多条；
  ④ 数据来自内置预设数组，不在本页再抄一份脸部词表；
  ⑤ 默认选中第一张脸，勾选态走与风格库、角色库同一份共享 hook。
- 落点：`src/components/studio/panels/NavItems.tsx`（入口）、
  `src/components/studio/shell/LazyViews.tsx` + `WorkspaceViewStack.tsx`（视图注册）、
  `src/components/studio/faces/FaceLibrary.tsx`（视图）、`face-presets.ts`（数据与纯函数）。

#### FR-FL-02 数据驱动提示词拼接

- 状态：已上线（#5087）
- 需求：每条脸有一条完整正向提示词，可直接复制。
- 行为与验收：① 内置 108 条脸部形象（脸型 / 眼型 / 表情 / 瞳色 / 发型 / 气质 / 题材，#5096 扩充），
  按美术分类拆成多个静态数据文件汇总，避免单文件超 900 行；② 正向 = 脸部特写前缀 + 预设词 +
  立绘唯一「无文字」正向约束（不另写第二份约束，避免误禁服饰装饰字）；负向复用立绘唯一口径；
  ③ 预设 id 跨文件唯一、名字 / 说明 / 提示词 / 标签非空；用例钉住形状与拼接口径。
- 落点：`src/components/studio/faces/face-presets.ts`、`face-presets.test.ts`、
  `src/lib/character/portrait-prompt.ts`（既有约束的唯一出处）。

#### FR-FL-03 一键复制与直接生图

- 状态：已上线（#5087 / #5098）
- 需求：复制提示词走平台唯一出口；选支持 T2I 的模型对勾选的脸批量生成，逐张可取消。
- 行为与验收：① 复制走 `useCopyFeedback`（视图层不碰剪贴板 API），多张脸的提示词逐行排列；
  ② 模型候选经 `useModelCatalog("image","T2I")` 收窄（本地声明 T2I 的工作流 /
  配了 T2I 适配器的远端模型），其他模式不出现；
  ③ 本地走工作流封装 + `generate.generate` + SSE 观察取产物，远端走
  `/api/workshop-api/generate`，两条链路都不新造，有界并发 2；④ 失败有按条可读的出口；
  ⑤ 本地通道逐张结果记 taskId，「取消生成」打 `cancelTask` 后退订 SSE 并落到已取消；
  远端通道无任务行，按钮禁用并说明；脸库无持久化表，刷新后不恢复在途任务（本期范围外）。
- 落点：`src/components/studio/research/hooks/use-research-library.ts`（编排，规范 17 ②；
  脸库与服饰 / 装饰 / 特效库共用同一份引擎，脸库只给 `faces/FaceLibrary.tsx` 的配置）、
  `src/components/studio/hooks/use-library-selection.ts`（勾选态）、
  `src/components/studio/hooks/library-image-task.ts`（SSE 退订与取消落定）、
  `src/components/ui/use-copy-feedback.ts`（复制唯一出口）、
  `src/lib/workshop/generation-client.ts` + `generation-api-client.ts`（既有生成链路）。

## 20. 服饰库（FR-CO）

#### FR-CO-01 侧栏服饰库与可搜索的服饰列表

- 状态：已上线（#5125）
- 需求：侧栏「服饰库」进入；服饰提示词可搜索、可多选（全选 / 清空）后批量入队。
- 行为与验收：① 侧栏有「服饰库」入口且可点开（与脸库同族的全局视图，默认切走保留）；
  ② 列表按名字 / 说明 / 提示词 / 标签模糊搜索，空词回全部；③ 每条显示名字、中文说明与标签；
  ④ 数据来自内置预设数组，不在本页再抄一份服饰词表；⑤ 默认选中第一条；
  ⑥ 侧栏按六个内置分类（中式 / 日韩 / 西式 / 现代 / 职业 / 奇幻）筛选，「全部」回看全量、
  「全选」只选当前分类（#5934）；预设 tags[0] 的细类（日式 / 韩式 / 科幻）先归一到这六类，
  避免产生分类之外的孤儿档。
- 落点：`src/components/studio/panels/NavItems.tsx`、`LazyViews.tsx`、`WorkspaceViewStack.tsx`、
  `src/components/studio/costumes/CostumeLibrary.tsx`（视图与配置）。

#### FR-CO-02 数据驱动服饰提示词拼接

- 状态：已上线（#5125）
- 需求：每条服饰有一条完整正向提示词，可直接复制。
- 行为与验收：① 内置 108 条服饰预设（中式 / 日韩 / 西式历史 / 现代休闲 / 职业功能 / 奇幻科幻，
  每类 18 条），按分类拆成 6 个静态数据文件汇总，避免单文件超 900 行；
  ② 正向 = 全身立绘前缀 + 预设词 + 立绘唯一「无文字」正向约束；负向复用立绘唯一口径；
  ③ 预设 id 跨文件唯一、字段非空；用例钉住形状、数量与拼接口径。
- 落点：`src/components/studio/costumes/costume-presets.ts` 与 `costume-presets-*.ts`、
  `src/components/studio/research/research-prompt.ts`（正负词与搜索的唯一口径）。

#### FR-CO-03 一键复制、批量生图与入库

- 状态：已上线（#5125）
- 需求：复制走平台唯一出口；选支持 T2I 的模型批量生图，逐条可取消；成品可加入资产库。
- 行为与验收：① 模型候选经 `useModelCatalog("image","T2I")` 收窄；本地通道走既有工作流 +
  SSE 观察，远端通道走 `apiGenerateImage`，有界并发 2；② 本地通道逐条结果留 taskId，
  「取消生成」打 `cancelTask` 后退订 SSE、落已取消；远端无任务行，按钮禁用并说明；
  ③ 结果卡「加入资产库」复用 `AddToAssetLibraryDialog`：本地带 taskId 走 `asset.createFromTask`，
  远端带 URL + 提示词走 `asset.createFromUrl`；④ 失败有逐条可读出口。
- 落点：`src/components/studio/research/hooks/use-research-library.ts`（四页共用编排）、
  `ResearchLibraryView.tsx`（共用视图）、`assets/ResearchResultCard.tsx`（共用结果卡）。

## 21. 装饰库（FR-AC）

#### FR-AC-01 侧栏装饰库与可搜索的装饰列表

- 状态：已上线（#5126）
- 需求：侧栏「装饰库」进入；装饰提示词可搜索、可多选（全选 / 清空）后批量入队。
- 行为与验收：① 侧栏有「装饰库」入口且可点开（默认切走保留）；② 列表按名字 / 说明 /
  提示词 / 标签模糊搜索，空词回全部；③ 每条显示名字、中文说明与标签；④ 数据来自内置预设数组。
- 落点：`src/components/studio/accessories/AccessoryLibrary.tsx` 与侧栏注册链（同 #5125）。

#### FR-AC-02 数据驱动装饰提示词拼接

- 状态：已上线（#5126）
- 需求：每条装饰有一条完整正向提示词，可直接复制。
- 行为与验收：① 内置 108 条装饰预设（头饰发饰 / 面饰耳饰 / 颈饰胸饰 / 手饰臂饰 / 腰饰挂件 /
  道具特殊，每类 18 条），按分类拆成 6 个静态数据文件汇总；② 正向 = 半身特写前缀 + 预设词 +
  立绘唯一「无文字」正向约束；负向复用立绘唯一口径；③ 预设 id 跨文件唯一、字段非空。
- 落点：`src/components/studio/accessories/accessory-presets.ts` 与 `accessory-presets-*.ts`。

#### FR-AC-03 一键复制、批量生图与入库

- 状态：已上线（#5126）
- 需求：与服饰库完全同构的复制 / 批量生图 / 单条取消 / 成品入库。
- 行为与验收：与 FR-CO-03 逐条一致；两页共用 `useResearchLibrary` + `ResearchLibraryView`
  - `ResearchResultCard`，不新造第二套（规范 12 §12.12 / 硬规则 20）。
- 落点：`src/components/studio/accessories/AccessoryLibrary.tsx`、`src/components/studio/research/**`。

## 22. 特效库（FR-EF）

> CG / 游戏 / 2D 特效的检索与关键帧生产层（#5826）。首期只做 2D 特效：
> 从预设到提示词、批量生成、挑图、入库形成闭环；序列帧与合成层后续在同一条链路上扩展。

#### FR-EF-01 侧栏特效库与 2D 分类

- 状态：已上线（#5826 / #5842）
- 需求：侧栏「特效库」进入；144 条结构化 2D 特效预设按 12 个门类筛选，可搜索、可多选。
- 行为与验收：① 侧栏有「特效库」入口且可点开（默认切走保留）；② 分类标签含
  「全部 + 元素 / 能量 / 战斗打击 / 天气环境 / 粒子抽象 / 转场与 UI / 风格化 /
  后处理 / 魔法自然 / 游戏反馈 / CG 合成 / UI 与符号」，每类 12 条；
  ③ 每条显示名称、中文说明、标签与「阶段 · 运动 · 粒子 · 时长 · 循环 · 配色」；
  ④ 关键词可命中结构化元数据；⑤ 全选只作用于当前分类筛选结果。
- 落点：`src/components/studio/effects/EffectsLibrary.tsx`、
  `src/components/studio/effects/effect-presets.ts`、`effect-preset-model.ts` 与 12 个分类文件。

#### FR-EF-02 2D 特效完整生产流程

- 状态：已上线（#5826 / #5849）
- 需求：从选特效到成品入库的闭环，而不是只给一份静态提示词表。
- 行为与验收：① 五步流程条：选特效 → 定方向 → 生成序列帧 → 对比挑图 → 沉淀资产；
  ② 支持补充镜头 / 材质 / 节奏 / 配色，并进入最终提示词；③ 可复制完整提示词；
  ④ 序列帧支持 4 / 8 / 16 / 24 帧、4 / 6 / 8 列、8 / 12 / 16 / 24 FPS 与循环，
  非法帧列组合自动回退 4 列；⑤ 选支持 T2I 的模型批量生成精灵图，本地通道逐条取消，
  远端通道禁用并说明；⑥ 结果卡显示网格、帧信息并支持下载精灵图；
  ⑦ 支持导出 PNG 序列 ZIP 与 JSON 元数据，ZIP 内包含逐帧 PNG 和帧名 / 时长 / FPS / 循环信息；
  ⑧ 结果卡支持按 FPS 播放 / 暂停、上一帧 / 下一帧与帧计数，播放时隐藏网格，暂停时恢复。
- 落点：`src/components/studio/research/ResearchLibraryView.tsx`、
  `src/components/studio/research/hooks/use-research-library.ts`、
  `src/components/studio/effects/effect-sequence.ts`、`SpriteSheetPreview.tsx`。

#### FR-EF-03 成品入库「特效」分类

- 状态：已上线（#5826）
- 需求：特效生成结果一键加入资产库，分类默认「特效」，与既有资产同一条入库链路。
- 行为与验收：① 资产库分类新增「特效」（八分类）；② 本地通道走任务快照，
  远端通道保留提示词 / 模型 / 负向词等元数据；③ 归属 / 子目录弹窗复用现有实现。
- 落点：`src/components/studio/assets/asset-categories.ts`、
  `src/components/studio/assets/ResearchResultCard.tsx`。

#### FR-EF-04 通用调研视图的可选扩展位

- 状态：已上线
- 需求：脸库 / 风格库 / 服饰库 / 装饰库 / 特效库共用一份调研视图；个别页按需要
  打开分类栏、补充提示词输入与制作流程说明，其余页的既有行为不变。
- 行为与验收：① `ResearchLibraryView` 的可选配置位 `groups`（分类栏）、
  `allowPromptNote`（补充提示词）、`processSteps`（制作流程说明）缺省不渲染；
  ② 分类栏由 `groups` 决定，未配置即不显示（脸库 / 风格库 / 装饰库不显示，
  服饰库 / 特效库显示）；③ 补充提示词只在 `allowPromptNote` 为真时出现（特效库）；
  ④ 制作流程说明只在配了 `processSteps` 时渲染（特效库），空态展开成五格卡、
  有内容时收成一行；
  ⑤ 既有服饰 / 装饰 / 脸 / 风格库的行为与文案不因这些扩展位改变。
- 落点：`src/components/studio/research/ResearchLibraryView.tsx`、
  `src/components/studio/effects/EffectsLibrary.tsx`（三件都开）、
  `src/components/studio/costumes/CostumeLibrary.tsx`（只开 `groups`）

## 24. 团队化架构（FR-TM）

> 路线裁决见 [team-architecture-roadmap.md](team-architecture-roadmap.md)。本域全部 `计划中`：
> 「行为与验收」是本阶段拆实施单时的判据，未落地前不宣称能力在场。

#### FR-TM-01 本机单用户与团队形态边界、阶段化迁移路线

- 状态：计划中
- 需求：明确本机形态是主干、团队形态是分阶段迁移目标；先质量、再团队、最后规模；把本机不变量
  （本机 SQLite 表结构、产物目录布局、项目 / 镜头数据模型）与团队必须改项（身份、存储位置、
  队列归属、审批 / 审计、分享权限）逐项列成边界表，并为每个阶段给出出口判据。
- 行为与验收：`docs/product/team-architecture-roadmap.md` §2.1 边界表逐项给出本机不变量 / 团队必须改、
  阶段、对应 FR 与前置，后续 FR-TM-02 ~ 07 的实施单都能在表里指到自己的阶段与前置；§2.2 写明当前
  无登录流程现态（无登录页 / 登录开关，无会话回落演示用户）与身份入口作为阶段 ② 第一项，且不是
  回滚移除登录流程的那次裁决（FR-AU-03 保持本机无登录默认）；§3.1 给出阶段 ①/②/③ 出口判据，
  阶段 ③（共享存储与 Render Farm）必须带真实多机环境读数且以 host 档（FR-QE-02）为前置；
  §2「不做边界」明确云同步在阶段 ③ 前不启动；路线变更同批改本篇与 catalog（README §5）。
- 落点：`docs/product/team-architecture-roadmap.md`（§2.1–§3.1）、`docs/product/feature-catalog.md` §2.25。

#### FR-TM-02 本机形态内先行能力：评审包导出 / 导入意见、项目打包

- 状态：已上线（服务端评审包 / 项目包接口与项目主页界面入口均已上线）
- 需求：不引入多用户即可在团队间交换评审意见与整个项目包。
- 行为与验收：
  - `reviewPackage.exportReviewPackage` 导出 zip：`script.md`、`shots.csv`（镜号 / 描述 / 台词 / 时长）、
    `frames/`（逐镜定稿图与草图）、`characters/`（角色定妆照与三视图）、`review.yaml`（script / shots /
    characters 三段，每条带 `pass` / `note` / `rating` 空表），并写入项目内容指纹（`fnv1a64:`）；读不到的
    产物记入 `missingAssets`，不阻断其余条目。
  - `reviewPackage.importReviewPackage` 解析 `review.yaml`（坏格式拒收，项目 id 不一致拒收），逐条转调
    `run` 路由既有 `setHumanVerdict` / `setHumanRating` / `setScriptHumanVerdict`，不新造裁决写入口；
    项目指纹变化时返回 `stale` 与旧版提示但仍写回；未知镜头 / 角色只进 `errors` 不中断其他条目；角色与
    剧本评分没有既有写入通道时在 `notes` 里明说忽略，超长备注截断写回并说明。
  - `reviewPackage.exportProjectPackage` 导出 `manifest.json` + `project.json` + `production.json` +
    `assets/`（项目与生产数据里引用的全部产物）；`reviewPackage.importProjectPackage` 新建独立项目 id，
    资产写到新项目目录并改写节点与 production 里的产物地址，原项目与原产物不动。
  - 项目主页提供「评审包与项目包」界面入口（`ProjectPackageSection` + `useReviewPackageActions`）：
    导出评审包 / 项目包触发 zip 下载并展示文件名、大小、摘要与缺失产物；导入评审意见上传 zip 后展示
    `stale` 旧版提示、`notes` 与逐条 `errors`；导入项目包展示新项目 id、资产数量与 warnings，并广播
    `comfyapp:canvas-store-changed` 刷新项目列表；动作进行中禁用按钮，失败落 toast 且不冒充成功。
  - 全程不引入登录、用户、角色或共享存储；`db-backup` 只做整库 / 整应用备份，不当作单项目包复用。
- 落点：`src/lib/review-package/**`、`src/server/api/routers/review-package.ts`、`src/server/api/root.ts`；
  `src/components/studio/project-home/ProjectPackageSection.tsx`、
  `src/components/studio/project-home/hooks/use-review-package-actions.ts`、
  `src/components/studio/project-home/ProjectHomePage.tsx`；
  用例 `src/lib/review-package/review-package.test.ts`、`src/server/api/routers/review-package.test.ts`、
  `src/components/studio/project-home/ProjectPackageSection.test.tsx`、
  `src/components/studio/project-home/hooks/UseReviewPackageActions.test.tsx`；
  `docs/product/team-architecture-roadmap.md` §3（阶段 ①）、`docs/product/feature-catalog.md` §2.25。

#### FR-TM-03 RBAC 六角色与对象级权限

- 状态：部分实现（服务端 RBAC 矩阵与对象级强制已落地；身份入口 / 角色管理界面待接）
- 需求：导演 / 编剧 / 美术 / 后期 / 制片 / 观察者六角色，对项目 / 集（含系列与剧本）/ 镜头（含成片与生成）/
  资产 / 设置五类对象有「看 / 改 / 批 / 删」矩阵，且在一处强制。
- 行为与验收：
  - 角色矩阵 v1 入库：`docs/product/team-architecture-roadmap.md` §4.1（导演全权；编剧改集不改镜头；
    美术 / 后期改镜头与资产、不改剧本；制片可批项目 / 集 / 镜头 / 资产与设置、不可删设置；观察者所有对象只看）。
  - 服务端唯一强制点：`authedProcedure` 的 RBAC 中间件（`src/server/api/trpc.ts`）调用
    `src/server/lib/rbac-enforce.ts`；对象级归属解析（项目 / 系列 / 集 / 镜头 / 资产归属人视为导演）收在同一辅助模块，
    授权按最具体对象 → 上层对象 → 全局匹配，跨项目授权不顶替本项目。
  - 无角色不能读 / 写越权对象：越权一律 `FORBIDDEN` 并写 `permission_denied` 审计；授予 / 变更 / 撤销角色写
    `role_changed` 审计（`rbac.listAssignments` / `rbac.assignRole` / `rbac.revokeRole`）。
  - 本机单用户路径保留：没有 `teamMember` 记录时继续走旧路径，不因 RBAC 被锁死；身份入口（登录 / 会话 /
    当前成员解析）与角色管理界面仍待接入。
  - 与 G-BOARD 看板只读 controller（§17）不重复实现权限。
- 落点：`src/lib/auth/rbac.ts`、`src/lib/auth/rbac-client.ts`、`src/server/lib/rbac-enforce.ts`、
  `src/server/db/schema-team.ts`、`src/server/api/routers/rbac.ts`、`src/server/api/trpc.ts`、
  `src/server/lib/audit.ts`；用例 `src/lib/auth/rbac.test.ts`、`src/server/api/routers/rbac.test.ts`；
  `docs/product/team-architecture-roadmap.md` §4.1；本单实施。

#### FR-TM-04 审批权限、操作审计日志、AI 改动变更单同通道

- 状态：部分实现（服务端审计中间件、变更单内核、AI 内容写入拦截与只读查询已落地；界面、回滚与高风险写全量强制待接）
- 需求：审批权限与操作留痕可追溯；AI 改动变更单写进既有审计 / 历史通道，不另建日志体系。
- 行为与验收：
  - 统一审计：`auditLog` 增结构化列（`actorType` / `actorId` / `runId` / `action` /
    `objectType` / `objectId` / `projectId` / `before` / `after` / `outcome` / `changeRequestId`），
    旧事件与 `meta` 保持兼容。`authedProcedure` 的 mutation 中间件自动记录 actor、对象与字段级
    before/after（RBAC、run 五动作按事件名归类）；敏感输入脱敏、长文本截断；审计写入失败不阻塞主流程。
    production REST 保存与工坊纯 Node 桥同样落结构化审计；工坊 run 启动生成 `runId`，审批与变更单
    审计带 `runId`。
  - AI 内容变更单：自主 run 的剧本、角色、分镜、剧本改写与角色文本重做经 `writeAiContentPatch`
    写入 `changeRequest`；`stage` 模式先落 `pending`，批准前 `production` 保持旧值；`run.approve`
    （含工坊 MCP `controlRun("approve")`）批量批准当前 run 的 pending 变更并写入 production；
    驳回不改内容。`auto` 策略自动审批，同样保留 `change_requested` + `change_approved` 两条审计。
  - 只读与审批面：`audit.list` 可按项目 / 对象 / actor / runId / 事件筛选；`changeRequest.list /
    requestContent / approve / reject` 提供人工提案、查询与审批入口。
  - 尚未完成（保持部分实现）：变更单回滚接口、界面入口、删除项目 / 覆盖定稿等高风险人工写强制走
    变更单；工坊 MCP 直接写内容目前记入审计但未经变更单审批。
- 落点：`src/server/db/schema-llm.ts`、`schema-team.ts`、`drizzle/0031_audit_change_request.sql`、
  `src/server/lib/audit-core.ts`、`change-request-core.ts`、`change-request.ts`、`trpc-audit.ts`、
  `src/server/api/trpc.ts`、`src/server/api/routers/audit.ts`、`change-request.ts`、`run.ts`、
  `src/server/workshop/change-request.ts`、`production-bridge.ts`；
  用例 `src/server/api/routers/change-request.test.ts`、`src/server/agent/run-engine.test.ts`。

#### FR-TM-05 分享链接有效期 / 水印 / 下载权限

- 状态：部分实现（服务端分享签发 / 列表 / 撤销、公开预览水印与干净母版下载已落地；界面入口待接）
- 需求：分享链接可设有效期、水印与是否允许下载；能发一条带有效期与权限范围的链接，
  预览带水印，只有被授权的人能下载干净母版。
- 行为与验收：
  - 分享对象：`film`（成片 `finalVideo`）、`shot`（单镜 `videoPath`）、`review_package`
    （按项目构建评审包 zip）。评审包只支持 `download` 权限档，不提供视频预览。
  - 权限档：`view`（只预览，强制开启水印）与 `download`（可预览 + 下载干净母版；
    预览是否加水印可选，默认开启；母版始终不被改写）。`view` 档访问下载端点返回 403
    `download_not_allowed`，响应不回吐母版地址。
  - 有效期与吊销：默认 24 小时，允许 5 分钟 ~ 30 天；令牌为 HMAC-SHA256 无状态签名，
    每次访问验签并查 `shareLink` 行确认吊销 / 过期 / 配置一致。过期或已撤销返回 410，
    签名错误 / 配置不一致返回 403，对象缺失返回 404。
  - 预览水印：预览档经 ffmpeg `drawtext` 烧录「仅限预览 · 被分享者标识 · 生成时间 · 有效期至 …」，
    按对象文件 mtime / size 缓存在产物根下的 `share/<shareId>/` 目录；预览响应支持 Range。
  - 下载：`download` 权限档才放行；视频按 Range 返回干净母版，评审包按需生成 zip；
    响应 `Cache-Control: private, no-store`。
  - 限流与审计：`/share/<token>`、预览、下载走既有端点限流（独立桶 `share-open` /
    `share-preview` / `share-download`）；签发、撤销、访问成功与拒绝分别写
    `share_created` / `share_revoked` / `share_accessed` / `share_denied`，
    审计配置快照（`permission` / `watermark` / `recipient` / `expiresAt` / `objectType` / `objectId`）
    与分享侧读数一致。成功访问记账按「链接 + 动作」在 30s 窗口内节流：一次访问只写一条
    `share_accessed`、只刷新一次 `lastAccessedAt`，播放器按 Range 连发的分段请求不重复记账；
    失败拒绝审计不受节流影响。管理面走 tRPC `share.create / list / revoke`，界面入口尚未接。
- 落点：`src/server/db/schema-team.ts`、`drizzle/0032_share_link.sql`、`src/lib/share-token/token.ts`、
  `watermark.ts`、`src/server/lib/share-service.ts`、`share-access.ts`、`share-target.ts`、`share-http.ts`、
  `file-stream-response.ts`、`src/server/share/share-preview.ts`、
  `src/server/review-package/build-review-package.ts`、`src/server/api/routers/share.ts`、
  `src/app/share/[token]/route.ts`、`src/app/api/share/[token]/{preview,download}/route.ts`；
  用例 `tests/share-token.test.ts`、`tests/share-links.test.ts`。

#### FR-TM-06 共享存储与项目包导入导出

- 状态：部分实现（存储根可配置、初始化标记、`previousRoots` 只读回退、一次性迁移与启动预检已落地；CAS 资产库与项目包 v2 去重已落地；共享素材增量备份与恢复已落地；系列级权限隔离代码与对象级用例已落地；身份入口 / 角色管理界面、host 档与两台真实机器验收读数仍缺，不转已上线）
- 需求：项目包在 NAS / 共享存储上导入导出，资产去重、备份与权限隔离；换机器或多人协作时有共同的素材落点，同时不把云同步拉进本条。
- 行为与验收：
  - **存储根可配置范围（本机 / 挂载的 NAS）**：支持本机目录与操作系统已挂载的 NAS 路径（如 SMB / NFS 挂载点或 UNC 路径）；应用不内置网络协议客户端、不保存 NAS 凭据，挂载与共享权限由操作系统负责；云对象存储 / 云同步不在本条范围内。默认根仍为 `<appRoot>/generated`，解析优先级为 `COMFYAPP_GENERATED_ROOT` > `<appRoot>/data/storage.json`（`root` 与只读回退 `previousRoots`）> 默认根；`src/lib/media/output-paths.ts` 是唯一解析出口，`/api/generated/...` URL 前缀与既有布局不变。
  - **根校验与迁移**：新根需有初始化标记文件，拒绝直接写入任意非空未标记目录；写入采用同目录临时文件 + 原子 rename；新产物只写主根，`artifactDiskPath` 在主根缺失时按 `previousRoots` 只读回退，旧产物仍可读；切换根通过 copy → 校验 → 原子切换配置 → 旧根保留只读，中断不切主根、重跑幂等。启动预检（launcher 起服务前）必须验证挂载存在、目录可读可写、支持原子 rename 与剩余空间，失败即阻断启动并给出配置回退出口，不静默回落本机；预检项同批登记 `docs/standards/launch-and-build.md`。
  - **内容寻址与去重（CAS）**：长期素材（资产库、角色库、参考素材库、项目包导入资产）统一写入 `<storageRoot>/objects/sha256/<前两位>/<完整 sha256>`，逻辑地址为 `/api/generated/objects/sha256/<前两位>/<完整 sha256>`，项目 / 资产记录只持哈希引用；`asset-store.ts` 是唯一入库入口，不再双写旧的 `assets/<assetId>/` 目录，不新增第二套素材库；任务临时产物保留现有任务目录，在入库 / 导出时转 CAS。写入先写同目录临时文件再原子 rename，命中已有同哈希 blob 直接复用（已有对象不覆盖，校验不符明确报错）；删除资产只删逻辑引用、不立即删共享 blob，物理清理只走显式维护性 GC（需无其他机器引用或处于单写维护模式）。
  - **项目包导入导出**：复用 FR-TM-02 项目包结构（`manifest.json` / `project.json` / `production.json` / `assets/`）并升为 v2：`manifest.assets[]` 逐项记录 `sha256` / `size`，`manifest.files[]` 覆盖 `project.json` / `production.json` 等全部清单文件，完整性校验拒绝缺件、哈希 / 大小不符与未登记文件并逐条指出文件；导出前自检，导入逐项核对清单与哈希，缺件 / 哈希不符逐条明说并拒绝；兼容 v1 旧包（导入时现算哈希）；导入的每个资产先经 `asset-store.ts` 入 CAS 再建引用，命中已有 blob 复用，不复制到项目目录、不覆盖原项目与原产物。
  - **备份**：在现有数据库与应用数据备份之上增加 CAS 素材增量备份：备份目标维护 `backups/objects/sha256/...` 共享对象库，每次快照只复制备份库中缺失的 blob，并写数据库快照、应用数据与带哈希清单的 `manifest.json`（记录每个 blob 的 `sha256` / `size`、快照时间与完整性摘要）；所有产物先写同目录临时文件再原子 rename，任一步失败回滚已发布产物、不留半成品快照，中断后重跑只补缺失部分。同时把 `generated/` 下非 CAS 的任务产物 / 成片 / 素材按内容哈希纳入同一个对象库，`manifest.artifacts` 记「相对存储根的路径 → `sha256` + `size`」，恢复时按清单写回存储根。恢复前校验数据库完整性、清单与备份库 blob，现有且哈希一致的对象跳过、缺失或损坏的回填并校验哈希，失败保留当前库与明确原因；恢复完成后回扫库里引用的产物，缺失的数量写进启动日志与恢复读数（设置页「恢复备份」区），不当作恢复成功；轮转只删旧快照的 DB / 应用数据 / 元数据，未被任何快照引用的 blob（含只被 `artifacts` 引用的）延迟到显式清理释放。
  - **权限隔离粒度**：物理隔离按团队 / 工作副本单位——每个团队在共享存储上有独立存储根目录，由操作系统共享权限隔离，不共用同一根；根内应用授权以**系列（series）**为最小单位，未归属系列的独立项目按自身项目命名空间；复用 FR-TM-03 `rbac-enforce` 对象归属链与六角色矩阵、FR-TM-04 审计通道（越权写 `permission_denied`），不新增 team 表。读取 / 导出 / 分享 / 项目包导入取素材前统一过权限，不能通过 URL、哈希或项目包读取其他系列 / 团队产物。
  - **权限隔离实现进度（应用层）**：`src/server/lib/storage-authz.ts` 统一解析产物归属链（系列 / 季 / 集 / 项目 / 制作数据 / 资产 / 镜头 / 角色 / 任务 / 成片），复用 `rbac-enforce` 的角色决策；`/api/generated/[...path]`、评审包与项目包导出 / 导入、分享创建与分享目标解析均先校验权限，越权或跨系列引用写 `permission_denied` 审计并拒绝；无 teamMember 记录时仅对象归属人放行，跨用户读取不再走单用户直通路径。资产面同步加固：项目档列表 / 目录树 / 重命名缺 `projectId` 一律拒绝、查询与目录前缀改写按 `projectId` 收窄、子目录路径统一规范化校验；删除资产只删逻辑引用，弹窗文案按 CAS 口径说明，物理清理新增维护脚本 `scripts/db/cas-gc.mjs`（`pnpm db:cas-gc` 默认只读巡检全库引用，`--delete` 才删除无引用孤儿对象，删前重扫引用集，幂等）。用例：`src/server/lib/storage-authz.test.ts`、`src/app/api/generated/[...path]/route.test.ts`、`src/server/api/routers/review-package.test.ts`、`tests/share-links.test.ts`、`src/server/api/routers/asset-scope.test.ts`、`tests/db-cas-gc.test.ts`。
  - **多机验收缺口（未完成）**：本机没有真实 SMB / NFS / NAS 与 macOS 挂载环境，尚未取得两台真实机器指向同一根时的导入 / 继续生成耗时、重复素材占用差值、并发写入与断网恢复读数；也未验证 Windows SMB / Linux NFS / macOS SMB 三平台挂载能力矩阵。补齐前不得把本条标为已上线（整体仍是部分实现）。
  - **数据库位置**：本机 SQLite 与 `data/` 仍留在各自机器，共享根只放产物与 CAS 对象；NAS 与去重模型评估已确认（结论见 [team-architecture-roadmap.md](team-architecture-roadmap.md) §4.2.1）：SQLite / `data/` 仅限本机本地文件系统，禁止放 SMB / NFS / UNC 共享根，跨机共享只走不可变 CAS 对象与项目包。两台机器指向同一挂载根时，项目包在另一台导入后可继续生成且相同素材不重复占空间。
  - **实施拆分与前置**：阶段 ② 的身份入口、RBAC、审计与分享落地（含角色管理界面）、host 档落地并具备真实多机环境后，按「NAS 限制与去重模型评估」→「存储根可配置与启动预检」→「CAS 资产库与项目包去重」→「素材增量备份」→「权限隔离与多机验收」实施；子单逐项登记在路线图 §4.2 与当前工单下。最后一项取得两台真实机器的共享一致性、耗时、占用与失败重试读数后才升级为已上线，单机模拟不算完成。
- 落点：`docs/product/team-architecture-roadmap.md` §4.2（规格摘要与拆单）；实施落点为 `src/lib/media/output-paths.ts`、`src/lib/media/asset-store.ts`、`src/lib/review-package/project-package.ts`、`scripts/launcher-core/**`、`scripts/db/{db-backup-core,app-data-backup}.mjs`、`src/lib/auth/rbac.ts`、`src/server/lib/rbac-enforce.ts`。

#### FR-TM-07 Render Farm 与 FR-QE-02 演进关系

- 状态：部分实现（地基已落地：节点注册与心跳、任务优先级、领活配额、run 执行窗口、
  低清→高清两档、按节点实测速率的成本估算；真实多机验收读数未取得前不转「已上线」，
  单机模拟不算完成）
- 需求：节点池 / 多 GPU / 优先级 / 配额 / 夜间批量 / 低清→高清 / 成本估算。
- 行为与验收：
  - **复用宿主契约，不另写调度器**：farm 只扩展 FR-QE-02 的 `task` 表与 host 领取链；
    节点不改项目数据模型，仍按任务表 `claimedBy='host'` 领取、由同一份
    `executor-dispatch.ts` 提交，不引入第二套队列/渲染器。
  - **节点注册、心跳与能力**：`renderNode` 表以稳定节点 id 为主键，记录名称、
    能力（`gpuCount` / `vramMb` / `models` / `maxConcurrency`）与实测速率
    （`gpuSecondsPerImage` / `gpuSecondsPerVideo` / `apiCallsPerGeneration`）；宿主每次心跳
    落一次 upsert（`lastSeenAt`），默认 30 秒未见心跳视为离线。节点能力/速率来自
    宿主配置（`COMFYAPP_HOST_NODE_ID` / `COMFYAPP_HOST_CAPABILITIES` / `COMFYAPP_HOST_RATES`），
    离线节点不参与在线统计但仍保留历史。
  - **领活协议与优先级**：`task.priority` 为整数列（默认 0，越大越先领）；领取顺序
    为 `priority DESC → sortOrder ASC → createdAt ASC → id ASC`。领取仍是一条原子
    `UPDATE … WHERE id IN (SELECT … ORDER BY … LIMIT ?) RETURNING id`，两个宿主从
    同一张表领取不重不漏；配额判定用纯函数在领取前过滤候选，未通过的候选留在
    `QUEUED`（不失败、不丢弃）。
  - **配额口径**：可由 `renderFarmConfig` 单行表配置（tRPC `farm.setQuota`）：
    `maxActiveTotal`、`maxActiveByProject`（按项目 id）、`maxActiveByUser`（按用户 id）、
    `timeWindows`（时段内 `maxActive`）；只统计 `RUNNING` 任务。缺项 = 不限制。
    `src/lib/production/render-farm.ts` 纯函数先单测，仓储/派发只做取值与落用。
  - **夜间批量执行窗口**：`run.start` 可带 `executionWindow: { start, end, days? }`
    （本地时钟 `HH:MM`，`days` 为 0–6 的星期，支持跨午夜，`end` 开区间结束）；
    引擎在**付费动作前**判定窗口，窗口外停在同一审批停点状态机
    （`awaiting_approval`，原因写明窗口范围），窗口内 approve/继续可放行。
  - **低清 → 高清**：`run.start` 可设 `draftFirst: true`。草稿档先按草图预设
    （0.25M，保留比例）为所有镜头出低清草稿并落 `draftShotRev`；草稿齐后停在
    `awaiting_approval(stage=shots)`，用户批准镜头（`Shot.approved=true`）并 approve run
    后进入正式档：只对 `approved === true` 的镜头按正式画幅出高清图，未批准 / 驳回镜头
    跳过，不重复出已批准且 rev 未变的正式图；草稿失败不覆盖已有正式图。
  - **成本估算**：以 `cost-ledger.ts` 的 `estimateRunCost` 为唯一计价内核，按在线节点
    实测速率加权均值标定单次 GPU 秒 / API 调用次数；缺单价 / 无实测速率时如实落
    `null` 与 `unmeasured`（「没量到」），不冒充 0 元。读数落入 `run.farmSummary`
    并随 run 状态返回。
  - **验收**：① 用例证明两个宿主从同一张表领活不重不漏、高优先级先领；② 配额与
    执行窗口纯函数及引擎停点用例；③ 低清草稿 → 批准 → 高清正式只重出批准镜头；
    ④ 成本估算按节点速率标定并保留未量到项；⑤ 真实多机环境（节点数、并发、失败重试、
    端到端耗时、成本）读数补齐后状态才改「已上线」。
- 落点：`src/lib/production/render-farm.ts`、`src/lib/core/repository-render-farm.ts`、
  `src/lib/core/repository-task-impl-queue-scan.ts`、`src/lib/comfyui/executor-dispatch.ts`、
  `src/lib/production/run-normalize.ts`、`src/lib/production/run-types.ts`、
  `src/server/agent/run-engine-tick.ts`、`src/server/agent/run-images.ts`、
  `src/server/api/routers/farm.ts`、`scripts/executor-host.mjs`、`src/server/db/schema-render-farm.ts`、
  `docs/product/team-architecture-roadmap.md` §5；真实多机验收单另立。

## 25. 代码成片（FR-CF）

> 「合同即代码」的确定性成片层（工作台「代码成片」入口）：与工坊 FR-WP 的提示词
> 驱动生成并列，同一份合同经静态 QA → 编译渲染计划 → 逐镜渲染 → 成片合成。
> 优先级与取舍见 [使用与排期](../guides/codefilm-usage.md)；成品验收清单见
> [质量评审清单](../guides/codefilm-quality-review.md)；API 层的能力不默认等于
> 工作台已可操作，状态逐条如实写在下面（词表见 catalog §1）。

#### FR-CF-01 制片合同 schema 与内置注册表

- 状态：已上线
- 需求：一份结构化合同是 LLM 与渲染器之间的唯一契约；所有可选词汇集中登记、按 id 引用。
- 行为与验收：① `codeFilmContractSchema` 是唯一 schema，类型从 `z.output` 派生；
  ② 合同字段覆盖 `meta` / `layout` / `shots` / `sets` / `props` / `characters` /
  `render` / `timeline`（含 `cuts`）/ `qaRules`；③ 内置注册表按形状收口——切点 / 构图 /
  运镜 / 线稿档位 / 角色 / 配色 / 天穹 / 场景预设各有唯一登记处，正式叫法见
  [术语表 §9](../glossary.md)；④ 引用了未登记 id 的合同在 QA 阶段报出 `path`，不在渲染期静默；
  ⑤ 角色支持两种形态：参数化角色（体型 / 头 / 眼 / 发 / 服装）与内置 VRM 角色
  （`characters[].modelRef` 指向 `seed_san` / `vrm1_constraint_twist`；VRM 外观参数仅作元数据保留；
  未登记 `modelRef` 在合同解析期带字段路径拒绝），
  外观签名按 `modelRef` 或参数派生供跨镜一致性 QA 使用；⑥ 字段语义与渲染计划编译口径以
  `src/lib/codefilm/` 的实现为准，本目录不复制实现细节。
- 落点：`src/lib/codefilm/contract-schema.ts`、`builtins.ts`、`builtin-*.ts`、`render-plan.ts`。

#### FR-CF-02 代码成片工作台

- 状态：已上线
- 需求：不写 JSON 也能管理成片并提供最小编辑面；合同 JSON 文本域仍保留为兜底入口。
- 行为与验收：① 侧栏成片列表（标题 / 版本 / 更新时间）与「新建」（内置两镜模板）；
  ② 标题可改、合同草稿可编辑、保存产生新版本且不覆盖历史；③ 资产目录点选把内置 id
  写进草稿；④ 静态校验结果除顶部 issues 列表外，还按字段路径归属到切点行与镜头卡，
  命中的控件给出 warning 边框并就地显示原因；⑤ 剪辑节奏支持切点增删与编辑（边界帧
  下拉、kind 下拉，软切时可编辑 `transitionDurationFrames`，硬切隐藏该字段）；⑥ 镜头
  字段支持逐镜与批量设置 `lineQuality` / `cameraSpec.composition` / `cameraSpec.move`，
  默认值按合同默认回显（不写入即保持默认）。
- 落点：`src/components/studio/codefilm/CodeFilmWorkspace.tsx`、`AssetPalette.tsx`、
  `CodeFilmShotCard.tsx`、`code-film-cut-editor.tsx`、`hooks/use-codefilm-workspace.ts`、
  `src/lib/codefilm/draft-edit.ts`。

#### FR-CF-03 静态 QA 与编译预览

- 状态：已上线
- 需求：渲染前用同一套判据回答「合同合不合法、编译成什么样」，不靠真渲染去试错。
- 行为与验收：① `validate` 返回逐条字段路径与原因，不通过不抛错，由调用方决定重试；
  ② `compile` 回吐补齐默认值的规范化合同；③ `toShots` 给出合同→工坊镜头预览，不写
  production；④ 剧本→合同生成（`generate`）只存在于 API 层，工作台没有对应按钮，
  因此该子块按「已上线（API）」读，不冒充用户可见能力。
- 落点：`src/lib/codefilm/qa-rules.ts`、`qa-cuts.ts`、`geometry-qa.ts`、
  `contract-compiler.server.ts`、`contract-to-shots.ts`、`src/server/codefilm/mcp-compile.ts`。

#### FR-CF-04 逐镜渲染与历史

- 状态：已上线
- 需求：用户显式触发某一镜的渲染，能看进度、取消、从多版里挑一版采用。
- 行为与验收：① `renderShot` 建一行历史后交进程内串行运行器，立即返回 PENDING 行；
  ② 进度经 SSE 推送（`use-codefilm-render-streams`），不新增第二套状态体系；
  ③ `cancelRender` 对排队中与进行中都生效，进行中的进程树按宿主既有的回收出口整树收；
  ④ `adoptRender` 只挪采用指针、不删历史；⑤ 工作台镜头卡展示逐镜历史与采用态；
  ⑥ 机器面同批可达：MCP 提供 `codefilm_start_render` / `codefilm_get_status` /
  `codefilm_cancel` / `codefilm_get_film` 四个薄工具，CLI 提供 `pnpm agent:codefilm start`
  与 `status` 两个子命令；合同可直接启动逐镜渲染、有界轮询进度（等待到上限回 `pending`，
  与真实失败分开）、取消、取回成片地址 / 磁盘路径与各镜采用版本，不重建执行栈；
  三个既有合同工具（生成 / 校验 / 预览）失败统一 `{ ok:false, error, issues }`。
- 落点：`src/server/api/routers/code-film.ts`、`src/server/codefilm/render-runner.ts`、
  `src/server/codefilm/machine-surface.ts`、`src/server/mcp/codefilm-tools.ts`、
  `scripts/platform/agent-codefilm.mjs`、
  `src/components/studio/codefilm/hooks/use-codefilm-render-streams.ts`。

#### FR-CF-05 渲染后端

- 状态：已上线
- 需求：同一份合同按 `render.backend` 走不同后端；无 Blender 的机器也要有可读的预览出口。
- 行为与验收：① `blender` 为主链（逐帧 PNG → ffmpeg 合成 mp4，含线稿 / 运镜 / 切点）；
  ② `three` 为快速预览（headless Chromium 渲首帧采样 → ffmpeg 合成），不需要 Blender；
  ③ `ffmpeg` 后端按 `RenderPlan` 的滤镜图合成；④ 缺渲染器时返回 `PRECONDITION_FAILED`
  并给可读提示（含补装命令），工作台显示提示、不白屏；⑤ CI 每日档在 E2E 之前安装
  ffmpeg 与 headless shell 作为前置，E2E 判据本身不变；⑥ 线稿样式 `render.lineStyle`
  （`clean_anime` / `manga_ink` / `sketch` + 覆盖 `width` / `taper` / `jitter` / `opacity` /
  `paperGrain` / `paperMode`）：不写 `lineStyle` 的旧合同编码与描线不变；`paperMode` 提供
  `dots`（网点）与 `watercolor`（水彩边缘）两档确定性纸面颗粒，颗粒在编码一步叠加；
  ⑦ `blender` 主链支持 VRM 角色：`characters[].modelRef` 经仓库固定载荷
  `scripts/renderer/blender/addons/VRM_Addon_for_Blender-4_10_5.zip`（MIT）导入内置 VRM 资产
  （`scripts/renderer/blender/assets/vrm/`，VRM Public License 1.0，来源与许可见该目录 README），
  MToon 材质自动补 `facet` AOV 以继续走 Sobel 墨线；humanoid 骨骼映射合同动作
  （walk / idle / wave / sit / turn / jump / look_down），shape key 驱动口型 / 表情
  （动作 `viseme` / `emotion`）；`three` 快速预览经 `@pixiv/three-vrm` 加载 VRM；
  缺插件 / 资产 / 骨骼时报可读错误，不静默降级为参数化角色。
- 落点：`src/server/codefilm/render-blender.ts`、`render-three.ts`、`render-video.ts`、
  `scripts/renderer/blender/`、`scripts/renderer/blender/engine/vrm_character.py`、
  `src/server/codefilm/three-page-script.ts`、`src/lib/codefilm/render-filtergraph.ts`、
  `src/lib/codefilm/builtin-line-styles.ts`。

#### FR-CF-06 成片合成与播放

- 状态：已上线
- 需求：把选中的逐镜片段拼成一部成片，并在工作台直接观看。
- 行为与验收：① `compose` 按每镜采用版（无采用时取最近成功）拼接，ffprobe 自检时长；
  ② 工作台「成片」区展示当前成片、本次合成结果与快速预览，视频走统一媒体基元；
  ③ 产物地址与磁盘根只有一处定义，写入与读取同一映射；④ 无可合成素材时给出空态说明，
  不静默生成空文件。
- 落点：`src/server/codefilm/compose-codefilm.ts`、`src/lib/media/output-paths.ts`、
  `src/components/ui/media-thumbnail.tsx`、`CodeFilmWorkspace.tsx`。

#### FR-CF-07 渲染成本估算与排期

- 状态：已上线
- 需求：排片前看得见代价——按每镜固定开销 + 帧单价给出粗估，并给出整片求和与
  队列读数，而不是承诺耗时。
- 行为与验收：① 单价按 1080p 实测标定（2026-12-26 120 帧 1080p 复测：干净档约
  0.87 秒/帧、Freestyle 增强约 1.06 秒/帧），按线稿档位分档；
  ② 短样片会被固定启动成本摊成高单价，估算法明确以 ≥100 帧样片重测为准；
  ③ 估算是工作台读数，不是闸门，不影响是否允许渲染；④ 工作台顶部显示
  「本片预计 X 分钟」= 各镜估算之和，并显示队列读数（已完成 / 进行中 / 排队中的
  帧数与预计剩余时间，随渲染流进度更新）；⑤ 独立使用与排期文档见
  [guides/codefilm-usage.md](../guides/codefilm-usage.md)，其中的数值与实现同源。
- 落点：`src/lib/codefilm/render-budget.ts`、`src/components/studio/codefilm/CodeFilmBudgetSummary.tsx`、
  `src/components/studio/codefilm/CodeFilmFilmTab.tsx`、`tests/codefilm-render-budget.test.ts`、
  `docs/guides/codefilm-usage.md`。

#### FR-CF-08 季合同拆集与逐集入队

- 状态：已上线
- 需求：一份季合同拆成多集，复用既有批量入队链路，不另起一套队列。
- 行为与验收：① `seasonPreview` 校验跨集帧时钟与引用，只预览不落库，并逐集返回集号 / 标题 /
  帧区间 / 校验问题，供工作台拆集表直接展示；② `renderSeason` 落 production.shots 并复用
  `seriesGeneration.batchGenerateSeason`（支持可选 `episodeNumber` 只入队指定集）；
  ③ 代码成片工作台「季」页签可选季、粘贴季合同 JSON、查看拆集预览表与逐集进度，提供每集
  「入队」按钮与「整季一键入队」；校验不通过或未绑定项目的集禁用入队；④ 视图层不新增 IO，
  预览 / 落库走 `codefilm-client`，选季 / 进度查询 / 入队动作都在 hooks 中消费。
- 落点：`src/lib/codefilm/season-contract.ts`、`src/lib/codefilm/codefilm-client.ts`、
  `src/server/codefilm/season-orchestrator.ts`、`src/server/api/routers/code-film.ts`、
  `src/server/api/routers/series-generation.ts`、`src/components/studio/codefilm/CodeFilmWorkspace.tsx`、
  `src/components/studio/codefilm/CodeFilmSeasonPanel.tsx`、
  `src/components/studio/codefilm/hooks/use-codefilm-season.ts`。

#### FR-CF-09 程序化配乐（L3 声音）

- 状态：已上线
- 需求：成片可选内置程序化配乐，不依赖外部素材或服务。
- 行为与验收：① `render.musicRef` 可选 `dusk` / `night`（省略 = 无声）；
  ② `composeCodeFilm` 在 `musicRef` 存在时按成片时长（已扣软转场）起 Blender 无头跑
  `scripts/renderer/blender/score.py` 生成 48kHz 立体声 WAV，再以 `-c:v copy -c:a aac -shortest`
  mux；生成或混流失败抛错、不写 `finalVideo`；③ 同一时长与预设两次生成 WAV 逐字节一致；
  ④ 草稿补丁 `DraftPatch.musicRef` 支持写入 / 删除；⑤ 工作台资产面板可选 `dusk` / `night` / 无声并回显当前值，
  当前成片与本次合成成片的 `<video>` 不默认静音，带 aac 音轨时直接出声。
- 落点：`scripts/renderer/blender/engine/music.py`、`engine/score.py`、
  `scripts/renderer/blender/score.py`、`src/lib/codefilm/contract-schema.ts`、
  `src/lib/codefilm/draft-edit.ts`、`src/server/codefilm/compose-codefilm.ts`、
  `src/components/studio/codefilm/AssetPalette.tsx`、`CodeFilmWorkspace.tsx`；
  工坊成片复用同一组 `dusk` / `night` 预设名，由 `src/server/film/bgm-procedural.ts` 以确定性
  48kHz 立体声 WAV 合成并提供 `preset:` 曲库条目（无 Blender 也可用）。
