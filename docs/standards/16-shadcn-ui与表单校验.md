## 16. shadcn/ui 与表单校验（Form + Zod）

> 本章目标：明确 shadcn/ui 在本项目的定位与分工边界，并给出表单方案的**推荐实现与备选评判**。
> 配套脚本/钩子：`.githooks/pre-commit`（结构检查，见 §12.6/§12.8 的 kebab 硬规则）。

> **占位符约定**：本文中 `{{...}}` 形式的占位符代表文档引用的真实值（如可执行文件名、地址、端口），
> 真实值由 `pnpm doc:check` 运行时从源码/配置动态提取并核对。占位符语义见
> [`docs/reference-facts.md`](../reference-facts.md)。改动上游源码后可运行
> `pnpm doc:check` 检查本文是否有值未同步。

### 16.1 定位：ui/ 是你"拥有"的组件库，不是 npm 依赖

shadcn 的本质是**把组件源码复制进仓库**，而非引入一个版本锁死的 npm 包。因此：

- `src/components/ui/*` 就是项目自有代码，可以（也应该）被阅读和按需改造。
- 由工具按需生成：优先用项目已钉版本的 `pnpm exec shadcn add <comp>`（`package.json` 的 `devDependencies.shadcn`，与 `components.json` 同仓维护，避免 `dlx @latest` 漂版本）；未装依赖的临时环境才用 `pnpm dlx shadcn@latest add <comp>`。

##### 16.1.1 `shadcn` 在 `devDependencies`：CLI 与运行时代码的分界（ISSUE #1803）

`shadcn` 是个 **CLI**：`src` 里零处 import 它，`components.json` 才是它的配置，它生成的
组件源码直接进 `src/components/ui/**`（那才是运行时依赖的东西）。所以它归
`devDependencies` —— 与 `drizzle-kit`、`typedoc`、`shadcn-registry` 那套同族。

**收益是语义准确，不是体积**：本仓是桌面应用、打包时 `dependencies` 与
`devDependencies` **不做区分**（`build-desktop.mjs` 整树解引用拷贝 `.next/standalone`），
所以挪它不省一个字节分发体积。**别把它说成体积优化**。

**为什么不为这条立机器判据**：「某个包是 CLI 还是运行时库」不是能可靠静态判定的性质 ——
启发式（有没有 `bin`、有没有被 import）在两头上都会误报：`eslint`、`prettier` 有 `bin`
却也可能被代码 import；`@types/*` 无 `bin` 却纯属开发期。一份会误报的清单，下场是被整条
忽略（§12.13 同源口径），所以这条**只作口径、不加扫描器** —— 新增依赖时由评审按
「`src` 里 import 不 import 它」当场判（§13.1 自查清单「新增依赖」那条）。

- 生成到 `src/components/ui/`，**文件名 kebab-case**（强制规则见 §12.6/§12.8，旧 PascalCase 已归一化）。
- 风格为 `base-nova`（`components.json`），底层是 **`@base-ui/react`**：生成的组件是 **base-ui 版**，不要混用 radix 版 shadcn。

### 16.2 分工原则：工具建界面，前端只写逻辑

```
ui/（工具生成，界面源码）        ← 尽量不碰
   ├─ button.tsx / dialog.tsx / input.tsx / form.tsx ...
业务代码（你写）
   ├─ src/app/(main)/...        页面 + 组合
   └─ src/components/<feature>/  feature 组件 + 组合 + 业务逻辑
```

- **ui/ 原语 = 界面源码**，归工具/AI 生成与维护；业务代码只 `import` 并组合它们，写业务逻辑（状态、数据、事件、校验）。
- **尽量不要手改 ui/**：
  - 改样式/行为：优先在使用处以 `className` 覆盖，或扩展 `cva` 变体（仅当确属通用变体时）。
  - 上游更新：`shadcn add <comp>` 可覆盖重生成（会覆盖本地改动）——因此保持 `ui/` 干净、把定制收敛到使用处，是长期低成本的关键。
- 别名（见 `tsconfig.json` / `components.json`）：`~/components/ui`、`~/components`、`~/lib/utils`（`cn`）。**统一用 `~` 前缀**（`@/` 非本仓库约定）。

#### 16.2.1 落地范式：controller hook + 纯展示视图

> 2026-09-02：以 `components/workshop/WorkshopPipeline.tsx`（原 1017 行 UI+逻辑混合体）为样板确立。
> 新页面与大型组件照此拆——目标是**逻辑可单测、界面可由工具重生成**。

四层职责（同一 feature 目录内）：

| 层       | 位置 / 命名                                        | 职责                                                          | 禁止                   |
| -------- | -------------------------------------------------- | ------------------------------------------------------------- | ---------------------- |
| ① 纯配置 | `<feature>/stage-config.ts`（kebab，`.ts`）        | 常量 + 派生展示数据（完成度、文案、网格）的**纯函数**         | React、副作用、DOM     |
| ② 逻辑   | `<feature>/hooks/use-<feature>.ts`（kebab，`.ts`） | state、持久化、拉取、生成流程、派生进度；返回 controller 对象 | `alert` / 直接操作 DOM |
| ③ 视图   | `<feature>/<Name>.tsx`（PascalCase）               | 只收 props + 组合 `ui/` 原语渲染，事件上抛                    | 自发请求、自算业务规则 |
| ④ 容器   | `<feature>/<Feature>.tsx`                          | 取 controller → 传给视图 → 挂弹层                             | 任何业务规则           |

要点：

- **controller 是唯一数据出入口**：`<WorkshopStageBody controller={controller} />`
  优于 30+ props 透传；视图仍是纯展示，只是整体消费 controller。
- **失败/阻断不走 `alert`**：逻辑层产出 `notice` 文案 + `dismissNotice`，由视图渲染提示条；
  `console.error` 照常保留，满足硬规则「失败路径必须有日志 + 用户可见出口」。
- **原生控件一律换 shadcn 原语**：`<button>` → `Button`、`<select>` → `Select`、
  `<textarea>` → `Textarea`；项目自有视觉 token（`bg-surface` / `text-ink` / `bg-primary/12`）
  在使用处以 `className` 覆盖（即 §16.2 允许的覆盖方式）。
- **base-ui 差异**：`Select` 的 `onValueChange` 签名为 `(value: string | null, details) => void`，
  业务侧用空串表达「未选」时需 `value ?? ""` 收敛。
- **顶层不建 `src/hooks/`**（§12.5）：feature 私有 hook 放 `<feature>/hooks/`，
  跨功能复用的就近放 `lib/`。

#### 16.2.2 已落地案例

> 落地顺序：① `components/workshop/WorkshopPipeline.tsx`（见 §16.2.1 开头）、
> ② `workflow-library/WorkflowLibraryDetail`、③ `shared/DynamicWorkflowForm`、
> ④ `workshop/ApiChannelSettings`、⑤ `studio/history/*`、
> ⑥ `studio/project-canvas/MaterialLibraryPanel`。
> 后续（2026-09-04）：⑦ `workflow-library/WorkflowLibrary`、
> ⑧ `app/(main)/settings`（页面级容器：page.tsx 只剩三个早退分支，
> 视图 `SettingsPageView.tsx` + 逻辑 `hooks/use-settings-page.ts`）。
> **全库分批推进计划与棘轮护栏见
> [第 17 章 UI 与逻辑分离](17-UI与逻辑分离.md)**，其中 §17.5–§17.7 记录了
> 每一批的拆分手法与踩到的坑。

**`workflow-library/WorkflowLibraryDetail`（原 399 行）**

| 层     | 产物                                                                                                  | 内容                                                  |
| ------ | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| ① 配置 | `workflow-library-detail-config.ts`                                                                   | 页签定义、props 契约、IO 归一化、源数据派生           |
| ② 逻辑 | `hooks/use-workflow-library-detail.ts`                                                                | 详情查询、格式/同步标志派生、页签与弹层状态、动作包装 |
| ③ 视图 | `WorkflowLibraryDetailView.tsx` + `sections/DetailHeader.tsx`、`DetailBody.tsx`、`DetailControls.tsx` | 纯展示，动作经 `controller.actions` 上抛              |
| ④ 容器 | `WorkflowLibraryDetail.tsx`                                                                           | 取 controller → 传视图，仅 ~20 行                     |

**`shared/DynamicWorkflowForm`（原 958 行 UI + 逻辑混合体）**

| 层     | 产物                                                                               | 内容                                       |
| ------ | ---------------------------------------------------------------------------------- | ------------------------------------------ |
| ① 配置 | `dynamic-workflow-form-config.ts`                                                  | 对外 props 契约、数值行判定、类型徽章回退  |
| ② 逻辑 | `hooks/use-dynamic-workflow-form.ts`                                               | IO 切分/分组、行拖拽手势、图片上传、值写入 |
| ③ 视图 | `DynamicWorkflowFormView.tsx` + `sections/WidgetInputRow.tsx`、`WidgetControl.tsx` | 纯展示，事件全部上抛                       |
| ④ 容器 | `DynamicWorkflowForm.tsx`                                                          | 取 controller → 传视图，仅 ~45 行          |

两条共同要点：

- **容器对外 API 保持不变**（props / default 导出 / 类型名），消费方零改动：
  WorkflowLibraryDetail 只有 1 处消费方；DynamicWorkflowForm 有 5 处，靠 barrel
  `index.tsx` 原样导出兜住 ——"内部重构不影响调用方"全靠这一层。
- **hook 内不做 early return**：空态 / loading 交给视图判断，保证 hooks 顺序稳定
  （WorkflowLibraryDetail 的「未选中工作流」空态即走这条）。

#### 16.2.3 混合形态台账与「自实现」棘轮（ISSUE #672，机器强制）

§16.2 的分工原则是「工具建界面、前端只写逻辑」，但在很长一段时间里它**只有原则、
没有判据** —— 于是实测出：`src/components/ui/` 的 29 个基元里只有少数被业务引用，
视图里手写 `<button>` 408 处、自建 `createPortal` 浮层 10 处、自写
`animate-spin`/`animate-pulse` 40 处，同一套按钮/浮层/加载态在多个目录里各实现一份。

（存量随治理逐批下降，当前值看 `pnpm ui:primitives:report` —— 写在正文里的
数字是**首次扫描快照**，不是实时值，免得每完成一批就要改一遍正文。）

**三条判据之外还有一侧**：P1/P2/P3 数的是「另一种写法出现了几次」，
对「**基元齐全但一次都没被用**」天然无感（`card` / `badge` / `input` /
`textarea` / `switch` / `separator` 的引用数都曾是 0）。那一侧由
`tests/ui-primitives-coverage.test.ts` 管，口径见 §16.2.4.4 ①。

本仓库的历史结论是**「只提醒 = 没有判据」**（§12.13 文件行数、§12.16 死代码同款），
所以每条判据的引入路径固定是三步：**先让判据看得见全部存量 → 冻结成棘轮（只许降
不许升）→ 清零后升为硬闸（恒为 0）**。顺序不能反：把硬闸建在看不见的存量上，就是
P82 那次「基线写着 78、真存量 157」的形态。

**当前状态：90 条判据全部是硬闸**（`HARD_GATE_RULES`），棘轮基线 `total` 为 0。
棘轮这条路径**不是死代码** —— 它是**新引入判据的起步形态**：新判据一上来通常有存量，
先冻结、清完再升硬闸。`--update` 因此只有一种合法用途：给旧基线里从未出现过的
rule id 登记起点；任何「已有 rule id 上升」都直接拒绝，硬闸未清零时连登记都不给。

```bash
pnpm ui:primitives            # 检查（90 条硬闸须为 0；pre-commit D 组「UI 基元复用棘轮」）
pnpm ui:primitives:report     # 只出清单（排批次用，不判失败）
node scripts/gates/check-ui-primitives.cjs --update   # 只给新引入的判据登记起点
```

##### 16.2.3.1 分层：预计算层 + 判据分档（ISSUE #1747）

这一节回答「这样一个 90 条判据、4800 行的脚本能不能分层」。**「分层」有三种含义，
只有一种能省时间**，所以先说清哪一种是哪一种：

| 含义                                             | 能不能省 | 为什么                                                                                                                                                                                                               |
| ------------------------------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 按**执行顺序**分层（先扫便宜的，贵的放后面）     | ❌       | 判据是硬闸、命中即阻断，**每一条都必须跑到**；跳过任何一条就是「判据宣称在跑、实际没有执行者」（§13.5.12 那一族）                                                                                                    |
| 按**代码归属**分层（基础基元一层、业务视图一层） | ❌       | 判据守的是「_视图层有没有自己实现一份_」，**新写一份自实现可能落在任何一个文件里** —— 基础层稳定恰恰意味着「有人在业务面里重新长出一个轮子」是唯一还在发生的形态。少跑基础档 = 对「有人再写一个 `<button>`」完全失明 |
| 按**同一份输入被重复算了多少遍**分层             | ✅       | 这才是白付的那一层：84 条判据各自 `stripComments(text)`，同一份文本被剥 84 遍                                                                                                                                        |

于是落地的是两件事，都不放松判据强度。

**① 预计算层**（脚本里的 `stripCommentsCached`）：把「剥注释」从「每条判据各算
一次」提成「**每份文本算一次**」。同一份文本只算一次的结果与「哪条规则在问」无关，
语义上零风险 —— 缓存的是**纯函数**，不是「某条规则在某份文件上的计数」
（后者会把正则、豁免、窗口一起钉进缓存键，改了规则忘失效就让红静默变绿）。
键是**文本自身**而不是路径（临时工作区的用例会把同一路径写成不同内容）。

实测（1070 份源文件 · 8 核 · 本机）：逐条现剥 **8.6s** / 单文件算一次 **0.4s**；
整脚本墙钟 **5.1–5.5s → 0.84–0.87s**（约 6 倍）。

**② 判据分档**（`RULE_TIER_IDS`）：把 90 条按「它守的那件事稳不稳」分成两档 ——
轴是**出口的稳定度**，不是「代码在哪个目录」：

- **CORE（基元层，80 条）** —— 答「视图层有没有绕过那个已经建好的基元」：出口是
  `ui/` 组件或 `lib/` 里已被反复固化的小工具，形态在半年尺度上几乎不动
  （`<button>` 永远是 `<button>`、`animate-spin` 永远是那个类名）。
- **SURFACE（业务面，5 条）** —— 答「某个领域里正在长的样板」：出口常常刚建不久
  （P75 空态卡、P76 `SelectMenu`、P84/P85/P86 三条近几批才接上的零引用基元），
  形态还会随业务调整。这一档是**新增判据的入口**：先在这里冻结、清完升硬闸。

**分档不放松任何判据**：两档都是硬闸、都要跑。它只做两件事 ——
`--report` 与失败输出**按档分组**（90 条一眼看得出「响的是哪一层」），以及
**分档本身受机器约束**：每条 rule id 必须**恰好**落在一档里，新增判据忘记登记时
`tierProblems()` 直接报错（`--report` 少列一条、失败输出漏掉它的形态是**静默**的，
与 §13.5.12「判据在场 ≠ 判据在跑」同族 —— 这里判的是「判据在场 ≠ 判据被分类」）。

```bash
pnpm ui:primitives:report   # 按档分组出清单（CORE / SURFACE 两段）
```

⚠️ **档位表不能写成 `HARD_GATE_RULES` 那种「一行一个 id」的形状**：
`tests/check-ui-primitives.test.ts` 的 `demoteToRatchet()` 靠那个**行形状**在源码里
定位硬闸登记项；档位表若逐行写成同一形状，正则会先撞上档位表、摘错行（实测 7 条
棘轮机制用例连坐）。**赌「源码里没有第二处相同行形状」的判据，会在第二处出现的
那天静默改错地方** —— 所以顺带把 `demoteToRatchet()` 锚回 `HARD_GATE_RULES` 那一段。

**判据**（`scripts/gates/check-ui-primitives.cjs`，基线
`scripts/gates/.ui-primitives-baseline.json`）：

| ID          | 判据                                                                                                                                                                                                                                                                           | 应改用什么                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P1**      | 视图层手写 `<button`                                                                                                                                                                                                                                                           | `~/components/ui/button` 的 `<Button>`（缺语义变体就先补变体）                                                                                                                                                  |
| **P2**      | 视图层自建 `createPortal(` 浮层                                                                                                                                                                                                                                                | `ui/dialog` / `ui/popover` / `ui/sheet` / `ui/dropdown-menu`                                                                                                                                                    |
| **P3**      | 视图层自写 `animate-spin` / `animate-pulse`                                                                                                                                                                                                                                    | 块级加载态 → `ui/page-loading` 的 `PageLoading`；行内 / 按钮内 → 同模块的 `Spinner`；占位 → `ui/skeleton`；进度 → `ui/progress`；状态圆点的脉冲 → `ui/status-dot` 的 `StatusDot pulse`                          |
| **P4**      | 视图层自写 `::-webkit-scrollbar` 外观                                                                                                                                                                                                                                          | `globals.css` 的三个具名类：`.custom-scrollbar`（密集日志区）/ `.soft-scrollbar`（文字编辑区）/ 全局兜底（见 §16.2.4.9）                                                                                        |
| **P5**      | 视图层自写剪贴板写入（`navigator.clipboard` / `document.execCommand`）                                                                                                                                                                                                         | `~/lib/browser-io` 的 `copyText`（含降级链路与 `navigator` 存在性判定）                                                                                                                                         |
| **P6**      | 视图层自写 Blob 下载（`URL.createObjectURL`）                                                                                                                                                                                                                                  | `~/lib/browser-io` 的 `downloadText` / `downloadJson`（`revoke` 与 `click` 的顺序收在出口里）                                                                                                                   |
| **P9**      | 视图层自绘模态浮层（视图里出现 `overlayClass(`）                                                                                                                                                                                                                               | `ui/dialog` 的 `Dialog` / `DialogContent`（居中卡片）或 `ui/sheet` 的 `SheetContent`（右侧抽屉）；全屏视图走 `ui/fullscreen-dialog` / `FullScreenLayer`（见 §16.2.4.12）                                        |
| **P10**     | 视图层自绘折叠 / 展开开关（`<details>` 或 `role="button"` + `▸/▾`）                                                                                                                                                                                                            | `~/components/ui/disclosure` 的 `Disclosure`（见 §16.2.4.13）                                                                                                                                                   |
| **P11**     | 视图层自绘可滚动浮层选项列表（同文件里既建 `PopoverTrigger` 又画 `▾`）                                                                                                                                                                                                         | `~/components/ui/option-list-popover` 的 `OptionListPopover`（见 §16.2.4.14）                                                                                                                                   |
| **P12**     | 视图 / 逻辑层里自写 `setInterval(` 轮询                                                                                                                                                                                                                                        | `~/components/ui/use-interval` 的 `useInterval`（见 §16.2.4.15）                                                                                                                                                |
| **P13**     | 视图 / 逻辑层里自写搜索关键字归一化（`.trim().toLowerCase()`，**或只 `trim()`**）                                                                                                                                                                                              | `~/lib/list-filter` 的 `normalizeNeedle` / `matchesNeedle` / `filterGroups`（见 §16.2.4.16）                                                                                                                    |
| **P14**     | 视图里自写展开集合的翻转样板（`{ ...src, [key]: !src[key] }`）                                                                                                                                                                                                                 | `~/components/ui/expansion-set` 的 `useExpansionSet`（见 §16.2.4.17）                                                                                                                                           |
| **P15**     | 视图里自写面板加宽档的三元（`<flag> ? <X>.wide : <X>.base`）                                                                                                                                                                                                                   | `~/components/ui/wide-panel` 的 `useWidePanel` / `WidePanelToggle`（见 §16.2.4.18）                                                                                                                             |
| **P16**     | 视图里自绘进度条填充（`style={{ width: \`${…}%\` }}`）                                                                                                                                                                                                                         | `~/components/ui/progress-bar` 的 `ProgressBar`；**数值**（夹取 / 比例 / 下限可见宽度）走 `~/lib/progress` 的 `clampPct` / `toPct` / `pctToWidth`（见 §16.2.4.19）                                              |
| **P17**     | 视图里自写键值行（muted/faint 标签叶子 + `displayValue(` / `JSON.stringify(` 值）                                                                                                                                                                                              | `~/components/ui/key-value-rows` 的 `KeyValueRows`（四种布局；缺值仍走 `~/lib/display-value`，见 §16.2.4.20）                                                                                                   |
| **P18**     | 视图里裸写 `<img` / `<video`                                                                                                                                                                                                                                                   | `~/components/ui/media-thumbnail` 的 `MediaThumbnail`（失败兜底与 `loading`/`decoding` 都在出口里；媒体语义可经 `as` 覆盖后缀推断，见 §16.2.4.21）                                                              |
| **P19**     | 视图里手写媒体拖拽源（`setData("application/x-comfyapp-media"`）                                                                                                                                                                                                               | `~/components/ui/media-drag-source` 的 `mediaDragSourceProps` + `MEDIA_DRAG_MIME`（源端与落点共用一份载荷定义，见 §16.2.4.22）                                                                                  |
| **P20**     | 视图 / 逻辑层里自己挂 `keydown` 监听                                                                                                                                                                                                                                           | `~/components/ui/use-hotkey` 的 `useHotkey`（`mod` 跨平台、`filterInput`、`enabled`，见 §16.2.4.23）                                                                                                            |
| **P21**     | 视图里自写滚动贴底（`scrollTop = …scrollHeight` 赋值）                                                                                                                                                                                                                         | `~/components/ui/use-scroll-follow` 的 `useScrollFollow`（贴底 / 跟随态 / 阈值 / 受控共享，见 §16.2.4.24）                                                                                                      |
| **P22**     | 视图里自写外部目标导航（`window.location.href =`）                                                                                                                                                                                                                             | `~/lib/external-open` 的结果归一与目标类型 + `~/components/ui/use-external-action` 的 `useExternalAction`（见 §16.2.4.25）                                                                                      |
| **P23**     | 视图里自写「标签 + 控件」的表单行（裸 `<label className="…block…">` + 输入控件）                                                                                                                                                                                               | `~/components/ui/form-field` 的 `FormField`（`htmlFor` / `aria-invalid` / `aria-describedby` 一次给全，见 §16.2.4.26）                                                                                          |
| **P24**     | 视图 / 逻辑层里自写读文件（`readAs*` 调用，或 `.text()` 调用）                                                                                                                                                                                                                 | `~/lib/file-io` 的 `readFileAsText` / `readFileAsDataUrl`（「读到空算不算失败」只在这里定，见 §16.2.4.27）                                                                                                      |
| **P25**     | 自写 `localStorage` 存取（`localStorage.getItem/setItem/removeItem` 调用）                                                                                                                                                                                                     | `~/lib/browser-storage` 的 `readStorageItem` / `readStorageJson` / `writeStorageItem` / `writeStorageJson` / `removeStorageItem` / `hasBrowserStorage`（见 §16.2.4.28）                                         |
| **P26**     | 视图里自写「Enter 提交 / Esc 取消」的键位判据（`onKeyDown` 里判 `"Enter"`）                                                                                                                                                                                                    | `~/components/ui/use-enter-commit` 的 `enterCommit` / `isCommitKey`（`preventDefault` 与 IME 判据一次给全，见 §16.2.4.29）                                                                                      |
| **P27**     | 自写「`try` + `catch` + 反馈通道(errorMessage)」样板                                                                                                                                                                                                                           | `~/lib/async-action` 的 `runAsyncAction` / `toActionResult`（失败文案一律 `errorMessage`，成功静默是**显式**的，见 §16.2.4.30）                                                                                 |
| **P28**     | 自己读媒体的自然尺寸（`naturalWidth` / `videoWidth` 这类属性名）                                                                                                                                                                                                               | `~/lib/media/natural-size` 的 `readNaturalSize` / `naturalAspectRatio` / `isPortraitMedia` / `formatNaturalSize`（读不到给 `null` 而不是 `{0,0}`，见 §16.2.4.31）                                               |
| **P29**     | 手拼查询串（`?key=${…}` / `&key=${…}`）                                                                                                                                                                                                                                        | `~/lib/query-string` 的 `buildQueryString` / `withQuery` / `readQueryParam`；媒体预览地址走 `~/lib/media/media-url`（见 §16.2.4.32）                                                                            |
| **P30**     | 按条目渲染的列表共用一块「最近一次操作」的错误位（`useState` 的错误槽 + 逐条写入点）                                                                                                                                                                                           | `~/components/ui/use-item-errors` 的 `useItemErrors`（错误挂在**那一条**上，条目删掉即随之消失，见 §16.2.4.33）                                                                                                 |
| **P31**     | 自写「这一轮已作废」的守卫样板（`let <名> = false;` + 读 + 置位）                                                                                                                                                                                                              | `~/lib/stale-run` 的 `beginStaleRun`（`commit` 一次给全「这一轮的写入」，含 `finally` 里的清 loading，见 §16.2.4.34）                                                                                           |
| **P32**     | 手拼服务端错误信封 / 自己判它的形状（`NextResponse.json({ error: … })`、`typeof body.error === "string"`）                                                                                                                                                                     | `~/lib/api-error` 的 `apiErrorBody` / `apiErrorDetail` / `readApiError`；**纯错误**响应走 `~/server/lib/error-response` 的 `errorResponse`（见 §16.2.4.35）                                                     |
| **P33**     | 手拼「时间戳 + 序号」的唯一 id（`Date.now()` 参与 id 拼装，同一串里另有 id 语义线索）                                                                                                                                                                                          | `~/lib/unique-id` 的 `nextId`（同一前缀内严格递增、序号不回绕）/ `uniqueStamp`（一次性 id）/ `randomToken`（可读短标记，见 §16.2.4.36）                                                                         |
| **P34**     | 自写「ComfyUI 报错 → 建议」的规则表（同文件里既有 `建议：` 行文，又有报错特征词的正则）                                                                                                                                                                                        | `~/lib/comfyui/error-advice` 的 `adviseOnError`（未识别给 `null`，不编造建议）/ `adviseWithFallback`（位置固定的那一行）/ `shouldAutoExpandError`（见 §16.2.4.37）                                              |
| **P35**     | 亲手拼一个画布节点（同一片段里既有 `type: "canvasNode"` 又有 `position:`）                                                                                                                                                                                                     | `~/lib/project-canvas/canvas-helpers` 的 `placeCanvasNode`（取落点 → 换算 → 组节点 → 追加四步一次给全，见 §16.2.4.38）                                                                                          |
| **P36**     | 手写「树的缩进档 + 子行集合容器」（同一个 class 串里既有 `ml-*`/`pl-*`，又有引导线 `border-l-*`，且同文件另有展开判据）                                                                                                                                                        | `~/components/ui/tree-rows` 的 `TreeChildren` / `TreeRow` / `indentClass`（缩进档与引导线是一组语义，见 §16.2.4.39）                                                                                            |
| **P37**     | 自写「某一条在忙」的执行态（单值忙碌位 `…BusyId` / `…retry…Id`，或把它与条目 id 比较）                                                                                                                                                                                         | `~/components/ui/use-item-action` 的 `useItemAction`（忙标记 + `isBusy` + 同步判重入 + 随条目消失收敛，见 §16.2.4.40）                                                                                          |
| **P38**     | 手写元素几何的算术（两个 `getBoundingClientRect()` 相减 / `scrollHeight` 除以行数 / 用 `clientHeight` 算落点 / 自接 `ResizeObserver` + 等值判断）                                                                                                                              | `~/lib/dom-rect` 的 `readElementBox` / `offsetWithin` / `readLineHeight` / `centerLineScrollTop` / `rectToAnchorRect` / `anchorRectToVirtualElement`；接线走 `~/components/ui/use-element-box`（见 §16.2.4.41） |
| **P39**     | 裸写「等一帧再做事」的调度（`requestAnimationFrame(`，**排除**回调里再次 rAF 自己的帧循环）                                                                                                                                                                                    | `~/lib/next-frame` 的 `onNextFrame`（一帧）/ `afterNextPaint`（两帧，等三方布局库重排）；两者都返回取消函数（见 §16.2.4.42）                                                                                    |
| **P40**     | 裸调剪贴板写入而不接反馈出口（`copyText(` / `copyLogText(`）                                                                                                                                                                                                                   | `~/components/ui/use-copy-feedback` 的 `useCopyFeedback`（成败各给一条出口）/ `useCopyResult`（只要成败、不报反馈）（见 §16.2.4.43）                                                                            |
| **P41**     | REST 路由里自写入参收窄（自己定义 `isRecord`，或「`req.json()` + 400 信封」同现）                                                                                                                                                                                              | `~/server/lib/request-body` 的 `readJsonRecord` / `isErrorResponse`；`unknown` 的收窄用 `~/lib/is-record` 的 `isRecord` / `isPlainRecord`（见 §16.2.4.44）                                                      |
| **P42**     | 自拼错误文案的「动作前缀」（`失败/异常/错误/无法…` 之类的字面量 + 冒号 + 紧跟一个错误取值动作）                                                                                                                                                                                | `~/lib/error-message` 的 `errorText(e, action, fallback?)`（动作名与详情两段式，分隔符只有一处定义，见 §16.2.4.45）                                                                                             |
| **P43**     | 手写「复制失败」的固定提示句（字面量里出现 `剪贴板不可用`）                                                                                                                                                                                                                    | `~/components/ui/use-copy-feedback` 的 `copyFailureText(target?)`（固定句走出口、**界面位置**经参数注入，见 §16.2.4.46）                                                                                        |
| **P44**     | 自写文本截断（`slice(0, N)` / `substring(0, N)` 且 **N ≥ 24**，同串出现 `…` / `truncated`）                                                                                                                                                                                    | `~/lib/text-clamp` 的 `clampText` + 具名上限（`LOG_DETAIL_MAX` / `TASK_ERROR_MAX` / `TRACE_LINE_MAX` …，见 §16.2.4.48）                                                                                         |
| **P45**     | 自写指数退避算术（`* 2 ** …` / `Math.pow(2, …)`）                                                                                                                                                                                                                              | `~/lib/retry-policy` 的 `backoffDelayMs` + 具名策略（`WS_RECONNECT` / `HISTORY_READ` / `OLLAMA_READY` …，见 §16.2.4.49）                                                                                        |
| **P46**     | 手拼日期串（`` `${d.getFullYear()}-…` ``）                                                                                                                                                                                                                                     | `~/lib/time-format` 的 `formatDate` / `formatShortDate` / `formatLocalStamp` / `formatCompactStamp`（见 §16.2.4.50）                                                                                            |
| **P47**     | 自写「扩展名 ⇄ MIME」映射表（字面量对 `"image/x": "ext"` / `".ext": "image/x"`）                                                                                                                                                                                               | `~/lib/media/mime-ext` 的 `mimeForExt` / `extForMime` / `extOfPath` / `stemOfPath` / `contentTypeForPath`（见 §16.2.4.51）                                                                                      |
| **P48**     | 自写「`unknown` 当宽松对象视图」（`typeof X === "object" && X !== null` 后紧跟 `as Record<string, unknown>`，同一变量名）                                                                                                                                                      | `~/lib/is-record` 的 `isRecord` / `isPlainRecord` / `asRecord`（见 §16.2.4.52）                                                                                                                                 |
| **P49**     | 自写文件名安全化（`replace(/[^…]/g, "_")`）                                                                                                                                                                                                                                    | `~/lib/safe-name` 的 `safeFileNameSegment` / `safeDisplayName`（见 §16.2.4.53）                                                                                                                                 |
| **P50**     | 自写数字精度格式化（`.toFixed(`）                                                                                                                                                                                                                                              | `~/lib/number-format` 的 `fixed` / `trimmed` / `trimFixed` / `alphaText`（见 §16.2.4.54）                                                                                                                       |
| **P51**     | 自写去重合并与区域设置排序（`.sort((…, …) => ….localeCompare(`）                                                                                                                                                                                                               | `~/lib/ordered-set` 的 `unique` / `uniqueSorted` / `uniqueBy` / `union` / `compareText`（见 §16.2.4.55）                                                                                                        |
| **P52**     | 自拼或自切 data URL（`data:${…};base64,${…}` / `indexOf(",")` / `split(",")` 与 `data:` 同现）                                                                                                                                                                                 | `~/lib/media/data-url` 的 `isDataUrl` / `isInlineMedia` / `toDataUrl` / `wrapBase64` / `toBase64` / `parseDataUrl` / `base64PayloadOf`（见 §16.2.4.56）                                                         |
| **P53**     | 元素上自写键盘键判据（`.key === "…"` 之类的字面量比对）                                                                                                                                                                                                                        | `~/components/ui/simple-key-handler` 的 `simpleKeyHandler`（元素上的那一个 `onKeyDown`）+ `~/lib/keyboard` 的 `normalizeKeyName` / `isKeyIn`（键名归一，两处共用一份，见 §16.2.4.57）                           |
| **P54**     | 自写 SGR 转义序列字面量（`\x1b[` / `\u001b[` 打头的形态）                                                                                                                                                                                                                      | `~/lib/log/log-ansi` 的 `hasSgr` / `stripSgr` / `stripAnsi`（剥与判两条账，见 §16.2.4.58）                                                                                                                      |
| **P55**     | 自写驼峰 ⇄ kebab 换算（`replace(/[A-Z]/g, …)` 带插值）                                                                                                                                                                                                                         | `~/lib/case-token` 的 `toKebabCase` / `toCamelCase`（见 §16.2.4.59）                                                                                                                                            |
| **P56**     | 手工把路径变成展示文本（`path.relative(` 当展示用 / `.split(/[\\/]/).pop()` 取末段 / `.replace(/\\/g, "/")` 归一分隔符）                                                                                                                                                       | `~/lib/path-display` 的 `toDisplayPath` / `stripPathPrefix` / `lastSegments` / `ellipsisMiddle` / `normalizeSlashes`（见 §16.2.4.60）                                                                           |
| **P57**     | 自写「剔掉私有 prop 再透传」的剔除表（`Omit<React.ComponentProps<…>, "a" \| "b">`）                                                                                                                                                                                            | `~/lib/dom-props` 的 `OmitOwnProps`（类型侧）/ `splitDomProps`（运行时剥）/ `commonOwnProps`（两表取交集，不是并集）（见 §16.2.4.61）                                                                           |
| **P58**     | 自写「给异步结果加超时」的定时器样板（`Promise.race(` 与 `setTimeout(` 同现 / `setTimeout(() => … resolve(｜reject(`）                                                                                                                                                         | `~/lib/with-timeout` 的 `withTimeout`（超时抛错）/ `withTimeoutResult`（超时给兜底值）/ `TimeoutError` / `sleep`（见 §16.2.4.62）                                                                               |
| **P59**     | 手写数值夹取（`Math.min(` 里包着 `Math.max(`、或反过来 —— **两种不同**的 Math 嵌套）                                                                                                                                                                                           | `~/lib/clamp` 的 `clamp`（纯夹取）/ `clampInt`（夹取 + 取整，`mode` 显式）（见 §16.2.4.63）                                                                                                                     |
| **P60**     | 自写大写归一（`(x ?? "")[.trim()].toUpperCase()` —— 明确处理了缺省或空白）                                                                                                                                                                                                     | `~/lib/upper-token` 的 `upperToken`（吃空白、缺省给空串）/ `upperTokenOr`（缺省给具名兜底）（见 §16.2.4.64）                                                                                                    |
| **P61**     | 裸写应用事件（`new CustomEvent(` / `addEventListener("<含冒号的名字>"`）                                                                                                                                                                                                       | `~/lib/app-events` 的 `emitAppEvent` / `subscribeAppEvent` + `AppEvents` 表（事件名与载荷同处定义）（见 §16.2.4.65）                                                                                            |
| **P62**     | 自写「事件值 → 值回调」的改写样板（`X => FUNC(X.target.value)` / `X => FUNC(X.target.checked)`）                                                                                                                                                                               | `~/lib/form-props` 的 `textHandler` / `checkedHandler` / `numberHandler` / `bindKey` / `readTextInput` / `digitsOnly`（见 §16.2.4.66）                                                                          |
| **P63**     | 自写分页 / 窗口切片的算术（`… .length - … * …` / `Math.ceil(… / …)` / **接收者像集合**的 `.slice(-N)`）                                                                                                                                                                        | `~/lib/page-window` 的 `tailPages` / `countAfterPage` / `tailWindow` / `chunkRange` / `LOG_MODAL_MAX_ROWS`（见 §16.2.4.67）                                                                                     |
| **P64**     | 把高频进度回调直接写进 state（`onProgress: (…) => setXxx(`）                                                                                                                                                                                                                   | `~/components/ui/use-throttled-progress` 的 `useThrottledProgress`（单值）/ `useThrottledProgressMap`（按条目）/ `createThrottleGate`（只借闸门）（见 §16.2.4.68）                                              |
| **P65**     | 一次异步动作的忙碌位复位写在成功路径上（`setX(true)` → `await …` → `setX(false)`，且复位不在 `finally` / `catch` 里）                                                                                                                                                          | `~/components/ui/use-busy-action` 的 `useBusyAction`（复位绑在 `finally` 上、异常不吞、卸载守卫）；store 级忙碌位见 `~/components/update-check/update-check-store` 的 `runChecking`（见 §16.2.4.71）            |
| **P66**     | 自建「同一时刻只跑一件」的重入闸门（名字带 `busy`/`pending`/`inflight`/`locked`/`running`/`checked` 的 `useRef` + 写一次 + 读两处）                                                                                                                                            | `~/lib/reentrancy-lock` 的 `useReentrancyLock`（同步 `tryEnter` / `exit`）/ `createReentrancyLock`（跨组件实例、非 hook 场景）（见 §16.2.4.69）                                                                 |
| **P67~P83** | 见各自的 §16.2.4.x（`ui/` 层自造组件绕开 shadcn 基元、视图层手写 `<input>` / `<label>` / `aria-pressed` / `dark:palette`、缺可访问名、自闭合 `border-*`、空态卡、`<select>`、`w-N h-N`、`<Button>` 图标与 `title=`、屏级标题字阶……）                                           | 逐条见 `pnpm ui:primitives:report` 与对应章节                                                                                                                                                                   |
| **P84**     | 视图层手搓面包屑（`/` 分隔 span + 段数组 `map`；形态锚，不按名字找）                                                                                                                                                                                                           | `~/components/ui/breadcrumb-path` 的 `BreadcrumbPath`（建在 `ui/breadcrumb` 的整套 slot 上：`nav`+`ol`/`li` 层级与 `aria-current="page"`）（见 §16.2.4.72）                                                     |
| **P85**     | 视图层手写 `<table>`（裸标签，丢掉基元的 `data-slot` 与统一排版）                                                                                                                                                                                                              | `~/components/ui/table` 的 `Table` / `TableHeader` / `TableRow` / `TableCell` / `TableHead`（见 §16.2.4.72）                                                                                                    |
| **P86**     | 视图层手搓「`h1` + 副说明 + 右侧动作组」的屏级页头（**形态锚**：`.u-title-page` 的标题与 `mt-1 text-sm` 的副说明**在同一段窗口内同现**；色类不进锚，见 §16.2.4.73）                                                                                                            | `~/components/ui/page-header` 的 `PageHeader`（标题从 `pageHeaderTitle(view)` 取，一屏不许有第二个名字）（见 §16.2.4.73）                                                                                       |
| **P87**     | 整块容器自带背景模糊（卡片 / 弹窗 / 浮层 / 抽屉；贴边条按行内形状放行）                                                                                                                                                                                                        | 整块不透明、撤 `backdrop-blur`：它下面是一层遮罩或静止页面，模糊 0 像素效果却整树多一个图层。贴边条（顶栏 / 页脚 / 状态栏）**留模糊、去半透**（见规范 03 §3.13）                                                |
| **P88**     | 视图层 host 元素用原生 `title=`（`<span>` / `<div>` / `<p>` / `<code>` / `<kbd>` …；`iframe` / `object` / `embed` 与 SVG `<title>` 豁免——前者是无障碍强制项、后者是合法落点）                                                                                                  | `~/components/ui/hint` 的 `<Hint label=…>`（Base UI Tooltip，走设计 token、主题化）—— 与 P82 `<Button>` 的出口同一件东西（shadcn composition.md「悬停说明走 Tooltip、不走原生 title」）（见 §16.2.4.77）        |
| **P89**     | 字面字号 `text-[ 数字px ]`（如 `text-[ 12.5px ]` / `text-[ 15px ]` 这类任意值；正文里这样留空格是为免被 Tailwind 源扫描当成真候选名）                                                                                                                                          | 走 globals.css 的既有字号档（`text-4xs` / `text-3xs` / `text-2xs` / `text-xs` / `text-sm` / `.u-title` …）；要新档先加命名 token，不在调用点写 px                                                               |
| **P90**     | 本仓基元组件用原生 `title=`（`TITLE_PRIMITIVE_TAGS` **逐个列出**：`Toggle` / `Checkbox` / `Badge` / `ListBadge` / `PopoverTrigger` / `SelectTrigger` / `SelectPrimitive.Trigger` / `FieldLabel` / `Textarea` / `ToggleGroupItem`；`EmptyState title=` 这类组件自有 prop 不列） | 同 P82/P88：`~/components/ui/hint` 的 `<Hint label=…>`；别的触发器在内、`<Hint>` 在外（见 §16.2.4.80）                                                                                                          |
| **P91**     | 纯图标 Button 误用文字档 size + 方形盒子（`size` 为 default / xs / sm / lg，静态 `className` 含 `size-<数字>`，直接子级 icon 带 `data-icon`）                                                                                                                                  | `size="icon-sm"` 等方形档：文字档自带 `has-data-[icon=inline-start]:pl-*`、只补左侧，icon 必偏心（#6235）                                                                                                       |

**「引入时的起点」不同，不是「性质」不同**：P1/P2/P3 落地时视图里摆着 408 / 10 / 40
处存量，只能先冻结成棘轮逐批降；P4 之后的大多数判据引入时那个形态已经是 0
（同批一起清零），所以一上来就是硬闸。**两者现在终点重合：90 条全部是硬闸**。
逐条的名字与实时计数看 `pnpm ui:primitives:report` —— 正文与脚本都不再抄一份清单：
脚本里那份手写的「P4 自绘滚动条 / … / P66 重入闸门」名字表就漂过一回（写着 66，
判据早已到 83，而升闸的 12 条一个都没被提到）。

硬闸的口径是「这八十七件事的**定义**只能有一处」，没有「冻结在某个数字」的中间态
可言。因此它们**不进基线**（`--update` 也不接受带违规的基线，否则「把违规一起写进
基线」就成了唯一的绕过方式）。
清零过程：P4 见 §16.2.4.9、P5/P6 见 §16.2.4.10、P7/P8 见 §16.2.4.11、
P9 见 §16.2.4.12、P10 见 §16.2.4.13、P11 见 §16.2.4.14、P12 见 §16.2.4.15、
P13/P14/P15 见 §16.2.4.16 ~ §16.2.4.18、P16/P17 见 §16.2.4.19 ~ §16.2.4.20、
P18/P19/P20 见 §16.2.4.21 ~ §16.2.4.23、P21/P22/P23 见 §16.2.4.24 ~ §16.2.4.26、
P24/P25/P26 见 §16.2.4.27 ~ §16.2.4.29、P27/P28/P29 见 §16.2.4.30 ~ §16.2.4.32、
**P30/P31/P32 见 §16.2.4.33 ~ §16.2.4.35**、
P33/P34/P35 见 §16.2.4.36 ~ §16.2.4.38、
P36/P37/P38 见 §16.2.4.39 ~ §16.2.4.41、
**P39/P40/P41 见 §16.2.4.42 ~ §16.2.4.44**、
P42/P43 见 §16.2.4.45 ~ §16.2.4.46、
**P44/P45/P46 见 §16.2.4.48 ~ §16.2.4.50**、
**P47/P48/P49 见 §16.2.4.51 ~ §16.2.4.53**、
**P50/P51/P52 见 §16.2.4.54 ~ §16.2.4.56**、
**P53/P54/P55 见 §16.2.4.57 ~ §16.2.4.59**、
**P56/P57/P58 见 §16.2.4.60 ~ §16.2.4.62**、
**P59/P60/P61 见 §16.2.4.63 ~ §16.2.4.65**、
**P62/P63/P64 见 §16.2.4.66 ~ §16.2.4.68**、
**P65/P66 见 §16.2.4.69 与 §16.2.4.71**（§16.2.4.70 是「刷新票据」的出口，
它自身不成判据）。

**提示级组件「自己取数」不在本节的 P 表里**（它判的不是「同一件事写了几份」，
而是「谁持有 IO」）：口径与现场见规范 [17-UI与逻辑分离.md](17-UI与逻辑分离.md) §17.3.1，
判据 `scripts/gates/check-passive-view-io.cjs`（硬闸，跑在 pre-commit 的 D0 档）。

**P4~P66 当前都是硬闸**（基线里已无条目，新增任何自实现直接被阻断）：
`pnpm ui:primitives` 在 2026-09 的分批治理后收于 **0 处 / 0 文件**。
「清零」不等于「以后不必管」—— 判据从棘轮变成硬闸（`--strict` 下基线上调即失败），
防护强度只增不减。

**范围与豁免**（脚本里的 `SCAN_DIRS` / `EXEMPT_DIRS`，与本节同源）：

- 扫描 `src/components/**` + `src/app/**`（与 §17.3 的棘轮同一批目录）；
  **P39~P42、P44~P66 额外扫 `src/lib/**` 与 `src/server/**`**
  （`LIB_SCANNED_RULES`）——
  这些账的落点本来就横跨两侧（帧调度在 `lib/project-canvas`、复制反馈在两处
  hooks、`isRecord` 的 5 份实现在 `lib/**`；后来 P50 的数字精度、P59 的夹取、
  P63 的倒序分页与尾部窗口更是**大半在 `lib`**）。**不能**把这两条根直接加进
  `SCAN_DIRS`：那会让 P1~P38 一起套到 lib 层，而 lib 层里全是这些出口的
  **实现本身**（`lib/browser-io.ts` 就是剪贴板出口）—— 实测会一次性报出 21 处
  「违规」，全是出口自己的实现；
- 豁免 `src/components/ui/**`（基元自身实现）、`<feature>/hooks/**`（§16.2.1 第②层
  是逻辑层）、`*.test.*` / `__tests__/**`；
- **豁免只剩两条**：`ui/` 自身实现与 `<feature>/hooks/**`（§16.2.1 第②层）。

  ⚠️ **`hooks/` 只对「数视图实现」的判据豁免**（P1/P2/P3 那几条）。
  「逻辑层同样成立」的判据逐条列在脚本的 `HOOKS_ALSO_SCANNED`
  （P12 / P13 / P20 / P24 / P25 / P26 / P27 / P28 / P29 / P30 / P31 /
  P33~P36 / P38~P51 / P58~P64）—— 它们此前能生效
  只是因为落点恰好不在 hooks 下，而不是因为口径上该放行。
  P27 就是这条的实例：收口前全库 21 处里 **19 处**在 `hooks/`
  （设置页 12 个动作、工作流库 8 个、模型标签 3 个），按目录粗放地豁免
  等于对整条账视而不见；同期还顺手翻出 P13 的 2 处存量
  （`use-material-library` 只 `trim()` 没折小写，候选含拉丁字母时大小写敏感
  —— 与 §16.2.4.16 记的 `AttributeMultiSelect` 是同一个缺陷）。

  这里曾**整体豁免** `studio/ui/**` 与 `studio/shared/**`（理由是「它们是迁移对象
  而不是合规形态」）。P2 把它们的自搓浮层清干净后，豁免开始逐条归还；到
  §16.2.4 的目录归并完成时，两条豁免**已全部撤掉** —— 「豁免目录里的存量不进
  基线」意味着那里治理了多少、还剩多少**没有任何判据**，正是 §3.6.1「豁免必须
  显式」要防的失效模式。撤掉之后 P1/P2/P3 各自**全库清零**（含归并进来的
  11 + 24 个文件），棘轮由此变成硬闸。

  撤掉的另一面是**目录不得复活**：归并完还得有个判据挡住「下一个人再
  `mkdir studio/ui` 起一套」，见 `tests/ui-kit-single-home.test.ts`。

##### 16.2.3.16 浮层的「位置由谁定」：有锚点就必须交给 Positioner（ISSUE #717）

P2 把浮层收拢到 `ui/` 原语时踩过一个坑，值得单独立一条判据：**收拢容器不等于
收拢定位**。

节点 JSON 浮层的触发者是画布节点里的 `#id` 芯片，浮层却是由 store 打开的。
迁移时它被换成了 `ui/dialog` 配 `popupClassName="fixed top-24 left-1/2 …"` ——
看起来「自定义了这一处的位置」，实际是**丢掉了锚点定位**：`DialogContent` 的
Popup 基类自带 `top-1/2 -translate-y-1/2`，调用处的 `top-24` 覆盖不掉它，
两者叠加把浮层推到视口之上（实测 `top: -174`），头部与正文开头整片裁在窗口外。

**判据**：浮层的定位应当由基元的 Positioner 负责（`ui/popover` 可传 `anchor`，
支持元素 / 虚拟元素 / `{ getBoundingClientRect }` 形式的回调），翻转（flip）与
视口内收边（shift）也由它算 —— **不要在调用处手写 `top` / `left` / `translate`
去夹紧视口**：那既覆盖不掉基类自带的定位，也是第三份「摆位」口径
（§16.2.4.3 已把 `computePos` 这类派生像素值整片删掉过一次）。

`ui/dialog` 的 Popup 里**没有** Positioner，结构上就表达不了锚点定位；有锚点的
浮层一律走 `ui/popover`。没有锚点（居中模态）才用 `ui/dialog`。

**验证口径**：这类「位置对不对」的问题，单测只能锁结构（浮层挂在 Positioner 里、
关闭语义齐全），**别断言 `style.top` 这类派生像素值**（同 §16.2.4 的
`seed-mode-button` 那条）；四边是否真的在视口内，用真实浏览器按两档窗口
（宽窗 / 窄窗）各验一次。

#### 16.2.5 浮层层级是一张刻度表（ISSUE #672 P2 → P4，机器强制）

浮层收拢过程中暴露出第二处不一致：**层级各处一套魔数**。同一件事（下拉浮层）
在 `MultiSegmentPopover` 是 `9999`、`WorkflowSeedModeButton` 是 `9999` 配 `9998`
遮罩、节点 JSON 浮层用 `9000`/`9001`，全屏抽屉散落 `10005`/`10020` ——
谁也说不清「它比谁高」，新增一层只能再编一个更大的数。

P2 先把自搓浮层收进 `ui/` 原语、定下两条刻度；**P4 复查时余量里仍有 7 处
自成一档**（`9998` / `z-[ 10000 ]` / `z-[ 10020 ]` / `z-80` / `z-60` / 全屏视图的
`z-50` / `studio/logs` 的 `z-99`+`z-200`）。所以这里不再只定两条，而是**一张成体系
的刻度表** —— 每一档都对得上一类真实存在的浮层关系，不是「把魔数换个名字」。

**数值同时定义在两处**（`src/app/globals.css` 的 `@theme` 供工具类，
`src/lib/shell/overlay-z.ts` 供行内 `zIndex`），两处必须一致 —— 由
`src/lib/shell/overlay-z.test.ts` 逐档钉住。`zClass(tone)` 由档名派生工具类名，
不手抄第二份 `z-*` 字符串表。

| 档            | 值   | 工具类         | 谁在这一档                                                      | 判据                                           |
| ------------- | ---- | -------------- | --------------------------------------------------------------- | ---------------------------------------------- |
| `Z.base`      | 10   | `z-base`       | **局部叠层下限**：画布节点内容 / 子图、卡片内遮罩、节点内浮标   | 参照点是**自己的定位祖先**，比较对象在容器内部 |
| `Z.canvasUi`  | 20   | `z-canvas-ui`  | 画布 chrome：工具栏 / 侧栏 / 面板 / 角标提示                    | 压过节点，但仍在**所处容器**那一层             |
| `Z.canvasMax` | 30   | `z-canvas-max` | 画布最上层：IO 预览 / 底部工具栏 / 固定触发钮                   | 压过 `canvasUi`，仍不越出容器                  |
| `Z.modal`     | 90   | `z-modal`      | **模态遮罩与抽屉**、全屏视图、消息中心                          | 应用内的「顶」（`Z.overlay` 是它的旧名，同值） |
| `Z.popup`     | 100  | `z-popup`      | **挂在 `body` 的浮层**：下拉 / 气泡 / 右键菜单 / 节点 JSON 浮层 | 由模态内的控件打开，**必须压过 `modal`**       |
| `Z.toast`     | 1000 | `z-toast`      | 全局提示、底部状态栏                                            | 任何浮层之上                                   |
| `Z.chrome`    | 2000 | `z-chrome`     | **应用级 chrome**：窗口标题行（页签 + 最小化/最大化/关闭）      | 恒在最上；**可点性由层级保证**（见判据 4）     |

**四条判据（缺一条这张表就会退化回「一串更大的数」）**：

1. **`modal` 刻意不进 1000~1200 区间**：那是 React Flow 给节点选中态（约 1010）
   与悬浮态（1180，见 `globals.css`）留的位，应用模态插进去会和节点争层级。
2. **`popup` 必须高于 `modal`**：`ui/select` / `ui/popover` / `ui/dropdown-menu` /
   `ui/tooltip` 都是 portal 到 `body` 的，而它们常常**由模态内部的控件**打开。
   低于模态 = 点得开、点不中（同 §16.2.4 的日志面板回归，ISSUE #262）。
   `studio/logs` 的层级契约因此不再自成一档，直接取 `Z.modal` / `Z.popup`。
3. **画布内部的层级属于本表，但只在容器内比较**：它们从 `base` 起排，是为了让
   「同一个容器内部的关系有名字」，而不是「要和模态比高低」。跨容器比高低是
   误用 —— 那些元素压根不在同一个层叠上下文里。
4. **`chrome` 严格高于其余每一档 —— 标题行的可点性由层级保证**（ISSUE #310 第三次
   回归）。这是与 §12.8.1「几何让位」**互补的另一半**：`top-title-bar` 让位只保证
   标题行「不被盖住、不被压暗」，**不保证可点**。标题行自身是流内元素
   （`z-index: auto`），任何**后出现在 DOM 里**的定位元素都会在命中测试里压过它，
   而**第三方浮层不受本仓库让位规则约束**：base-ui 的 Dialog 在 modal 打开时往
   `body` 注入 `InternalBackdrop`（`div[data-base-ui-inert]`，
   `position: fixed; inset: 0; z-index: auto; pointer-events: auto`），它铺满整个
   视口（含标题行）。实测现场：「启动日志（comfyui-runtime.log）」点全屏后，
   页签与右上角的最小化/最大化/关闭**整排点不动**（遮罩在 `elementFromPoint`
   里赢下了顶部 36px）。
   取层级一律走 `TITLE_BAR_CHROME_CLASS`（`~/lib/full-screen-layer`，= `relative
   z-chrome`）；`relative` 不能省 —— `z-index` 对 `position: static` 的元素不生效
   （flex item 是特例，但依赖「父容器恰好是 flex」会让层级在布局重构后静默失效）。
   底部状态栏不在此列：它已经是 `fixed` + `z-toast`（正数层级），不会被 `z-index:
   auto` 的遮罩压过。

**两条硬约束（不在表里的写法一律阻断）**：

- 行内数字 `zIndex: 7` 与任意值写法 `z-[ 10000 ]`（规范 03 §3.2 已禁 arbitrary）
  **全库清零**，属硬闸；
- 刻度之外的**裸数字具名档**（`z-9999` / `z-80` / `z-99` …）—— 写得出来就说明
  又编了一档，**存量已清零、同为硬闸**（ISSUE #1811 收尾时从棘轮翻上来：
  棘轮车道没有成员之后，留着那份基线只剩「手改 JSON 就能把新违规登记成存量」
  这一条通道，而那是硬闸类本来没有的中间态，见 §13.6.2 的两类对照）。

```bash
pnpm ui:overlay-z            # 检查（Z1/Z2/Z3 三条硬闸，pre-commit D 组「浮层层级刻度棘轮」）
pnpm ui:overlay-z:report     # 只出清单（排批次用，不判失败；清零后的自证靠它）
```

**范围与豁免**（`scripts/gates/check-overlay-z.cjs` 的 `SCAN_DIRS` / `EXEMPT_DIRS`，
与本节同源）：扫 `src/components/**` + `src/app/**`；豁免
`src/components/ui/**`（shadcn **工具生成、尽量不手改**的目录，§16.1 ——
基元内部的 `z-50` 改成项目档会在下一次 `shadcn add` 被改回去，而机械换算
只会算错：`z-50` 在工具生成的语义里是「弹层」，在刻度表里对应的是 `popup`，
不是它数值上靠近的 `modal`）、`<feature>/hooks/**`（§16.2.1 第②层是逻辑层）、
`*.test.*` / `__tests__/**`。

**为什么豁免不是「灰区」**：`ui/` 里真正需要**语义正确**的那几处（`dialog` /
`sheet` 是模态档，`popover` / `dropdown-menu` / `select` / `tooltip` 是弹层档，
`dialog-overlay` 的遮罩是模态档）已经显式改成 `z-modal` / `z-popup`；剩下未改的
`z-50` 是工具生成的形态，判据够不着它们，而**改了反而更危险**（会被重新生成覆盖）。

**内容层的遮罩不在此列**：浮层遮罩的 class 串统一由
`src/components/ui/dialog-overlay.ts` 的 `dialogBackdropClass()` 产出，
`ui/dialog` 的 `DialogContent` 与 `ui/sheet` 的 `SheetContent` **默认各铺一份**，
它同时承载「顶部让出标题行」的硬规则（ISSUE #310：遮罩曾铺满视口，把页签与
窗口按钮一起盖住）。

**模态弹窗默认带遮罩是一条规定，不是一个可选项**（ISSUE #1742）：base-ui 的
`DialogPortal` 只自动注入一层 `InternalBackdrop`（`role="presentation"`、
`pointer-events` 兜底 + 外部点击判定），它是**透明**的 —— 只负责「点弹窗外关掉」，
**不负责好看**。此前 `DialogContent` 就停在这里：弹窗背后又亮又像能点，用户分不清
哪块是活的（实测现场：数据库过期确认弹窗背后整块首页照常发光）。现在
`DialogContent` 默认渲染 `DialogOverlay`，`showOverlay={false}` 是唯一的退出阀
（只给「本就要贴宿主、不该压暗背后」的极少数内嵌场景）。**别在调用处再铺一份** ——
那会与它叠成两层。遮罩底色是语义 token `--color-scrim`（浅 / 深两态各自取值），
「压暗了多少」由 `tests/dialog-backdrop-contrast.test.ts` 从编译产物真量。

**为什么 `lib/full-screen-layer.ts` 的 `overlayClass` 参数不变**：它是**定位**
判据（顶部让出标题行），层级由调用方经 `zClass` 参数给 —— 两件事分开，才让
「让位」这条硬规则（`check-title-bar-clearance.cjs`）不被层级改名牵动。
P4 之后所有调用方传的都是 `zClass("modal")` / `zClass("canvasMax")`。

##### 16.2.3.2 验证「是不是基元」时，别只认 `data-slot`

P1~P3 这类判据的**源码侧**由 `check-ui-primitives.cjs` 数（手写 `<button>` /
自建 portal / 自写 spinner），组件测试里常配一条「渲染出来的每个按钮都带
`data-slot="button"`」的断言作二次证据。**这条断言的口径不完整**：

`data-slot` 是一个**被谁最后施加就归谁**的属性，而 Base UI 的复合件会在渲染
路径上重写它 —— 最典型的是 `<TooltipTrigger render={<Button …/>}>`（`ui/hint`
的 `<Hint>` 就是这个形态，`ui/sidebar` 的折叠态图标按钮从装入起也是）：按钮
本体仍是 `buttonVariants` 渲染的，但元素上的 `data-slot` 变成
`tooltip-trigger`。按 `data-slot` 一刀切判，就会把「加了悬停提示」误读成
「退回手写 `<button>`」——假红一次，而真正想防的东西并没有被防住。

**写法口径（两条，取其一即可）**：

- 判**基元自己的类**：`expect(el.className).toContain("group/button")`
  （`buttonVariants` 的 base 串），这是任何 `render` 接管都拿不掉的证据；
- 判**角色集合**：接受 `data-slot` ∈ `{button, tooltip-trigger}`，并对后者补上
  第一条那种基元类断言。

反面写法是 `expect(el.getAttribute("data-slot")).toBe("button")` 直接等值。
另外，全库**没有任何样式或门禁按 `[data-slot=button]` 取元素**（`ui/button-group`
用的是 `button-group` / `select-trigger` 两个别的名字），所以这个接管不影响外观，
只影响「按 `data-slot` 断言身份」的写法。

**同一个 `render` 接管机制还有更狠的一面：外层套一个不转发 props 的组件，会把里层
触发器的 props 整个吞掉**（ISSUE #1384）。`Menu.Trigger` 这类基元的接管方式是「把
自身触发 props 灌进 `render` 收到的那个元素」，所以中间夹一层只认自己那几个 props
的组件（`<Hint>` 只吃 `label` / `side` / `accessibleName` / `wrap` / `children`）
就等于把这串 props 丢在门口 —— 按钮外观完好、`data-slot` 也照旧是 `tooltip-trigger`
（**最容易被误读成「接管成功」**），但它 `aria-haspopup` 不在、点开什么都不发生。
口径两条：

- **顺序：别的 `Trigger` 在内、`Hint` 在外**。两层 `render` 会合并到同一颗子元素上
  （`<Hint><DropdownMenuTrigger render={<Button />} /></Hint>`），互不吞并；
- **判据取 `aria-haspopup`，不取 `data-slot`**。前者是渲染结果属性、修前为 `null`、
  jsdom 就判得了；后者被 tooltip 接管后两种情况一模一样。**「浮层真的弹出来」只能在
  真浏览器里判**（`e2e/top-bar-app-menu.spec.ts`）：jsdom 下连一个光秃秃的
  `DropdownMenuTrigger` 都点不开 —— 开合挂在 pointerdown 上，jsdom 的合成事件走不到
  那一步，在那儿写这条只会得到一条永远绿的假判据。

同一族坑在 P76 / P80 上也各犯过一次：控件换成 `ui/select-menu`（combobox）后，
按原生 `<select>` 的 `value` + `<option>` 读的断言全部失效；`h-N w-N` 归一成
`size-N` 后，`toHaveClass("h-2.5", "w-2.5")` 失效。共同形态是**批次改了结构、
断言没跟着重算**，而这类用例不在 pre-commit 里（钩子跑 tsc / eslint / 门禁脚本），
于是红留到 `master` 上、下次谁跑 `pnpm test` 谁再查一遍。改这类断言时**口径不要动**
（它锁的是「列出时刻·标题」「圆点尺寸统一」这件事），只换读法。

##### 16.2.3.3 `cn()` 这条路：能立的是「类还在不在」，不是「写法对不对」（ISSUE #6230 改判）

> **判据在场**：`scripts/gates/check-cn-lost-classes.cjs`（硬闸，D0 那一步「cn() 静默丢类」）。
> 它问的问题与本节下面那张表**不是同一个** —— 那张表量的是「`cn()` 有没有写歪」，
> 这一条量的是「写完的那一串类，喂进合并器之后还剩不剩」。下一节起是当初
> 「写法面无数可立」的原始读数，**结论仍然成立**（那一面确实 0 对象），保留它是为了
> 让下一个人知道：这个编号不是没人来过，而是**换了个问法才立得住**。

任务清单里挂过一条「`cn()` 治理（可加一条 P 棘轮）」。动手前先把候选形态全部量了一遍，
结论是**没有可立的判据** —— 立一条对象不存在的门禁，正是 §12.18 末尾警告的那种东西
（看着多一道闸，实际是「会静默失效的清单」）：

| 候选判据（想抓什么）                                        | 实测存量                                     | 为什么不立                                                                                     |
| ----------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 视图层 `cn("单参数字面量")`（一次合并都不做、纯多余包装）   | **0** / 271 处 `cn(`                         | 没人写这个形状，棘轮起点就是 0，清了个寂寞                                                     |
| `cn(<单个标识符>)`                                          | **4**，且**全在** shadcn 装入的 `ui/` 基元里 | 上游形态；与 `ui/` 里 7 处 `z-50` 同一处置口径（不并轨、不改上游）                             |
| `className={\`…\`}`手写模板串绕开`cn`                       | **0**                                        | 没有第二条链路要收                                                                             |
| 直接用 `clsx(` / `twMerge(` 而不走 `cn`                     | **0 / 0**                                    | 出口已经是单一（`~/lib/utils` 的 `cn`）                                                        |
| 同一条字面量类串里自相冲突（tailwind-merge 本来要救的事故） | **1** / 13,536 个类 token                    | 那一处在普通 `className="…"` 上，**不走 merge**，写了就生效，无损失                            |
| `cn()` 实参之间会互相丢类（真·静默失效）                    | **0**                                        | 启发式报的 4 处逐条读过：3 处是三元分支（互斥，不是冲突）、1 处是 4 行窗口跨了两次 `cn()` 调用 |

**要防的那件事其实早就有判据**：视图层「同一个类串里堆两套 token」由
`check-theme-colors.cjs` 与 §3.6.1 的色值口径管着；「`cn()` 的实参顺序是载荷
（后写的赢）」写在 §16.2.4 开头那条 ⚠️。两条合起来覆盖了 `cn()` 真正的风险面，
不需要再加一条数法。

**复量入口**（改动 className 体系或想重新立项时先跑，别再凭印象估数）：
按词边界数 `cn(` 的形态、把字面量类串喂 `twMerge` 比差集 —— 一次性脚本形态即可，
不值得为它建常驻门禁（它抓的是「不存在的东西」）。

###### 判据：`cn()` 静默丢类（硬闸，ISSUE #6230）

`~/lib/utils` 的 `cn()` 就是 `cn` 包（clsx + tailwind-merge 的替代件），它按**冲突组**
合并实参。于是「我写了一个类、它却不在渲染结果里」这件事完全静默 —— 不报错、不警告，
构件与类型都过，只有盯渲染结果才看得出来。

**顺序是这条判据的依据**（先把它钉死）：`Button` 的实现是
`cn(buttonVariants({ variant, size, className }))` —— `className` 作为 `cva()` 的**最后一个
实参**进去，所以在合并序列里它排在基串 / 变体 / 尺寸**之后**，同组时赢的是**调用处**
（实测 `cn("text-sm","text-xs")` → `text-xs`）。判据因此只问一件事：

> **调用处写的这个类，在它该赢的位置上还赢不赢得了。**

会被吞的两种成因，都在合并语义里：

| 成因     | 形态                                 | 例                                                      |
| -------- | ------------------------------------ | ------------------------------------------------------- |
| 自冲突   | **同一个引号串里**两个同组 token     | `"px-2 p-4"`（`p-4` 吃掉 `px-2`）、`"text-2xs text-xs"` |
| 同处后段 | 一个开标签上多段类串，后一段吞前一段 | `className={cn("text-ink", "text-ink-muted")}`          |

**对照面取哪个**：`button.tsx` 自己那份 `cva` 表，**逐变体**拼成「基串 + 该 variant +
`size: "default"`」。不能取全量 —— 第一版把每一档都拼进来，尺寸档里 8 个
`h-*` / `size-*` 互相同组，实测报出 **2193 条全假**；实际渲染只选一档，对照面必须等于
**会渲染的那一条**。

**放行**（显式写在判据里，不靠「没写检测」）：类 token 里含模板插值的片段（拼不出来不判）、
带 `!` 重要标记的（那是**显式覆盖**）、以及 `ButtonGroup` 注入的
`in-data-[slot=button-group]:…` 档（只在外层真挂了 `data-slot="button-group"` 时生效）。

**取不到 `cn` 实现或读不到 `button.tsx` ⇒ 退 2**：没有对照面就没有结论，退 0 会把它读成
「全库没有丢类」（§13.5.8.2 那条「读不到输入被读成没有问题」）。

**它不改基元的档位写法**：全仓 `<Button className="…">` 的调用点数以百计，逐个重排是在
赌样式回归。基元那一侧的接缝只有一句，写在 `button.tsx` 的文件头与 §16.8 台账里 ——
**覆盖按钮时 `className` 必须排在 `buttonVariants` 之后**；现在这个位置是对的，
改回「`cn(className, buttonVariants(…))`」会让调用处整片失效，本判据当场亮（那是它的反向证据）。

##### 16.2.3.4 故事里的枚举清单从 props 派生，**不要**从 `cva()` 的返回值上取

Storybook 接入的那一轮（ISSUE #1381）踩到一个只在**运行时**发作的坑，值得单立一条：
`cva()` 返回的是一个 `(props?) => string` 的**函数**，`.variants` 只活在 TS 泛型里。
于是这行在类型上就说不通，运行期更是一碰就炸：

```tsx
// ❌ tsc 会红；Storybook 在**加载期**抛 Cannot read properties of undefined
const variants = Object.keys(buttonVariants.variants.variant);

// ✅ 从 props 派生 —— cva 的轴已经在组件侧求过值了
type ButtonVariant = NonNullable<React.ComponentProps<typeof Button>["variant"]>;
const VARIANTS: ButtonVariant[] = ["default", "outline" /* … */];
```

**为什么它值得一条判据**：这个错的表现不是「构建失败」，而是「**侧栏里列着这个
组件的故事、画布上一片空白**」—— 与「这个 story 自己挂了」的直觉完全对不上，
首轮的 3 份 story 就是这么写的，靠逐 story 截图核出来的。而
`tests/storybook-config.test.ts` 守的是**配置**契约（glob / 样式 / 主题 / 启动器），
对「故事文件自己怎么写」无感。

**判据四条**（`tests/storybook-cva-variant-source.test.ts` +
门禁 `scripts/devtools/storybook-check.mjs`，共用
`scripts/storybook-checks/cva-variant-source.mjs` 里的纯函数；AST 判，不靠正则，
所以注释里写 `xxxVariants.variants` 讲这条规则本身**不算违规**）：

| #   | 判据                                                        | 为什么                                                                                | 谁在守      |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------- |
| 1   | 没有任何一份 story 从 cva 的返回值上取变体表                | 首轮踩坑的原形态（基底按 `cva` 的**绑定名**判，也认 import 进来的名字；改名绕不过去） | 用例 + 门禁 |
| 2   | `argTypes` 的 `options` 指向的清单在文件里真的存在          | 拼错名字 = 下拉空着，而 Storybook 不会为此报错                                        | 用例 + 门禁 |
| 3   | 组件的每个变体轴在故事里都有候选清单                        | 整条轴被漏掉 = 那一档没人验                                                           | 用例 + 门禁 |
| 4   | 手写清单覆盖该轴的**每一档**，且轴挂在从 props 派生的类型上 | 「cva 加一档、故事没跟上」是这条账的日常失效形态                                      | 用例 + 门禁 |

**判据 4 上线时当场抓到一处真漏档**：`button.stories.tsx` 的 `SIZES` 只列了 6 档，
而 `buttonVariants` 有 8 档 —— `icon-sm` / `icon-lg` 没人列过。它们不是没人用：
全库 **46 处** `size="icon-sm" | "icon-lg"`（`dialog` / `sheet` / `sidebar` /
设置页各弹窗 / 画布节点…）。这正是「枚举手写一份」的必然代价，也是这条判据存在的
理由 —— 它把代价从「静默漏掉」变成「提交时报出来」。

**为什么判据要同时有脚本**：「固定清单 + 受影响用例」的**增量**层（2026-10-20 起由平台侧
PR 流水线的 `受影响用例` 一格执行，规范 §13.5.25）跑的是用例，而这条守的是「下一次有人写
故事」。那一层以外的人（以及只看脚本的读者）也要能一条命令问出结论：

```bash
node scripts/devtools/storybook-check.mjs      # 或 pnpm check:all 里的 storybook 档
```

脚本自己**不做第二份实现**：它调的是与用例同一份 `cva-variant-source.mjs`。

##### 16.2.3.5 组件覆盖率是棘轮判据，不是文档里的一句话

Storybook 接入后剩下的那一格是「**组件覆盖率太低**」：`ui/` 下 100 多个文件里
只有 3 个有 story，而这句话写在 `docs/guide-storybook.md` 的「它不做什么」里。
**写在文档里的数字会过期，且过期时没有任何东西会红** —— 这正是 §12.13 / §16.2.3
「只提醒 = 没有判据」那一族的形态。F6 的组件覆盖率那一格就是这么挂着的。

现在它是机器判据（`tests/storybook-component-coverage.test.ts` +
`scripts/devtools/storybook-check.mjs`，共用 `scripts/storybook-checks/coverage-ledger.mjs`
的纯函数）：

| #   | 判据                                                                                            | 为什么                                                                    |
| --- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1   | 分子（有 story 的组件数）**只许升不许降**，比 `scripts/gates/.storybook-coverage-baseline.json` | 删 / 改组件名之后 story 的 `import` 没跟着改，覆盖率静默下降              |
| 2   | 分母（`ui/` 的可预览文件数）变了要同批改基线                                                    | 新增组件这件事**必须**被回答一次：补 story，或写进理由表                  |
| 3   | 理由表（`NO_STORY_REASON`）与磁盘双向对得上                                                     | 指向不存在文件的条目是过期账；已有 story 还留着的条目会静默放行下一次回归 |

**分母的定义**：「`ui/` 下**有可预览界面形态**的文件」——`.test.ts(x)` 与被测的
hook（`use-*.ts`）不算（它们没有可看的东西，判据是用例，见 §11.7 的覆盖率门槛）。
「已覆盖」= 被某个 `.stories.tsx` 直接 `import` 到的那些（同目录相对路径与
`~/components/ui/x` 两种写法都认）。

**基线为什么不是「事实源」**：事实由每次扫描现算，基线只是棘轮的**起点**。
用例里有一条断言把二者钉在一起（基线 == 实测），所以「手改基线」这件事过不去：
它要么在用例里红（数字漂了），要么在门禁里红（覆盖率掉下去了）。

**理由表的门槛**：加一行之前先回答「**没有 story 的代价是什么**」。若代价是
「改了样子没人看得见」，它就该有 story（哪怕要用 Args 注入数据），不该进这张表。
逐条理由写在 `scripts/storybook-checks/coverage-ledger.mjs`，与代码同源。

```bash
node scripts/devtools/storybook-check.mjs   # 枚举来源 + 组件覆盖率，一条命令出结论
```

##### 16.2.3.6 「有数据依赖」不是免票：Args → 数据源的注入层

§16.2.3.5 把「有多少组件被看过」变成了棘轮，但那批**吃数据的组件**仍然没有 story
—— 当时的判断是「不给它们 mock story，因为假形态的截图比没 story 更糟」，并把它
记成一条独立的活。这一节收的就是那条活。

**先纠一个词**。复核时发现「有数据依赖」被用得太宽，它其实混了三种东西：

| 形态                | 例子                                                                              | 真相                                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **纯 props**        | `ui/field`、`ui/seed-mode-button`、`ui/option-list-popover`、`ui/segment-popover` | **没有数据依赖**。它们此前没 story 的真实原因是「有几个 ReactNode 参数」（`trigger` / `footer`），而 Args 面板装不下 React 节点 |
| **结构化入参**      | `studio/RequiredSummary`（吃 `WorkflowIOMap`）                                    | 也不是数据依赖。「吃一个类型明确的入参」与「吃一条链路」是两件事                                                                |
| **真链路 / 运行期** | `ErrorBoundary`、`HistoryList` 那一族                                             | 这一档才是，需要注入层                                                                                                          |

也就是说前两档根本不需要注入层 —— 它们只需要一条口径：**ReactNode 参数走 story 的
`render`，Args 里只留可序列化的那几个**。第三档才需要真东西。

**注入层的形状**（`.storybook/data-sources.tsx`）：story 声明「我要哪种数据源」，
注入层负责把它变成**真的**那一份。两种机制，按数据源的形态分 ——

| 形态                                  | 是什么                            | 怎么用                                                    |
| ------------------------------------- | --------------------------------- | --------------------------------------------------------- |
| **值源**（`json` / `media`）          | 取一份**值**交给组件的 props      | `args.sourceName` + `resolveSource(kind, name)`           |
| **运行期提供者**（`trpc` / 应用外壳） | 一条**真链路** / 一层**真上下文** | `preview.tsx` 全局挂的 `withTrpcApp` / `withAppProviders` |

分两种不是分类爱好：值源是组件的**入参**（必须经 props），运行期提供者是组件的
**环境**（不经过 props）。把后者硬塞进 args 只会得到一份假客户端。

**三条口径**（与 `docs/guide-storybook.md` 同源）：

1. **数据源是「命名的一种」**，映射只有 `DATA_SOURCES` 一份 —— story 不各写各的
   示例数据。旋钮做成**组件自己的 args**：Storybook 的 Args 面板只认 args，
   不认 `parameters` 里的嵌套键（写成嵌套键要么被类型挡住、要么运行期静默不生效）。
2. **拿不到时画的就是「拿不到」**。`media` 源里留了一个**故意不存在**的
   `missing.png`（失败兜底那条分支的现场）；名字不认识时 `resolveSource()` 抛错。
   静默回退到空值会让「源名写错了」与「本来就没有」变成同一件事。
3. **ReactNode 参数走 `render`，不进 Args**。且 `render` **不是 React 组件** ——
   要在里面用 hook，把它抽成真组件（`react/rules-of-hooks` 会当场拦下，
   那条报错是对的）。

**为什么不用 `vi.mock` / MSW**：测试侧确实有 MSW（`tests/helpers/trpc-msw.ts`），
但它转发给的是一个**测试 router**（预设数据）——那是测试的正当形态（断言的对象是
管线，不是界面形态）。story 要的正好相反：「有后端 / 没后端分别长什么样」。所以
注入层**不拦网络、不预置返回值**。

**跨源这道真门槛写在这里，免得下一个人白查**：工作台与应用不同源（两个端口），
而应用的 tRPC 端点不回 `Access-Control-Allow-Origin`（它对自己同源，本来就不需要）。
于是 tRPC 那一族 story 通常给你看的是**降级形态**（controller 静默失败 → 空态）
或**错误分支**。**刻意不绕**：为一个开发工具去改生产端的安全面（`next.config.js`
的 headers / `src/proxy.ts`）不划算，`next.config.js` 那侧本仓也早有口径
（见 `scripts/devtools/storybook.mjs` 顶部）。要看有数据的形态，需要应用在跑**并且同源**。

**判据**：`tests/storybook-data-sources.test.ts`（进 `FIXED_STRUCTURAL_TESTS`）
守注册表接线、媒体名与磁盘**双向**对齐、「`.storybook/**` 进了 tsc / eslint 的
扫描面」这几件悄悄失效时不会红的事。运行期行为（有没有真的画出来）由**真浏览器
逐 story 渲染核对** —— 这正是 §16.2.3.4 那轮踩坑（侧栏有故事、画布一片空白）
换来的教训：构建退出码说明不了这件事。

**同批的覆盖率**：`ui/` 的有 story 组件数 21 → **34**（基线同批改），story 份数
20 → 34，并新增 `Studio/` 与 `Workshop/` 两个分组。

##### 16.2.3.7 覆盖率的终点：`ui/` 满覆盖，理由表清空

§16.2.3.5 把「有多少组件被看过」做成了棘轮，§16.2.3.6 把「吃数据的组件」补上了一
半。第三批做的是**把剩下的逐个补完，一直补到 100%** —— 结论是**理由表可以清空**，
而那件事反过来证明了那道门槛（「加一行之前先回答『没有 story 的代价是什么』」）
是真的会被回头算账的。

**清空掉的 5 条理由，逐条都是「补法」而不是「不能写」**：

| 此前记的理由                                                           | 这一批怎么补的                                                                                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `progress`「形态由 `progress-bar` 承载」                               | 只对了一半 —— `ProgressLabel` / `ProgressValue` 两个 slot 在那边看不到；已补「组合形态」那一档                     |
| `sonner`「只有真出 toast 才画得出东西」                                | 那正是补法：story 里真调 `toast()`（含 loading→success 的同 `id` 替换）                                            |
| `error-boundary`「要靠一个会抛的兄弟组件」                             | 那也正是补法：story 里配一个 `Boom`，由按钮控制抛不抛                                                              |
| `dialog-overlay` / `dialog-width`「纯常量 / 派生函数，没有可看的东西」 | 按 `ui/media-drag-source` 的先例补齐：**出口算出来的字符串就是它的对外面**，把那张串摆在画布上、写清它为什么长这样 |

最后一条值得单独说：它把「有没有可看的形态」这个判据从「有没有 DOM」扩成
**「有没有一个能被看见的对外面」**。纯常量模块的「对外面」就是它算出来的值，
而那个值恰恰是最该被看见的（`dialogBackdropClass()` 的字符串里同时有
「铺满视口」与 `top-title-bar`，那正是 §16.2.5 那条让位硬规则要求同一行的形态）。

**判据随之改了一处，改的方向值得记下**：`storybook-check.mjs` 原本有一条
「`NO_STORY_REASON` 是空表 = 判据在空转」的守卫。表真的清空之后，这条守卫会
**要求人凑一条假理由** —— 而凑假理由正是这套棘轮最不该鼓励的事。所以它换成了
一条双向不变式：

> **表空 ⟺ 覆盖率已满**。两边单独成立都不合法：表空而覆盖率不满 = 有人把理由
> 删了；表满而覆盖率已满 = 有人把干净的账留在了表里。

「判据在空转」这个信号因此落回**实测**那一侧（分子分母都非空由 `uiCoverage`
现算、「每个 story 都真的 import 到了组件」由用例核）—— 它本来就在那儿。

**同批的覆盖率**：`ui/` 的有 story 组件数 34 → **全量**（此后随新增组件按批抬基线），
story 份数 34 → **当时的 86 份 / 337 条**（含既有 `studio/` `workshop/`），理由表 5 条 → **0 条**。

> **那两个数说的是「当时」**：此后 `studio/` / `workshop/` 两批（§16.2.3.9、§16.2.3.10）与
> `UI/` 那批又各带进来一批故事，现读数由 `node scripts/devtools/storybook-check.mjs` 现算（它打印
> 「故事面 N 份」与「组件覆盖率 N/N」），**不要在文档里回填一个新数字** —— 回填的那个
> 下个月还会漂（同 §12.14 的口径：会漂的读数不写死）。

**判据修的一处真缺陷**：`cvaVariantKeys` 原先把一个组件文件里**所有** `cva()`
的同名轴**取并集** —— 而 `ui/item.tsx` 有两处（`itemVariants.variant` 是
`default|outline|muted`、`itemMediaVariants.variant` 是 `default|icon|image`）。
并集会让一份**正确**的 `["default","outline","muted"]` 被判成「缺 icon / image」，
而修法无处可去（补上那两档，`itemVariants` 那一处又该报「多」）。改成按**绑定名
分组**（`cvaVariantKeysByBinding`），story 与**其中任意一处**逐字对上即通过。
`ui/input-group.tsx` 是同一族的第二例（`align` / `size` 两处轴名不同、当时侥幸没暴露）。

**运行期核对**：`pnpm storybook:build` 成功后，**当时那 337 条 story 逐条在无头 Chromium
里打开** —— 全部渲染出内容、零白板；本批新增的 206 条里只有 1 条有 console 输出
（`ErrorBoundary` 那条**故意**让子树抛，已用 `parameters.test` 标注预期）。

##### 16.2.3.8 「看过了」的四种漏法：故事面判据

§16.2.3.5 的覆盖率台账只看**文件名 ↔ 故事文件** —— 一个 `ui/x.tsx` 只要被某份
story `import` 到了，它就计一分。而「看过」有四种漏法，**四种都不报错**：

| #   | 漏法                              | 后果（都不构建失败、画布也画得出东西）                                                                                                                                           |
| --- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ①   | **没有 `title`**                  | Storybook 的 `title` 是**可选**的：缺了它按文件路径自动生成条目，落在侧栏哪个分组取决于推导规则。于是「按 UI/Studio/Workshop 分组浏览」这件事只在**每份故事都写了 title** 时成立 |
| ②   | **真组件没接上**                  | `component:` 缺，或连的是 story 内部自造的适配件、而适配件里也没那个组件 —— 画布上摆的是别的东西，Args 面板与 `addon-docs` 的表格全空                                            |
| ③   | **必填 props 一个 `args` 都不给** | 组件在画布上读到 `undefined`（`Cannot read properties of undefined`）—— **与 §16.2.3.4 那轮踩的坑同形**：侧栏有故事、画布一片空白                                                |
| ④   | **同目录两套分组前缀**            | 分组靠人写 `title:` 的字符串维系，而没有任何东西会告诉你「这份写的是 `UI/JsonViewer`、隔壁写的是 `JsonViewer`」                                                                  |

判据在 `scripts/storybook-checks/story-surface.mjs`（纯函数），三处落点共用同一份
实现：`tests/storybook-story-surface.test.ts`（进 `FIXED_STRUCTURAL_TESTS`）、
`scripts/devtools/storybook-check.mjs` 的 `--changed` 档、pre-commit 的 D 组
（`run "故事面（title / 接上真组件 / 分组一致 / 必填 props 的 args）"`）。

**② 的判法值得单独说**：适配件**是正当写法**（受控状态、把值源解析成 props、
把复合件摆成一行都要它，见 §16.2.3.6），所以判据不看 `component:` 那一行连了谁，
而是问「**本目录的组件有没有被 import 进来并真的用到**」。
`meta.file-picker.stories.tsx` 那类「出口是 hook、Meta 的 `component` 只能是装饰器
组件」的形态因此照旧合法；被拦下的是「画布上摆了东西，而它跟这个组件无关」。

**③ 是单向的**：它只判**本次提交动过的**故事文件（`--changed`），存量不补。
理由不是「来不及」，是这批故事的表达方式**已经是对的**：组件大量用「子件 + 默认值」
把必填项兜住了（`Badge` 的 `children`、`Card` 的各 slot、`Dialog` 的 `open`…），
早期那批走组件自己的 `argTypes`，真正吃数据的走注入层（`args.sourceName` 就是它的
args）。给当时那 86 份逐条补 `args` 是把 337 张画布的**输入形状重写一遍**，换来的只是
「面板里多几个初始值」；而逐条白名单又会把这张表变成**第二份赦免名单**
（正是 §16.2.3.5 那道门槛最不该鼓励的事）。判据的价值在「下一个新增的故事别漏」，
所以口径定成：**盘点照实报，阻断只落在新动过的那一份上** —— 与其余棘轮的
「只挡新增」一致。

**判据口径收紧过一轮（从 6 处误报收到 0）**：初版把「缺 args」判在**组件文件**身上，
于是**适配件**（§16.2.3.6 的正当写法）必然触发误报 —— 全仓盘出 6 份缺口，逐份查完
**没有一份是真缺口**，全是这两类：

- **在适配件里已经显式传了**：`<SidebarTempTabs viewTabs={…} onSelectViewTab={…} />`、
  `useFilePicker({ onPick: … })` —— 组件在画布上读得到值，而判据只统计 `args` 对象，
  连报错文案自己承诺的「在 `render` 里显式传也算」都没兑现。现在 `args` 之外，
  故事文件里**任何赋值点**（JSX 属性 / 对象字面量属性 / 解构绑定）都算给了。
- **接口出现在出参方向**：`mediaDragSourceProps()` 返回 `MediaDragSourceProps`，
  它的必填成员 `draggable` / `onDragStart` 不是「要传进去的 props」。当时把它们算成
  缺口，等于逼人往组件上塞三个**它从不消费**的死参数。现在只有**入参方向**
  （参数类型 / 变量声明类型）引用到的接口才计入。

两条都有回归用例钉住（含变异验证：撤掉任一条，对应用例即红）。
**这个先误报、再逐份查、最后修判据的过程值得记住**：误报比漏报难发现 —— 漏报只是
判据不响，误报会让人**照着错误的要求去改代码**，把脏数据写进本来正当的文件里。

**必填项怎么读**：只认「自己把 props 接口写出来」的那一族 —— 同文件的
`interface XProps { label: string }`，以及**兄弟模块**里导出、且**在入参方向被引用**的
`XProps`（`FilePickerProps` 住在 `file-picker.tsx`，组件只解构它的字段；靠
「字段名在组件文件里出现过」把两者连起来）。包裹过的形态
（`PropsWithChildren<…>` / `Omit<…>` / `ComponentProps<"div">`）读不到就**不判**：
判据宁可漏，也不能误伤 —— 误报一次，成员就会把这条判据删掉，那比没有判据更糟。

**上线时抓到的一处真漏档**：`ui/simple-key-handler.stories.tsx` 没有 `title`
（它落不进取分组）。它同时暴露了 `metaObjectOf` 的一个口径问题 —— 原先要求
「`title` **与** `component` 都在」才算 `meta`，而 CSF 里 `component` 是可选的
（纯属性包、复合件那类故事就没有）。改成「两者有一个即可」，缺的那一项交给各自的
判据点名。

##### 16.2.3.9 业务目录（`studio/` / `workshop/`）的 story：按「有没有数据依赖」逐件分档

§16.2.3.6–§16.2.3.8 把 `ui/` 铺到了满覆盖，而 `studio/` / `workshop/` 那两棵树上
**只有 5 件有 story**（§16.2.3.6 那一批的顺带产物）。这一批往那两棵树里铺 18 件，
做法与 `ui/` 那批**不同**：不是按目录扫，而是**先分档、再决定怎么写**。

**分档的判据是「数据从哪来」，不是「props 多不多」**（§16.2.3.6 校准过的那条）：

| 档         | 判据                                                                     | 怎么写 story                                | 这一批的例子                                                                                    |
| ---------- | ------------------------------------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 纯 props   | 入参是可序列化值或回调                                                   | 直接摆，关键是**派生量不手抄**              | `WorkshopStageItem` / `StageHint` / `SeedAdvancedField` / `ShotSizePicker` / `MegapixelStepper` |
| 结构化入参 | 吃一份 lib 里的类型（`WorkflowIOMap` / `Shot[]` / `ProductionProgress`） | 按**真类型**给形状，数值仍调 lib 的派生函数 | `CanvasProgressIndicator` / `DraftIntegrityHint` / `WorkflowNodeParts`                          |
| 运行期环境 | 读 tRPC / store / React Flow 上下文                                      | 注入层（§16.2.3.6）或**明确不写**           | 见下                                                                                            |

**「派生量不手抄」是这一批最常被违反的一条**，而且违反时**画布看着完全正常**：
`stageProgressPct({ stage, rendered })` 的百分比、`shotSizeSummary(state)` 的
「832×1216」、`auditDraftElements(draft)` 的问题清单 —— 手抄一份数字/一句话，
改常量时 story 会继续显示旧口径。所以新增的 18 份里所有这类值都**调组件自己的那个
出口**（或它调的那个 lib 函数）。

**第二档里有一类必须先把数据「按真判据算出来」**：`DraftIntegrityHint` 的 story
不是手写一份 `DraftElementIssue[]`，而是先摆一份「坏在哪」的草稿、再调
`auditDraftElements()`。理由是那份结论本身有聚合口径（「按元素算，不是按问题算」）
与 5 条上限 —— 手抄的清单把这两条规则在 story 里反过来写了一遍。

**第三档里这一批刻意不碰的**（不是漏了，是判断）：
· **写 store 的件**（`LogFilterBar` 等）——它的状态住在 `log-panel-layers` 的
module-level store 里，story 里要「先按真形状写进 store 再摆」，而那份 store 的
读侧与视图耦合；这需要一层 story 侧的 store 注入，是独立的一刀；
· **吃 React Flow 上下文的件**（`Field` / `PortHandle` 的真渲染）——没有
`ReactFlowProvider` 就抛错，而挂一个假 provider 得到的是**假的端点几何**；
这一族的形态由 `WorkflowNodeParts`（画布与库**共用**的那份部件）的 story 覆盖，
`renderHandle` 在那边是**调用处注入**的，story 给的是同一个形状；
· **整屏容器**（`AppShell` / `ProjectCanvas` / `WorkshopPipeline`）——它们的
「形态」是十几个子件的组合，逐个 story 化等于把应用重搭一遍。

**顺手修掉一处真缺陷（由新 story 的第一眼看出来）**：`EmptyCanvasHint` 的
`className` 里有一串 `backdrop-bl dark:shadow-black/40ur-md` —— 一次全仓类名规范化
（`refactor(canvas): 画布与节点编辑器表面改语义 token`）把 `backdrop-blur-md` 与
`dark:shadow-black/40` **拼坏在了一起**，于是那张「空画布引导卡」既丢了毛玻璃、
又挂了一条不存在的工具类。`tailwind` 对未知类名**不报错**（只是不生成 CSS），
所以构建、tsc、eslint、既有门禁**全绿**；是把它摆到 story 画布上才看出来的。

> 这类「类名字符串被拼坏」全仓没有判据：`tw4-canonical-report.mjs` 只回答
> 「有没有另一种写法生成相同的 CSS」，对**不生成任何 CSS 的类名**无感。
> 要不要为它立判据（用 design system 的 `getClassList()` 反查）是独立的一刀 ——
> 本批只修实例、记账，不为它顺手加第三个扫描器。

**这一批的数量**：`studio/` + `workshop/` 的 story 从 5 份 → 23 份，全仓 88 → **108 份**。
`ui/` 的覆盖率棘轮（`ui/` 满覆盖，读数以 `scripts/gates/.storybook-coverage-baseline.json` 为准）不受影响 —— 它的分母只看 `ui/`，业务目录那两棵树
**不在那张表里**，理由见 §16.2.3.5 的「分母是什么」。

##### 16.2.3.10 三层注入（store / React Flow / 整屏容器）：业务目录故事的最后一道门槛

§16.2.3.9 把 `studio/` / `workshop/` 铺到 23 份，并明确划出**三档刻意不碰的**：
写 store 的件、吃 React Flow 上下文的件、整屏容器。本批把这三档的**注入层**补上，
它们是那三档 story 的前提 —— 没有它们，能写出来的只有「画布上看着像、真机上不对」
的假形态（§16.2.3.6 的判据在业务目录上的直接推论）。

**三层各有各的「真」，判据都是同一件事**：注入层负责把 story 声明的**场景**变成
**真的那一份**，story 只声明名字。

| 注入层            | 场景声明在哪                              | 它给什么「真的」                                                                                      | 消费方                                      |
| ----------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 值源（§16.2.3.6） | `args.sourceName` + `resolveSource()`     | 一份真报文 / 一张真图，经 **props** 进组件                                                            | `json-viewer` / `image-viewer` / …          |
| store             | `parameters.storeScene`                   | 一段**真格式的日志原文**，由 store 自己的 `parseFileLogs()` 解析、经真 action `appendFileLogs()` 落板 | `log-panel*` / `log-filter-bar` / `log-row` |
| React Flow        | 直接摆 `StorybookFlowCanvas`（+ `scene`） | **真** `<ReactFlowProvider>` / `<ReactFlow>` 实例：真转换矩阵、真视口、真 `useNodeId()`               | 端点 / 毛玻璃层 / 网格与标尺                |
| 整屏容器          | 直接摆 `AppShell` / 工作区框（+ `scene`） | 真 `AppShell` + **真视图** + 经真 action 建的**真项目**                                               | 外壳 / 项目画布 / 工坊管线 / 项目页         |

**三条口径**（每一条都有对应的失效形态，且全都「画布上照样有内容」）：

1. **值源那一半照旧**：不许在注入层里塞手写的示例对象（§16.2.3.6）。
   store 层的对应形态是**手捏 `LogEntry[]`** —— 它把解析、来源分桶、计数三条链路
   一起跳过；本批的 `LogStoreScene` 因此只收**原文**，条目一律由
   `parseFileLogs()` 产出。
2. **原文要按「自己那条通道的格式」分块**。三路日志的正则各不相同（启动链路
   `[HH:MM:SS]`、应用服务与运行期 ISO 时刻带级别段），所以**一段原文不能同时
   冒充三条通道**：全按一个 `origin` 入库时，画布上「来源」那一列会整列同名，
   而分桶与计数等于没有被验过（本批第一版就是这么写的，逐 story 截图时看出来的）。
   因此场景收的是 `blocks: OriginBlock[]`，`origin` 在**块**上而不在场景上。
3. **画布与整屏各有各的「真」**：
   · React Flow 层不摆自绘的假画布 —— 端点几何（`useNodeId()`）、缩放订阅
   （`useStore(s => s.transform[2])`）、视口尺寸都是这一族 story 要看的东西，
   假 provider 给出的是假的；
   · 整屏层不摆占位子件 —— 真视图（`WorksGallery` 那种真读 `canvas-store` 的屏）
   才算「外壳围着一屏」；项目也走真 action `createProject()`，因为
   「名字撞不撞 / 有没有置活跃」都在这套规则里。

**一处最容易静默失效的地方，写在这免得下一个人重查**：整屏容器里的
`ProjectCanvas` / `WorkshopPipeline` 在**挂载那一刻**读 `getActiveId()`
（工坊那处是 `useState` 的初始化器），而 React 的 effect 顺序是**子先父后** ——
把「建项目」放在 `useEffect` 里，子组件读到的是「还没有活跃项目」，于是工坊标题落在
「未命名项目」上、画布落在空白草稿上，而 story 里摆的明明是一个有名字的项目。
所以 `useSeededProjects()` 走的是 `useState` 的**惰性初始化器**（在子树渲染之前
执行），删除仍留在 unmount 清理里。

**一处容易误读的产品行为，同样记在这**：工坊顶栏显示的**不是项目名**，而是
**草稿**的 `meta.title`（新草稿的默认值是「未命名项目」，见
`~/lib/workshop/script-parser`）。已命名项目 + 新草稿时画布上仍是「未命名项目」，
那是真实行为、不是注入层没生效。

**跨源那道门槛照旧**（§16.2.3.6）：这一批的整屏 containers 会真发 REST / tRPC
请求（`/api/production`、`/api/workshop/draft`、`project.*`），而工作台与应用不同源 ——
应用没起时看到的是这些屏真实的**降级形态**（骨架在、内容是空态）。**刻意不绕**
（为一个开发工具改生产端的安全面），只是把它们显式写在故事文档里。

**判据与执行者**：

- 契约用例 `tests/storybook-injection-layers.test.ts`（7 条，进
  `FIXED_STRUCTURAL_TESTS`）—— 守的是三层模块各自的**接线与形状**：场景名不认识时
  抛错、块级 `origin`、真 `ReactFlowProvider`、真 `AppShell` + 真 action、
  「项目在子树渲染之前建好」这条初始化器口径、以及三处是否都挂在 `preview.tsx`
  的装饰器链上（少挂 = story 走真实单例、store 空着而画布看不出来）。
- **真浏览器逐 story 渲染核对**是另一半 —— 构建退出码、用例、门禁全绿时，
  「侧栏有故事、画布一片空白」这个坑照样漏过去（§16.2.3.4 起每次都这么核）。
  本批的三层共 35 条相关 story 全部逐条在无头 Chromium 里打开核对，
  关键几张逐张看过截图。

##### 16.2.3.11 三层场景各自铺厚：注入层建起来之后，把每一维摆满

§16.2.3.10 把三层注入建了起来，但每层**只摆了最少几个场景**（store 4 个、画布 3 个、
项目 2 个），消费方每份 story 也大多只摆默认 + 空态。这一批不动注入层的形状，
只做一件事：**把每一层真正的维度铺满**，让「真机上会出现的那几档」都有得看。

**判断「铺什么」的判据是：哪一档在真机上常见、或在最少那几档里看不出来。** 逐层：

**store 层**（`.storybook/store-sources.tsx`）—— 从 4 档到 8 档：

| 新场景            | 它摆的是哪一维                                                                      |
| ----------------- | ----------------------------------------------------------------------------------- |
| `sameMillisecond` | 同一毫秒十几行 —— 排序要看 `(time, seq)` **次键**，只看 `time` 时同刻行的先后不稳定 |
| `singleOrigin`    | 只一路来源 —— `countsByOrigin` 那张二维计数表**塌缩成一维**（其余桶为 0）           |
| `longTimeline`    | 2600 条 —— 一页（`LOG_PAGE_SIZE`=2000）之外还有货：翻页窗口与行高窗口的负载         |
| `cliExpandable`   | 一批可展开的 comfy-cli 原文 —— 展开集合是**多选**，不是单选                         |

**量大的两档用生成器，但生成的是「原文」不是「条目」。** 2600 条与同毫秒十几行
手抄不现实，而「手抄不够就编一段看着像日志的文本」与「手抄一份 `LogEntry[]`」是
同一件事的两半 —— 前者仍过解析、后者跳过解析。所以 `appLines()` / `sameMsLines()`
的**输出是文本**（`join("\n")` 交给 `text` 字段），解析、分桶、计数、裁剪
（`LOG_STORE_MAX`）照旧全由生产代码算。时刻**真的递增**（长线档）或**真的全等**
（同毫秒档，步长 0）—— 手写时最容易把「同一毫秒」这件事写成「相邻毫秒」，
那样 `(time, seq)` 次键就白摆了。两个数字（2000 / 5000）都从常量来，不手抄。

**React Flow 层**（`.storybook/flow-canvas.tsx`）—— 从 3 档到 6 档：

| 新场景       | 它摆的是哪一维                                                               |
| ------------ | ---------------------------------------------------------------------------- |
| `fanOut`     | 一个源节点扇出三条线 —— 多端点几何（handle id 各自出线）与路径分叉           |
| `mixedKinds` | 八种业务节点混排 —— 端点五档类型色的**分辨率**（单节点只出一种色）           |
| `dense`      | 36 张节点铺满 —— 标尺步长按「屏幕间距 ≥ 48px」**现算**（空画布看不出这件事） |

`dense` 与既有的 `zoomedOut` 是一对反向：后者摆「缩小到细网格淡出」，前者摆
「节点满负载、缩放还常规」。`mixedKinds`/`fanOut` 补的也是既有三档的盲区 ——
`twoNodes` 只有一条线一种 kind，看不出「多端点各自出线」与「多类型并排」。

**整屏层**（`.storybook/screen-frame.tsx`）—— 从 2 档到 4 档，并给 `ProjectScene`
加了可选的 `nodes` / `edges`：

| 新场景            | 它摆的是哪一维                                                                   |
| ----------------- | -------------------------------------------------------------------------------- |
| `longNameProject` | 名字很长 —— 侧栏分组、页签标题、画布标题都得**截断**（真机上项目名是一句话描述） |
| `filledProject`   | **有内容**的项目：四张真节点 + 三条连线（`emptyProject` 只摆空态引导卡）         |

**`filledProject` 的节点走 `placeCanvasNode()`，不手写。** 这是全库建节点的唯一
出口（规范 16 §16.2.4.38）：手写 `{ id, position, data: { kind: "image" } }` 只填了
两个字段，而节点渲染器读的是 `defaultData(kind)` 的**整套**默认值 —— 少一项
（比如 `status`）画布上就是另一种形态（状态徽标读出 `undefined`）。落点用
`flowPosition`（本就是画布坐标），所以 `placeCanvasNode` 不做屏幕换算、场景里写的
坐标就是画布上的坐标。**没有任何 `as unknown as`**：节点数据的类型收口仍在
`asCanvasNodeData()` 那一处。

**消费方接上**：store 层的四个消费方（`LogPanel` / `LogFilterBar` /
`LogPanelHeader` / `LogRow` / `SaveExportButton`）、画布层的
（`WorkflowCanvasDecorations` / `WorkflowPortHandle`）、整屏层的
（`ProjectCanvas` / `AppShell` / `WorksGallery` / `WorkshopPipeline`）各补 1~3 份，
摆的正是新场景对应的那几档。

**「最少那几档里看不出来」这条判据，实际抓到了什么**：`longTimeline` 摆上去才发现
分页那行摘要（「第 1/2 页 · 每页最多 2000 条 · 面板共保留 2600 条」）只有在真负载下
才有意义；`dense` 摆上去才发现标尺步长是**满负载才现算**的（空画布上刻度只有几格，
看不出「间距 ≥ 48px」这条规则在不在）。这与 §16.2.3.9 那句「摆到画布上才看出来」
是同一件事：**构建、tsc、门禁全绿时，形态的错法照样漏过去。**

**判据与执行者**：

- 契约用例 `tests/storybook-injection-layers.test.ts` 从 7 条到 **9 条** —— 新增两条
  钉住这一批的两处静默失效：① 量大的场景用生成器产**原文**（`lines.join("\n")`），
  不产条目；② 有内容的项目走 `placeCanvasNode` + `defaultData`（不许手写节点对象）。
- **真浏览器逐 story 渲染核对**：本批涉及的 53 条 story（store 27 / 画布 12 /
  整屏 14）全部在无头 Chromium 里打开核对 —— 全部渲染、0 白板；新增的关键几张
  （`filledProject` 的四节点+连线、`mixedKinds` 的八节点类型色、`dense` 的 36 节点
  与标尺刻度、`longTimeline` 的 2600 条与分页摘要、`sameMillisecond` 的 14 行同刻）
  逐张看过截图。整屏层那几份日志里的 `TRPCClientError: Failed to fetch` 是**已知
  边界**（§16.2.3.10 的跨源一节），不是新问题。

##### 16.2.3.12 画布层的 handle id：两侧口径对着写，判据按交集现算

§16.2.3.11 铺完之后，`flow-canvas.tsx` 的 `twoNodes` / `fanOut` / `mixedKinds`
三档在画布上**一条连线都没画出来** —— 而它们的场景名与 `about` 一直在讲「连线」，
`fanOut` 那句更是「一个源节点扇出三条连线」。

**根因不是「名字写错」，是没有事实源。** React Flow 找锚点靠的是 handle id，
而真画布上两套口径各管一侧（`FlowNodePinRows.tsx` / `WorkflowNode.tsx`）：

| 侧             | 真 handle id        | 出处                                                     |
| -------------- | ------------------- | -------------------------------------------------------- |
| 输出（source） | `` `out:${name}` `` | `OUTPUT_PORT_HANDLE_PREFIX`（`flow-focus-endpoints.ts`） |
| 输入（target） | `ioKey`             | 工作流节点动态表单的端口键                               |

那份场景写的是 `"1:model"` / `"2:images"` —— **第三种形状，两侧都不匹配**。
React Flow 对这种边**静默丢弃**：不报错、控制台干净、`tsc` / `eslint` / 构建 /
既有门禁全绿，画布只是少几条线（真浏览器数 `.react-flow__edge` 量到 `0`）。

> **为什么上一批的判据没拦住它。** §16.2.3.10 那条端口判据按**一张手写的真端口表**
> 判（只认 `output` / `inputImage` 那对条件端口）—— 它守住了 `filledProject`
> 「把边连到 `picture` 才有的端口上」，却完整漏掉这三档，因为后者的 handle 形状
> **根本不在那张表的取值域里**。**把一张手写的端口表当事实源，就是漏掉一半的原因。**

**现在的判据**（`tests/storybook-injection-layers.test.ts`）按**两侧现算交集**：
场景侧取 `flow-canvas.tsx` 里每条边声明的 handle，渲染器侧取
`WorkflowPortHandle.stories.tsx` 的 `PortDemoNode` 实际挂的 `<PortHandle id>`
（锚在它的 `rows` 上取 —— 取整份文件会把画布**外**那一档的 `PORT_ROWS` 也算进来，
把「画布外挂得上」误当成「画布上挂着」）；两侧必须对得上，且**都得非空**
（空集会 `every` 恒真 = 判据空转）。前缀取自真出处常量，不另抄字面量。

**两条连带口径**：

- **消费方不传 `nodeTypes` 的场景必须 `edges: []`**。`dense` 那档摆的是装饰层
  （网格 / 标尺 / 缩放条），消费方 `WorkflowCanvasDecorations.stories.tsx` 不传
  `nodeTypes` → 节点走 React Flow 默认外观、身上没有业务端口。留一条边就是
  「场景说有连线、画布上没有」的假形态，所以刻意清空并写明理由。
- **改一侧必须同批改另一侧**。这份渲染器的 `id` 与场景里每条边的
  `sourceHandle` / `targetHandle` 是**对着写的**，判据不是替代品、是保险丝。

变异三向实测全拦下：输出端写回旧形状 / 渲染器少挂一个端口 / 前缀常量改掉。

##### 16.2.3.13 画布帧的视口：装不下要显式认账（`fit` / `pinZoom`）

§16.2.3.12 把边画了出来，接着逐张看截图时发现另一件事：**框装不下内容**。

`StorybookFlowCanvas` 的框高是**一个常量**（`CANVAS_FRAME_CLASS` = `h-[ 560px ]`），
而节点渲染器的尺寸是**消费方**的事 —— 于是同一档场景在不同消费方下内容高度可以差
一倍：`twoNodes` 摆十行端点的 `PortDemoNode` 是 399px 高，摆 React Flow 默认外观
（`WorkflowCanvasDecorations` 的 `GridOff` 那档）只有 ~80px。

消费方的渲染器比框高时，**钉住的视口会把内容切掉**。真浏览器量 `.react-flow__node`
的下沿与框下沿：

| story                                            | 场景                    | 渲染器         | 切掉              |
| ------------------------------------------------ | ----------------------- | -------------- | ----------------- |
| `WorkflowPortHandle--FanOutCanvas`               | `fanOut`                | `PortDemoNode` | **151px**         |
| `WorkflowPortHandle--InCanvas`                   | `twoNodes`              | `PortDemoNode` | **79px**          |
| `WorkflowPortHandle--MixedKindsCanvas`           | `mixedKinds`            | `PortDemoNode` | **51px**          |
| `WorkflowPortHandle--OutsideCanvas` 等画布外几档 | —                       | —              | 0（不在框里）     |
| `NodeFrost--InCanvas` / `Decorations--*`（5 档） | `zoomedIn` / `dense` 等 | 自己的渲染器   | 0（本来就装得下） |

`mixedKinds` 最直白：八张卡分三行，**整个第三行**（两张卡）在框外，而场景名与
`about` 一直在讲「八种业务节点混排」。这与 §16.2.3.12 同族 —— **画布上照样有内容、
构建 / tsc / eslint / 既有门禁全绿**，只有逐张截图才看得出来。

**修法：两种视口口径，由消费方选。**

| 口径                      | 谁用                         | 它给什么                                                                                       |
| ------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------- |
| 钉住的 `viewport`（默认） | 被测对象**就是那个缩放**的档 | 初始缩放真的进转换矩阵（细网格在 0.3 下淡出、放大档的端点像素尺度、密集负载下现算的标尺步长）  |
| `fit`（消费方显式传）     | 渲染器**装不进 560px** 的档  | 交回 React Flow 自己的 `fitView`（`ProjectCanvas` 的「适应视图」也是这套机制），把整场缩到框里 |

关键取舍：

- **`fit` 是消费方的声明，不是场景的属性**。同一个 `twoNodes` 在
  `WorkflowPortHandle`（十行卡）下装不下、在 `WorkflowCanvasDecorations` 的
  `GridOff`（默认外观）下装得下 —— 装不装得下取决于**渲染器**，而渲染器由消费方
  经 `nodeTypes` 注入。把 `fit` 写进场景就会把 `GridOff` 一起缩走。
- **两种口径互斥**：`fit` 时 React Flow 忽略 `viewport`（它自己算一个），所以代码里
  是 `? { fitView, fitViewOptions } : { viewport, onViewportChange }` —— 不并列传，
  免得下一个人以为「钉住 + 自适应」能同时成立。
- **`pinZoom` 标记反过来钉住另一半**。`zoomedIn` / `zoomedOut` / `dense` 三档的被测
  对象就是那个缩放，**不能被 `fit` 缩走** —— 缩到装得下会把要看的缩放一起改掉，
  而 story 上看着仍然「一切正常」（只是看的不是那一档了）。
- **不手写每档帧高**。「三档各自要 655 / 727 / 627px」是**实测读数**，写进代码就是
  第二个会漂的事实源（摆一张卡就过期）；`fit` 让 React Flow 现算，没有数字要维护。
  同理不手搓缩放公式 —— `fitViewOptions.padding` 的 0.1 是唯一的自定参数。

**判据**（`tests/storybook-fit-viewport.test.ts`，进 `FIXED_STRUCTURAL_TESTS`）：
**传了 `nodeTypes`（尺寸未知）的消费方，要么传 `fit`、要么用带 `pinZoom` 的场景。**
两者都没有 = 没人回答过「装得下吗」，而那正是切掉一截的形态。不传 `nodeTypes` 的
消费方不受约束（节点走 React Flow 默认外观，高度是它自己的口径）。

判据按 **AST** 判不按正则：`<StorybookFlowCanvas>` 的属性顺序与换行不固定，正则会
在「属性写在另一行」时整片漏掉。另一处实测教训单独记着：`<X … />` 是
**`JsxSelfClosingElement`**、`<X …>…</X>` 才是 `JsxOpeningElement` —— 只看后者时
本仓的用法全是自闭合，扫出来是**空集**（判据空转）；所以用例里有一条「解析器不是
空转」的在场证明，四向变异（去掉 fit / pinZoom 场景被 fit / 删受控视口 /
`fitView` 换成手搓 zoom）全部实测拦下。

> 这条与 §16.2.3.12 合起来是一句话：**「接线对了」不等于「画布上看得对」**。
> handle 错 → 边不画；框小了 → 内容被切。两者的共同点是构建期全绿、只有真渲染
> 才看得出来，所以每轮都必须同时做「真浏览器逐 story 量」这另一半。

##### 16.2.3.14 第四层注入：消息中心（数据在 store 里、而组件「看起来是纯展示件」）

`ui/` 与 `studio/` 铺到头之后，剩下一批组件此前被一句话挡着：**「它们有数据依赖」**。
这一批只碰其中一族 —— `message-center/`。它的特点是**看起来没有依赖**：
`MessageCenterButton` 与 `MessageCenterPanel` 的入参只有 `children` 与几个 class，
从 props 那一侧看完全是纯展示件。而数据住在 module-level 的 zustand store
（`message-center-store.ts`）里，组件自己 `useMessageCenterStore(...)` 取。

于是只有两条路：手捏 `MessageRecord[]` 塞进 store（假形态），或者先把 store 建起来。
`message-center-sources.tsx` 做的是后者，形状与前三层同源：

| 口径                                                                                                 | 它挡掉的失效形态                                                                                                   |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 场景声明**「哪一处生产方在生产」**（`update` / `dev-restart` / `stale-store`），文案由生产方**现算** | 手抄一份文案清单 = 第二份会漂的事实源；生产方改了文案、故事还在演旧的                                              |
| 条目走真 action `push()`，不 `setState({ messages: […] })`                                           | 跳过 id 生成（`nextId("msg_")`）与 `MAX_MESSAGES` 裁剪 —— 那条 id 生成**曾经就是**「删一条把另一条一起删了」的根因 |
| `open` 是场景的一部分，装饰器在**渲染期**置好                                                        | 只推消息不置 `open` ⇒ 面板 `return null` ⇒ 画布一片空白（与 §16.2.3.4 那个坑同形）                                 |
| 「全部已读」走真动作 `markAllRead()`（场景的 `markAllRead: true`），不逐条写 `read: true`            | 逐条写末态 = 验不到那个动作本身，而「点了没反应」是这类动作最常见的失效形态                                        |

**一处必须显式说的**：`MessageKind` 有三档（`update` / `restart` / `info`），而**当前生产
代码只 push 过 `update`**（三处调用点全在 `CodeUpdateWatcher` / `UpdateCheckProvider`）。
`mixed` 那一档仍然把三档都摆出来 —— 因为 `KIND_META` 三档的图标 / 色调 / 描边是**组件
自己的**对外面（改配色表时不摆出来就看不出漂没漂），这与值源那条「任何 JSON 都是
`JsonViewer` 的真输入」同源。但**不编造生产方**：另外两档的注释照实写「眼下没有生产方」。

**一个与前三层不同的接线点，值得单独记**：`MessageCenterPanel` 会盖住同屏的东西。
它是全屏的（`fixed` + `top-title-bar`），而外壳（`withAppProviders`）**全局**挂它 ——
于是「消息中心开着」的场景里，`MessageCenterButton` 自己那几档 story 会被面板整个盖住，
画布上是「面板 + 左上角露出来的半颗铃铛」，**要看的角标与色调根本不在画面上**。
出口是 `parameters.messagePanelHidden: true`（外壳不挂那块面板；组件照常从 store
读到 `open`）。刻意不是全局默认 —— 面板在真机上就是常驻的。

**判据**：`tests/storybook-message-center-sources.test.ts`（7 条，进
`FIXED_STRUCTURAL_TESTS`）。写它的时候有**四处**判据自己先假绿过 —— 全是「拿名字在场
当判据」，逐条记在这里，因为它们都是会重犯的形状：

1. `<Button[\s\S]*?onClick={…}` 非贪婪也够不着 —— 从**更前面**那颗 `<Button`
   （清空 / 全部已读，它们**本来就带 `h-auto`**）起匹配，捕获串里自然含它；
2. 拿整份文件 `toContain("h-auto")` 同理 —— 文件里另有 4 处；
3. **不剥注释**也不行 —— 解释「为什么必须 `h-auto`」的注释里就写着 `h-auto`，
   把真属性拿掉之后判据照样绿（自打自，本仓 §12.4 记过的那族）；
4. 装饰器判据 `toContain("withMessageScene")` 被 **import 那一行**满足 ——
   从 `decorators: [` 数组里摘掉之后照样绿。

所以四条否定/在场断言现在都按「**剥了注释 + 定位到具体那一处**」判，并且做了
**变异实测：七向全拦下**（逐条 `read: true` / `setState` 替代 `push` / 拿掉 `h-auto` /
preview 摘装饰器 / `messagePanelHidden` 取值摘掉 / 面板恒挂 / story 不声明该参数）。

**本批实测抓到一处真缺陷**（由新 story 的截图看出来，不是推测）：

`MessageCenterPanel` 里那颗「标记已读」的 `<Button>` 没给 `size`，落进缺省档的
`h-8`（32px **定高**），而它的内容是「标题 + 正文」—— 正文可能是**多段**
（陈旧实例那条 `body` 就含换行，`whitespace-pre-wrap` 会照实换行）。定高之下正文
溢出按钮盒、穿过 `<li>` 的下沿压到下一条消息上，而 `<li>` 的高度仍按 32px 算。

真浏览器实测：`<li>` 高 62px、正文底 205px —— **超出卡片下沿 39px**，两张卡片叠在
一起；修后 `<li>` 117px、正文底 205 落在卡内（221）。`tsc` / `eslint` / 构建 /
既有门禁**全绿**，只有截图看得出来。修法是 `h-auto`（同文件另外两颗按钮本来就有）。

> 这与 §16.2.3.9 的 `backdrop-bl …ur-md`、§16.2.3.12 的 handle id 是同一族：
> **构建期全绿、画布上「看着有点不对」**的那种缺陷，只有真渲染 + 逐张看截图能抓到。

##### 16.2.3.15 第五层注入：工作流运行（「纯 props」的组件吃的是 store 派生的数据）

§16.2.3.14 收尾时我把「剩下的自然批次」写成 `studio/logs/` 里与消息中心同族的那三件
（`VirtualLogList` / `LogPanelOriginSelect` / `TaskLogTimeline`），并说「它们也读 store」。
**那句话是错的，而错得有价值** —— 逐件核过之后：

| 组件                                     | 真实形态                                                 | 此前被我说成 |
| ---------------------------------------- | -------------------------------------------------------- | ------------ |
| `VirtualLogList`                         | **纯 props**（`entries` / `getMessage` / `renderRow` …） | 「读 store」 |
| `LogPanelOriginSelect` 的 `OriginSelect` | **纯 props**（`value` / `countsByOrigin` / `onChange`）  | 「读 store」 |
| `TaskLogTimeline`                        | **纯 props**（`logs` …）                                 | 「读 store」 |
| `DiagnosticsButton`                      | **真读 store**（`useLogPanel(s => s.saveDiagnostics)`）  | 没提到       |
| `LogPanelFooter`                         | **纯 props**（十几项数字）                               | 没提到       |

也就是说这一批真正需要注入层的只有一件（`DiagnosticsButton`，形状与已有的
`SaveExportButton` 逐字同族，`storeScene` 就够），而**三件「纯 props」里有一件吃的
不是任意数组**：`TaskLogTimeline` 的 `logs` 在真机上是 `workflow-run-store` 按 SSE 帧
累积出来的 `TaskLogEntry[]`。手捏一份字面量会跳过 store 的两条真实取舍 ——
**按 `(t, msg)` 去重**（SSE 重放与增量推送会发同一帧）与 **`MAX_LOGS`(300) 截尾**
（长任务几千条 progress 行）。两者都直接决定画布上的计数与截尾口。

所以新开了第五层 `workflow-run-sources.tsx`，口径与前四层同源：

| 口径                                                                        | 它挡掉的失效形态                                                                                                 |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 场景声明**「哪一次运行」**（步骤序列），时刻由注入层按序算                  | 手抄 `TaskLogEntry[]` 会跳过 `appendWorkflowRunLog()` 的去重与截尾 —— 画布上「计数 / 一页多少条」全按这两条算    |
| 登记与追加走真 action（`registerWorkflowRun()` + `appendWorkflowRunLog()`） | `runs` 是模块私有的 Map，但即便能改也会跳过去重与截尾（同上）                                                    |
| 失败那一档走真入口 `failWorkflowRun()`                                      | 它是唯二写 `errorMessage` 的入口，**同时**把原因补成一条 error 日志行 —— 走别的路会把这层关系在 story 里重抄一遍 |
| seed 先 `clearAllWorkflowRuns()`                                            | 故事之间共用一个 module-level store，不清则上一份的时间线串进这一份                                              |

**两处只有真渲染才看得出来的（本批都抓到了）**：

1. **失败行与整条链路差九个多小时。** 第一版把步骤时刻锚在写死的
   `2026-10-05T09:30`，而 `failWorkflowRun()` 补的那条 error 行用的是它自己的
   `Date.now()`（生产口径）—— 画布上是「最后一步 09:30、失败行 18:32」，同一次运行
   差九个多小时，读故事的人会以为哪里算错了。改成锚在 `Date.now() - steps × STEP_MS`
   （此刻回推），整条链路连失败行都落在同一分钟里。判据钉住「不许写死 ISO 日期」。
2. **「同一批行躺在两份文件里」的读数与直觉相反。** 新增的 `duplicatedOrigins` 场景把
   同一份启动原文同时喂给 `launcher` 与 `壳侧编排`；实测下来**全部来源 = 启动器 = 6、
   壳侧编排那一栏是空的** —— `mergeTimeline()` 按身份（`(time, level, message)`，
   **不含 origin**）去重，同一行只落一份。这不是缺陷，但它说明「下拉里那几档相加等于
   全部来源」这个读法是错的，而那正是这张表最容易读错的地方。

**判据**：`tests/storybook-workflow-run-sources.test.ts`（6 条，进
`FIXED_STRUCTURAL_TESTS`）。写它的过程中**两条断言自己先假绿过**，两条都是本仓反复
记过的「拿名字在场当判据」，记在这里因为它们是最容易重犯的形状：

1. `expect(story).toContain("getWorkflowRunStoreSnapshot")` 被 **import 那一行**满足
   —— 把 story 里那两处调用都改名之后判据照样绿；
2. 换成「取 `useSyncExternalStore(` 的实参串再 `toContain`」**还是绿** —— 因为
   `toContain` 是**子串**匹配，`subscribeWorkflowRunStoreX` **包含**
   `subscribeWorkflowRunStore`。改成标识符边界（`\bsubscribeWorkflowRunStore\b`）才拦住。

同一个病因还波及「必须调用某 action」那一族：`toContain("clearAllWorkflowRuns()")`
被 import 满足，于是「把调用整行删掉」漏了过去。现在统一走一个 `callsIn()` 助手
（**剥注释** + 排除 `import` 行 + 括号配对走完）；**刻意不要求实参非空** ——
`clearAllWorkflowRuns()` 本来就是零参调用，拿「有没有实参」当「有没有调用」会把它
误判成没调用（这一版也是实测踩出来的）。

**变异实测：八向全拦下**（写死日期 / 去掉 clear 调用 / 不用 `registerWorkflowRun` /
不用 `appendWorkflowRunLog` / 不用 `failWorkflowRun` / 场景名不抛错 / preview 摘装饰器 /
story 不经 store 读）。

**这一批的数量**：`studio/logs` 从 5 份 story 铺到 10 份（新增 `VirtualLogList` /
`OriginSelect` / `TaskLogTimeline` / `LogPanelFooter` / `DiagnosticsButton`），
全仓故事 **123 → 128 份 / 22 条新故事变体**，全部逐条在无头 Chromium 里打开核对
（22/22 渲染、0 条 console 错误），关键几张逐张看过截图。
**`LogProvider` 刻意没有 story**：它 `return <>{children}</>`，自己的对外面是两个纯文本
函数（`describeGlobalError` / `describeUnhandledRejection`），判据在用例里
（`log-provider-global-errors.test.ts`）—— 给它一份 story 只是把 import 抄一遍。

#### 16.2.4 混合形态台账（现状，不是目标）

> 这一节不是规范、是**排批次的账**：把「哪里还有第二套实现」写下来，
> 免得每轮扫描都重新发现一遍（与 §3.6.1「豁免必须显式」同一个用意）。

按「同一件事有几份实现」排序（**P2 已完成的条目保留在此，作为「怎么迁」的样板**）：

| 形态                     | 现状                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 去向                                                                                                                                                                                                                                                                                                                                                                                                                       | 状态                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 对话框/浮层              | ~~`ui/dialog.tsx`（业务零引用） / `studio/ui/ModalDialog.tsx` / 10 个文件各自 `createPortal`~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `ModalDialog` 改基于 `ui/dialog`；10 处自建 portal 全部换成 `ui/dialog` / `ui/popover` / `ui/sheet`                                                                                                                                                                                                                                                                                                                        | ✅ **P2 完成（P2 判据清零）**               |
| 空态                     | ~~`ui/empty-state.tsx` / `studio/ui/EmptyState.tsx` / `DynamicWorkflowForm/sections/EmptyStateHint.tsx` 三份~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 合并到 `ui/empty-state.tsx`（props 取并集，`variant` 分流 `page`/`error`/`hint`）                                                                                                                                                                                                                                                                                                                                          | ✅ **P2 完成**                              |
| 按钮                     | ~~`ui/button.tsx` + 视图里的 400+ 处手写 `<button>`~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | P1 棘轮逐批换 `<Button>`；变体见 §16.2.4.1                                                                                                                                                                                                                                                                                                                                                                                 | ✅ **P1 判据清零**（分 5 批，见 §16.2.4.2） |
| 加载态                   | ~~`ui/skeleton.tsx` / `ui/progress.tsx`（均零引用）+ 17 个文件自写 spinner~~ ⚠️ 这一格写的是**收口之前**的账，别当现状读：现在 `skeleton` 有消费点（复算：`grep -rl "components/ui/skeleton\"" src` 取文件数）、`progress` 也有，自写 spinner 只剩零星几处（`grep -rl "animate-spin" src --include=*.tsx`）                                                                                                                                                                                                                                                                                                                                                                                                           | P3 棘轮；`ui/page-loading` 的 `Spinner` 是**内联**加载态的唯一出口（按钮内/一行文字里）                                                                                                                                                                                                                                                                                                                                    | ✅ **P3 判据清零**                          |
| 状态圆点                 | ~~ComfyUI / Drizzle Studio / Ollama 三条状态行各自写一份四分支三元套娃 + 各写各的 `bg-emerald-400` 等色值~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `ui/status-dot.tsx` 的 `StatusDot`（状态语义 `up`/`busy`/`probing`/`down` → 语义 token）                                                                                                                                                                                                                                                                                                                                   | ✅ **全库唯一实现（余量见 §16.2.4.5）**     |
| 状态胶囊                 | ~~**七个文件**各写一份「状态 → 配色」表（`emerald-500/15` / `emerald-400/10` / `emerald-100` 三种深浅各不相同）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `ui/status-badge.tsx` 一份（`dot` 形态 / `dot={false}` 角标）；文案留在调用处                                                                                                                                                                                                                                                                                                                                              | ✅ **见 §16.2.4.5 ①**                       |
| UI kit 目录              | ~~`components/ui/`（33）/ `components/studio/ui/`（11）/ `shared/` / `DynamicWorkflowForm/sections/`~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 见 §16.2.4.3                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ **归并完成（豁免已归还）**               |
| 基元齐全但没人用         | ~~`card` / `badge` / `input` / `textarea` / `switch` / `separator` 引用数为 0~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 接上有明确场景的一批，其余记为「有基元、无场景」                                                                                                                                                                                                                                                                                                                                                                           | ✅ **见 §16.2.4.4 ①**                       |
| 两套 token 口径          | ~~`shadcn` 别名与项目 token **各写一份字面量**（同一颜色 2~3 份拷贝）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 别名**只做 `var()` 转发**（项目 token 是唯一事实来源）；`@theme inline` 不再重定义项目 token                                                                                                                                                                                                                                                                                                                               | ✅ **已合并，见 §16.2.4.4 ② / 03 §3.6.4**   |
| 余量主题色               | ~~115 处写死色值「既不是豁免、也不是待治理项」~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 逐条定性：token 化 18 处 / 登记豁免 97 处 / 进固定暗色清单 2 处                                                                                                                                                                                                                                                                                                                                                            | ✅ **基线归零，见 §16.2.4.5 ②**             |
| 滚动条外观               | ~~`.custom-scrollbar`（`globals.css`）与 `SCROLLBAR_VISIBLE_CLASSES`（视图里的任意值变体）**各写一份**自绘滚动条外观，取值已漂移~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `globals.css` 是三档的唯一出口（`.custom-scrollbar` / `.soft-scrollbar` / 全局兜底），取值逐条保留；P4 硬闸禁止视图再写 `::-webkit-scrollbar`                                                                                                                                                                                                                                                                              | ✅ **见 §16.2.4.9**                         |
| 表单校验规则             | ~~`ui/form`（RHF 族）零引用，规则该归谁持有**未决策**~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | **决定不接**：字段级规则住 `src/lib/<domain>/*-schema.ts` 的纯函数，集合级留 controller                                                                                                                                                                                                                                                                                                                                    | ✅ **已决策，见 §16.2.4.8**                 |
| 剪贴板写入               | ~~**4 份实现**（`copyText` / `copyLogText` / 两处内联），其中 6 个落点**完全没有降级链路**——可选链在 Tauri 的 `http://` 非安全上下文里把失败吞掉~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `~/lib/browser-io` 的 `copyText`（两条通道 + `navigator` 判定）；P5 硬闸禁止视图再写 `navigator.clipboard` / `execCommand`                                                                                                                                                                                                                                                                                                 | ✅ **见 §16.2.4.10**                        |
| Blob 下载                | ~~**7 份实现**，`revokeObjectURL` 与 `click()` 的**先后顺序不统一**（先 revoke 会让大文件拿到失效 URL）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `~/lib/browser-io` 的 `downloadText` / `downloadJson`；P6 硬闸禁止视图再写 `URL.createObjectURL`                                                                                                                                                                                                                                                                                                                           | ✅ **见 §16.2.4.10**                        |
| 相对时间                 | ~~**5 份实现**，档位/后缀各不相同（`workspace` 与 `WorksGallery` 两份逐字相同）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `~/lib/time-format` 的 `timeAgo`（`maxDays` / `suffix` 承载差异）；域模块保留原名转发                                                                                                                                                                                                                                                                                                                                      | ✅ **见 §16.2.4.10**                        |
| 时刻格式化               | ~~**6 份实现**，带毫秒的两处逐字相同；`workshop` 4 处**连区域设置都没固定**~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `~/lib/time-format` 的 `formatClock`（`millis` 档）；跨天补日期留在 `logs/log-format.ts`                                                                                                                                                                                                                                                                                                                                   | ✅ **见 §16.2.4.10**                        |
| 字节容量                 | ~~**3 份实现**（`fmtBytes` / `fmtSize` / `formatSize` **三个名字**），而 `src/lib/format-bytes.ts` 早就在；1024 字节整这一档还敢给出不同答案~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `~/lib/format-bytes` 的 `fmtBytes`（既有出口，本批把两处漏网的接上）                                                                                                                                                                                                                                                                                                                                                       | ✅ **见 §16.2.4.10**                        |
| 隐藏文件选择框           | ~~**9 份实现**（`useRef` + `ref.current?.click()` 6 处、`<label htmlFor>` 隐式关联 2 处、input 直接露在界面 1 处）；多数落点**没有复位 `event.target.value`** —— 连选同一个文件不触发 `change`~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `~/components/ui/file-picker` 的 `useFilePicker` / `FilePickerButton`；**P7 硬闸**禁止视图再写「隐藏 input + 手工触发」                                                                                                                                                                                                                                                                                                    | ✅ **见 §16.2.4.11**                        |
| 一次性反馈               | ~~**6 份实现**，分两族：4 处裸 `setTimeout(() => setX(false), 1xx)`（**连卸载都不管**）、2 处手写 `timerRef` + `clearTimeout`；复位时长 1200/1400/1500/8000 各不相同且**没有一处说得清为什么**~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `~/components/ui/use-flash-state` 的 `useFlashState`（单值）/ `useFlashLatch`（多字段同生共死）；`DEFAULT_FLASH_MS` 是唯一默认值                                                                                                                                                                                                                                                                                           | ✅ **见 §16.2.4.11**                        |
| 模态浮层                 | ~~**16 个视图**各拼一份 `overlayClass("modal", …)` 外壳（**一处 `createPortal` 都没有** —— 所以 P2 全库清零之后这批依然漏过）；a11y 语义各写各的：16 份里**只有 3 份**接 Esc、**3 份**声明 `role="dialog"`、**0 份**做焦点锁与焦点归还~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `ui/dialog` 的 `Dialog` / `DialogContent`（居中卡片）、`ui/sheet` 的 `SheetContent`（抽屉）；全屏视图仍走 `FullScreenLayer` / `ui/fullscreen-dialog`；**P9 硬闸**禁止视图再自绘模态外壳                                                                                                                                                                                                                                    | ✅ **见 §16.2.4.12**                        |
| 缺值占位符               | ~~**31 处**裸写 `?? "—"`，而「什么算不存在」**四种判法**：`??`（只管 null/undefined）、`\|\|`（把 `0` 与 `""` 也当缺值 —— 「步数 0」显示成「—」）、`> 0 ? x : "—"`、`!= null ? String(x) : "—"`~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `~/lib/display-value` 的 `displayValue` / `EMPTY_PLACEHOLDER`；**P8 硬闸**禁止视图再写占位符字面量                                                                                                                                                                                                                                                                                                                         | ✅ **见 §16.2.4.11**                        |
| 折叠 / 展开              | ~~**三族写法**：原生 `<details>` 六处、自绘「布尔 state + 条件渲染 + `▸/▾`」四处、树形 `expanded*` 映射两份；无障碍语义各写各的（自绘那份基本只有 `onClick`，`NodesTab` 还被迫用 `role="button"` 绕开「button 嵌 button」）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `~/components/ui/disclosure` 的 `Disclosure`（`caret` / `chevron` / `none` 三种标记；排内其余动作走 `leading` / `trailing`）；**P10 硬闸**禁止视图再自绘折叠开关                                                                                                                                                                                                                                                           | ✅ **见 §16.2.4.13**                        |
| 浮层选项列表             | ~~画布四个 chip 各写一份**逐行同形**的浮层（触发器 `▾` + `max-h-* overflow-y-auto` + `role="option"` 行），选中配色四份各写各的（`violet-500/20` / `fuchsia-500/20` / `primary-soft` / `bg-accent`）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `~/components/ui/option-list-popover` 的 `OptionListPopover`；**P11 硬闸**禁止视图再手搓 chip 浮层                                                                                                                                                                                                                                                                                                                         | ✅ **见 §16.2.4.14**                        |
| 定时轮询                 | ~~**9 处**各自 `setInterval` + `clearInterval`：不立刻跑一次 / 后台空转 / 每次渲染重建定时器 / 前后台开关被抄两份 / 跑在已卸载组件上~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `~/components/ui/use-interval` 的 `useInterval`（`immediate` / `pauseWhenHidden` / 回调放 ref）；**P12 硬闸**禁止视图再写 `setInterval`                                                                                                                                                                                                                                                                                    | ✅ **见 §16.2.4.15**                        |
| 可搜索过滤               | ~~**8 处**各写一遍 `trim().toLowerCase()`，其中 `AttributeMultiSelect` **只写了 `trim()`** —— 候选含拉丁字母（`JK制服`）时用户输 `jk` 一条也搜不到~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `~/lib/list-filter` 的 `normalizeNeedle` / `matchesNeedle` / `filterGroups`；**P13 硬闸**禁止视图再自写归一化                                                                                                                                                                                                                                                                                                              | ✅ **见 §16.2.4.16**                        |
| 展开集合                 | ~~一棵树用了 **3 份**同形 `Record<string, boolean>`，每份配一组逐字同形的读写，外加一段**抄了两遍**的「补默认展开」（`!!map[k]` 把「收起过」与「没碰过」压成同一个 false）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `~/components/ui/expansion-set` 的 `useExpansionSet`（`isExpanded` / **`hasKey`** 两种判据 / `seedDefaults` 不覆盖已有表态）；**P14 硬闸**                                                                                                                                                                                                                                                                                 | ✅ **见 §16.2.4.17**                        |
| 面板加宽档               | ~~`LogPanel` / `GlobalStepLogPanel` / `WorkflowRunLogModal` 三份逐字同形（`useState` + 同一文件里两处三元 + 按钮文案图标），且三份**都没有持久化** —— 加宽后关掉再打开又变回窄档~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `~/components/ui/wide-panel` 的 `useWidePanel`（记忆按 `id` 落 localStorage）/ `WidePanelToggle`；**P15 硬闸**                                                                                                                                                                                                                                                                                                             | ✅ **见 §16.2.4.18**                        |
| 异步动作的进度           | ~~**10 处**各写一遍「track + `width: X%` + 百分比文字」，写法四派（`Math.max(4, p)` 可见下限 / 自算比例 / 不夹取 / 算好的 pct）；且**只有 2 处**声明 `role="progressbar"`~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `~/components/ui/progress-bar` 的 `ProgressBar`（形态）+ `~/lib/progress` 的 `clampPct` / `toPct` / `pctToWidth`（数值）；**P16 硬闸**                                                                                                                                                                                                                                                                                     | ✅ **见 §16.2.4.19**                        |
| 键值行                   | ~~**5 处**各写一遍「标签 + 值 + 空值占位」的行，四种布局语言（隔行参数表 / 网格卡片 / `<table>` / 行内状态项）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `~/components/ui/key-value-rows` 的 `KeyValueRows`（`rows` / `stacked` / `table` / `inline` 四布局）；缺值仍走 `~/lib/display-value`；**P17 硬闸**                                                                                                                                                                                                                                                                         | ✅ **见 §16.2.4.20**                        |
| 渲染媒体                 | ~~**18 个文件**各写一遍裸 `<img>` / `<video>`，失败这一侧四种写法（`style.display = "none"` / `visibility = "hidden"` / 自持 `useState(failed)` 方块 / 长文案说明），**另外 14 处压根没有兜底**；`loading="lazy"` 只有 2 个写了~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `~/components/ui/media-thumbnail` 的 `MediaThumbnail`（失败兜底 + `loading`/`decoding` 都在出口里，`as` 可覆盖后缀推断）；**P18 硬闸**                                                                                                                                                                                                                                                                                     | ✅ **见 §16.2.4.21**                        |
| 媒体拖拽源               | ~~`HistoryPanel` 与 `MaterialLibraryPanel` 的网格 / 列表四个视图**逐字重复四遍** `setData("application/x-comfyapp-media", …)`；消费端 `use-canvas-drop` 只做 `JSON.parse` + 类型断言，形状对不上就是**静默丢投**~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `~/components/ui/media-drag-source` 的 `mediaDragSourceProps` + `MEDIA_DRAG_MIME`（源端与落点共用一份载荷定义）；**P19 硬闸**                                                                                                                                                                                                                                                                                              | ✅ **见 §16.2.4.22**                        |
| 全局快捷键               | ~~**6 处**各自 `addEventListener("keydown")`，修饰键判据不同：`LogProvider` / `UpdateCheckProvider` 只判 `ctrlKey`（**macOS 上按 ⌘ 没反应**）、`json-viewer` 判了 `metaKey \|\| ctrlKey` 却不过滤输入焦点、`ScriptMarkdownEditor` 两者都判~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `~/components/ui/use-hotkey` 的 `useHotkey`（`mod` 跨平台 / `filterInput` / `enabled` / `preventDefault`）；**P20 硬闸**                                                                                                                                                                                                                                                                                                   | ✅ **见 §16.2.4.23**                        |
| 滚动跟随底部             | ~~**4 处**各写「内容一变就 `scrollTop = scrollHeight`」，**判据各不相同**：设置页有「贴底 32px 内仍算跟随」+「恢复自动滚动」按钮，画布步骤日志与工作流库运行日志只有一个 `autoscroll` 布尔（**用户上滚会被按回底部**），工坊对话**连开关都没有**~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `~/components/ui/use-scroll-follow` 的 `useScrollFollow`（贴底 / 跟随态 / 阈值 / 受控共享）；**P21 硬闸**                                                                                                                                                                                                                                                                                                                  | ✅ **见 §16.2.4.24**                        |
| 触发外部动作             | ~~**9 处**各写一份「置忙 → 调用 → `ok ? ok : err` → `catch → errorMessage` → finally 清忙」，而**结果字段不统一**（三个端点读 `ok`、更新器读 `triggered`）、**空目标只有一处拦过**（其余把空串发给服务端，把 zod 的英文报错当用户提示）、自定义协议「助手是否注册」的探测只有一处写了（防静默失败）~~                                                                                                                                                                                                                                                                                                                                                                                                                 | `~/lib/external-open`（目标类型 / 结果归一 / 探测）+ `~/components/ui/use-external-action` 的 `useExternalAction`（执行态样板）；**P22 硬闸**                                                                                                                                                                                                                                                                              | ✅ **见 §16.2.4.25**                        |
| 表单行                   | ~~**15 处**各写一份「`<label>` + 控件」，三件事在不同落点被漏掉：`htmlFor` / `id` 关联（**没有一处**做过 —— 点标签不聚焦输入框、读屏器把标签读成孤立文本）、`aria-invalid` + `aria-describedby`（只有 1/15 处写了 `aria-invalid`、**没有一处**关联错误文案）、错误行（训练工作室只报一句整表文案，不指出是哪一行错）~~                                                                                                                                                                                                                                                                                                                                                                                                | `~/components/ui/form-field` 的 `FormField`（`htmlFor`/ARIA/错误行一次给全，控件由调用处给）；**P23 硬闸**                                                                                                                                                                                                                                                                                                                 | ✅ **见 §16.2.4.26**                        |
| 读用户选的文件           | ~~**6 处**各写一遍「把 File 读成文本 / data URL」：**怎么读**两派（4 处 `file.text()`、2 处手搓 `new FileReader()` + `onload`/`onerror` 包 Promise）、**读到空算不算失败**两派（两处把 `typeof result === "string" ? result : ""` 与「读失败」压成同一个 `""`，调用处只能靠 `if (!dataUrl) throw` 反推；另两处 `void file.text().then(…)` 连 rejection 分支都没有，读失败被整个吞掉）~~                                                                                                                                                                                                                                                                                                                               | `~/lib/file-io` 的 `readFileAsText` / `readFileAsDataUrl`（读到空一律抛出，两条通道的判据同源）；**P24 硬闸**                                                                                                                                                                                                                                                                                                              | ✅ **见 §16.2.4.27**                        |
| 浏览器持久化             | ~~**9 个文件**、十余处各写一遍「读 / 写 localStorage」，而**怎么判「没有浏览器」有三套**：`typeof window === "undefined"`（多数）/ `typeof localStorage === "undefined"`（`canvas-store`）/ 压根不判只靠 try/catch（`UpdateCheckProvider`）。三者在 SSR、jsdom、隐私模式下**行为不同** —— 只判 window 的那几处在隐私模式下会抛异常（外层 try 兜住的是另一件事）~~                                                                                                                                                                                                                                                                                                                                                     | `~/lib/browser-storage` 的 `hasBrowserStorage` / `readStorageItem` / `readStorageJson` / `writeStorageItem` / `writeStorageJson` / `removeStorageItem`；**P25 硬闸**                                                                                                                                                                                                                                                       | ✅ **见 §16.2.4.28**                        |
| 异步动作的反馈           | ~~**21 处**各写一遍「置忙 → 调用 → `ok ? ok : err` → `catch` 里 `report(errorMessage(e, "…失败"))` → `finally` 清忙」，而**反馈通道有五种**（整页提示条 / toast / 行内 `setError` / 工坊的 `setNotice` / 节点上的 `onFailed`），**成功那一侧的写法有三种**（给一句陈述 / 给服务端的 `detail` / 成功静默 —— 而「成功静默」与「忘了写成功分支」在代码上完全一样），**失败文案**又是自己拼的（`e instanceof Error ? e.message : String(e)` 另有三处，非 `Error` 抛值会渲染成 `[object Object]`）~~                                                                                                                                                                                                                       | `~/lib/async-action` 的 `runAsyncAction` / `toActionResult`（结果归一 + 三层成功文案优先级 + 失败一律 `errorMessage`；通道由调用处注入）；**P27 硬闸**                                                                                                                                                                                                                                                                     | ✅ **见 §16.2.4.30**                        |
| 媒体自然尺寸             | ~~**5 处**读 `naturalWidth` / `naturalHeight`（视频是 `videoWidth` / `videoHeight`）再算，而**读不到时怎么办各判各的**：预览那处 `if (el.naturalWidth && …)` 把 0 静默跳过，其余几处拿到 0 照算 —— 得出 `NaN` / `Infinity` 的比例，渲染成「0 × 0」或直接把容器高度算崩；同一张（读失败的）图在一个面板显示 `—`、在另一个显示 `Infinity`~~                                                                                                                                                                                                                                                                                                                                                                             | `~/lib/media/natural-size` 的 `readNaturalSize` / `naturalAspectRatio` / `isPortraitMedia` / `formatNaturalSize`（读不到一律 `null`；竖图是三态）；**P28 硬闸**                                                                                                                                                                                                                                                            | ✅ **见 §16.2.4.31**                        |
| 查询串                   | ~~**两种写法并存**：一半落点 `new URLSearchParams({...})`、另一半手拼模板串（`?filename=${encodeURIComponent(name)}&type=input`）。四个语义决定各判各的：① **`undefined` 会被 `URLSearchParams` 写成字符串 `"undefined"`**（所以可选参数那几处还得自己 `if` 一层）；② **空串算不算「有这个参数」**（`set("q","")` 产出 `?q=`，手拼的 `if (q)` 整个省掉）；③ 重复键怎么表达；④ **编码是谁的责任** —— 12 处手拼里 3 处漏了 `encodeURIComponent`（`#` / `&` 进文件名时静默打到另一个端点）~~                                                                                                                                                                                                                             | `~/lib/query-string` 的 `buildQueryString` / `withQuery` / `readQueryParam`；媒体预览地址再收一层到 `~/lib/media/media-url` 的 `comfyImageUrl` / `mediaPreviewUrl`（空引用给 `null`）；**P29 硬闸**                                                                                                                                                                                                                        | ✅ **见 §16.2.4.32**                        |
| Enter 提交               | ~~**11 处**各在 `onKeyDown` 里判键，而**Enter 要不要 `preventDefault`** 有 6 处写了、**5 处没写**（没写的那几处在 `<form>` 里会连带提交整页，「回车新增标签」变成「回车提交整页」）；**Esc 取消要不要复位草稿**只有 3 处做了（其余留在原值，「再点开看到上次输入一半的内容」）；另有一族**没判 IME** —— `AgentOverlay` 的「Enter 发送」用中文输入法时，**拼音未上屏的 Enter 会被当成发送**。同期另有 **6 处** `role="button"` 元素在 `onKeyDown` 里复刻浏览器对原生按钮的默认行为（那类已改为 `<Button>` / 原生 `<button>`）~~                                                                                                                                                                                        | `~/components/ui/use-enter-commit` 的 `enterCommit` / `isCommitKey`（`preventDefault` 恒开、`ignoreIme` 默认开、`onCancel` 给了才注册 Esc）；**P26 硬闸**                                                                                                                                                                                                                                                                  | ✅ **见 §16.2.4.29**                        |
| 错误按条目挂             | ~~`use-model-tags` / `use-training-studio` / `useStoryboardPlanner` / `CharacterDesigner` / `ScriptGenerator` 五处把错误位写成 `useState<string \| null>` —— **「最近一次操作的草稿」**：新增失败后去删另一条，同一块错误条被覆盖，而上一条那行已不再标红（提示说的是哪一条，只能靠用户回忆）~~                                                                                                                                                                                                                                                                                                                                                                                                                       | `~/components/ui/use-item-errors` 的 `useItemErrors`（错误挂在**那一条**上，条目删掉即随之消失）；**P30 硬闸**                                                                                                                                                                                                                                                                                                             | ✅ **见 §16.2.4.33**                        |
| 作废守卫                 | ~~**8 处**各写一遍 `let cancelled = false` + 读 + 置位；`finally` 里的读法最容易写错（不看守卫时 A 轮的 `setLoading(false)` 会在 B 轮开始后落地，把「正在加载」错报成「加载完了」—— 八处里六处写对、两处干脆没有 loading 态）~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `~/lib/stale-run` 的 `beginStaleRun`（`isStale` / `commit` / `dispose`，`commit` 一次给全「这一轮的结果」）；**P31 硬闸**                                                                                                                                                                                                                                                                                                  | ✅ **见 §16.2.4.34**                        |
| 服务端错误信封           | ~~`src/app/api/**` 里 **12 处**逐字同形的手拼信封（`NextResponse.json({ error: errorMessage(…) })`，其中 3 处还要连带回业务字段），而**读它们的客户端有 6 种写法**（三份逐字相同的取值、三种形态兼容、直接断言、以及 `agent/client` **只认** `{error:{message}}` —— 服务端回字符串信封时被读成「请求失败」）~~                                                                                                                                                                                                                                                                                                                                                                                                        | `~/lib/api-error` 的 `apiErrorBody` / `apiErrorDetail` / `readApiError` / `readJsonBody`；**纯错误**响应走 `~/server/lib/error-response` 的 `errorResponse`；**P32 硬闸**                                                                                                                                                                                                                                                  | ✅ **见 §16.2.4.35**                        |
| 唯一 id                  | ~~**6 处**各写一遍「时间戳 + 序号」，分三派：计数器**取模回绕**（`(entryId + 1) % 1_000_000` —— 转一圈后同一毫秒的两条撞 id，日志去重会把新的当成旧的丢掉、消息中心「删一条把另一条一起删了」）/ 随机后缀（`.slice(2, 6)` 与 `.slice(2, 7)` 两处长度都不同）/ 裸 `Date.now()` 毫秒数（与 36 进制**字典序不可比**，于是「按 id 排序」在一半落点成立、另一半不成立）。另有一处**连线** id `e_${source}-${target}-${Date.now()}` —— 同一毫秒连两条同样的线会撞，而 React Flow 以 id 为键做边增删~~                                                                                                                                                                                                                       | `~/lib/unique-id` 的 `nextId`（序号**不回绕**）/ `uniqueStamp`（一次性 id：界面 `key`、连线 id、落盘文件名）/ `randomToken`；**P33 硬闸**                                                                                                                                                                                                                                                                                  | ✅ **见 §16.2.4.36**                        |
| 报错建议词表             | ~~**2 处**各写一份「报错原文 → 建议」的正则表（任务历史卡 `suggestFix` / 画布节点错误面板 `suggestForError`）：同一句 `out of memory` 在两处给出不同建议，且**告警词表互相漏项** ——「队列满了」在画布节点上根本没有建议，「服务忙」在历史卡上也没有~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `~/lib/comfyui/error-advice` 的 `adviseOnError`（未识别给 `null`，不编造建议）/ `adviseWithFallback`（位置固定那一行）/ `shouldAutoExpandError`；**P34 硬闸**                                                                                                                                                                                                                                                              | ✅ **见 §16.2.4.37**                        |
| 画布节点落地             | ~~**3 处**（右键菜单两个入口 + 媒体拖放 / 「加入画布」按钮）各写一遍「取落点 → 换算 → 组节点 → 追加」，而**视口中心**那一句在两处逐字相同、第三处用容器尺寸；`use-canvas-drop` 的注释还把 `screenToFlowPosition` 的入参含义**写反了**（注释说 client 坐标、代码传的是 flow 坐标）~~                                                                                                                                                                                                                                                                                                                                                                                                                                   | `~/lib/project-canvas/canvas-helpers` 的 `placeCanvasNode`（缺省落点走 `viewportCenter()`）；**P35 硬闸**                                                                                                                                                                                                                                                                                                                  | ✅ **见 §16.2.4.38**                        |
| 树的缩进与子行容器       | ~~`expansion-set` 只收了**状态**，渲染那一侧没动：`NodesTab` 一棵树三层，三层的子容器各写各的 —— 父目录那层只有 `border-t` 分隔、子包那层是 `ml-3 border-l-2 border-dashed pl-3`、节点卡那层又是卡片内自己的分区。「缩进档」与「引导线色」因此没有一处说得清~~                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `~/components/ui/tree-rows` 的 `TreeChildren` / `TreeRow` / `indentClass(depth)`（缩进档与引导线一组给全，行与它的子行绑成一对）；**P36 硬闸**                                                                                                                                                                                                                                                                             | ✅ **见 §16.2.4.39**                        |
| 「某一条在忙」           | ~~**4 处**（历史列表 `retryingId` / 角色润色 `aiBusyId` / 分镜润色 `polishBusyId` / 工作流库的 `bundleBusy` + `resyncBusy`）各写一遍单值忙位，而「这一条忙不忙」的判据散在视图里（`busyId === item.id` 各写一遍）；**四处没有一处防了重复点** —— `setBusyId(id)` 是异步落状态，同一次事件循环里连点两下读不出来（双击发两次请求）~~                                                                                                                                                                                                                                                                                                                                                                                   | `~/components/ui/use-item-action` 的 `useItemAction`（`busyId` / `isBusy` / `anyBusy` / `run`：同步 ref 判重入、`finally` 清忙、随条目消失收敛）；**P37 硬闸**                                                                                                                                                                                                                                                             | ✅ **见 §16.2.4.40**                        |
| 元素几何                 | ~~**5 处**各写一遍「量一个元素的盒子再把量出来的值用于判据」：日志面板内偏移（两个 rect 相减）、`LogPanel` 与 `WorkflowLibraryCanvas` 各接一个 `ResizeObserver` + 手写等值判断、`ScriptMarkdownEditor` 用 `scrollHeight / lines.length` 估行高（行数为 0 时给出 `Infinity`）、浮层锚点矩形逐字段搬运。**「量不到算什么」在五处有三种处理**（0 / 兜底常量 / 提前 return）~~                                                                                                                                                                                                                                                                                                                                            | `~/lib/dom-rect`（读盒子的纯算术，量不到一律 `null`）+ `~/components/ui/use-element-box` 的 `useElementBox`（首帧量一次 + `ResizeObserver` + 等值判断）；**P38 硬闸**                                                                                                                                                                                                                                                      | ✅ **见 §16.2.4.41**                        |
| 「等一帧再做事」         | ~~**8 处**各写一遍「下一帧再做」：`WorkflowEditorInner` 的重新居中与 `use-custom-nodes-settings` 的三处滚动定位是**裸的一帧且没有清理**（effect 因依赖抖动重跑时旧帧仍会落地，往已经翻走的面板上滚一次）；`json-viewer` / `select-menu` / `confirm-dialog` 带取消但变量名各写各的；`canvas-helpers` 与 `use-workflow-persistence` 又各写一份**双 rAF**（理由各写一遍注释）~~                                                                                                                                                                                                                                                                                                                                          | `~/lib/next-frame` 的 `onNextFrame`（一帧）/ `afterNextPaint`（两帧，等三方布局库重排），两者都返回取消函数；**P39 硬闸**                                                                                                                                                                                                                                                                                                  | ✅ **见 §16.2.4.42**                        |
| 复制之后的反馈           | ~~**14 个落点六种答案**：完全静默 6 处（`void copyText(…)`，三处理由各不相同）、`useFlashState` 亮一下 3 处、toast 两条 1 处、进 `runAsyncAction` 1 处、三态 `setOutcome` 1 处、**只 `if (await copyText(…))` 没有失败分支** 2 处。差别不是风格 —— 「复制失败」在一半落点下**连按钮都不变**，用户以为复制成功了（只在打包后的 `http://` 里复现）~~                                                                                                                                                                                                                                                                                                                                                                    | `~/components/ui/use-copy-feedback` 的 `useCopyFeedback`（成败各一条出口、`"silent"` 是显式静默、ref 判重入）/ `useCopyResult`（只要成败、不报反馈）；**P40 硬闸**                                                                                                                                                                                                                                                         | ✅ **见 §16.2.4.43**                        |
| 错误文案的**动作前缀**   | ~~**四种写法并存**：模板串硬拼 `` `工作流列表加载失败：${errorMessage(e, "未知错误")}` ``（`use-workflow-library` ×2、`server/film/orchestrator` ×2、`use-cancel-task`）、`+` 拼（`use-workflow-import`）、**绕开 `errorMessage`** 的 `"读取配置失败：" + String(e)`（`use-custom-nodes-settings` ×4）、`` `${err instanceof Error ? err.message : "未知错误"}` ``（`usage-field-editor`）、`"启动解析进程失败：" + e.message`（`api/custom-nodes` ×2）；判据跑出来另有 **20+ 处**在 `src/lib/**`（`app-update-client` / `api-channel-core` / `comfyui/*` / `drizzle-studio` / `open-in-browser` / `media-source.server` / `final-compose`）用了同一个 `String(e)` 兜底写法 —— **人工梳理找不全，判据按形态找得到**~~ | `~/lib/error-message` 的 `errorText(e, action, fallback?)`（动作名与详情两段式；`String(e)` 对 `new Error("")` 产出 `"Error"`、对对象抛值产出 `"[object Object]"`，且绕过网络层翻译）；**P42 硬闸**                                                                                                                                                                                                                        | ✅ **见 §16.2.4.45**                        |
| 复制失败的**固定提示句** | ~~10 个落点每处手写同一句话，而有 **5 种变体**：`请手动选中后复制` ×5、`请手动选中复制` ×1（**漏了「后」**）、`请在下方展开后手动选中复制` ×2、`请手动选中日志后复制` ×1、`请到创作台手动重跑` ×1~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `~/components/ui/use-copy-feedback` 的 `copyFailureText(target?)` —— 固定句（浏览器为什么拒绝写剪贴板，与落点无关）走出口、「可复制物在哪一段界面里」（只有调用处知道）经参数注入；**P43 硬闸**                                                                                                                                                                                                                            | ✅ **见 §16.2.4.46**                        |
| 列表项的 **React key**   | ~~`key={i}` 与 `key={x.id}` 混用；其中 `UsageTestDialog` 拿 `fields.indexOf(f)` 反查下标当 key —— **删中间一行时后面所有行的下标整体左移**，React 复用错误的 DOM 节点，用户在某行刚输入的内容「闪到隔壁字段」~~                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 数据自带身份（`UsageField.id`，由 `~/lib/llm/usage-test-config` 的 `makeUsageField` 一处生成）；**不做门禁**（机器判不出「这个 list 会不会换序」，见 §16.2.4.47）                                                                                                                                                                                                                                                          | ✅ **见 §16.2.4.47**                        |
| REST 入参收窄            | ~~11 个 POST 路由各写一遍「读体 → 判对象 → 400」：**5 份逐字相同的 12 行**；`custom-nodes` / `llm/test` / `workshop/logs` 用 `.catch(() => ({}))` —— **畸形 JSON 被静默当成空对象**，同一个坏请求在一种写法下回「请求格式错误」、在另一种下走到「字段缺失」分支回一句与病因无关的话；`logs/export` 干脆用**类型断言**（畸形体在下一行属性访问处抛 TypeError → 被兜成 500）；另有 **9 份**逐字相同的 `isRecord` 实现~~                                                                                                                                                                                                                                                                                                 | `~/server/lib/request-body` 的 `readJsonRecord` / `isErrorResponse`（格式不对走 §10.9 的 `ValidationError` → `{ error: { code, message } }`）；`unknown` 收窄用 `~/lib/is-record` 的 `isRecord` / `isPlainRecord`；**P41 硬闸**                                                                                                                                                                                            | ✅ **见 §16.2.4.44**                        |
| 扩展名 ⇄ MIME            | ~~**6 份互不相同的映射表**：`api/generated`（13 条，还背了 txt/json）、`media-source.server`（7 条）、`character-portrait-client`（5 条）、`workshop-local/prepare`（4 条，**缺 webp**）、`film/bgm`（`path.extname() \|\| ".mp3"`）、`upload`（`lastIndexOf(".")` 手切）。差异互相矛盾 —— 同一个上传文件在「走 `resolveMediaBytes` 兜底」与「走 prepare 路由落盘」两条路径上得到不同的扩展名与 Content-Type~~                                                                                                                                                                                                                                                                                                        | `~/lib/media/mime-ext` 的 `mimeForExt` / `extForMime` / `extOfPath` / `stemOfPath` / `contentTypeForPath`（两张手写表，**不反转**；兜底值留给调用处；非媒体档收在 `contentTypeForPath` 一处）；**P47 硬闸**                                                                                                                                                                                                                | ✅ **见 §16.2.4.51**                        |
| unknown → 宽松对象视图   | ~~**4 份实现、名字各不同**：`workflow-utils` 与 `lib/comfyui/raw` 都叫 `asRecord`；`api-channel-core` **叫 `isPlainRecord` 却不排除数组**；`use-param-wiring` 的 `isPlainRecord` 真排除数组。第三处与 `~/lib/is-record` 的严格版**同名不同义** —— 按名字理解就会拿到意外的收窄结果~~                                                                                                                                                                                                                                                                                                                                                                                                                                  | `~/lib/is-record` 的三个函数语义各一：`isRecord`（含数组）/ `isPlainRecord`（非数组）/ **`asRecord`**（转成视图或 `null`）；`api-channel-core` 那处按**实际行为**改名；**P48 硬闸**                                                                                                                                                                                                                                        | ✅ **见 §16.2.4.52**                        |
| 文件名安全化             | ~~**4 份各不相同的正则**，差异没一处写下来：`/`[^\\w.\\-一-龥]/g``（留点、留 CJK）、`/`[^\\w一-龥-]+/g``（**吃掉点**）、`/`[^\\w.-]/g`` ×2（**吃掉 CJK**）。同一个中文名在 bgm 上传路径被保留、在工坊产出目录被替换成下划线；`v1.2` 在工坊里保留点、在 Lora 文件名里变成 `v1_2`~~                                                                                                                                                                                                                                                                                                                                                                                                                                     | `~/lib/safe-name` 的 `safeFileNameSegment`（ASCII 片段，进 ComfyUI 子目录 / URL 路径）/ `safeDisplayName`（额外保留 CJK，给用户认的名字）；`materials` 的 `sanitizeFileName` **不并入**（那是「这个名字能不能用」）；**P49 硬闸**                                                                                                                                                                                          | ✅ **见 §16.2.4.53**                        |
| 数字精度格式化           | ~~**26 处 `toFixed(`**，其中画布设置的 6 个 `format` 回调各写各的小数位。四派差的是**语义决定**不是风格：**小数位从哪来**（写死 / props / 量纲巧合）、**末尾的零要不要留**（`1.00` 还是 `1`，而 ComfyUI 存的就是剥过零的形态）、**整数要不要也进格式化**、**大数值要不要绕开**（`>= 10000`）。另有更隐蔽的一处 `(Math.round(v * 100) / 100).toFixed(2)` —— **两层舍入**（先十进制舍、再二进制舍），边界值与直接 `toFixed` 给出不同答案~~                                                                                                                                                                                                                                                                              | `~/lib/number-format` 的 `fixed`（`toFixed` 唯一落点）/ `trimmed`（剥尾零）/ `trimFixed`（整数不带小数点）/ `alphaText`（CSS alpha 段固定 3 位）；精度是**调用处的域决定**、尾零剥离是**显式选项**；**P50 硬闸**                                                                                                                                                                                                           | ✅ **见 §16.2.4.54**                        |
| 去重合并与排序           | ~~`[...new Set(xs)]` 与 `Array.from(new Set(xs))` 混用，而比选型更要紧的是**排序口径也不一**：`localeCompare` 与手写 `for` 循环挑字段做键并存。四种形状差的是**判据**：① 去重保留首次出现；② 去重 + 字典序（`localeCompare` 与 `<` 不是同一判据 —— 前者 `"apple" < "Zebra"`、后者 `"Zebra" < "apple"`）；③ 去重**同时按字段做键**（键与值是两件事，收口前各写一遍 `for` 循环）；④ 两路来源取并集（`specOpts` 优先）~~                                                                                                                                                                                                                                                                                                 | `~/lib/ordered-set` 的 `unique`（首次出现）/ `uniqueSorted`（字典序）/ `uniqueBy`（按字段）/ `union`（先到先得）/ `compareText`（区域设置比较器，全库唯一）；**顺序是显式参数**；**P51 硬闸**                                                                                                                                                                                                                              | ✅ **见 §16.2.4.55**                        |
| data URL                 | ~~`data:${mime};base64,${…}` **手拼 3 处**，读回的一侧 **6 处**各写一遍「找第一个逗号、后面就是 base64」。三处读法互相矛盾：`slice(indexOf(",") + 1)` 在缺逗号时把**整串**当 base64（解码器跳过非法字符）→ 静默解出垃圾字节；`split(",")` 至少判了逗号但多分配一份数组；只有一处真去读了 `;base64` 之前的 meta（因此只有它能给出 MIME）。另有**非 base64 的 data URL**（`data:text/plain,hello`）被无条件按 base64 解 → 乱码~~                                                                                                                                                                                                                                                                                        | `~/lib/media/data-url` 的 `isDataUrl` / `isInlineMedia`（要不要走网络）/ `toDataUrl`（字节）/ `wrapBase64`（已有 base64 串）/ `toBase64`（含浏览器侧分块）/ `parseDataUrl`（给 `{ mime, base64 }`）/ `base64PayloadOf`；**畸形输入给 `null`，不静默解垃圾**；**P52 硬闸**                                                                                                                                                  | ✅ **见 §16.2.4.56**                        |
| 键盘键判据               | ~~**3 处**各写一遍「按键就做一件事」，而它们对三件事各判各的：**键名叫什么**（`" "` 还是 `"Space"`、要不要大小写归一 —— 无修饰单键的 `event.key` 是**带 Shift 的大写字符**，`Shift+Space` 给 `" "`）、**要不要 `preventDefault`**（混在同一个 `if` 里，看不出谁决定的）、**`event.repeat` 收不收**（按住空格会连发，对「切换一次」等于按了十几次）~~                                                                                                                                                                                                                                                                                                                                                                  | `~/components/ui/simple-key-handler` 的 `simpleKeyHandler`（`preventDefault` 与 `ignoreRepeat` 都是显式选项）+ `~/lib/keyboard` 的 `normalizeKeyName` / `isKeyIn`（**两个落点共用一份归一规则**，不再各记一份键名表）；**P53 硬闸**                                                                                                                                                                                        | ✅ **见 §16.2.4.57**                        |
| SGR 转义序列             | ~~同一条形态 `\x1b\[[0-9;:]*m` 在 **4 处**各写一遍，而**判据不同**：`log-ansi` 的 `SGR_RE`（转义符必须在）、`logs/log-record` 的 `stripSgr`（连**残缺颜色码**一起剥 —— 少剥这层会在面板上显示成 `[[OK]【[90m[OK[0m] …`）、`logs/log-row-style` 的 `hasAnsi`（只判不改）、`session-banner.server` 与 `log-sessions` **写侧与读侧**各持一份同样的颜色码字面量（写侧改色，读侧就认不出自己写的横幅；那一对已随 ISSUE #1326「一次启动一份文件」撤掉）；且「要不要连残缺码一起剥」这条差异**没有任何一处写下来**~~                                                                                                                                                                                                         | `~/lib/log/log-ansi` 的 `hasSgr`（只判）/ `stripSgr(text, { includePartial })`（判据成为**显式参数**）/ `stripAnsi`（色板 `BANNER_ANSI` 已随会话横幅撤掉）；**P54 硬闸**                                                                                                                                                                                                                                                   | ✅ **见 §16.2.4.58**                        |
| 驼峰 ⇄ kebab 换算        | ~~全库只有 **1 处**（`lib/shell/overlay-z` 的 `zClass`），但判据写在**表达式里**：`replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)` —— 而它派生的 5 个工具类名（`z-canvas-ui` / `z-canvas-max` …）必须与 `globals.css` 的 `@theme` 逐字一致，**写错时静默**（Tailwind 找不到类名不报错，只是那一层没有 `z-index`）~~                                                                                                                                                                                                                                                                                                                                                                                                  | `~/lib/case-token` 的 `toKebabCase`（逐字符，不猜词边界、不抹前导下划线）/ `toCamelCase`（与它成对收在同一处）；**P55 硬闸**                                                                                                                                                                                                                                                                                               | ✅ **见 §16.2.4.59**                        |
| 路径变成展示一行         | ~~**18 个文件**各写各的，对三件事各判各的：**相对谁**（`path.relative(LOG_ROOT,…)` / `(PROJECT_ROOT,…)` / `(REPO_ROOT,…)` / 原样绝对路径）、**分隔符**（`.replace(/\\/g,"/")` ×8 / `.split(path.sep).join("/")` ×2 / 不归一）、**超长怎么办**（视图清一色 `truncate` **只留头部** —— 而路径的语义在尾部，用户看到的恰好是被切掉的那一段）~~                                                                                                                                                                                                                                                                                                                                                                           | `~/lib/path-display` 的 `toDisplayPath`（相对化 + 归一）/ `stripPathPrefix`（剥命名前缀）/ `lastSegments`（取末 N 段，按「段」不按字符）/ `ellipsisMiddle`（中段省略，与 `clampText` 的分工是「保两头 vs 保一头」）/ `normalizeSlashes`；**P56 硬闸**                                                                                                                                                                      | ✅ **见 §16.2.4.60**                        |
| props 剔透传             | ~~**4 个基元**各写一份表，而**类型侧 `Omit<…, "a" \| "b">` 与运行时解构是两份**，必须逐字一致却无任何机器判据 —— 表里有、解构里漏，该字段**静默透传给 DOM**（React 19 只给一条 console 警告）；`value` / `onChange` 漏掉的表现是「界面有值但状态没变」~~                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `~/lib/dom-props` 的 `OmitOwnProps`（类型）/ `splitDomProps`（运行时，同一份表）/ `commonOwnProps`（两表取**交集**，并集会把只属于一侧的字段也剔掉）；**P57 硬闸**                                                                                                                                                                                                                                                         | ✅ **见 §16.2.4.61**                        |
| 异步结果加超时           | ~~**8 处** `Promise.race` / `setTimeout` 样板，对三件事各判各的：**定时器谁来清**（`.finally` / 两分支各清 / 三分支各清 / 只一个分支清 —— 漏一处就是悬挂的定时器把进程引用留到超时）、**超时之后**（`reject` / `resolve` 哨兵 / 杀子进程再 fail）、**时长与文案**（自算 `${ms/1000}s` 与硬编码并存）~~                                                                                                                                                                                                                                                                                                                                                                                                                | `~/lib/with-timeout` 的 `withTimeout`（超时抛 `TimeoutError`）/ `withTimeoutResult`（超时给兜底值）/ `TimeoutError`；两者共用一条「胜出即清定时器」的收尾，`onTimeout` 是显式钩子（杀子进程 / 退订）且**钩子抛错不顶替超时结论**；**P58 硬闸**                                                                                                                                                                             | ✅ **见 §16.2.4.62**                        |
| 数值夹取                 | ~~**27 处**手写 `Math.min` / `Math.max` 的夹取，四派写法都编译、都运行、类型都对，差别只在**语义决定**上：**参数顺序**（`Math.min(max, Math.max(min, x))` vs `Math.max(min, Math.min(max, x))` —— 类型上不可分辨，传反了不报错）、**取整在内层还是外层**（先取整再夹会在 `[0, 0.4]` 里给出 `0.4` —— 一个「不是整数的整数值」）、**非有限数怎么办**（`Math.max(0, NaN)` 是 `NaN`，会一路静默传播到 `style` / 落库）、**只有下限 / 上限**时另写一个具名函数。实测还有一处真缺陷：`comfy-readiness-client` 的「像夹取实则漏了下限」，`pollMs` 传 0 会变成不等待的死循环~~                                                                                                                                                | `~/lib/clamp` 的 `clamp(value, min, max)`（**被夹的值放第一位**；`NaN` → `min`、`±Infinity` 按大小夹；`min > max` 不换序）/ `clampInt`（夹取 + 取整，`mode` 是显式域决定）；`~/lib/progress` 的 `clampPct` 改用它实现；**P59 硬闸**                                                                                                                                                                                        | ✅ **见 §16.2.4.63**                        |
| 大写归一                 | ~~**30 处**各写一遍 `(x ?? "").trim().toUpperCase()` 这一族，而它们**不是同一件事**：**要不要吃空白**（这一条直接决定匹配成败 —— ComfyUI 类型字段带尾随空白、模式码来自用户输入）、**缺省给什么**（空串还是放开记号 `*`）。收口前的实况是**同一个文件里两种写法并存**（`model-mode-contract` 的 `builtInModeContract` trim、同文件的 `modeContractEntries` 不 trim）—— 同一个模式码，经过前者匹配得上、经过后者匹配不上~~                                                                                                                                                                                                                                                                                             | `~/lib/upper-token` 的 `upperToken(value: unknown)`（**只有一个口径：吃空白**，刻意不提供开关；参数收 `unknown`，替调用处承担 `typeof === "string"` 守卫）/ `upperTokenOr(value, fallback)`（缺省给具名兜底）；**P60 硬闸**                                                                                                                                                                                                | ✅ **见 §16.2.4.64**                        |
| 跨组件应用事件           | ~~**5 条**自定义事件散在 **6 个文件**里，事件名与载荷类型**分开两处**，且失效模式**全是静默的**：`canvas-store-changed` 的名字定义在 `lib/project-canvas` 却**不导出**（视图侧 3 处硬编码字符串）；`canvas:produce` 的载荷形状只在订阅侧有个 `as {...}` 断言；实测有**两条死监听** —— `open-task`（派发方早已搬走，注释还写着它派发）与 `local-workflows-path-changed`（全库只有监听侧）。**没有任何构建、测试会报它们**~~                                                                                                                                                                                                                                                                                            | `~/lib/app-events` 的 `AppEvents` 表（事件名与载荷**同处定义**）+ `emitAppEvent`（纯信号派发普通 `Event`）/ `subscribeAppEvent`（返回退订函数，载荷类型从表里取、读侧不必断言）；无 `window` 时派发返回、订阅给空操作，**刻意不排队重放**；**P61 硬闸**                                                                                                                                                                    | ✅ **见 §16.2.4.65**                        |
| 重入闸门                 | ~~**五族做法**：没有闸门（靠读 state 判 —— `setState` 是异步的，同一次事件循环里两次点击都读到旧值）、自建 ref 闸门 4 处（`use-copy-feedback` / `use-external-action` / `use-encapsulation-test-run` / `use-character-portrait`，同一段样板各写一份、复位位置还不一样）、store 里的布尔、读「忙标记不是 idle」。代价随动作变贵而放大 —— 「测试连接」双击 = **两次真实模型调用**，批处理双击 = 两轮串行批处理互相覆盖产物                                                                                                                                                                                                                                                                                              | `~/lib/reentrancy-lock` 的 `useReentrancyLock`（同步 `tryEnter` / `exit`）/ `createReentrancyLock`（跨组件实例、非 hook 场景）；**P66 硬闸**                                                                                                                                                                                                                                                                               | ✅ **见 §16.2.4.69**                        |
| 刷新票据                 | ~~四种表达：自增整数的 `useState` + `useCallback`（2 处）、**声明了票据却从不自增**（`workspace/page.tsx` 的 `recentsKey`，注释还写着「自增以重新读取」）、直接调取数函数、靠应用事件。差异全是静默的 —— 前者与「直接调」混用时同一个面板的刷新语义取决于它用哪支；后者点了没反应而构建与测试都不报~~                                                                                                                                                                                                                                                                                                                                                                                                                 | `~/lib/refresh-ticket` 的 `useRefreshTicket`（初值 0、每次 +1；不暴露 setter 与数值；不防抖不合并）；**不成判据**（见 §16.2.4.70 —— 机器分不出刷新票据与组件内的普通计数）                                                                                                                                                                                                                                                 | ✅ **见 §16.2.4.70**                        |
| 异步动作的忙碌位         | ~~**45 处**「先置忙碌位、跑完再复位」，其中 **20 处**把复位写在 `await` **之后**的成功路径上 —— 动作抛错（`await` 之后那一行 `setXxx` / `load()` / NDJSON 回调里抛）就**永远停在 true**：界面从此显示「正在保存…」/「批量生成中…」，按钮再也点不动，只有刷新页面才恢复~~                                                                                                                                                                                                                                                                                                                                                                                                                                              | `~/components/ui/use-busy-action` 的 `useBusyAction`（复位绑在 `finally` 上、不吞错、卸载守卫、`set` 给跨多段 `await` 的落点）；store 级忙碌位见 `~/components/update-check/update-check-store` 的 `runChecking`；**P65 硬闸**                                                                                                                                                                                             | ✅ **见 §16.2.4.71**                        |
| 一排里选一个的 chip      | ~~**全库 20 处**「一排里选一个」的选中态是**逐字相同**的三元（`border-primary text-primary bg-primary/10`），另外还有手搓的「ghost + 下划线」「ghost + 近值底」几族。它们坏在同一个**看不见的接缝**：`Button variant="outline"` 自带 `hover:bg-muted hover:text-foreground`，而选中分支**没有钉住悬停值** —— 划过**已选中**的那一枚时 `hover:` 胜出，一枚紫色选中的 chip 悬停后变成白字灰底，看上去像「未选中」。逐个调用点**看不出来**（三元读起来是完整的，缺的那一半在 `buttonVariants.outline` 里）。下划线那一族另有布局缺陷：选中给 `border-b-2`、未选中**不给**，两枚不同高、切页签时基线上下跳~~                                                                                                              | `~/components/ui/select-chip` 的 `SelectChip`（本件**自有**、非 shadcn 生成）：选中态有**底色 / 字色 / 描边 / 字重四层**，任意一层失效仍读得出来；且**自带与常态同值的 `hover:`**（把「已选中」这一持久事实在悬停期间钉住）；语义是 `radiogroup` + `radio`（单选，不是 `aria-pressed`）；`shape` 轴给 pill / segment / compact / dashed 四档。下划线页签那一族走 `ui/tabs` 的 `line` 档。**不成机器判据**（见 §16.2.4.75） | ✅ **见 §16.2.4.75**                        |

`pnpm ui:primitives:report` 输出的就是本表的机器版数据，排批次时照它来。

**P2 的做法（可直接照抄到后续批次）**：迁移一个浮层 = 换掉两件事 ——
① `createPortal(...)` → `ui/` 原语的容器；② 随之删掉该文件**自己那份**
「手写 Esc、手写遮罩点击关闭、手写定位 + 滚动重定位、手写 z-index 魔数」。
只换 ① 不删 ② 会留下两套关闭语义同时生效（例如 Esc 触发两次 dismiss）。

| 搜索防抖 | ~~**四套写法并存**：值侧地基 `useDebouncedValue`、手写 `setTimeout`、`beginStaleRun` 作废守卫、以及 style / material 两处「timer + alive/guard」的加载型组合~~ | 拆成两条并列出口：纯值降频走 `useDebouncedValue`；带竞态的加载型走 `~/components/ui/use-debounced-loader` 的 `useDebouncedLoader`（timer + `beginStaleRun` 一次给全，不套值侧地基——作废时机是语义核心）；**记录型边界，不成判据**（见 §16.2.4.78） | ✅ **见 §16.2.4.78** |

| 形态                 | 原来自搓的位置                                                                                                         | 现在                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 确认对话框           | `studio/ui/ModalDialog.tsx`（自搓 portal + Esc + 焦点）                                                                | `ui/dialog` 的 `Dialog` / `DialogContent`，自动聚焦确认按钮的行为保留                      |
| 节点 JSON 浮层       | `WorkflowNodeJsonPopover.tsx`（自搓遮罩 + `computePos` 定位 + Esc）                                                    | `ui/popover` + **锚点定位**；`workflow-utils.ts` 的 `computePos` 一并删除（见 §16.2.3.16） |
| 源码查看弹窗         | `debug/DebugChainFooter.tsx`（自搓遮罩按钮 + Esc）                                                                     | `ui/dialog`；载入态改 `ui/page-loading`                                                    |
| 模型标签编辑器       | `workflow-library/sections/MetaEditor.tsx`（自搓遮罩 + 点击外点关闭）                                                  | `ui/dialog`                                                                                |
| 属性多选下拉         | `workshop/AttributeMultiSelect.tsx`（自搓定位 + Esc/外点 + 重定位）                                                    | `ui/popover`（翻上/翻下、收边、重定位交给 base-ui Positioner）                             |
| 4 个工作流 chip 下拉 | `project-canvas/Workflow{Pick,ModelFilter,SourceFilter,ModePick}Chip.tsx` + `workflow-node-popover.ts` 基元            | `ui/popover`；`workflow-node-popover.ts`（定位/关闭基元）整个删除                          |
| 两个设置抽屉         | `studio/ProjectCanvasSettings.tsx`、`studio/canvas/CanvasSettingsPanel.tsx`（各自 `FullScreenLayer` + 遮罩按钮 + Esc） | `ui/sheet`（`side="right"`）                                                               |

#### 16.2.4.2 P1 按钮的分批转换：做法与评出的口径

按钮这一条不是「一次性替换」，而是**一次一个目录**地把手写 `<button>` 换掉，
因为绝大多数调用点带着自己的布局类（全宽列表行、图标圆钮、Tab 项），
变体只能接管外观语义，尺寸与排布仍由调用处的 `className` 承担。

**批次流水不在这里记账**：逐批「哪个目录清零了几处」的权威源是 git 历史与门禁当下的基线文件
（`scripts/gates/.ui-primitives-baseline.json` —— `total: 0`、`rules: {}`，即 P1/P2/P3 的存量已清零、
三条都升成了硬闸；复算入口是 `node scripts/gates/check-ui-primitives.cjs` 自己的结论行）。抄一份处数进文档
就是第二个会脱钩的事实来源。留在这里的只有转换本身评出来的口径。两批当时的手法一句话收着：图标钮走
`size="icon-xs"`、Tab 项走 `variant="ghost"`、文字动作走 `variant="outline"` / `"ghost"`，
实心主题色一律不手搓。

**`studio/project-canvas/` 这批评测出的三条口径**：

1. **Popover 里的选项行**（`role="option"`）也换成 `<Button variant="ghost">`：
   base-ui 的 `Button` 会把 `role` / `aria-selected` / `title` / `key` 原样透传
   到 `<button>`，行为不变；`rounded-none` 抵消基元默认圆角，保住行样式的
   边到边观感。
2. **`type="button"` 可以随转换删掉**：base-ui 的 `useButton` 自带
   `type: 'button'`（见 `@base-ui/react/internals/use-button`），不会退化成
   表单提交钮。
3. **`h-auto` 是覆盖基元高度的标准手法**：基元的 `size` 变体写死了 `h-6/7/8/9`，
   调用处要沿用自己那套 `px/py` 就必须 `h-auto`，否则高度被基元压掉。

**`studio/workflow-editor/` 这批评测出的两条口径**：

4. **覆盖基元默认值是「成套 + 讲顺序」两件事**：顶栏按钮原本全走
   `workflow-editor-topbar-config.ts` 的 `topBarButtonClass(tone, density)`，
   它的尺寸与底盘是为「窄窗退化顺序」专门设计的（ISSUE #404）。换成 `<Button>`
   后，`cn()` 把 `buttonVariants(...)` 排在调用处 `className` **之前** ——
   基元的 `h-8 px-2.5 rounded-lg` 与 `ghost` 的 `hover:bg-muted` 本就会被
   后面的类覆盖，但**依赖「碰巧排对了」不是判据**：基元里没写的那几档
   （起始 `bg-*`）会漏过去。所以 `topBarButtonClass` 的每个 tone 都**显式
   带齐** `h-auto px-0 rounded-none bg-transparent`（`h-auto` 是第 3 条的同一
   手段，这次连「无起始底色」一起归位）。

   ⚠️ **顺序是载荷**：`cn()` 走 tailwind-merge，同一属性**后面的类赢**。
   覆盖串里的 `rounded-none` / `px-0` 只是「先声明要归位」，真正生效的必须是
   tone 的 `rounded-md|lg` 与密度的 `px-*` —— 把覆盖串排到 tone 之后，
   tailwind-merge 会把 tone 的圆角吃掉、按钮全部变直角，而**源码里两串都在**，
   只有合并结果能证明对错。所以拼装顺序固定为
   `base → 覆盖串 → 密度 → tone → extra`，并由契约测试逐个 tone 断言
   「tone 的圆角索引 > 覆盖串索引」+「密度的 `px-*` 索引 > `px-0` 索引」。

5. **颜色字面量随转换一并收口**：本批把顶栏/画布残留的 `violet-*` /
   `amber-*` / `sky-*` / `rose-*` / `red-*` / `emerald-*` 全部换成
   `primary-*` / `warning-*` / `info-*` / `destructive` / `success-*`
   （§3.6.2）。这些字面量本来就不该在视图里 —— 之前只是因为顶栏是
   「另一套 UI kit」而没被追到。

**判据自身的修正**：本批同时给 `check-ui-primitives.cjs` 的 P1/P2/P3 加了
**注释剥离**。判据原来直接数原始文本里的 `<button`，于是「原来是 `<button>`
手搓，现改走 `<Button>`」这类**说明性注释**会被当成实现计上 —— 该文件的计数
停在原地，棘轮永远降不下去（同款教训见 `check-theme-colors.cjs` 的注释剥离：
注释里的 `#346` 被误判成 3 位色值）。剥离后 P1 立刻多降 2 处
（`studio/RequiredSummary.tsx` 与本模块），说明此前一直在为注释记账。
**字符串/模板字面量不剥离** —— `"<button"` 同样是「自己实现一份」的信号。

**`app/(main)/settings/` + `components/settings/` 这批评测出的三条口径**：

6. **「本页主按钮」这种局部原语要换成基元的包装，不是平行实现**。设置页
   `SettingsPrimitives` 的 `Btn` 此前是第二个 `<button>`（自拼尺寸类 +
   自拼配色 `bg-primary hover:bg-primary-hover text-white`）。改法不是「把
   `<button>` 换成 `<Button>` 但保留全部自拼类」—— 那只是换了个标签名。正确
   拆法是**分工**：配色交给 `variant`（`primary-solid` / `success-solid`），
   本模块只留该页特有的**排布契约**（`statusButtonClass`：不许换行 / 不许被
   flex 压扁 / 行框归位，ISSUE #423）。这与顶栏的 `topBarButtonClass` 是同一
   手法，区别只是契约的内容（顶栏管「窄窗退化顺序」，设置页管「状态行不许
   被压扁」）。原语随之改名 `StatusButton`，名字说明它属于状态行。
7. **内联加载态用 `Spinner`，不要用 `PageLoading`**。`PageLoading` 是块级
   加载态（居中 + 文案 + `size-9` 转圈），放进按钮里会让按钮被撑高。此前各
   调用点因此退回 `<Loader2 className="animate-spin" />` —— 那正是 P3 判据
   计数的「自写 spinner」。现在 `ui/page-loading` 同时导出裸转圈 `Spinner`
   （`size-4`、继承 `currentColor`），`PageLoading` 内部也复用它，全库只剩
   一处 `animate-spin`。判据：**块级用 `PageLoading`，行内 / 按钮内用
   `Spinner`**，不要写 `PageLoading label=""`。
8. **同一组「状态圆点」跨三个文件重复时，收成 `ui/` 基元而不是本页常量**。
   设置页三条状态行的圆点此前各写一份四分支三元套娃（配色还是各写各的
   `bg-emerald-400` / `bg-amber-400` / `bg-sky-400` / `bg-rose-400`），这才是
   典型的「同一个组件到处实现一份」。收进 `ui/status-dot.tsx` 的 `StatusDot`
   后，状态语义（`up` / `busy` / `probing` / `down`）与颜色只定义一次；**判定
   逻辑（哪个字段组合算 busy）留在各视图的纯派生函数里**（`comfyDotState` /
   `dbStudioDotState`），因为那是业务判据、不是样式。日志「跟随中」的脉冲
   小点也复用它（`pulse`），顺带消掉三份重复的 `animate-pulse`。

**收尾批次（第 5 批，P1/P3 双双清零）的口径**：

9. **`variant` 只在「语义能对上」时接管配色，其余交给 `className`**。
   不是每个手写按钮都有对应的语义变体 —— `TitleBar` 的窗口按钮是
   「无底色、hover 变色」、`IOEditContext` 的节点 id 徽标是「mono 小字 +
   点线框」、`WorkflowNodeJsonPopover` 的三个控件是行内 `style` 驱动的。
   这些一律用 `variant="ghost"` / `"outline"` + 原 `className`，**不要为了
   「用上变体」而改变外观**：转换的验收标准是**渲染结果不变**（快照测试
   就是为此存在的），不是「配色都走变体」。
10. **`role="switch"` / `role="tab"` 的按钮照换**：base-ui 的 `Button` 会把
    `role` / `aria-checked` / `aria-selected` / `tabIndex` / `onMouseDown`
    原样透传（第 1、2 条同款），`h-[ 18px ] w-[32px] p-0` 之类的尺寸类照旧由
    调用处给。不要因为「它其实是开关」就留在手写形态 —— P1 判据不区分语义。
11. **枚举状态圆点一律走 `StatusDot`**：本批把 `BrowserStatusBar` 的
    dev server 灯、`LibraryHostCard` 的节点相位点、`WorkflowRunLogButton`
    的「跟随中」点、`CustomNodesSettings` 的两处「解析中」点、`AgentOverlay`
    的三个「正在输入」点全部换成 `StatusDot`（`probing` / `busy` + `pulse`）。
    调用处特有的装饰（状态栏灯的发光描边）经 `className` 传下去，**不要
    另起一个圆点实现**。`AgentOverlay` 的错峰脉冲用 `[animation-delay:0.15s]`
    这类任意值类表达，不再写行内 `style={{ animationDelay }}`。
12. **`animate-pulse` 的「骨架占位」走 `Skeleton`**：`HistoryPanel` 的五条
    骨架、`MaterialLibraryPanel` 的两条、`ModelLibrary`（两处）、
    `WorkshopStageBody` 的懒加载占位全部换成 `ui/skeleton` 的 `<Skeleton>`。
    `Skeleton` 的 `bg-muted` 会被调用处的 `bg-subtle` 覆盖（tailwind-merge
    后面的类赢），所以迁过来时保留原底色类即可。
13. **`ui/progress` 的 `value={null}` 就是「不确定进度」**：定妆照的
    「通道不提供进度」此前自写一条 `animate-pulse` 的满宽条，现在传 `null`
    给 `Progress` —— base-ui 会渲染成不确定进度条（脉动）。**不要传 0 冒充
    确定性进度**（那会把「不知道」画成「刚开始」）。

**收尾批次的另一件事：`dynamic()` 的 `loading` 也归 P3**。
`WorkflowLibrary` 那段「居中 spinner + 文案」的自写加载态换成 `PageLoading`
（块级用 `PageLoading`，第 7 条同一口径）。

**目录豁免的归还进度**：`studio/ui/` 与 `studio/shared/` 当时仍在
`EXEMPT_DIRS` 里（§16.2.3 的「临时豁免」），所以那一批的「清零」只指**已纳入
扫描范围的视图层**。两处豁免的归还即下一节（§16.2.4.3）。

#### 16.2.4.1 按钮的语义变体（P1 的前置条件）

把 400 处手写 `<button>` 换成 `<Button>`，**前提是 `Button` 先有对应的语义
变体** —— 否则替换只能靠 `className` 把原样式一字不差搬过去，那既没减少
重复，也把「按钮该长什么样」的决定权继续留在调用处。实测视图里的手写按钮
用的是 `violet / red / rose / emerald / amber / cyan` 六个色系，`Button` 原本
只有 `default / outline / secondary / ghost / destructive / link`，缺口就在这里。

现在 `ui/button.tsx` 的 `variant` 多出 8 支，**按语义角色命名、不按色名**
（§3.6.2：换品牌色时调用处不用改）：

| 变体            | 形态     | 对应视图里的手写写法                                       |
| --------------- | -------- | ---------------------------------------------------------- |
| `primary`       | 品牌软底 | `bg-violet-500/15 text-violet-700 dark:text-violet-300`    |
| `danger`        | 危险软底 | `bg-red-500/10 text-red-700 dark:text-red-300`             |
| `success`       | 成功软底 | `bg-emerald-500/10 text-emerald-700 dark:text-emerald-400` |
| `warning`       | 警告软底 | `bg-amber-500/10 text-amber-700 dark:text-amber-300`       |
| `info`          | 信息软底 | `bg-cyan-500/10 text-cyan-700 dark:text-cyan-300`          |
| `primary-solid` | 品牌实心 | `bg-violet-500/90 text-white hover:bg-violet-500`          |
| `danger-solid`  | 危险实心 | `bg-red-500 text-white`                                    |
| `success-solid` | 成功实心 | `bg-emerald-500 text-white`                                |
| `warning-solid` | 警告实心 | `bg-amber-500 text-white`（设置页批次补出）                |

三条口径：

1. **软底是主力形态**（手写按钮的绝大多数是这个），实心只出**实测用到**的那些色
   —— 首批三色（品牌 / 危险 / 成功），设置页批次按实测补出 `warning-solid`
   （「继续等待视频生成」是实心琥珀，它同时是「进行中」与「需要用户动手」
   两种语义的交叠，软底不足以表达）。**补变体的依据是实测，不是「凑齐色系」**；
2. **每个软底变体的文字档走 `*-strong` token**，不是同色相原色：同一个琥珀
   `#d97706` 当底色可以、当浅底上的文字色对比度不足 —— 这正是「写死字面量」
   表达不了的那层区分（§3.6.2 末尾同款论证）；
3. **既有六个变体一个不动**（`destructive` 仍是软底危险，与 `danger` 并存是
   历史包袱：`destructive` 属 shadcn 名词空间、`danger` 属本项目的语义角色命名。
   新代码用 `danger`，`destructive` 留待随 shadcn 基元一起收口）。

**顺带修掉一颗哑弹**：`--color-success-strong` 一直存在，但
`status-badge.tsx` 引用的 `text-warning-strong` **从未定义过** —— `QUEUED` /
`PENDING` / `DRAFT` 三个状态因此渲染成无色（Tailwind 生成不出这个类，
静默不报错）。本次补齐 `--color-warning-strong` / `--color-danger-strong` /
`--color-info-strong` 两态取值。

**机器判据**：`src/components/ui/button.test.tsx` —— 逐个钉住「这 8 支变体存在」
「产出的类名不含任何 Tailwind 原生调色板字面量」「软底变体的文字走 `-strong`」，
以及「既有 6 个变体仍在」。变体被删或改回写死色，这里先失败。

#### 16.2.4.3 UI kit 目录归并（P1 从「已扫描范围清零」到「全库清零」）

台账最后一行的落地。四套「放通用件的地方」收成两处，各自的判据不同：

| 原位置                                                                | 14 个文件的去向                       | 为什么是这里                                                                                                                                                                                           |
| --------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `components/studio/ui/`（11 个）                                      | `components/ui/`，文件名转 kebab-case | 它们是**跨域**的通用件（`SelectMenu` / `ConfirmDialog` / `JsonViewer` / `MediaThumbnail` / `EditableLabel`…），不只 studio 用 —— `app/(main)/settings`、`components/workshop` 都在引                   |
| `components/studio/shared/` 的通用件（3 个）                          | `components/ui/`                      | 同上（`SegmentPopover` / `ValidationErrorList` / `SeedModeButton`）                                                                                                                                    |
| `components/studio/shared/` 的表单件（19 个）+ `DynamicWorkflowForm/` | `components/studio/workflow-form/`    | 它们是**工作流参数表单专属**的复合件（`DimensionControl` / `GroupedControls` / `WorkflowFormControls` / `PortHandle`…）：域内共享，不是跨域基元 —— 搬进 `ui/` 只会让「ui/ 是 shadcn 基元」这条口径失真 |
| `components/studio/shared/workflow-io.ts` / `use-mini-map-jump.ts`    | `components/studio/` 域根             | 前者是工作流 IO 的纯逻辑（52 处引用），后者是画布视图工具 —— 都不属于「参数表单」                                                                                                                      |

**为什么不是「全部塞进 `ui/`」**：`ui/` 在本仓库有一条明确口径 ——
**shadcn 官方 kebab-case 基元目录**（§12.5 的命名例外正是为它开的）。
把 `DimensionControl` 这种「域内表单复合件」也放进去，等于把「工具生成的基元」
与「业务组合件」混在一层，下一个人 `shadcn add` 时就分不清哪些能重生成。
所以分工是：**跨功能复用 → `ui/`；域内复用 → 本域目录**（§16.2.4 台账原话
「后三处归入 `ui/`，一次搬一个域」按这个口径落成）。

**顺带收掉的同源问题**（这批的真正收获）：

1. **`floating-position.ts` 整个删除**。它承载的「视口翻转 / 收边 / 高度封顶」
   在 §16.2.4 的浮层迁移完成后**只剩自己的单测在用** —— 同一件事（摆位）
   已经由 base-ui 的 Positioner 承担，再留一份自有实现就是第三份口径。
2. **`SeedModeButton` 的视口翻转单测重写**。旧用例断言 `style.top === 324`
   这类**派生像素值**：那是自搓定位的实现细节，换了 Positioner 就整片失效。
   新用例只锁本组件**自己欠的语义**（四个选项、选中态、点击即回调并收起）——
   「把基元的实现细节当成自己的契约」正是这次踩到的坑，写进用例注释。
3. **`ui/` 基元与新家对齐命名**：`ModalDialog`→`ConfirmDialog`、
   `DarkSelect`→`SelectMenu`（后者与 `ui/select` 区分：它是「自定义样式的
   列表菜单」，不是原生 select 的包装）。

**机器判据**：`tests/ui-kit-single-home.test.ts` —— 三个断言：
① 已退役的 `studio/ui` / `studio/shared` 目录**不得复活**；② `ui/` 下全是
kebab-case；③ 除 `ui/` 外没有别的目录在放「与 `ui/` 同名的基元」。
为什么需要它：`EXEMPT_DIRS` 撤掉只保证「再放进去的东西会被数」，
挡不住下一个人 `mkdir studio/ui` 起一套新的 —— **目录本身的存在才是信号**。

#### 16.2.4.4 剩下的三条账（基元齐全但没人用 / 两套 token / 余量主题色）

§16.2.4.3 之后，台账里还写着两条「⏳」，加上扫描器里仍有的存量，共三件事。
本节把它们的**当前状态**与**判据**写下来，免得下一轮再重新发现一遍。

**① 基元齐全但没人用**（台账里最后一条硬账）。

`ui/` 的基元数一直在 29~33 之间，但 ISSUE #672 首轮体检实测：**只有 3 个
被业务真正引用**。P1/P2/P3 三条棘轮对这件事**天然无感** —— 它们数的是
「另一种写法出现了几次」，而「零引用的基元」是**没有出现**的那一侧：
`<input>` / `<textarea>` / `<input type="range">` / `<hr>` / 自绘开关
全都不在 P1/P2/P3 的判据里。

本批把「有明确对应场景」的一批接上业务，并把「接上了」变成不可回退的事实：

| 基元                      | 接上的落点                                        | 之前是                                         |
| ------------------------- | ------------------------------------------------- | ---------------------------------------------- |
| `ui/card`                 | `model/ModelCard` 的卡片外壳                      | 手写 `rounded-xl border overflow-hidden`       |
| `ui/badge`                | `ModelCard` 的封面类型徽标                        | 手写 `<span>` + 圆角类                         |
| `ui/input`                | 设置页「用量测试」弹窗的文本输入                  | 手写 `<input className="…rounded-lg border…">` |
| `ui/textarea`             | 设置页提示词 / 工作流导入 JSON / 影片剧本与提示词 | 手写 `<textarea>`（5 处）                      |
| `ui/switch`               | 画布设置与项目设置抽屉的开关                      | **两份**自绘「圆角底 + 绝对定位圆点」          |
| `ui/separator`            | 影片工作台的分隔线                                | `<hr>`（自带 UA 样式）                         |
| `ui/range-slider`（新增） | 训练超参 4 处 + 画布设置滑块                      | `accent-violet-500` 与一处自绘渐变             |

两条口径（写进本节的用意正是它们**反直觉**）：

1. **`ui/switch` / `ui/separator` / `ui/input` 这类「原生元素能直接写」的基元
   也要接**：它们的价值不在「能不能写出来」，而在**样式改动只有一处**。
   两个自绘开关是典型反例 —— 两处同形实现各自维护，改一次要点两遍名。
   （同 §16.2.3 的「同一件事有几份实现」。）
2. **`ui/range-slider` 用原生 `<input type="range">` 而非 `ui/slider`**：
   后者是无原生 input 的复合控件（键盘语义、拖动、a11y 全由 base-ui 自搭），
   替换现有 range 等于**换掉一套交互与 DOM 结构**。本基元的定位是
   「把原生 range 的外观收口到语义 token」——**只接管取材，不接管行为**。
   这与 §16.2.4.2 第 9 条同源：转换的验收标准是**渲染结果不变**。
   两处刻意的手法：已填充段用 `background` 渐变画（`accent-*` 只能染
   WebKit 的轨道与滑块，表达不了「条上直接看出取值」），颜色经
   `color-mix(in srgb, var(--color-*), transparent)` **现取 token**。

**不做的那一批，以及为什么**：见下方 §16.2.4.6 —— 这一批的结论**已经复查过，
不再是「都没有场景」**（原结论把七条整批记成无场景，实测五条是误判）。

**机器判据**：`tests/ui-primitives-coverage.test.ts` —— 逐条断言上表里每个
基元**至少有一个业务消费点**（消费点统计排除 `ui/` 自身与测试）。清单是
**显式**的：要摘掉一个必须改本文件，也就是必须在 Review 里讲清理由。

**② 两套 token 口径**（`shadcn` 别名 vs 项目 `ink-*` / `surface-*`）。

现状：两边**并存**，语义有重叠也有分工 ——
`bg-card` ↔ `bg-surface`、`bg-muted` ↔ `bg-subtle`、
`text-muted-foreground` ↔ `text-ink-muted`、`bg-popover` ↔ `bg-panel`。
实测用量：项目系 `border-border-strong` 191 / `text-ink-muted` 236 /
`bg-surface` 178；shadcn 系 `border-border` 519 / `text-muted-foreground` 320。

**✅ 已合并（本批）**：别名不再自己写字面量，改为**只做 `var()` 转发**到项目
token —— 「合并」这一步**不需要动 `ui/` 里的任何一行**，所以原先记下的那个
顾虑（把基元里的别名改成项目 token、下一次 `shadcn add` 会改回去）**在正确
的合并方式下并不存在**：基元继续写 `bg-card`，变的只是 `bg-card` 背后指向
谁。口径与判据见 **03 §3.6.4**（T1 单向 / T2 不重名 / T3 无环），
`tests/theme-token-single-source.test.ts` 守着。

合并过程中揪出并修掉的**静默 bug**（这是本批最有价值的产出，不是「消除重复」
本身）：`@theme inline` 把 `--color-primary` / `--color-accent` / `--color-muted` /
`--color-border` 四行重定向回别名，而 `@theme` 里同名 token 早有值 —— 编译产物
里同名两处、后者获胜，**项目 token 的含义被静默换成了别名**。
`var(--color-muted)` 在浅色下取到 `#f7f8fa`（近白表面）而不是 `#5c5c66`
（文字灰）—— `.u-chip` / `.u-ghost` 与 `WorkflowNodeJsonPopover` 的小字在浅色
下几乎看不见，而 tsc / eslint / 主题色扫描器**全绿**。

**可观测的行为变化只有 4 处，逐条列出**（UI 一致性改动不许藏差异）：

| token                    | 变化                  | 说明                                                                                                                                                                                                                                                                                                         |
| ------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--color-muted`（深）    | `#9a9aad` → `#141419` | 名字归位：它是 shadcn 的**表面**语义（`bg-muted`），浅色档本就如此                                                                                                                                                                                                                                           |
| `--secondary`（深）      | `#16161c` → `#141419` | 归一化到 `--color-subtle`（浅色档不变；原深色档与浅色档语义不一致）                                                                                                                                                                                                                                          |
| `--sidebar-accent`（深） | `#16161c` → `#141419` | 同上。⚠️ **这一族不是「零引用」**：`ui/sidebar.tsx` 里 `hover:bg-sidebar-accent` / `active:bg-sidebar-accent` / `text-sidebar-accent-foreground` 共 6 处在用，且同文件登记着 ISSUE #1291「此前悬停与选中**共用同一档底色**（`--sidebar-accent`）」——这档是被专门拆过的那一档，改它会动侧栏按钮的悬停与选中态 |
| `--sidebar`（浅）        | `#ffffff` → `#f0f1f5` | 归一化到 `--color-panel-deep`。`--sidebar` 基色由 `ui/sidebar.tsx` 的 `bg-sidebar` 一族 utility 消费（复算：`grep -c "bg-sidebar\b" src/components/ui/sidebar.tsx`），**也不是零引用** —— 动这档之前先读那些调用处                                                                                           |

另新增两颗项目 token：`--color-on-brand`（品牌实心底上的文字色）与
`--color-ring-shadow`（浮层 1px ring，原先只存在于别名里）。**编译产物的
utility 类集与合并前逐字节一致**（`bg-muted` / `text-muted` 这类靠桥生成的
类没有掉过一个），用脚本对过全量清单。

**顺带修掉的语义错位**：`var(--color-muted)` 被 6 处当「弱文字」用
（`globals.css` 的 `.u-chip` / `.u-ghost`、`WorkflowNodeJsonPopover` ×4），
它的正主是 `--color-ink-muted` —— 那 6 处已改到正确 token 上。

**③ 余量主题色**：上一批把**表面/文字语义**的写死色值清了 27 处
（142 → 115），本批把剩下的 115 处**逐条定性完毕**（详见 §16.2.4.5）。

### 16.2.4.5 状态色收口与「逐条定性」（ISSUE #672，机器强制）

§16.2.4.4 的三条账里，① 与 ③ 在本批收口。收口的实质不是「又清了几个文件」，
而是**把三处一直没人管的重复收成一处、把 115 处余量逐条定性**。

**① 状态徽标 / 状态圆点：配色从此只有一处。**

| 形态     | 此前                                                                                                                                                                                                                      | 现在                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 状态胶囊 | **七个文件**各写一份「状态 → 配色」表（任务历史 `STATUS_STYLE`、执行日志两份 `statusClass`、项目产出 `STATUS_CHIP`、画布节点 `CanvasNodePrimitives.StatusBadge`、自定义节点设置两份、工坊三处 `StatusBadge`/`ClipBadge`） | `ui/status-badge.tsx` 一份（`dot` 形态供独立徽标、`dot={false}` 供叠在媒体上的角标） |
| 状态圆点 | 四处各写一份（`ui/status-dot` 已有实现，但视图里仍有 `bg-emerald-400` / `bg-cyan-400` / `bg-success-strong` 的手写 span）                                                                                                 | `ui/status-dot` 唯一实现                                                             |

**文案不进基元**：同一个状态在不同界面叫法不同（任务历史「已完成」/ 画布节点
「运行后生成」/ 镜头「片段就绪」），那是**业务文案**；基元只负责「状态 →
配色」。画布小写词（`idle`/`running`/`done`/`error`）到大写状态键的映射收在
`lib/project-canvas/canvas-types.ts` 的 `STATUS_BADGE_KEY`，与 `STATUS_LABEL`
并排 —— 此前两处徽标各写一份映射，改一处漏一片。

**③ 密集列表行的内联小徽标：`ui/list-badge`（ISSUE #716）。**

上表两条按「状态」分类，这一条按**出现的容器**分类 —— 它是第三个形态，
判据不是「长什么样」而是「它出现在哪里」：

| 基元              | 形态                                                    | 用在哪                         |
| ----------------- | ------------------------------------------------------- | ------------------------------ |
| `ui/status-dot`   | 一个圆点                                                | 状态行左侧                     |
| `ui/status-badge` | 圆点 + 文字的胶囊（`text-xs` + 边框）                   | 卡片头、详情头这类**独立徽标** |
| `ui/list-badge`   | 纯文字的紧凑小块（9px 那一档，现走 `text-4xs`；无边框） | 列表行里**紧跟标题**的元信息   |

**为什么不能复用一个**：列表行的高度是按「每行一行文字」定的，`text-xs` 胶囊
比行内文字还高，一行里塞几个就把行撑成两倍高。工作流库列表曾因此每项挤进四枚
手写 9px 字面量的 span（`对外参数未配置` / `本地` / 类型 / 模型标签），加上名称后
总宽超过侧栏、被根容器的 `overflow-hidden` 裁掉。收口之后**尺寸不再由每处各写
一遍**，`tone` 的取色也回到语义 token（此前是 `bg-emerald-500/12 text-emerald-700
dark:text-emerald-300` 这类写死值）。

**同批的两条收口口径**（可照抄到下一批）：

1. **一行里的「闸门」与「元信息」要分开对待**。`无可执行内容` 是**闸门**
   （这条工作流根本跑不了），它必须留着并占位；`对外参数未配置` 是**元信息**
   （还能跑，只是工坊驱动不了），它该收成一枚状态标记 —— 完整口径（缺哪些口）
   挪进 `title`。一行的宽度预算只够一个长标签，留给闸门。
2. **判据是「出现在哪里」，不是「长什么样」**。按外观找会得到「三个都是徽标」，
   进而得出「合并成一个」的错误结论；按容器找才看得出列表行的高度预算是另一档。
   这与 §16.2.4.10 的「扫描要按问法设计，不是按目录」是同一条方法论。

**② 余量主题色 115 处 → 逐条定性（基线归零）。**

口径就是 §3.6.1 末段那句「存量必须逐条定性，登记进 `EXEMPT_TABLES`（带理由）
或就地 token 化」——**放进存量里等于两者都不是**。115 处的去向：

| 去向                                                                             | 处数 | 典型落点                                                                                                                        |
| -------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------- |
| **就地 token 化**（新增 `--color-edge-flow-*` 四档 + `--color-edge-focus-halo`） | 5    | `ProjectCanvas` 的连线渐变四档、`ProjectEdge` 的选中光晕                                                                        |
| **就地 token 化**（写死的透明色 → `color-mix` 现取）                             | 4    | `HomePage` 的类别底色 `bg-[${color}/15]`：Tailwind JIT 扫不到运行时模板，**那条写法从来就没生效过**                             |
| **就地 token 化**（状态色 → 语义类名）                                           | 9    | `CustomNodesSettings` 的两份 `rgba`/`hex` 状态表                                                                                |
| **登记进类型色例外**                                                             | 97   | 画布连线 / 端口 / 节点模式 / 角色 / 类别色常量表（含 `workflow-node-palette` 的三个两态外观表、`RgthreeBodies` 的 3D 光照参数） |
| **登记进固定暗色清单**                                                           | 2    | `ui/water-fill-progress` 的水幕（极小块叠层 + 刻意保留 ~0.9 让底层内容可见，两条判据都成立）                                    |

**「零基线」本身防不住什么**（所以配了测试）：棘轮为 0 之后，把一处**真漏改**
顺手登记进 `EXEMPT_TABLES` 是唯一能让数字变漂亮又不改代码的动作 —— 豁免不计入
基线，登记完就再也不会出现在报告里。`tests/check-theme-colors.test.ts` 因此钉住：
**每条豁免必须带说清「为什么这行色值是内容自己的颜色」的理由**（不能一句
「类型色」了事）。

#### 16.2.4.6 零引用基元的分档复查（`tabs` / `accordion` / `scroll-area` / `avatar` / `alert` / `dropdown-menu` / `form`）

> 这一节替代了原先那句「七条在本应用里**没有对应场景**」。**它是一次误判，
> 而且是「按名字比、没按形态找」造成的** —— 复查时逐条去找「库里谁在实现
> 这件事」，七条里五条都有实打实的落点。教训与 §12.12 的孪生对判据同源：
> 判「重复」不能按文件名比，要按**形态**比。

实测引用数（业务侧引用 `~/components/ui/<name>` 的文件数，排除 `ui/` 自身与测试）：
**七条全为 0**。所以「没人用」是事实 —— 但**「没人用」与「没场景」是两件事**，
下面按落点分三档。

##### 第一档：有明确落点，欠治理（✅ 已接，见 §16.2.4.7）

| 基元            | 库内实际的对应形态                                                                                                                                                                                                                                                                                               | 判断依据                                                                                                                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tabs`          | `workflow-library` 详情面板三页签（自绘 `TabButton`：手动 `h-auto rounded-none` + 靠 `active` 条件渲染一条 `absolute inset-x-3 bottom-0 h-0.5` 渐变指示条）；应用级页签的**顶部页签栏已退役**，现形态是侧栏「临时页签」组（`SidebarTempTabs`：菜单按钮 + `data-active` 高亮，不是 `role="tab"` 语义）            | 形态是**标准页签**：`ui/tabs` 的 `line` 变体本身就带 `after:` 指示条与方向键导航，`tabIndex` / `aria-selected` / 键盘三件套全在基元里                                                                                                                                     |
| `alert`         | 至少 5 处「带语义色边框 + 图标 + 正文」的内联提示块：训练页「未配置训练后端」横幅（`border-warning/30 bg-warning/10`）、画布节点 `ErrorPanel` 的参数提示（`border-warning/25 bg-warning/8`）、`CharacterPortraitStudio` 的 `role="alert"` 错误行（写死 `bg-red-100 text-red-800 dark:text-red-300`）、设置页若干 | 这正是 `ui/alert` 的 `variant=default\|destructive` 的形态；其中 `CharacterPortraitStudio` 那处**已经写了 `role="alert"`**，只差把外壳换成基元                                                                                                                            |
| `dropdown-menu` | 两处自绘菜单：画布右键菜单 `CanvasContextMenu`（`fixed` + `style={{left:x,top:y}}` 手定位 + 自绘遮罩关闭 + 手写分组标题/分隔线）、项目切换器 `ProjectSwitcher`（`absolute top-10 left-0` 手定位 + 同样的遮罩与分组/分隔线）                                                                                      | 形态是**菜单**（一组命令项 + 分组标签 + 分隔线），不是选择框 —— `ui/select`（值选择）与 `ui/select-menu`（列表选择）都覆盖不了「点一项执行一个动作」。`ui/dropdown-menu`（base-ui `Menu`）自带 Portal / Positioner / Esc / 外点关闭 / 方向键 / `GroupLabel` / `Separator` |

这三条的**共同点**：现状是「自绘外壳 + 手写交互语义」，而基元的交互语义是现成的；
接上与 §16.2.4.2 第 9 条一致 —— **正确做法是同时删掉调用处那份手写语义**
（见 §16.2.4 末的「P2 的做法」），只换容器会留下两套 Esc / 两套外点关闭。

> ⚠️ `tabs` 的两处落点里，**应用级页签不建议接**：顶部页签栏已随 #4770 退役
> （ISSUE #4770），现在的应用级切换器是侧栏「临时页签」组（`SidebarTempTabs`）
> —— 它与其它侧栏项同一套菜单按钮形态（高亮走 `data-active`，不是 `role="tab"`
> 语义），接 `ui/tabs` 等于给侧栏再造第二套交互语义。详情面板那一处才是干净的落点。

##### 第二档：选型未发生，不是「欠治理」（✅ 已决策，见 §16.2.4.8）

| 基元          | 实测                                                                                                                                                                                              | 为什么不是「待接」                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ui/form-rhf` | **全库零 `useForm(` 调用**；`react-hook-form` 只被 `ui/form-rhf.tsx` 自己 import；`@hookform/resolvers` 与 `zod` 在 `package.json` 里，但业务侧无人组装 `useForm({ resolver: zodResolver(...) })` | 接它**不是换组件**：`ui/form-rhf` 是 RHF 的 `FormProvider` + `FormField` 包装，用上它意味着这个功能的状态与校验改由 RHF 管 —— 那是**数据层设计决定**。✅ **决定已做出：不接**，字段级规则改住 `src/lib/<domain>/*-schema.ts` 的纯函数、集合级留 controller（见 §16.2.4.8）。**命名订正**：原 `ui/form.tsx` 于 #1099 改名 `ui/form-rhf.tsx` · 与项目自立的 `ui/form-field.tsx` 里同名 `FormField` 薄封装解耦、避免 import 遮蔽 |

顺带澄清一个容易混的命名：`WorkflowFormControls.tsx` / `DynamicWorkflowForm/` 里的
「Form」指**工作流参数表单**（由 `workflowIO` 动态生成），与 `ui/form`（RHF 族）
没有任何关系 —— 按目录名找会误判成「已经在用了」。

##### 第三档：确有近似形态，但接上会改变外观或交互语义（按现状不动）

| 基元          | 近似形态                                                                                                                                                                                                                                                                                  | 为什么不动                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scroll-area` | 滚动容器遍布全库（**计数只给复算入口**：`grep -rl "overflow-y-auto" src --include=*.tsx` 与 `grep -rl "overflow-auto" src --include=*.tsx` 取并集数文件；自绘滚动条外观的那几处数 `grep -rl "custom-scrollbar" src`。2026-10-21 量到 **68** 与 **15**，旧写的「54 / 5」是更早一次的读数） | 判据**已更正**（见下）。**真正挡住迁移的不是「高度由 flex 链推出」** —— `ScrollArea.Root` 的 `Viewport` 是 `size-full`，flex 链推得出来的高度它照样撑满。挡住的是**命令式滚动跟随**：那几处全部持有滚动容器的 `ref` 并直接读写 `scrollTop`（贴底跟随 / 只滚不跳 / 加载更多），而 `ui/scroll-area` 的 `Viewport` 是内部子树、不转发 ref（`ScrollAreaViewport` 本身是 `ForwardRefExoticComponent`，是 `ui/` 这份封装没把它透出来）。要接就得改 `ui/`（工具生成目录，下次 `shadcn add` 会覆盖）—— 代价大于收益 |
| `accordion`   | 6 个文件用原生 `<details>/<summary>`（历史详情原始 JSON、节点错误面板参数、工坊三处生成过程），另有若干 `{isOpen && …}` 条件渲染的展开块（训练页日志）                                                                                                                                    | 原生 `<details>` 的**展开态是浏览器原生 a11y 语义**（`<summary>` 自带可聚焦与 toggle 角色）且支持「查找时自动展开」；`accordion` 的价值在于「一组互斥面板 + 动画 + 键盘导航」，而这 6 处是**单个独立折叠块**，没有互斥分组。训练页的 `{isOpen && …}` 反而更像 accordion 的落点，但它当前是按钮触发的，接上要改触发器形态（外观会变）                                                                                                                                                                        |
| `avatar`      | 首页顶栏一个 `u-avatar`（纯 CSS 底 + 圆形 div），工坊 5 处「首字母圆形徽标」                                                                                                                                                                                                              | 两者都不是**头像**：顶栏那个没有图片（`AvatarImage` 无从渲染、`AvatarFallback` 恰好够用但换成基元只多一层嵌套），工坊那 5 处是**首字母初值**徽标（`bg-primary-soft` + 单字），语义是「角色编号」不是「用户头像」。接上基元 = 为一个 div 加两层包装                                                                                                                                                                                                                                                          |

**判据归属**：§16.2.4.4 ① 的 `REQUIRED_CONSUMERS` 清单仍然是「**已经用上的不许
掉回 0**」；第一档（`tabs` / `alert` / `dropdown-menu`）接上后**同批登记进该清单**。
第二档的结论落在 §16.2.4.8（表单规则归属），第三档**不登记**，理由就写在上面
两张表里 —— 这与该文件头部注释（「判据刻意只钉已有落点、不要求穷尽」）同源。

**这一节的用法**：下一轮做「零引用基元」时，**不要**再按目录名扫一遍「有没有
出现 `tabs` 这个词」，而要按**形态**找（「谁在实现一组切换面板」）。这次误判的
根因就是按名字比。

**复查更正的那一条（`scroll-area`）—— 记下来是因为它是同一种错的第二次**：
原判据说「现有容器高度由 flex 链推出，接上就得同时改布局约束」。这句话**听起来
成立、实测不成立** —— 真正该问的是「**谁在命令式地操作滚动**」，而不是「高度
是怎么来的」。一个容器只要持有 `ref` 并读写 `scrollTop`，换成任何「把滚动元素
藏进子组件」的封装都不行，与高度怎么来无关。判据写错方向时，**结论对了
（不动）而理由站不住**，下一轮复查的人拿这条理由去核对会得出相反的判断 ——
这比结论错更费时间。

#### 16.2.4.7 第一档三条的落地（`tabs` / `alert` / `dropdown-menu`）

第一档三条已接上业务，落点在下面这张表里。三条的**共同做法**：
**接上基元的同时删掉调用处那份手写交互语义** —— 只换容器会留下两套 Esc /
两套外点关闭同时生效（§16.2.4「P2 的做法」的原样）。

| 基元            | 落点                                                                                                                                                                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tabs`          | `workflow-library` 详情面板三页签：自绘 `TabButton` 删除，改 `ui/tabs` 的 `line` 变体；`DetailBody` 由「按 `activeTab` 分支」改成「每个页签各一个 `TabsContent` 面板」（base-ui 只挂载当前面板）。指示条颜色收进 `globals.css` 的 `.detail-tab-trigger::after`（token 渐变，不写死调色板）                                                 |
| `alert`         | 五处：训练页「未配置训练后端」横幅、设置页「读取失败」提示条、节点 `ErrorPanel` 参数提示、工坊 `CharacterPortraitStudio` / `ShotStudio` / `VideoStudio` 三处行内错误行（登录页 `notice` 已随登录页移除）。`ui/alert` 补出 `warning` / `info` / `success` / `danger` 四支语义变体（原先只有 `default` / `destructive`，而视图里全是语义色） |
| `dropdown-menu` | 画布右键菜单 `CanvasContextMenu`（自绘遮罩 + `fixed` 手定位删除，改「零尺寸定位锚点 + 受控 `open`」）与项目切换器 `ProjectSwitcher`（触发器即原按钮，`modal={false}` 以容纳重命名输入框）                                                                                                                                                  |

**这批新钉的五条口径（可直接照抄到下一批）**：

1. **`ui/alert` 的默认布局是 `grid`，只有「图标 + 标题 + 正文」这种分行结构该用它**。
   连续文字流（正文里夹内联链接）的通知横幅必须显式回到 `block` ——
   否则每个文字节点各自成行、排版散架。这是「基元默认值 vs 内容形态」的判据，
   不是配色问题。行内错误行还要 `border-transparent` + 紧凑 `px/py` 保住原观感。
2. **缺语义变体时补变体，不是把颜色写进调用处**。`ui/alert` 只出 `default` /
   `destructive` 时，六处通知块只能各写各的 `border-warning/30 bg-warning/10`；
   补出四支语义变体后颜色只有一个出口（与 §16.2.4.1 的 `Button` 同源）。
   文字档一律走 `-strong` token。
3. **`base-ui` 的浮层需要定位锚点，而右键菜单的锚点是「一个点」**。
   `ui/dropdown-menu` 的 `Positioner` 按 `--anchor-width` 算宽，零尺寸锚点会
   算出 0 宽 —— 所以要用固定宽 `className` 覆盖回去。这是「锚点形态决定要不要
   额外覆盖」的判据。
4. **用 `render` 属性把基元的触发器「长成」自有按钮**（`ProjectSwitcher`），
   而不是反过来在自有按钮里塞 `asChild` —— base-ui 的 `render` 是它的官方
   组合口径，`Button` 的样式与语义都保留。
5. **菜单里带输入框时用 `modal={false}`**（重命名表单）：`modal` 会锁页面滚动
   并把交互限制在菜单内，而这里需要一个可聚焦的文本框。菜单自身仍由 base-ui
   管 Esc / 方向键 / 外点关闭。

**这一批没有动的**（按 §16.2.4.6 第三档的口径保持现状）：`WorkflowEditorTopbar`
的三条行内校验 `<p>`、`WorkflowEditorInner` 的 IO 编辑模式提示与子图下钻错误条 ——
它们是**行内 / 浮层状态行**（`rounded-md` 小尺寸、带 `z-canvas-max` 定位或
`pointer-events-none` 包裹），不是 `ui/alert` 的「块级通知」形态；套基元会改尺寸
与定位契约。其余归属第二 / 第三档（`form` 选型未发生，`accordion` /
`scroll-area` / `avatar` 接上会改外观或交互）。

**判据**：三条已登记进 `tests/ui-primitives-coverage.test.ts` 的
`REQUIRED_CONSUMERS`（「已经用上的不许掉回 0」）；各自的接线另有契约测试
（`WorkflowLibraryDetailTabs.test.tsx` / `ui/alert.test.tsx` /
`CanvasContextMenu.test.tsx` / `ProjectSwitcher.test.tsx`）。

#### 16.2.4.8 第二档的落地：表单校验规则归谁持有（`ui/form` 的选型决定）

第二档此前登记为「**选型未发生，须先决策**」，理由是「用上 `ui/form` 意味着这个
功能的状态与校验改由 RHF 管，那是数据层设计决定」。**这次把它决掉了**，结论是
**`ui/form`（RHF 族）不进业务表单**。

**为什么不进。** 两条判据，缺一条都还能勉强接：

1. **与 §16.2.1 的「controller 是唯一数据出入口」直接冲突。** `ui/form` 是 RHF 的
   `FormProvider` + `FormField` 包装 ——`useForm()` 本身就是一份 controller。接它
   等于同一个草稿有两个持有者（feature hook 的 state 与 RHF 的 store），提交前还
   得对账。这不是「换个组件」，是**把数据层拆成两半**。
2. **本项目要校验的东西，一半不是字段级的。** 字段级（名称非空、trim 后判定）
   是纯函数；但「模型名是否与列表里的条目重名」「编辑态条目是否还存在」要看
   **列表** —— zod schema 表达不了，只能 `.refine` 注入，而注入源在服务端拉取的
   列表里。schema 于是不再是纯函数，RHF 的 `resolver` 那层收益也一并落空。

**替代口径（这才是这次真正的产出）——校验规则按「要不要看别的数据」切开：**

| 规则                                 | 住哪                                                                       | 判据                                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **字段级**（该字段自己的值就能判定） | `src/lib/<domain>/` 的**纯函数模块**（首个落点 `~/lib/llm/provider-form`） | 不 import React、不读列表；可在这里穷举单测                                             |
| **集合级**（要看别的数据）           | controller（feature hook）                                                 | 返回 `{ ok, error }`；失败**错位到具体字段**（重名 → 名称字段），没有对应字段的才走横幅 |

当前落点：`~/lib/llm/provider-form.ts` 的 `validateProviderForm` / `validateModelForm`，
由 `useProviderModelDialogs` 在提交的第一关调用；弹窗视图（`ProviderModelDialog` /
`ProviderDialog`）只消费 controller 转述的 `providerErrors` / `modelErrors`。
**顺带修掉一处真实的交互缺陷**：提交按钮原先 `disabled={!addForm.model.trim()}` ——
名称空时**点不动按钮**，字段级提示就永远出不来（用户只看到灰按钮，不知道该填哪）。
现在按钮可用（`disabled={p.busy}`），点下去逐字段标红。

**命名口径（#3566 拍板）**：字段级纯函数**不要求** `*-schema.ts` 命名 —— `*-schema.ts`
留给 zod schema 模块（如 `remote-model-schema.ts` 的 `remoteModelEntrySchema`，那是
服务端 `configSave` 入参的线上契约形状）；字段级纯函数按内容取名（`provider-form.ts`）。
判据守的是「规则住 lib 纯函数、可单测、单一出处」，不是文件名。

**详情面板的例外（#3566 拍板）**：`ProviderDetail` 的失焦保存（#3517）在视图里直调
`validateProviderForm` —— **允许**。调 lib **纯函数**不等于在视图里 author 规则（规则
仍唯一地住在 lib、可单测）；「controller 是唯一调用方」约束的是**弹窗草稿流**（draft
状态的唯一持有者必须是 controller hook，防双头），详情面板的本地草稿在视图内闭环、
没有第二持有者，直调换来的即时反馈值得保留。

**为什么不是两套口径**：上面两条（字段级住 lib 纯函数、集合级住 controller）
判的是同一件事 ——「规则是纯函数、住在 lib 的域模块里、视图不自己判定」，
只是按「要不要看别的数据」切开落点。
`WorkflowFormControls` / `DynamicWorkflowForm` 里的「Form」**仍与 `ui/form` 无关**
（那是按 `workflowIO` 动态生成的工作流参数表单）。

**机器判据**（写进 `tests/ui-primitives-coverage.test.ts`，#3566 起钉**形态**不钉
名字字面量 —— 上一版钉 `RemoteModelDialog` / `fieldErrors`，重构改名后红在 ENOENT
上而设计决定其实没破）：`provider-form` 模块存在、不 import React；controller 里有
两个校验器的调用；**弹窗视图**不 import `zod`、不直接调 `validate*Form(`、只消费
controller 转述的 errors。视图里出现调点或 zod import = 归属变了 = 判据红
（`ProviderDetail` 的直调是上面写明的例外，不在判据的视图清单里）。

#### 16.2.4.9 自绘滚动条外观收成一处（P4 硬闸）

复查第三档 `scroll-area` 时顺出来的另一条账，**与 `scroll-area` 本身无关** ——
它是按**滚动容器的实现**找会漏掉、按**滚动条的实现**找才会撞上的一类重复。

**实测：库里有两份自绘滚动条外观。**

| 在哪                                                                     | 长什么样                                                                                        |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `globals.css` 的 `.custom-scrollbar`                                     | `8px`，thumb `--color-border-strong`，hover `--color-ink-icon`                                  |
| 视图文件 `ScriptMarkdownEditor.parts.tsx` 的 `SCROLLBAR_VISIBLE_CLASSES` | 一组任意值变体：`[&::-webkit-scrollbar]:w-2.5!` / `:bg-border-strong!` / `:hover:bg-ink-muted!` |

两处是同一件事（给滚动容器一个自绘滚动条），取值却各写一份且**已经漂移**
（宽度 8px vs 10px、hover 色 `ink-icon` vs `ink-muted`）。`ui/scroll-area` 还有
第三份（base-ui 自绘 `ScrollBar`，thumb 走 `bg-border`），但它是零引用的工具生成物。

**收口方式：只搬定义、不动取值。** 视图里那份搬进 `globals.css` 成为
`.soft-scrollbar` —— **取值逐条照搬**（10px / 透明轨道 / `--color-border-strong` /
`rounded-full` / hover `--color-ink-muted`），所以 `SCROLLBAR_VISIBLE_CLASSES`
从一长串任意值变体退化成 `"soft-scrollbar overflow-y-auto"`，**调用处零改动、
渲染结果不变**（§16.2.4.2 第 9 条）。`globals.css` 顶部现在写清三档的**出处与
各自谁在用**（全局兜底 / `.custom-scrollbar` 密集日志区 / `.soft-scrollbar`
文字编辑区），另加一条 `textarea::-webkit-scrollbar`（只滚不显示）。

**为什么不干脆合并成一份**：三档是**刻意的观感差异**（日志区要看得见 thumb、
编辑区不要抢视线、画布节点文本框干脆不显示），合并等于改外观。判据是
「同一件事的**定义**只有一处 + 每处取值各有出处」，不是「所有地方长一样」——
与 §16.2.4.1「缺语义变体时补变体，不是把颜色写进调用处」同源。

**判据 P4（硬闸，不是棘轮）**：`src/**` 里不得再出现 `::-webkit-scrollbar`，
由 `scripts/gates/check-ui-primitives.cjs` 拦截 —— 接在既有 P1/P2/P3 之后，但**不进
棘轮基线**：它的口径是「必须为 0」，`--update` 也不接受带违规的基线（这点单测
钉住了）。`ui/scroll-area` 那套走 `ui/` 的目录豁免（工具生成物，口径见 §16.2.4.6
第三档）。

> 为什么必须有判据而**不是只写进规范**：这条账藏了很久，因为按目录名 / 按
> 「谁在用 `overflow-y-auto`」都看不见它 —— 它只出现在「谁在写
> `::-webkit-scrollbar`」这个问法下。写完类名之后，下一次有人想给某个面板
> 「单独调一下滚动条」，最容易的动作就是再贴一组任意值变体（因为那样不用
> 碰全局样式），而结果又是两份定义开始漂移。

**同批补的一处判据盲区（R10）**：`check-file-structure.cjs` 的 R10（注释里禁止
「历史流水」）此前只扫 `.ts` / `.tsx`，**`.css` 是盲区** —— 而样式注释恰恰是最容易
被整段搬运的一类。把 `.css` 纳入扫描后，`globals.css` 里立刻报出三处
（`T11` / `T10` ×2，另有 `R-ardot18` / `R-ardot106` / `R-ardot103` 已在同批清掉）。

#### 16.2.4.10 按形态再扫一遍：三件事各收了 4~7 份实现（P5/P6 硬闸）

§16.2.4.9 的结论是**「按目录名 / 按文件名的问法看不见重复，按形态的才看得见」**。
这一批把那句口径**当成方法用了一遍**：不问「库里有没有 `clipboard` 这个词」，
而问「**谁在把一段文本送出去**」「**谁在把时间写成给人看的字**」。四问法各撞出一条账。

##### 问法一：谁在把一段文本送出去（剪贴板）

实测 **4 份实现**，且各自写法不同：

| 在哪                                                        | 兜底写法                                                         |
| ----------------------------------------------------------- | ---------------------------------------------------------------- |
| `history/hooks/use-history-detail-actions.ts` 的 `copyText` | 返回 `boolean`；临时 `<textarea>` 用 `position:fixed; opacity:0` |
| `logs/log-export.ts` 的 `copyLogText`                       | 静默；同一个 `<textarea>` 用默认定位、不设 `opacity`             |
| `WorkflowNodeJsonPopover.tsx`                               | 只在自己那份里再写一遍 `execCommand`，`left:-9999px`             |
| `DebugChainFooter.tsx` / `ShellTabs.tsx` / 其余 6 处        | 直接 `navigator.clipboard?.writeText(...)`，**完全没有降级链路** |

最后一行才是这条账的实质：**没有降级链路的那几处，在 Tauri 的 `http://` 非安全
上下文里直接失败**（`navigator.clipboard` 是 `undefined`），而它们的写法看起来
「已经用了可选链、应该没问题」—— 可选链在这里恰好**吞掉了失败**。

##### 问法二：谁在触发一次下载

实测 **7 份实现**，`URL.revokeObjectURL` 与 `a.click()` 的**先后顺序都不统一**。
先 revoke 会让尚未开始的下载拿到失效 URL（大文件必现）—— 而这件事在 7 份里
有 3 份写错顺序、却因为小文件测试（同步完成）而一直没暴露。

##### 问法三：谁在把时间写成给人看的字

| 形态                  | 份数  | 漂移                                                                                                                                         |
| --------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `刚刚 / N 分钟前 / …` | **5** | 阈值档位各不相同（一处 30 天封顶后转日期、两处每档带「修改」后缀、一处不带）；`workspace` 与 `WorksGallery` **两份逐字相同**                 |
| `HH:mm:ss` 时刻       | **6** | 带毫秒的两处**逐字相同**；`workshop` 那 4 处裸调 `toLocaleTimeString()`，**连区域设置都没固定**（宿主 12 小时制时会多出 AM/PM 把日志行撑开） |

##### 问法四：谁在把字节写成容量

**3 份实现**，而 `src/lib/format-bytes.ts` **早就存在**（`AppUpdateSection` /
`BrowserStatusBar` 已在用）。`model-library-config.ts` 与 `MaterialLibraryPanel.tsx`
各写一份，且 **降档阈值写法还不一致**（`>` vs `>=`）—— 1024 字节整这一档
两处给出不同答案。这是**「出口存在但没人知道」**型重复，比「没有出口」更难发现：
扫描「谁在实现 `formatBytes`」会全部漏掉，因为两处一个叫 `fmtSize`、
一个是文件内私有的 `formatSize`。

##### 收口：两个顶层单例 + 两条硬闸

按「同一件事的定义只有一处，取值逐条保留」收口（§16.2.4.9 同款）：

- `src/lib/browser-io.ts`：`copyText`（返回 `boolean`，两条通道 + `navigator`
  存在性判定）、`downloadText`、`downloadJson`。这是 `src/lib/` 的**顶层单例**
  （同 `format-bytes.ts` / `error-message.ts`），已登记进 `check-file-structure.cjs`
  的 `DOMAIN_EXEMPT` 并设覆盖率门槛（§18.12 三件事同批做完）。
- `src/lib/time-format.ts`：`timeAgo`（`maxDays` / `suffix` 两个**显式**选项承载
  调用处的差异，不做「统一成一种」）、`formatClock`。

**调用处零行为变化**的证据：`history-utils.ts` / `history-panel-types.ts` 保留
原名转发（消费方一行未改）；`log-format.ts` 的 `formatTime` 跨天补日期的逻辑
**留在原处**，只把「时刻本身怎么写」换成 `formatClock`；`log-export.ts` 的
`copyLogText` / `downloadLogText` 签名不变。逐处比对见本批的 checklist。

**为什么不合并 `history-utils` 与 `history-panel-types` 的其余部分**：那是**域语义**
差异（全量历史页分页 + 日期分组 vs 画布侧栏 80 条 + 双密度），合并会制造第二个
错误抽象（§16.2.4.6 / §17.6.1 同款判断）。本批只收「相对时间怎么写」这一件事 ——
它在两处**不承载任何域语义**，此前各写一份纯属偶然。

##### 判据：P5/P6（硬闸，不留存量）

`check-ui-primitives.cjs` 新增两条，与 P4 同性质（`HARD_GATE_RULES`，不进基线）：

- **P5** `navigator.clipboard` / `document.execCommand(` 出现在视图里；
- **P6** `URL.createObjectURL(` 出现在视图里。

`tests/ui-primitives-coverage.test.ts` 再从**另一侧**钉住出口：两个共享模块必须
导出约定的名字、且至少有一处业务引用 —— 否则「抽出出口但没人用」等于没做。
`ui/json-viewer.tsx` 的复制按钮也改走 `copyText`（它是 `ui/` 工具生成目录里的
`z-*` 同款判断：**语义正确性优先于「不手改」**，见 §16.2.5 末段）。

> 方法论记一笔：这四条账**没有一条**能靠读目录结构或文件名看出来。
> `fmtSize` / `formatSize` / `fmtBytes` 是同一个函数的三个名字；
> `copyText` 在四处叫同一个名字却有四种行为。**扫描要按问法设计，不是按目录。**

##### 相对时间的水合安全口径（ISSUE #4852）

`timeAgo` 在渲染期取 `Date.now()`：SSR 与客户端水合之间跨过分钟边界，同一份
时间会算出两个文案 —— React 19 判定水合失配后把整棵树在客户端重新生成
（实测 /workspace：页签 pending 载荷与临时 state 被一起清掉，用户感知是
「点了一下跳回首页」）。口径：**凡是 SSR 会 prerender 到的视图层，相对时间
一律走 `src/components/ui/time-ago.tsx` 的 `<TimeAgo>`** —— 挂载前渲染与
「刚刚」同形的稳定占位，挂载后再显示真实相对时间；文案差异发生在挂载之后，
不属于水合失配。裸调 `timeAgo` 的消费面（历史卡 / 队列行 / 作品画廊 / 项目
产出卡与元数据抽屉）已同批换到这一出口；行为用例钉「SSR 输出与客户端首帧
一致」。

#### 16.2.4.11 上一批留下的三条账：交互样板与判据口径（P7/P8 硬闸）

§16.2.4.10 收尾时留了三笔「扫到但没动」的账。这一批做掉，形状与上一批**不同** ——
上一批的账是「一个动作有几份实现」，这一批是**「一件交互的样板」**与
**「一个判断的口径」**。后者尤其值得单独记：它不是重复代码，是**同一个决定的多种写法**。

##### 账一：隐藏文件选择框（P7）

**9 份实现，三种写法**：

| 写法                              | 落点                                                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `useRef` + `ref.current?.click()` | `CanvasNode` 的 `use-file-upload`（**两个** ref / 两个 click）、`use-dynamic-workflow-form`、`MaterialLibraryPanel`、`WorkflowImportPanel`、`CharacterPortraitStudio`、`ExtractToolbar`、`WorkshopStageBody` |
| `<label htmlFor>` 隐式关联        | `UsageTestDialog`、`VideoQueueModal`（后者是全仓唯一靠 `id` 拼接触发的入口）                                                                                                                                 |
| input 直接露在界面上              | `FilmStudio` 的 BGM 选择器                                                                                                                                                                                   |

三个共性问题只有放在一处才收得住：

1. **`click()` 在 ref 未挂上时是静默空操作** —— 界面「点了没反应」，
   既没有反馈也不知道该去查什么；
2. **多数落点没有复位 `event.target.value`** —— 浏览器只在取值变化时派发
   `change`，于是用户第二次选**同一个文件**时回调根本不触发，
   表现成「上传按钮坏了」。这条缺陷是**静默**的：没有报错、没有告警。
3. 同一文件里两个隐藏 input + 两个 ref + 两个 `click()` 的样板重复。

收口进 `~/components/ui/file-picker`：`useFilePicker`（命令式，`open()` + `<picker.Input />`）、
`FilePickerButton`（声明式，按钮与 input 二合一）。`onPick` 同时给 `file` 与整份
`FileList` —— 多选落点（数据集、素材库）要整份交给上传管线。

> **判据只管「隐藏」这一种形态**（P7 数 `<input type=file>` 同标签内出现
> `hidden`）。`FilmStudio` 的 BGM 选择器是**用户可见的表单字段**（靠 `file:`
> 伪元素美化、就地显示已选文件名），是另一种形态，不欠 file-picker 的契约 ——
> 硬把它改成「隐藏 input + 按钮」是**改坏外观去迎合判据**，所以进
> `tests/check-ui-primitives.test.ts` 的反面用例，明确记下「可见输入框放行」。

##### 账二：一次性反馈（`useFlashState` / `useFlashLatch`）

**6 份实现，两族**：

| 族              | 落点                                                                          | 缺陷                                                                                                                                       |
| --------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 裸 `setTimeout` | 设置页报错复制、`ProjectOutputs`、`WorkflowNodeJsonPopover`、`ui/json-viewer` | 定时器**没人管** —— 组件卸载后仍 `setState`（**日志行会随翻页/锚点窗口被卸载**）；连点时旧定时器没清，第一次的复位**提前抹掉**第二次的亮起 |
| 手写 `timerRef` | `logs/LogRow`、`logs/SaveExportButton`、设置页 `use-settings-page`            | 行为正确，但与上一族逐行同款、各写一份；时长散落                                                                                           |

复位时长此前是 **1200 / 1400 / 1500 / 8000**，**没有一处说得清为什么是它**。
现在 `DEFAULT_FLASH_MS = 1500` 是唯一默认值，需要不同的落点显式传值
并写明理由（`logs` 的保存回执留 8s：它要给出**路径**，用户得看清并可能抄下来；
行内复制 1.2s：反馈就长在按钮上，停留越久越像常驻标签）。

`SaveExportButton` 是**多字段**场景（「已保存 <路径>」与失败标记必须**同生共死**），
所以另有 `useFlashLatch(durationMs, empty)` —— 两个 `useFlashState` 会各起一个
定时器，时长一改就漂移，留下「已保存还在、失败标记已消失」的自相矛盾画面。

##### 账三：缺值占位符（P8）—— 这条不是重复，是**口径**

**31 处**裸写 `"—"`，而「什么算不存在」有**四种判法**：

| 写法                          | 把谁当成「不存在」        | 问题                                             |
| ----------------------------- | ------------------------- | ------------------------------------------------ |
| `x ?? "—"`                    | 只有 `null` / `undefined` | 空串会渲染成空白格                               |
| `x \|\| "—"`                  | 再加 `0` 与 `""`          | **「步数 0」显示成「—」** —— 它是真实跑过的 0 步 |
| `value > 0 ? value : "—"`     | 再加负数                  | 计数徽标的域语义，但混在通用判据里看不出         |
| `x != null ? String(x) : "—"` | 只有 `null` / `undefined` | 与第一种等价、写法不同                           |

四种只差一两个字符，**都编译、都运行、类型都对**，差别只在**一个语义决定**上。
散在 31 处，这个决定就永远不会被统一说出来 —— 所以收口的意义不在「少写几个字符」，
而在**把口径写进一个文件头**：

- `undefined` / `null` / `""` / `NaN` → 占位符；
- **`0` / `false` 照常显示**（真实测到的值不是缺值）；
- 想把 `0` 当缺值的**域**必须显式写自己的判据（实例：`model-library-config.ts`
  的 `fmtSize` —— 模型列表里 `fileSize=0` 表示尚未探到，显示 `0 B` 会让用户
  以为模型是空的）。

出口 `~/lib/display-value` 的 `displayValue` / `nonEmpty` / `EMPTY_PLACEHOLDER`
（`src/lib` 顶层单例，同 `format-bytes.ts`）。`workflow-utils.ts` 的
`renderWidgetValue` / `renderSubgraphWidgetValue` 保留原职（布尔成 ✓/✕、
小数去尾零 —— 「有值时怎么渲染」），只把「没有值时显示什么」换成出口调用。

##### 判据：P7/P8（硬闸）+ 出口侧契约

`check-ui-primitives.cjs` 新增两条，与 P4~P6 同性质（`HARD_GATE_RULES`，不进基线）：

- **P7** 视图里「`<input type=file>` + `hidden`」同标签出现；
- **P8** 视图里出现占位符字面量 `"—"`。

`tests/ui-primitives-coverage.test.ts` 从**另一侧**钉住 `file-picker` 的导出名与
业务引用数（≥3，远低于现状的 9 —— 它要挡的是「掉回 0/1」而不是锁死数量）；
`src/lib/display-value.test.ts` 与 `src/components/ui/use-flash-state.test.ts`
按**边界值**与**时间轴**设用例（`0`/`false`/NaN 站哪一边、卸载后是否还 `setState`、
连点是否被旧定时器打断）—— 这些恰恰是各自调用点看不出来的部分。

#### 16.2.4.12 「模态浮层」也是同一件事的多种写法（P9 硬闸）

§16.2.4.10 的方法论再扫一遍时撞出这条：**16 个视图各拼了一份模态浮层外壳**。
它和前面几批的形状都不一样 —— 前几批是「一个动作有几份实现」（四份剪贴板、
七份下载），这条是**一个形态有很多种写法**，而且**P2 追不到它**。

##### 为什么 P2 全库清零了、这批还在

P2 数的是 `createPortal(`。而 16 个落点里**一处 portal 都没有** —— 它们把遮罩
写成一个普通 `<div className={overlayClass("modal", …)}>`，靠 `fixed` 定位铺满。
**判据问的是「有没有用某个 API」，于是「用另一种方式做同一件事」全部漏过。**

> 教训与 §16.2.4.9 同源：**扫描要按形态设计，不是按 API。** P9 的问法是
> 「这个文件自己拼了一份模态外壳吗」，形态锚点取 **`overlayClass(`** ——
> 它是本项目顶层浮层定位的唯一出口（`fixed top-title-bar …`，同时被
> `check-title-bar-clearance.cjs` 认），视图里出现它 = 在自绘浮层容器。

##### 不止是重复：a11y 语义在 16 份之间分叉

真正的病灶不是「多写了几行」，而是**每一份各自决定要实现哪些无障碍行为**：

| 行为                            | 16 份里有几份做到了                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 点遮罩关闭                      | 15（`ModelLibrary` 把遮罩写成一个**兄弟 div** 单独接 `onClick`；`VideoQueueModal` / `LogPanel` 干脆没有） |
| Esc 关闭                        | **3**（`SourceModal` / `ModelTagManager` / `DeleteWorkflowModal`）                                        |
| `role="dialog"` + `aria-modal`  | **3**（`ContentAssetNode` / `ModelTagManager` / `DeleteWorkflowModal`）                                   |
| 焦点锁在弹窗内 / 关闭后归还焦点 | **0**                                                                                                     |

也就是说：**同一个「模态弹窗」在库里有 16 种行为组合**，用户能不能用键盘
退出，取决于他打开的是哪一个弹窗。这类差异**没有报错、没有告警**，
tsc / eslint 也都不看 —— 只能靠「同一件事只允许一处实现」从结构上消除。

##### 顺带清掉的两处同族

- **`DeleteWorkflowModal` 是 `ConfirmDialog` 的第二份实现**（同一个「危险色
  圆角卡片 + 确认/取消」，连「确认中不许关」这条语义都各写了一遍：前者用
  「遮罩点击被阻断」，后者用 `pending` 把确认按钮置为 spinner）。已改成
  `ConfirmDialog` 的薄包装，那句阻断语义换成更准确的 `pending`。
- **`ProjectOutputs` 的元数据抽屉**是 `ui/sheet` 的第二份实现
  （`w-[ 380px ]` 右锚定面板 + 手写遮罩 `onClick`）—— 与设置页两个抽屉
  （已迁 `ui/sheet`）是同一件事的两套写法。已迁 `ui/sheet`（`side="right"`）。

##### 迁移口径（可直接照抄）

1. **居中卡片 → `<Dialog>` + `<DialogContent>`**。基元自带
   Esc / 点遮罩关闭 / 焦点锁 / 焦点归还，以及 `role` 与 `aria-*`。
2. **形态差异经 `className` / `popupClassName` 表达，不重写外壳**：
   宽度用 `popupClassName`；调用处自己的卡片外观（`bg-panel` +
   `border` + `rounded-2xl`）原样保留在 `DialogContent` 的**子** div 上
   （`className="bg-transparent p-0 ring-0"` 抵消基元默认卡片 chrome）——
   验收标准仍是 **渲染结果不变**（§16.2.4.2 第 9 条）。

   > **传宽度只传 `w-*`，不要传 `max-w-*`**（ISSUE #720）：基类里曾有带变体的
   > `sm:max-w-sm`，而 Tailwind 把**带变体**的 utility 排在所有无变体之后 ——
   > 调用处传 `max-w-[96vw]` 也好、`max-w-6xl` 也好，量到的永远是被它压住的
   > 24rem。三个日志弹窗的「加宽」按钮因此长期是**按了没反应**（状态在变、
   > 宽度不动）。现在基类只留无变体的兜底上限，调用处一律用**另一族的
   > `w-*`** 给结论：跨族才有确定的优先级，同族只能「谁赢看产序」。
   > 宽度档的单一出口是 `~/components/ui/dialog-width`（含选档理由）。
   > **高度档同理**，出口是 `~/components/ui/overlay-max-height`（两档 + 两处逐处判定过的
   > 例外）。它存的是 **class 串**而不是 `@theme` 的 `--max-height-*`，理由就是上面那句
   > 「同族只能谁赢看产序」—— 实测 `cn("max-h-[85vh]", "max-h-overlay")` 两条都留
   > （tailwind-merge 认不出自定义名字属于哪一族），判据与账见契约 §Shapes ⑦。

3. **不该统一的那几类，别硬塞**：
   - **全屏视图**（设置 / 工作流编辑器 / 脚本编辑器 / 消息中心…）走
     `FullScreenLayer` / `ui/fullscreen-dialog` —— 它们要的是「让出窗口标题行、
     铺满内容区」，与「居中卡片」是两个形态（基元里早就分家，见 `ui/fullscreen-dialog`
     文件头的论证）。**P9 的判据够不着它们**：调用处传的是基元组件的 props，
     不出现 `overlayClass(`。
   - **画布内部的叠层**（`Z.base` / `Z.canvasUi` / `Z.canvasMax`）在同一容器内
     比较高低，与「模态」不是一层（§16.2.5 第 3 条）。

##### 迁移中撞出来的一条坑：Portal 渲染会错开一次提交

`LogPanel` 迁到 `ui/dialog` 之后，**虚拟化静默退化成整页渲染**（200 行全渲染）。
根因不是虚拟化坏了，而是：面板内容经 Portal 渲染，**挂载比本组件晚一个提交**，
而它的「量滚动视口」effect 只在 `[isOpen]` 变化时跑 —— 那一次 `bodyRef.current`
还是 `null`，量测被跳过，之后再也没有第二次。jsdom 里两条分支**都渲染全部行**，
肉眼完全看不出来，只有量 DOM 节点数才发现（这正是 `LogPanel.test` 里那条
「虚拟化没生效在 jsdom 里不可见」的用例存在的理由）。

口径：**依赖「元素出现了没有」而不是「面板开了没有」** —— 量测必须发生在**拿到元素的那一刻**，
而不是排在某个开合信号后面。当时那版落法是「把滚动元素本身放进 state（`ref` 回调里
`setBodyEl(el)`）」，**这个符号现在树上没有**：虚拟化那轮（07 §7.28）把这一层重写进
`use-log-panel-pin.ts`，它文件头两处明写「这里只读写 ref，不用 state」，元素由父组件
持有的 ref 给出、`el.clientHeight` 在回调里现取现量；进 state 的只有**滚动位置**
（那里的理由与本条同源：「滚动位置是渲染输入，只读 ref 会出现滚了但不重渲染」）。
⇒ 复算这一层时别去找 `setBodyEl`；要找的是「量测的触发条件是不是元素本身」。

##### 判据：P9（硬闸）+ 出口侧契约

`check-ui-primitives.cjs` 新增 **P9**（`HARD_GATE_RULES`，不进基线）：
**视图里出现 `overlayClass(`**。与 P1 同款，判据先过 `stripComments` ——
把理由（「此前这里是 `overlayClass("modal", …)` 自绘的浮层」）写进注释
不该让计数停在原地。

`tests/ui-primitives-coverage.test.ts` 从**另一侧**补两条契约：

- `ui/dialog` 导出 `Dialog` / `DialogContent`，且业务引用数 ≥8
  （这批之后是十处上下，门槛刻意留在现状之下 —— 挡「掉回 0/1」，不锁死数量）；
- `ui/sheet` 同样，引用数 ≥3。

**为什么两侧都要有**：P9 挡得住「新增自绘」，挡不住「下一个人的新弹窗又照抄一份」
—— 而 16 处自绘能长期存在，正是因为**没人觉得 `ui/dialog` 是必选项**
（它此前只有 4 个业务引用）。

#### 16.2.4.13 「折叠 / 展开」也是同一件事的多种写法（P10 硬闸）

§16.2.4.12 收尾时留了三个问法，第一个是**「谁在把一段内容折叠 / 展开」**
（`<details>` / 自绘 accordion / 状态驱动）。按形态扫下来，全库有**三族写法**
在做同一件事：

| 族     | 写法                                                             | 落点                                                                                                       |
| ------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| ① 原生 | `<details>` / `<summary>`                                        | `ErrorPanel` ×2、`HistoryDetailModal`、`CharacterDesigner`、`CharacterPortraitStudio`、`ExtractToolbar` ×2 |
| ② 自绘 | 布尔 state + 条件渲染 + `▸/▾` 或 `Chevron` 切换                  | `SettingsLoadError`、`LlmLocalSection`、`NodesTab` 的分组头与节点计数单元                                  |
| ③ 树形 | `expandedParents` / `expandedNodeList` / `nodeExpanded` 三份映射 | `NodesTab`（同文件里三层嵌套）                                                                             |

**差别不是风格，是无障碍语义各写各的**：`<details>` 天生带 `role` /
`aria-expanded` / 键盘切换 / **浏览器页内查找时自动展开**；自绘那份基本只有
`onClick`，`NodesTab` 还为此专门补了 `role="button"` + `tabIndex` +
Enter/Space 处理 —— 而它的注释里写着「**不能**用原生 button，因为把 button
嵌在 button 里在 HTML 里非法」：那个嵌进去的按钮正是分组头右侧的「解析本目录」。
**自绘外壳逼出来的绕路，比重复本身更值得记。**

##### 出口：`ui/disclosure` 的 `Disclosure`

形态取 **base-ui 的 `Collapsible`** 而不是原生 `<details>`：

- `CollapsiblePanel` 的 `hiddenUntilFound` 用 `hidden="until-found"` 隐藏 ——
  **保留了 `<details>` 最值钱的那条**（页内查找命中折叠内容会自动展开），
  换成自绘「条件渲染」就丢了；
- 触发器的 `aria-expanded` / `aria-controls` / 键盘语义收进基元，调用处不再
  自己补 `role="button"` 与 `onKeyDown`；
- 受控 / 非受控都支持 —— `ErrorPanel` 的 `errExpanded` 会被运行状态重置、
  `CharacterPortraitStudio` 的 `open={busy}`，这两处要「外部状态驱动」，传
  `open` + `onOpenChange`；其余交给基元自己管（`defaultOpen`）。

##### 迁移口径（可直接照抄）

1. **标记由 `marker` 选**：`none`（调用处自己画，如 `ErrorPanel` 的 `▼/▲`）/
   `caret`（`▸/▾` 字符）/ `chevron`（`ChevronRight`，展开转 90°）。
   触发行的样式、内边距、卡片外观一律由调用处经 `className` 给；整排的排布
   归 **Root**（`rootClassName`）；展开面板的外观走 `panelClassName`
   —— 验收标准仍是**渲染结果不变**（§16.2.4.2 第 9 条）。
2. **同一排按钮里只有一个是折叠开关时，其余走 `leading` / `trailing`**：
   基元的 trigger 是 `<button>`，往它里面塞 `<Button>` 在 HTML 里非法
   （React 会报水合错误）—— **触发插槽只放内容**，开关自己的外观经
   `className` 给（如 `buttonVariants({ variant: "outline" })`，它本身就是按钮，
   不必再套一层 `<Button>`）。「同排」是**布局**：`leading` / `trailing` 是
   Root 的子元素，必须给 Root 传 `rootClassName="flex flex-wrap items-center
   gap-2"` 才真排成一行（Root 默认是块级容器，而触发按钮基类带 `w-full`，
   不写就是三个各自独占一行）；面板要独占一行配 `panelClassName="basis-full"`
   （面板基类带 `w-full`，在 flex 行里不随内容收缩）。落点：设置页的
   「重试 / 完整错误 / 复制」、`NodesTab` 分组头右侧的「解析本目录」、
   工坊两处的「历史」。
3. **`▾/▸` 放在标题右侧时**用 `flex-row-reverse` + 标题 `flex-1`
   （`LlmLocalSection` 的两端对齐观感由此不变）。
4. **树形结构的外层可以就让 Root 当那层容器**（`panelClassName="contents"` 或
   `hidden`）—— 例如 `NodesTab` 的「节点计数」单元只接管那一行，展开的节点
   清单仍由外面既有的 `nodeListOpen &&` 条件渲染承担。

##### 不迁的一类：卡片外壳是实色色带的复合件

`NodePreviewCard`（自定义节点预览卡）**维持自绘**并显式登记豁免：它的头部是
一条「取自 `category`」的实色色带（inline style 画底 + 白字徽标），刻意镜像
ComfyUI 节点卡外观，与 disclosure 的「一行文字 + 折叠标记」不是一个形态；
换基元会改掉那条色带的渲染契约。豁免写在 `check-ui-primitives.cjs` 的
`EXEMPT_FILES.P10` 里（**带理由**，不是按目录放行）。

##### 判据：P10（硬闸）

`check-ui-primitives.cjs` 新增 **P10**（`HARD_GATE_RULES`，不进基线）：

- 数 **`<details>`**（原生写法）；
- 数 **`role="button"` 与 `▸` / `▾` 同时出现的文件**里的标记数 —— 两个条件
  同时成立才计。**为什么必须「同时」**：`▾` 单独出现会误判浮层 / 下拉 / 弹窗
  触发器（`ProjectSwitcher` / `MetaEditor` / chip 都画一个 `▾`），
  而 `PopoverTrigger` 单独出现会误判表单里的 `SelectMenu` 调用处。
  这是 §16.2.4.10 那条方法论的第三次应用：**判据按形态取，不按 API**。

#### 16.2.4.14 「可滚动的浮层选项列表」有多份写法（P11 硬闸）

三个问法里的第二个：**「谁在做一个可滚动的浮层列表」**。

画布节点上的四个 chip 各写了一份**逐行同形**的浮层：

| chip                       | 触发器                   | 内容                       | 选中配色（各写各的） |
| -------------------------- | ------------------------ | -------------------------- | -------------------- |
| `WorkflowPickChip`         | `h-6 … rounded-lg` + `▾` | `max-h-72 overflow-y-auto` | `bg-violet-500/20`   |
| `WorkflowModePickChip`     | 同上                     | 无滚动上限                 | `bg-violet-500/14`   |
| `WorkflowSourceFilterChip` | 同上                     | 无滚动上限                 | `bg-primary-soft`    |
| `WorkflowModelFilterChip`  | 同上                     | `max-h-72 overflow-y-auto` | `bg-fuchsia-500/20`  |

四份都做同一套动作：触发器上一个 `▾`（`open` 时 `rotate-180`）、内容区
`max-h-* overflow-y-auto`、每行 `<Button role="option" aria-selected>` 配
「选中高亮 + 勾」。**改一处品牌色漏三片，且四份都不受主题 token 控制。**

##### 出口：`ui/option-list-popover` 的 `OptionListPopover`

基元负责**壳与行**：触发器（含 `▾` 与旋转，`group-data-[popup-open]` 变体切
形态，不靠 JS 条件类）、可滚动内容区、选项行的 `role` / `aria-selected` /
选中态配色（走 `primary` 语义 token）/ 勾标记、`Escape` 与外点关闭
（由 `ui/popover` 的 base-ui Positioner 给，调用处不再自绘）。

调用处只提供：`value`、`items`（`label` + 可选 `prefix` / `suffix` / `title`）、
`onSelect`、以及 chip 自己的 `trigger` 外观。

**为什么不做成 `ui/select-menu` 的别名**：`select-menu` 是 `combobox` 语义
（有 listbox id / 键盘高亮索引 / `aria-controls`），用于表单里「选一个值」；
本基元是画布上的轻量「点一项切换」，没有高亮索引，行内容也更自由（计数、
类型章、颜色点）。硬合会把 combobox 的 a11y 契约塞进 chip。

`onOpenChange` 透传出去，供 `WorkflowModePickChip` 的
`PopoverAutoClose`（画布一变换就关掉弹层）使用；`disabled` 走基元的
`aria-disabled` / `disabled`，不再由调用处用 `pointer-events-none` 假装。

##### 判据：P11（硬闸）

`check-ui-primitives.cjs` 新增 **P11**（`HARD_GATE_RULES`，不进基线）：
**同一文件里既自建 `PopoverTrigger`、又自己画 `▾`** —— 那就是「手搓 chip
浮层」。单看 `▾` 会误判 `DropdownMenu` / `Dialog` 的触发器；单看
`PopoverTrigger` 会误判 `SelectMenu` 的调用处。

##### 不迁的一类：多选 + 搜索 + 自定义添加

`AttributeMultiSelect`（角色属性多选下拉）**维持现状**：它是「搜索框 + 分组
多选 + 复选框 + 底部自定义添加」的 combobox 形态，与单选 chip 的语义不同，
且它**已经**走在 `ui/popover` 上（P2 阶段完成）。为「统一」把它塞进
`OptionListPopover` 只会把两种语义揉成一个长参数表。

#### 16.2.4.15 「给一个异步动作配取消 / 轮询」有多种写法（P12 硬闸）

三个问法里的第三个：**「谁在给一个异步动作配取消」**。按形态扫下来，
「定时轮询」这一族最集中 —— 全库 **9 处** 各自 `setInterval(onDone, N)` +
在清理函数里 `clearInterval`，写法分三族、缺陷各异：

| 缺陷                                                         | 落点（收口前）                                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| **不立刻跑一次**（挂载后先空一个间隔）                       | `VideoQueueModal`、`use-history-panel`、`use-runtime-log-source`                                    |
| **后台标签页空转**（浏览器把后台定时器降到 ≥1min，请求照发） | 上述 + `use-code-update-watch`；只有 `use-comfy-stats` / `use-update-check` 接了 `visibilitychange` |
| **前后台开关被逐字抄两份**                                   | `use-comfy-stats` 与 `use-update-check` 的 `visibilitychange` 块完全同形                            |
| **每次渲染重建定时器**（回调进依赖数组 → 计时反复重置）      | `use-history-panel`（`refreshRef` 手工保鲜）、`useSimulatedProgress`（`[tasks]` 依赖）              |
| **跑在已卸载组件上**                                         | `use-film-studio` 的 `setInterval(() => void poll(tid))`                                            |

##### 出口：`ui/use-interval` 的 `useInterval`

把三件事一次给全：

1. **挂载即先跑一次**（`immediate`，默认 `true`）—— 用户不必等一个完整间隔；
2. **`pauseWhenHidden`**（默认 `true`）—— 切后台暂停、回前台**立即补跑一次**
   再恢复定时；语义与 `use-comfy-stats` / `use-update-check` 的既有实现一致，
   并把那段被抄两份的开关收成一份；
3. **回调放 ref** —— 传新函数不重建定时器（此前 `useCallback` 依赖数组容易
   写错的地方，包括「回调里读到的 `tasks` 是不是最新」）。

`ms: null`（或 0）表示**不轮询** —— 受控开关（`enabled` / `active` /
`running` / `taskId` 存在与否）用它可以表达，不必再自己起停。

**不替你吞掉卸载后的 `setState`**：React 18+ 对已卸载组件不再告警，静默兜底
反而会掩盖「这个请求本来就该被取消」。确实需要守卫的落点保留自己的
`stoppedRef` / `mountedRef`（`use-code-update-watch` / `LogProvider` /
`use-dev-server-liveness` 三处如此），并在注释里写明「间隔的起停已收在
`useInterval`，这个 ref 管的是**已经发出的那次请求**」。

**背压（上一轮没回来就发下一轮）不在这里挡** —— 那是调用方的决定：多数轮询
是幂等的单次查询，重叠无害；需要串行的落点自己在 `run` 里排队。

##### 迁移落点（10 处）

`use-comfy-stats` / `use-update-check` /
`VideoQueueModal` / `use-history-panel` / `use-runtime-log-source` /
`GlobalStepLogPanel` / `history-utils`（`useSimulatedProgress`）/
`LogProvider` / `use-code-update-watch` / `use-dev-server-liveness` /
`use-film-studio`。

其中两处的口径值得单独记：

- **`use-film-studio`**：原来是「`fetchDetail` 里 `??= setInterval` 自启、
  跑完 `stopPoll()` 自停」。改成由 `running`（派生自 `film.status`）决定
  `ms`，并把 `immediate` 设为 **`false`** —— 进 running 那一次详情**已经由
  `create` / `cancel` / `recompose` 显式拉过**，再补一次只是把状态多刷一遍。
  这正是「一轮迁移里最容易改坏的一处」：默认的 `immediate: true` 会让
  mock 队列里的第二个响应立刻覆盖第一个。
- **`useSimulatedProgress`**：原来把 `tasks` 写进依赖数组，轮询每次返回新数组
  都要重建定时器、把 1.5s 的节拍重置；收口后定时器稳定，回调里读最新 `tasks`。

##### 判据：P12（硬闸）

`check-ui-primitives.cjs` 新增 **P12**（`HARD_GATE_RULES`，不进基线）：视图 /
逻辑层里出现 `setInterval(`。豁免只有 `app/api/**`（服务端路由的 SSE 心跳 /
轮询是服务端定时器，不在 React 生命周期里）。

```bash
pnpm ui:primitives            # 检查（棘轮 + P4~P15 硬闸，pre-commit D 组「UI 基元复用棘轮」）
pnpm ui:primitives:report     # 只出清单
node scripts/gates/check-ui-primitives.cjs --update   # 治理后收紧基线
```

#### 16.2.4.16 「可搜索列表过滤」有八份写法（P13 硬闸）

§16.2.4.15 收尾时留了三个问法，第一个是**「谁在自己实现一个可搜索的列表过滤」**
（搜索框 + 分组过滤：关键字归一化、分组保序、空组丢弃）。

按形态扫下来，全库有 **8 处**各写一遍「怎么把用户输入变成一个可用的搜索关键字」：

| 落点                                                             | 归一化写法             | 可搜字段                              |
| ---------------------------------------------------------------- | ---------------------- | ------------------------------------- |
| `AttributeMultiSelect`（工坊角色属性多选）                       | **只 `trim()`**        | 分组选项（`options`）                 |
| `model-library-config` 的 `filterModels`                         | `trim().toLowerCase()` | 名称 + 文件名                         |
| `workflow-library-config` 的 `filterWorkflows` / `filterPending` | `trim().toLowerCase()` | 名称                                  |
| `log-store` 的 `matchesSearch`                                   | `trim().toLowerCase()` | 正文 + 位置                           |
| `LogRow` 的 `HighlightedText`                                    | `trim().toLowerCase()` | 正文分片                              |
| `RgthreeBodies`                                                  | `trim().toLowerCase()` | 组标题                                |
| `multi-mode-select`                                              | `trim().toLowerCase()` | code / label / subCategory / fullName |
| `app/api/materials/route.ts`                                     | `trim().toLowerCase()` | 素材名                                |

**差别不是风格，是一个语义决定 —— 且有一处判错了：**

`AttributeMultiSelect` 只写了 `trim()`，没折小写。这看起来「也对」（那批候选值
绝大多数是中文），直到候选里出现**含拉丁字母**的项 —— 而它们**真在数据里**：
`COSTUME_OPTIONS` 有 `JK制服`、`T恤`；`APPEARANCE_OPTIONS` 有 `3D`。用户输 `jk`
**一条也搜不到**。这就是**同一个决定散在多处就不会被统一说出来**：
`includes` 与 `toLowerCase().includes` 都编译、都运行、类型都对，
差别只在这一个字符上。

另一处同源问题：`AttributeMultiSelect` 的「分组过滤」只在**全空**时给
「未找到匹配项」，中间的空标题仍会渲染 —— 搜「旗袍」时「中式」下面一条结果、
紧跟着的「日韩」下面什么都没有，却还是留着一个小标题。

##### 出口：`~/lib/list-filter`

| 导出                                        | 承载的口径                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `normalizeNeedle(raw)`                      | **同时**去两侧空白 + 折小写。只做一半就是上面那处缺陷                                                                                      |
| `matchesNeedle(needle, haystack)`           | 子串命中；空关键字恒命中（不搜 = 全留）。**两侧都折小写** —— 只折 haystack 不够（`matchesNeedle("T恤", "t恤")` 会 false）                  |
| `filterGroups(groups, needle, field, hit?)` | **保组序 + 丢空组**。`field` 可配（`OptionGroup` 叫 `options`，其余叫 `items`）—— 硬性统一改名会牵动 `character-options.ts` 的 300+ 行数据 |
| `filterGroupsByKeyword(...)`                | 一步式：先归一化再分组过滤。**合成一个调用点，是因为分开写就有人只写一半**                                                                 |

**保组序**（不按命中数重排）与**丢空组**这两条各有一条反例作证 —— 前者是
「同一个关键字连输两次、分组顺序会跳」（那是界面在动，不是结果在变），
后者就是上面 `AttributeMultiSelect` 那个空标题。

**「可搜哪些字段」是域判据，留在调用处**：`filterModels` 命中的是「名称 + 文件名」
拼接后的整串（所以搜 `model.safetensors` 也能中），`workflow-library-config`
只看 `name`，`RgthreeBodies` 只看 `group.title`。出口只做可机器判定的那一半。

##### 判据：P13（硬闸）

`check-ui-primitives.cjs` 新增 **P13**（`HARD_GATE_RULES`，不进基线）：
视图 / 逻辑层里的搜索关键字归一化（`<expr>.trim().toLowerCase()`）。

⚠️ **判据必须同时数「只 `trim()` 不折小写」那种写法** —— 它是这条账里
**更差**的那一种，而它**不含** `.trim().toLowerCase()`。判据漏掉更差的写法，
被拦下的就永远只是合规者。所以 P13 还数「变量名像搜索词
（`kw` / `needle` / `term` / `query` / `search` / `keyword` / `q`）且值只经
`trim()`」的形状；无关的去空白（`line.trim()`）不误伤。

豁免 `src/app/api/**`：服务端路由的查询参数归一化与「视图搜索框」不是同一件事
（没有 UI 归一化那层契约），与 P12 跳过 `app/api/**` 同款。

> 这两条是现成的落点：`AttributeMultiSelect` 与 REST 路由都在这批接上了出口，
> 但 P13 的两条形态**都记在规范里** —— 下一个人的搜索框若只写 `trim()`，
> 门禁会直接拦下，而不是等用户在候选里搜 `jk` 时才发现。

#### 16.2.4.17 「一棵树的展开 / 收起」状态没有出口（P14 硬闸）

三个问法里的第二个：**「谁在把一棵树渲染成缩进列表」**。

`NodesTab`（自定义节点设置）一棵树用了**三份同形的 `Record<string, boolean>`**
（`expandedParents` / `expandedNodeList` / `nodeExpanded`），每份配一组
**逐字同形**的读写代码：

```tsx
/* 读：三处都是这个写法，`undefined` 与 `false` 分不出来 */
const isOpen = !!expandedParents[parent];
/* 写：三处逐字同形，只有键的来源不同 */
setExpandedParents((prev) => ({ ...prev, [parent]: !prev[parent] }));
```

三件事散在调用处，各自的缺陷都能对上号：

1. **「默认展开」那段逐字抄了两遍**（`use-custom-nodes-settings` 的冷 / 热两条
   路径各一份）：
   ```tsx
   setExpandedParents((prev) => {
     const out = { ...prev };
     for (const p of paths) if (!(p in out)) out[p] = true;
     return out;
   });
   ```
   它的语义是「**已经存在的那一项不许被覆盖**」——用户手动收起过的目录，
   在下一轮刷新后不该自己弹回来。这条语义在一段代码里，抄两遍就有两份会漂。
2. **`!!map[key]` 把「用户手动收起过」与「从没碰过」压成同一个 `false`** ——
   而上面那条判据恰恰要区分它们（那是 `in` 与取值两种判据，不是一个）。
3. **没有「全收起 / 全展开」这个动作**，于是每处需要时又各写一段
   `Object.fromEntries(...)`。

##### 出口：`~/components/ui/expansion-set` 的 `useExpansionSet`

| 成员                             | 承载的口径                                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `isExpanded(key)`                | 缺键 = 未表态 = 折叠                                                                                                           |
| **`hasKey(key)`**                | **该键有没有被表过态**（无论展开还是收起）—— 与 `isExpanded` 是两种判据，这正是上面第 2 条的修法                               |
| `toggle(key)` / `set(key, open)` | 函数式 updater（连点两次回到原态，不吃闭包里的旧值）                                                                           |
| **`seedDefaults(keys, open?)`**  | 为**尚未表态**的键补默认值，**不覆盖已有表态**；无变化时**返回原引用**（它在 effect 里被调，每次给新对象会让订阅者白渲染一轮） |
| `replace(map)` / `collapseAll()` | 整体替换（全展开 / 从持久化恢复）与全收起                                                                                      |

**它是 hook，不是组件** —— 树的渲染由调用处决定。`Disclosure`（§16.2.4.13）
管的是「**一行**怎么折」，本模块管的是「**一棵树的哪些行折着**」，两者配合，
不互相替代。

##### 判据：P14（硬闸）

`check-ui-primitives.cjs` 新增 **P14**（`HARD_GATE_RULES`，不进基线）：视图里的
**展开集合翻转样板** —— 形态取「`{ ...src, [key]: !src[key] }`，**同一个标识符**
既被展开、又是翻转的取值源」。

参数名**故意不写死**（`prev` / `state` / `parents` / `nodeList` / `expanded`
各种都有 —— 收口前那三处的形参名就是三种）。双条件（展开 + 翻转同源）是必须的：
只数 `[k]: !x[k]` 会把「在跑标记」这类**不是折叠语义**的映射误判成展开集合。

⚠️ 这条边界有反面用例：`use-workflow-library` 的 `pendingLoading` 写的是
`{ ...state, [id]: true }` —— 它是**落位中**标记，没有「翻转」，也不该走
`ExpansionSet`（那会给出一个错误的语义）。

#### 16.2.4.18 「面板的加宽档」在三处各写一遍（P15 硬闸）

第三个问法：**「谁在给一个抽屉 / 面板做『收起 → 窄条』形态」**（宽度拖拽 +
折叠态 + 记忆）。

按形态扫下来，画布侧栏（`CanvasPanelToolbar` 的工具栏 / 面板切换）与三个日志
面板都有「档位」这件事，而**真正被各写一遍的是加宽档**：`LogPanel` /
`GlobalStepLogPanel` / `WorkflowRunLogModal` 三份**逐字同形**：

```tsx
/* 三份各写一遍 */
const [wide, setWide] = useState(false);
popupClassName={wide ? W.width : W.base}                       // ← ①
className={`…h-[85vh]… ${wide ? W.width : W.base}`}            // ← ② 同一文件里再来一遍
<Button onClick={() => setWide((w) => !w)} title={wide ? "收缩" : "加宽"}>
  {wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
</Button>
```

三份**共同欠着同一件事**：**「加宽」这个选择没有任何记忆**。用户把执行日志
加宽、关掉、再打开 —— 又变回窄档；三个面板都是如此。而这**不是「设计如此」**，
是三份实现都只写了 `useState`、**没有人负责持久化**。

> 与 `ui/dialog-width`（§16.2.4.11 那批）的分工：那个模块管的是**「宽度怎么写
> 才生效」**（`w-*` 而非 `max-w-*`，ISSUE #720 的静默失效）；本模块管的是
> **「加宽这个动作」**本身。两者相邻但不是同一件事 —— 前者是常量，后者是状态。

##### 出口：`~/components/ui/wide-panel` 的 `useWidePanel` / `WidePanelToggle`

- `useWidePanel(id, widths, defaultWide?)` → `{ wide, toggle, set, widthClass, toggleLabel }`；
  `id` 是**记忆的键**（必须跨挂载稳定：面板 id，不是组件实例）；
- `widthClass` 一处给出当前档位的宽度类 —— 同一文件里那两处三元从此不可能
  不一致（收口前它们是分开写的，改一处漏一处就是「弹窗外壳宽了、内容没宽」）；
- `toggleLabel` 一处给出文案，`title` 与 `aria-label` 同源（改名不会漏一处）；
- **记忆**按 `id` 落 `localStorage`，并走「模块级 store + `useSyncExternalStore`」
  —— 与 `useCanvasSettings` 同一套机制。不用纯 `useState`，是因为同一面板
  可能同时挂两份实例（按钮在标题栏、面板体在 Portal 里），纯 `useState`
  会让两边各有一份真相。storage 不可用时**静默降级**（记忆是增强，不是功能）。

##### 判据：P15（硬闸）

`check-ui-primitives.cjs` 新增 **P15**（`HARD_GATE_RULES`，不进基线）：视图里的
`<flag> ? <X>.wide : <X>.base` 三元。**不能数 `useState(false)`** ——
那会把正常的弹窗开关全算进来（反面用例钉住这一条）。

##### 画布侧栏那条账的现状（**结论对、理由要更正**）

「收起 → 窄条」这件事在画布侧栏**还没发生**：`ProjectCanvas` 的侧栏是
`CanvasPanelToolbar` + 两个固定宽面板（`MaterialLibraryPanel` /
`HistoryPanel` 都是 `w-[ 360px ] shrink-0`），工具栏的「收起」是把它整体
`activePanel === null` 掉（浮回画布左侧）。**没有宽度拖拽、也没有折叠态记忆**。

所以这条的一半是**已经存在的重复**（上面三个日志面板的加宽档，本批已收口），
另一半是**尚未发生的选型**（侧栏的可变宽 + 折叠记忆）—— 后者不是「治理一份
重复实现」，而是「要不要给侧栏加一条可变宽交互」这个设计决定。写在这里，
免得下一轮再把它当成一个「重复实现」去找。

#### 16.2.4.19 「给一段异步动作配进度」有十份写法（P16 硬闸）

§16.2.4.18 收尾时留了两个问法，第一个是**「谁在给一段异步动作配进度」**
（`useSimulatedProgress` 与 SSE 的进度条各自造一份「不确定 / 确定」的换算，
而 `ui/progress` 就在库里）。

按形态扫下来，全库有 **10 处**各写一遍「track + 内层 `width: X%` + 百分比文字」，
而**写法分四派**：

| 落点                                                              | 写法                                        | 缺的是哪一条                 |
| ----------------------------------------------------------------- | ------------------------------------------- | ---------------------------- |
| `VideoStudio.parts` / `ShotStudio` / `WorkshopEncapsulationPanel` | `Math.max(4, progress)`                     | 一个**可见下限**             |
| `StoryboardPlanner.parts`                                         | `p?.pct ?? 0`                               | 「还没报进度」被压成 0%      |
| `HistoryTaskCard`                                                 | 直接 `${progress}%` + `Math.floor` 另算一处 | 不夹取、算了两次             |
| `CustomNodesSettings/SettingsParts`                               | `Math.min(100, (done / total) * 100)`       | 自己算比例、不确定态手写条纹 |
| `FilmStudio` / `WorkflowCanvasNodePreview` / `WorkshopHeader`     | 直接 `${x}%`                                | 不夹取                       |

四派都编译、都运行、类型都对 —— 差别只在几个**语义决定**上：

- **0% 要不要留一格**？`Math.max(4, 0)` 会把「还没开始」画成跑了 4%；
  而另外六处 0% 就是空条。两者各自看着都「没毛病」，全库一起才看得出
  是**同一个决定写了两遍相反答案**。
- **超量要不要夹取**？接口 / SSE 给的数不可信，`120` 会溢出容器（多出来的
  一截被 `overflow-hidden` 吃掉，看起来是满的；但 `-1` 会让宽度为负）。
- **总数未知算 0 还是算不确定**？`ParseProgressBanner` 那处是**唯一想清楚了的**
  —— 它用手写 CSS 条纹表达「在跑但不知道还剩多少」；其余各处的初态一律
  画成 0%，看起来像「卡住没动」。
- **a11y 语义谁给**？10 处里**只有 2 处**声明了 `role="progressbar"` 与
  `aria-valuenow`，其余 8 处对读屏器完全不可见。

##### 出口：数值侧 `~/lib/progress` + 形态侧 `~/components/ui/progress-bar`

这件事**必须分两个出口**，因为两半的消费方不同：

- **数值**（`~/lib/progress`）由视图层**与 `src/lib` 两侧共用** ——
  `comfyui/executor-ws` 落库、`project-canvas/canvas-api` 透传、
  `workshop/generation-client` 转发都要
  「值 / 上限 → 百分比」。两侧口径不一致就会出现「界面卡在 100%
  而数据库还在涨」。所以它进 `DOMAIN_EXEMPT`（与 `format-bytes` /
  `display-value` / `list-filter` 同款：唯一持有者 + 任何域消费的顶层单例）。
- **形态**（`ProgressBar`）只服务视图，是 `ui/` 基元。

| 导出                              | 承载的口径                                                              |
| --------------------------------- | ----------------------------------------------------------------------- |
| `clampPct(n)`                     | 夹取到 `[0, 100]` **并取整**；非有限数 → 0（此处是「确定值」语义）      |
| `toPct(done, total)`              | 比例 → 百分比；**分母不可用 / 分子非有限 → `null`（不确定态）**，不是 0 |
| `pctToWidth(pct, { minVisible })` | 百分比 → 宽度；**`minVisible` 只抬非零值**（0 恒为 0）                  |
| `PROGRESS_MAX`                    | 上限 100（唯一常量）                                                    |

`ProgressBar` 的 `value` 直接吃 `number | null`：`null` 渲染滑动条纹并
给 `aria-valuetext="进行中"`（**不给 `aria-valuenow`** —— 不确定的进度不该
被读成一个数），确定值则给 `role="progressbar"` + `aria-valuenow`。
填充观感的差异（品牌实心 / 渐变）走 `fillClassName`，不由调用处重画轨道。

**条上没字时要给 `ariaLabel`**（可选）。工坊顶栏的健康度是「一段一根细条」的
分段形态，条上没有可见文字，读屏器只剩一个数字、说不出这是哪一段。注意
`label` 替代不了它：`label` 渲染出来的那行文字与 ARIA 宿主（`Root`）是兄弟节点，
不构成命名关系。不传时不写 `aria-label` 属性，既有消费点的 DOM 一字不变。

> **与 `ui/water-fill-progress` 的分工**：那是「水逐渐装满」的**覆盖层**
> （`absolute inset-0`，水位是 `height` 而不是 `width`，还有正弦波水面），
> 是另一种视觉形态，不是同一条账。它自己也改用 `clampPct` 取数值。

##### 判据：P16（硬闸）

`check-ui-primitives.cjs` 新增 **P16**（`HARD_GATE_RULES`，不进基线）：视图里的
`style={{ width: \`${…}%\` }}`。

⚠️ **锚点取「自己按百分比摆宽度」这个动作本身**，不取 `rounded-full` / `bg-primary`
（那会把所有圆角元素与按钮都算进来），也不取 `role="progressbar"`（收口前
10 处里只有 2 处有它 —— 拿它当判据，被拦下的永远是合规者）。反面用例钉住
`style={{ width: "280px" }}`（定宽是布局，不是进度）。

#### 16.2.4.20 「把一个对象渲染成键值行」有五份写法（P17 硬闸）

第二个问法：**「谁在把一个对象渲染成键值行」**
（`HistoryDetailModal` 的参数表、`WorkflowNodeJsonPopover` 的 JSON 视图、
`StepLogCache` 的字段块，三处各自拼「标签 + 值 + 空值占位」的行）。

按形态扫下来，全库有 **5 处**各写一遍这样的行，而**布局语言有四种**：

| 落点                              | 形态                                                                   |
| --------------------------------- | ---------------------------------------------------------------------- |
| `ProjectOutputs` 的参数表         | 行内左右分布 + 隔行底色 + 外层圆角边框                                 |
| `HistoryDetailModal` 的生成参数卡 | 网格卡片 + 标签在值左侧 + 行下 `hint`                                  |
| `HistoryDetailModal` 的参数表     | HTML `<table>` 两列（左列等宽截断，但用的是 `<td>` —— **语义是空的**） |
| `HistoryDetailModal` 的生成参数卡 | 网格 + 标签在值**上方**                                                |
| `BrowserStatusBar` 的显存 / 内存  | 行内 `标签 + 值 + 尾注`（三份逐字同形）                                |

`HistoryDetailModal` 两处还各写了一份**逐字相同**的「值怎么成文本」三元：
`typeof v === "string" || typeof v === "number" ? String(v) : JSON.stringify(v)`。

> **「空值显示什么」不在这条账里** —— 它早由 `~/lib/display-value` 的
> `displayValue` 收口（P8，见 §16.2.4.11）。也就是说剩下的只有**布局**这一层
> 没有被说出来：同一行键值有四种布局语言，改一处对齐/密度要改五遍。

##### 出口：`~/components/ui/key-value-rows` 的 `KeyValueRows`

`items: KeyValueItem[]` + `layout`（四种）：

- `rows`（缺省）：一行一对，标签左、值右，值走等宽字体；`bordered` 加外框、
  `striped` 加隔行底色。对应 `ProjectOutputs` 那张表。
- `stacked`：标签在值**上方**，多列网格（`columns`）；`hint` 落在值下面一行。
  传 `itemClassName="flex-row items-baseline"` 可改回「标签在值左侧」
  （`HistoryDetailModal` 的生成参数卡）。
- `table`：**真正的 `<table>`**，`<th scope="row">` 声明行表头（读屏器读得出
  「哪个标签对应哪个值」）。对应 `HistoryDetailModal` 的参数表。
- `inline`：`label value` 挤在一行不换行的内联项。对应 `BrowserStatusBar`。

`value` 与 `raw` 二选一：`value` 是已渲染节点（含徽章 / 链接），`raw` 交给
`displayValue` 处理缺值。`key` 也可以是节点（`WorkshopEncapsulationPanel`
的「口一览」行，键里带两个条件徽标）。**「取哪些字段」是域判据，留在调用处**
（如 `history-detail-derive` 的 `deriveParamRows`）—— 出口只做可机器判定的那一半。

顺带收掉一处同源重复：`HistoryDetailModal` 两处那份**逐字相同**的值 → 文本
三元，收进 `history-detail-derive` 的 `kvValueText`。

##### 判据：P17（硬闸）

`check-ui-primitives.cjs` 新增 **P17**（`HARD_GATE_RULES`，不进基线）：一个
muted / faint 色的**标签叶子元素**，紧随其后（160 字符内）出现**值的渲染器**
（`displayValue(` / `JSON.stringify(` / `typeof x === "string"`）。

⚠️ **两个条件必须同时成立**：只有标签 → 到处都有的小标题；只有值渲染器 →
JSON 气泡 / 预览。窗口取 160 字符 —— 实测 400 字符会把环形进度的
「进度」标签与下方 SVG 连上（误报）。

⚠️ **已用 `KeyValueRows` 的文件直接跳过**：它的标签 / 值节点是作为 `items`
传进去的，形态判据会把它们连起来误报（`WorkshopEncapsulationPanel` 的键
节点里有个 muted 色的口 id span）。与 P13「更差的那种写法也要数」是同一枚
硬币的两面 —— 判据要覆盖所有不合规的写法，也要**一个都不误伤**合规的。
反面用例钉住「只有小标题、没有值」的行。

#### 16.2.4.21 「渲染一张可能失败的媒体图」有十八份写法（P18 硬闸）

延续「按形态找，不按函数名找」的问法（§16.2.4.6 末的口径）：这一轮问的是
**「谁在渲染一张图 / 视频，而它可能加载失败」**。

全库 **18 个文件**各自裸写 `<img>`，而**失败这一侧有四种写法、四种后果**：

| 落点                                   | 失败时怎么做                                 | 后果                                                                       |
| -------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| `HomePage` 项目缩略图                  | `event.target.style.display = "none"`        | 直接改 DOM、绕过 React；失败那格**留下空洞**（`gap` 还在，缩略图条少一块） |
| 已删的训练工作室数据集缩略图           | `style.visibility = "hidden"`                | 同上，只是换了个属性名                                                     |
| `WorkflowImagePreview`                 | 自持 `useState(failed)` + 「图片不可用」方块 | 写法对，但这段状态机在每个落点重写一遍                                     |
| `SettingsPrimitives.FieldImagePreview` | 同上，换成长文案                             | 同上                                                                       |

而**另外 14 处压根没有兜底** —— `<img>` 失败就交给浏览器画破图图标
（Chrome 的碎图片 + `alt` 文本），在深色面板上尤其难看。还有一处不一致：
18 个 `<img>` 里只有 **2 个**写了 `loading="lazy"`、**1 个**写了 `decoding`。

也就是说 —— **「图片挂了会看到什么」取决于它是从哪个面板渲染出来的**，
而且没有报错、没有告警、tsc / eslint 也都不看。这类差异只能靠「同一件事
只允许一处实现」从结构上消除。

##### 出口：`~/components/ui/media-thumbnail` 的 `MediaThumbnail`

- **形态**由出口给：`<video>` 就地播放（`playsInline` / `preload="metadata"`）、
  其余走 `<img loading="lazy" decoding="async">`；
- **失败兜底**由 `fallback` 决定形态：缺省 `"placeholder"`（中性占位，继承
  调用处的盒子 —— 所以**不跳布局、不留空洞**）、`"none"`（宁缺勿错，整格不渲染）、
  或一个自定义节点（`SettingsPrimitives` 给的是「怎么换掉这个地址」的可行动文案）；
- **`as`** 覆盖后缀推断：`ResultCard` 的 `mediaType` / `kind` 已判过是视频，
  而 ComfyUI 某些节点把视频帧存成 `.png` —— **语义判断优先于后缀推断**，
  出口自己判后缀但**不推翻**调用处已经知道的答案（这条是迁移时被既有用例
  抓出来的：`ResultCard.test.tsx` 的「mediaType=video 强制走视频分支」当场转红）；
- **`src` 变化重新给机会**：列表复用同一组件实例时，上一张图的失败不该传染
  给下一张（收口前各落点自己管这一条，漏掉的就会「换图仍是破图」）。

迁 **18 个文件**：`HomePage` / `WorkflowImagePreview` /
`SettingsPrimitives` / `ModelCard`（失败落回与「没有封面」同一个渐变底）/
`ResultCard` / `ProjectOutputs` / `ContentAssetNode`（×3）/ `FilmStudio` /
`VideoStudio.parts`（×2）/ `ShotStudio` / `FinalComposer`（×2）/
`CharacterPortraitStudio` / `StoryboardPlanner.parts` /
`WorkshopEncapsulationPanel` / `WorkflowCanvasNodePreview` /
`me/works/page.tsx` / `UsageTestDialog`。

##### 判据：P18（硬闸）

`check-ui-primitives.cjs` 新增 **P18**（`HARD_GATE_RULES`，不进基线）：视图里
出现 `<img` 或 `<video` 标签。

⚠️ **锚点取标签，不取 `onError=`**：单看 `onError=` 会漏掉那 14 处**压根没有
兜底**的 `<img>` —— 而「没有出现 onError」正是这条账里更差的那一半。反面用例
钉住「用了 `MediaThumbnail` 的文件不误伤」，并**显式覆盖「带自己的 onError
兜底」那一半**（它也是四份写法之一，不能因为是「更完整的那种」就放过）。

#### 16.2.4.22 「把一张媒体图变成可拖拽源」有四处逐字相同（P19 硬闸）

同一个「按形态找」的问法换到**拖拽**上问：**「谁在把一张图变成可拖拽的源」** ——
注意按 `draggable` 找会把 React Flow 节点与表单行排序一起算进来（那些是
**组件内**拖拽），所以锚点要取**跨组件**的那个特征。

`HistoryPanel`（网格 / 列表两个视图）与 `MaterialLibraryPanel`（同两个视图）
里，这段代码**逐字重复了四遍**：`draggable` + 一个 `onDragStart`（内部
`dataTransfer.setData` 本项目自定义 MIME、载荷是 `{ url, displayName, mediaType }`
的 JSON、再把 `effectAllowed` 设成 `"copy"`）+ 写死
`cursor-grab active:cursor-grabbing` 的类名拼接。

四处都编译、都运行、类型都对，而**真正的病灶不在重复**：

1. **跨组件的契约靠手抄**。消费端 `use-canvas-drop` 里 `MediaDropPayload` 只有
   `JSON.parse(raw) as MediaDropPayload` + 一个**类型断言** —— 源端少写一个字段、
   把 `mediaType` 写成别的名字，编译期一个字都不会说，运行时是一次**静默丢投**
   （拖到画布上什么都不发生，也没报错）。收口后两端由**同一份 `MediaDragPayload`**
   约束：落点的 `MediaDropPayload` 就是它加上 `position`。
2. **`displayName` 的推导各写各的**。`HistoryPanel` 用
   `task.cover.split("/").pop() ?? task.id`、`MaterialLibraryPanel` 直接用
   `item.name` —— 都对，但「文件名从路径里怎么取」这件事又多了两份实现。现在由
   出口的 `displayNameFromUrl` 给缺省（剥查询串 / 锚点后取最后一段，**空段回退
   原串**而不是给一个看不出来的空名字），调用处要自己的名字就显式传。
3. **可拖 / 不可拖的判据散在两处**（`isDraggableCover(task)` 与
   `item.kind === "image" || item.kind === "video"`）。四处都是「`draggable`
   一个判据、光标类另一个判据」，改一处漏一处；出口把它们收成「可拖才有光标」。

##### 出口：`~/components/ui/media-drag-source` 的 `mediaDragSourceProps`

`mediaDragSourceProps({ url, displayName, kind, canDrag, className })` 返回
`{ draggable, onDragStart, className }`，调用处**整份**摊到元素上（只摊一半
就是此前四处那副样子）。`MEDIA_DRAG_MIME` 与 `MediaDragPayload` 也在这里导出 ——
**源端与落点共用一份**。

它是**纯函数而不是 hook**：只做「给定这张图，产出该摊在元素上的属性」，
没有状态也没有订阅，而调用点都在 `Array.map` 的回调里 —— 那里不能调 hook，
硬做成 hook 会逼着每个列表项先拆成一个组件（那是纯粹的噪音）。

##### 判据：P19（硬闸）

`check-ui-primitives.cjs` 新增 **P19**（`HARD_GATE_RULES`，不进基线）：视图里
出现 `setData("application/x-comfyapp-media"` 这个**自定义 MIME 的字面量**。

⚠️ **只数这个 MIME，不数 `draggable`**：React Flow 节点与表单行排序都是组件内
拖拽，它们不跨组件、也不带这个 MIME，不该走本出口。反面用例钉住它们放行。

#### 16.2.4.23 「注册一个全局快捷键」有六处写法（P20 硬闸）

第三个问法：**「谁在注册一个全局按键监听」**。全库 **6 处**各自
`addEventListener("keydown", handler)` + 手写清理，写法看着像，**判据却各不相同**：

| 落点                                  | 修饰键判据                                  | 输入焦点过滤                           |
| ------------------------------------- | ------------------------------------------- | -------------------------------------- |
| `LogProvider`（Ctrl+Shift+L）         | `ctrlKey && shiftKey` —— **没写 `metaKey`** | 无                                     |
| `UpdateCheckProvider`（Ctrl+Shift+U） | 同上 —— **没写 `metaKey`**                  | 无                                     |
| `json-viewer`（⌘/Ctrl+F）             | `metaKey \|\| ctrlKey`                      | **无** —— 在别的输入框里也把 ⌘F 抢走   |
| `ScriptMarkdownEditor`（⌘/Ctrl+S、Z） | `metaKey \|\| ctrlKey`                      | 无（它自己就是编辑器，正好需要不过滤） |
| `MessageCenterPanel`（Esc）           | —                                           | 无                                     |
| `WorkshopHeader`（Esc）               | —                                           | 无                                     |

也就是说 —— **「这个快捷键在 mac 上能不能用」取决于它是哪一处写的**：
前两处按 ⌘ 没有任何反应，而用户不会认为「这个应用没有这个快捷键」，只会认为
「它坏了」。这类差异没有报错、没有告警、tsc / eslint 都不看。

##### 出口：`~/components/ui/use-hotkey` 的 `useHotkey`

`useHotkey(spec, handler, options)`，四件此前各处写不全的事：

1. **`mod` 是跨平台的**：同时接受 ⌘（macOS）与 Ctrl（其它平台）。显式
   `ctrl: true` / `meta: true` 仍可用，但那是「刻意只在某一个键上成立」——
   要在调用处写明理由；
2. **`enabled`**：不满足条件时**不注册**，而不是注册了在 handler 里 early return
   （后者会在别的 handler 都跑完之后才轮到它，顺序不可控）；
3. **`filterInput`**（默认开）：焦点在输入框 / 文本域 / contenteditable 里时不触发。
   这条正是 `json-viewer` 缺的那半 —— 而 `ScriptMarkdownEditor` 是它的**反例**：
   本组件是一整块全屏编辑器，主体就是 `<textarea>`，默认过滤会把 ⌘S / ⌘Z 全部
   挡死，所以那两处**刻意**传 `filterInput: false`（写明了理由）；
4. **`preventDefault`**（默认开）：命中时阻止浏览器默认行为（⌘S 会弹「保存网页」）。

`matchesHotkey` 单独导出，判据是**declared 只约束声明了的东西**：主键相等后，
每个显式声明的修饰键都必须按下、每个未声明的都必须没按。未声明的必须没按
是关键 —— 否则一个不声明修饰键的 `keydown` 会把别的组合键一起吞掉。
`Escape` 也照这条规则（`shift` 一起按就不算命中），因为它是「退出」，
不该在用户同时按着修饰键时静默失效。

##### 判据：P20（硬闸）

`check-ui-primitives.cjs` 新增 **P20**（`HARD_GATE_RULES`，不进基线）：视图 /
逻辑层里出现 `addEventListener("keydown"`。

⚠️ **锚点取「挂 keydown」这个动作，不取 `metaKey`**：单看 `metaKey` 会漏掉那两处
**完全没写 `metaKey`** 的 —— 而它们才是这条账里更差的那一种（与 P13「更差的
那种也要数」同源：判据漏掉更差的写法时，被拦下的永远只是合规者）。反面用例
钉住「只判 `ctrlKey`（mac 上没反应）」这一种也能数到。`ui/` 自身豁免
（`use-hotkey` 就要挂 `keydown`）。

#### 16.2.4.24 「谁在给一段滚动内容做跟随底部」有四处写法（P21 硬闸）

延续「按形态找，不按函数名找」的问法（§16.2.4.6 末的口径）：这一轮问的是
**「谁在让一段滚动内容跟随底部」**。

全库 **4 处**各写一份「内容一变就把 `scrollTop` 设成 `scrollHeight`」，写法
看着都对，**判据却各不相同**：

| 落点                                      | 贴底时机                                       | 「跟随态」怎么算                                           |
| ----------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------- |
| `RuntimeLogBox`（设置页运行日志）         | `[log.text, follow]` 变化                      | `scrollHeight - scrollTop - clientHeight < 32`             |
| `GlobalStepLogPanel`（画布步骤日志）      | `[logs, filter, autoscroll]` 变化              | 只有一个 `autoscroll` 布尔，**没有「用户上滚即退出跟随」** |
| `WorkflowRunLogModal`（工作流库运行日志） | `[logs.length, filter, autoscroll, open]` 变化 | 同上                                                       |
| `AgentOverlay`（工坊对话）                | `[messages, busy]` 变化                        | **连开关都没有**，永远强行贴底                             |

也就是说 —— **「用户往上滚会不会被拽回去」取决于看的是哪一个面板**：
`RuntimeLogBox` 会退出跟随并给出「恢复自动滚动」按钮，另三处会把用户按回
底部（`AgentOverlay` 里读不到上一句 AI 回复，滚上去立刻被拉回）。这类差异
没有报错、没有告警，tsc / eslint 也都不看。

##### 出口：`~/components/ui/use-scroll-follow` 的 `useScrollFollow`

三件此前各处写不全的事：

1. **贴底阈值只有一处**（`NEAR_BOTTOM_PX`，默认 32）—— 它是「离底多近仍算
   还在跟随」的唯一出处，此前在两个文件里各写一份；
2. **跟随态是 hook 的输出**（`following`），不是调用处自己算的布尔。给了它
   才能在界面上给出「已暂停跟随 · 回到最新」这类**用户可见出口**（硬规则 4），
   否则用户只会觉得「日志不刷新了」；
3. **受控模式**（`following` + `onFollowingChange`）让同一份跟随态跨多个滚动
   容器共享 —— `RuntimeLogBox` 的小窗口与全屏各挂一个实例，切进去时应仍是
   「已暂停」，两个实例不能各判各的。

`AgentOverlay` 是本批唯一**新增可见出口**的落点（此前连「已暂停跟随」这个
状态都不存在，自然也不会有按钮）。

⚠️ **不接管虚拟化面板的贴底**：`LogPanel` 的贴底按「位置表」算目标行
（`log-virtual` 的 `pinPlan` / `pinScrollTop`），语义是「钉住已读水位」而不是
「滚到最底」—— 两者不是同一件事，别把它改成本 hook 的调用方。

##### 判据：P21（硬闸）

`check-ui-primitives.cjs` 新增 **P21**（`HARD_GATE_RULES`，不进基线）：视图里
出现 `scrollTop = …scrollHeight` 这个**赋值形态**（两侧都要）。

⚠️ **只数这个赋值**：单看 `scrollHeight` 会把 `log-virtual` 的贴底算术
（只**读**几何、不改 DOM）与 textarea 自动增高（写的是 `style.height`）一并
算上 —— 它们都不是「贴底」这个动作。

⚠️ **扫描面只到 `src/**`，启动页是它的盲区**（ISSUE #1290 的教训）：P21 数的是
TS/TSX 视图，而 **`public/{{shell.splash}}`（启动页源，编译期内嵌进壳）也是「视图」**——
它那份 `renderLog` 曾经无条件 `logPanel.scrollTop = logPanel.scrollHeight`，
用户每 1.5s 的轮询刷新就被拽回底部，既没有门禁看着、也没有用例跑过它的脚本。
**新增/改动内嵌页面（splash 与将来任何 `frontendDist` 里的 HTML）里的滚动、表单、
外部导航时，按 P21/P22/P23 的同一条口径自查**，并配一个真跑那段脚本的用例
（`tests/splash-log-scroll-follow.test.ts` 是现成范式：jsdom 里求值内联
`<script>`、量几何、断言行为，而不是拿正则凑源码形态）。修法见 07 §7.18.6。

#### 16.2.4.25 「谁在触发一次系统文件对话框之外的外部动作」（P22 硬闸）

第二个问法：**「谁在把控制权交给外部程序」**（浏览器 / 文件管理器 / 更新器）。
「打开一个外部目标」这件事在库里散成 **三族写法**，而**结果怎么变成用户可见
反馈**各判各的：

| 落在哪                                                                      | 形状                                                                                          |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 交给系统默认浏览器（`setting.openExternal` / `comfyOpen` / `dbStudioOpen`） | 三处调用点各自拼「调 tRPC → `result.ok ? ok : err` → `catch → errorMessage(error, "…失败")`」 |
| 打开本机目录（`comfyapp://` 自定义协议）                                    | 只有一处，但带着一段**别处完全没有**的探测逻辑                                                |
| 触发应用自更新 / 重启（Tauri updater）                                      | 结果形状是 `{ triggered, detail }`，与 ①② 的 `{ ok, detail }` **字段名不同**                  |

三件收口前的实情：

1. **结果字段不统一** —— 调用点得自己记得「这个动作读 `ok`、那个读 `triggered`」，
   记错的那一处会把成功读成失败（或反之）；
2. **空目标只有一处拦过** —— `openExternal` 端点的入参是 `z.string().url()`，
   其余落点把空串原样发给服务端，用户看到的第一句话是 zod 的英文报错；
3. **失败方式在别的落点根本不存在** —— `comfyapp://` 的「协议助手没注册」是一个
   只有那一处能表达的状态。不判它的话，「点了打开目录什么都没发生」在界面上与
   「打开成功」长得一模一样（**静默失败**）。

##### 出口：`~/lib/external-open` + `~/components/ui/use-external-action`

- `~/lib/external-open`（**纯逻辑**，不依赖 React）：`ExternalTarget` 目标类型、
  `toExternalResult` 结果归一（吃掉 `ok` / `triggered` 的形状差异）、
  `isEmptyTarget` / `emptyTargetText`（空目标四类文案）、`externalFailureText`
  （失败文案的唯一拼装处）、`detectFolderHelper`（协议助手探测：导航后窗口内
  失焦 → `handled`，否则 `missing`）。
- `useExternalAction`：**执行态样板** —— 空目标在发起 IO 之前拦、结果归一、
  `catch` 走 `errorMessage` 兜底、`busy` 用**同步 ref** 判重入（同一次事件循环里
  连点两下时 `setBusy(true)` 还没提交，状态读不出来 —— 那正是双击发两次请求的
  成因）、可选 `guard` 域判据（如「先 refetch 判断是否在运行」）。
- **反馈通道由调用处注入**（设置页用整页提示条、历史详情用 toast）—— 那是
  调用处的表现层选择，不是本出口的判据。

##### 判据：P22（硬闸）

`check-ui-primitives.cjs` 新增 **P22**（`HARD_GATE_RULES`，不进基线）：视图里
出现 `window.location.href =` —— 本项目唯一实例是 `comfyapp://` 打开目录。

⚠️ **不数对内的路由跳转**：那在 App Router 里走 `router.push`（`next/navigation`），
不是同一个形态；也不数与文件选择相关的 `input.click()`（那是 P7 的账）。
调用处「调 tRPC 打开浏览器」在形态上判不出来 —— 那一侧由出口契约
（`tests/ui-primitives-coverage.test.ts`）反着钉。

#### 16.2.4.26 「谁在做『标签 + 输入 + 校验错误』的表单行」有十五处写法（P23 硬闸）

第三个问法：**「谁在写一行表单」**。全库 **15 处**各写一份「`<label>` + 控件」，
三件套一样、**四套度量语言**：设置页 `text-ink/80 mb-1.5 block text-sm`、
工作流导入 `text-xs`、
工坊适配器 `text-[10px]`。

而**真正的病灶不是字号不一致**，是三件事在不同落点被漏掉：

| 缺的是哪一件                        | 收口前实情                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `htmlFor` / `id` 关联               | 15 处里**没有一处**把 `<label>` 与控件关联（点标签不聚焦输入框；读屏器把标签读成孤立文本）                    |
| `aria-invalid` + `aria-describedby` | 只有 **1/15** 处写了 `aria-invalid`、**没有一处**把错误文案关联给控件 —— 读屏器不知道「这个框是错的、错在哪」 |
| 错误行的位置                        | 当时有一处只报**一句整表文案**（挂在提交按钮上方），改了下面某一行也**没有任何标记**指出是哪一行错            |

##### 出口：`~/components/ui/form-field` 的 `FormField`

三件一次给全：**`htmlFor` 由 `id` 派生**（不给则 `useId` 兜一份）、
**错误态自动上 `aria-invalid` 与 `aria-describedby`**（两个属性同源，调用处
不可能只写一个）、**错误行有稳定 id**。

它**不接管控件**：`children` 是任意节点，要拿 ARIA 用 render-prop 形式
（`{(a11y) => <Input {...a11y} />}`）—— 硬包一层 `<Input>` 会把 `SelectMenu`
这类非 input 控件挡在门外。它**不判校验**（字段级纯函数住
`~/lib/<domain>/*-schema.ts`，见 §16.2.4.8）、也**不管布局**（整行外边距由
调用处给）。

两条明确的边界：

1. **「整块可点的开关行」不是这个形态**（`<label className="flex cursor-pointer
   items-center justify-between">` 包住一个 `<Switch>`）：标签与控件**并排**、
   点哪都切换，套上块级标签行会改掉那条排布（§16.2.4.2 第 9 条）。
   `CanvasSettingsPanel` 的 `SliderRow` 同理（标签与**实时读数**并排），
   已按 `EXEMPT_FILES` 显式登记并写明理由。
2. **「无单一控件」的行可以做纯标签行** —— `children` 可省略，`hint` 承载
   说明文字（工坊「提供方 / 出场角色」这类二选一按钮组、设置页「请求体额外
   字段」这类行编辑器）。

##### 16.2.4.26.1 `htmlFor` 只在 render-prop 形态下兑现（`check-form-field-wiring.cjs`）

上面那句「要拿 ARIA 用 render-prop 形式」是一条**能力说明**，不是一条**纪律** ——
而两种调用形态长得很像，第二种静默地只兑现一半：

| 调用形态                            | `fieldId` 去了哪                                                                    | 后果                                                                   |
| ----------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `{(field) => <Input {...field} />}` | 由调用处 spread 到控件上，`<FieldLabel htmlFor={fieldId}>` 指得着                   | 点标签聚焦控件、读屏器读出「标签 + 控件」                              |
| `<Input />`（普通子节点）           | 谁都没拿到 —— `fieldId` 由 `useId()` 兜底生成，`htmlFor` 指向 **DOM 里不存在的 id** | 点标签不聚焦；读屏器读到的是一段**孤立标签文本**，控件本身没有可访问名 |

第二档正是本节开头那张表里「`htmlFor` / `id` 关联 —— 15 处里**没有一处**做过」
那个病灶的**同形复发**，只是换了个位置：从「各写一份标签行」挪到「用了 `FormField`
但没接 `a11y`」。而且**没有任何东西会报** —— `jsx-a11y/control-has-associated-label`
只认**同一 JSX 子树**里的可见文本，被 `<FormField>` 包一层再传进去的控件不在它的靶子里。

判据 `scripts/gates/check-form-field-wiring.cjs`（进 pre-commit 的 D 组）：**棘轮**，
基线 `scripts/gates/.form-field-wiring-baseline.json`（只许降，`--update` 拒绝上涨）。
这一批收口前实测 **35 处** plain-children 站点，其中 **22 处是真控件**
（收口后归零，基线只剩 3 处合法形态）。

```tsx
// ❌ 箭头悬空：fieldId 谁都没拿到
<FormField label="镜头名称">
  <input value={v} onChange={…} />
</FormField>

// ✅ a11y 落到控件上
<FormField label="镜头名称">
  {(field) => <input {...field} value={v} onChange={…} />}
</FormField>
```

**三条边界**（都由 `tests/form-field-wiring-gate.test.ts` 的 14 条自测钉着）：

- **不带 `label` 的站点不是靶子**：`label` 不给、或给成 `{null}` 时 `FormField`
  不渲染标签行（`label != null` 才渲染），没有箭头可悬空；
- **「标签行只作小标题」是合法形态**：控件是**多个**按钮（工坊「提供方」的二选一）
  或纯展示节点（只读的枚举展示区），没有一个能被 `htmlFor`
  指到。这几处记在基线里，且 `FormField` 自己也兜住 —— 它**只在 `children`
  是函数时才给 `htmlFor`**，所以第二档不会留下悬空箭头；
- **子节点是「函数调用返回的节点」也算站点**（`{renderControl()}`）——
  它同样拿不到 `a11y`，要拿就得传函数本身。

##### 本批顺带修正的一条域判据

本批把一处「整表一句文案」的校验改成逐字段映射：校验函数里本来就有逐字段判据，
只是被压成了一句、挂在提交按钮上方。改成「字段 → 文案」的映射后视图逐行标红；
非字段错误（上传 / 网络等）单独收窄成一条通道。

##### 判据：P23（硬闸）

`check-ui-primitives.cjs` 新增 **P23**（`HARD_GATE_RULES`，不进基线）：视图里
出现**块级标签行 + 输入控件**（`<label className="…block…">` 且其后 400 字符内
出现 `<input` / `<textarea` / `<select` / `<Input` / `<Textarea` / `<SelectMenu` /
`<NumberField` / `<RangeSlider`）。

⚠️ **两个条件必须同时成立**：只判「带 `block` 的 `<label>`」会把「带只读徽标的
区块标题」与「可点开关行」一并算上；单看 `aria-invalid` 则会漏掉那 14 处
**完全没有** ARIA 标记的 —— 而它们才是这条账里更差的那一半（与 P13 同源）。

#### 16.2.4.27 「谁把用户选的文件读进来」有六处写法（P24 硬闸）

「同一件事的多种写法」的又一批。全库 **6 处**各写一遍「把 `File` 读成文本 /
data URL」，而差别不在「怎么读」，在**两个语义决定**上：

| 决定的               | 做法 A                                                                       | 做法 B                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **怎么读**           | `await file.text()`（4 处，自带 rejection）                                  | 手搓 `new FileReader()` + `onload`/`onerror` 包一层 Promise（2 处）                                                                             |
| **读到空算不算失败** | 抛 / 显式判空（`prepareLocalInputImage` 那侧靠调用方 `if (!dataUrl) throw`） | **把 `typeof result === "string" ? result : ""` 与「读失败」压成同一个 `""`** —— 另一侧落点连那一步都没有，把空串直接当成图片地址发给了上传接口 |

还有一处是**连失败通道都没有**的写法：`void file.text().then(...)` 没有
rejection 分支，读失败被整个吞掉 —— 用户看到的是「什么都没发生」。

也就是说：**「选了个读不了的文件」会怎么样，取决于它是哪个入口打开的**。

##### 出口：`~/lib/file-io` 的 `readFileAsText` / `readFileAsDataUrl`

两条通道依次尝试：`file.text()` → `FileReader`（与 `browser-io` 的剪贴板
「两条通道」同款取舍：老宿主上 `Blob.prototype.text` 可能不存在）。

**失败一律抛出**（不返回空串）—— `readFileAsText` 的空串是**真实内容**
（空文件），`readFileAsDataUrl` 的空值则**一定是失败**（data URL 不可能为空）。
两者分开表达，调用处不必自己反推。抛出的 message 是可直接展示的中文文案，
`cause` 保留原始错误。

与 `~/lib/browser-io` 的分工：那个管「把一段文本**送出去**」（剪贴板 / 下载），
本模块管「把用户选的东西**读进来**」。方向相反，所以是两个模块 ——
合成一个会让只读文件的调用处连带引入剪贴板实现（P5/P6 的判据也就分不开了）。

##### 判据：P24（硬闸）

`check-ui-primitives.cjs` 新增 **P24**（`HARD_GATE_RULES`，不进基线）：视图里
出现 `readAs*` 调用（`readAsText` / `readAsDataURL` / `readAsArrayBuffer` /
`readAsBinaryString`），或**像文件**的接收者上的 `.text()`（`file` / `files[0]` /
`input.files[0]`）。

⚠️ 两条边界都是踩出来的：

1. **`FileReader` 这个字面量不够用**：4 处用的是 `file.text()`，一个
   `new FileReader` 都没有 —— 只看它会把**多数落点**漏掉。
2. **`.text()` 也是 `fetch` 读响应体的方法**：接收者必须**像文件**
   （名字里带 `file`）才计，否则 `res.text()` 会被误判 ——
   `src/app/api/**` 另有整目录豁免（服务端拿不到 `File`）。
3. **不带 `await` 的 `.text()` 也要数**：那正是这条账里更差的一半（没有
   rejection 分支）。与 P13「更差的那种写法也要数」同源 ——
   判据漏掉更差的那一种，被拦下的就永远只是合规者。

#### 16.2.4.28 「在浏览器里持久一件小事」有十余处写法（P25 硬闸）

全库 **9 个文件**、十余处各写一遍「读 / 写 `localStorage`」（画布偏好、面板加宽档、
工作流运行态、尺寸预设、工坊草稿与项目索引、更新检测开关、工作流表单样式）。
它们的差别在**一个判据**上，而这个判据有三种写法同时在用：

| 怎么判「没有浏览器」                  | 用在哪                                                                                                                                                | 在隐私模式下的表现                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `typeof window === "undefined"`       | `WorkflowCanvasSettings` / `DimensionControl` / `StyleSwitcher` / `use-workshop-pipeline` / `wide-panel` / `workflow-run-store` / `size-preset-store` | **抛异常**（`window` 在、`localStorage` 存取被策略拒） |
| `typeof localStorage === "undefined"` | `canvas-store`                                                                                                                                        | 访问 `localStorage` 本身可能抛                         |
| 压根不判，只靠 `try/catch`            | `UpdateCheckProvider`                                                                                                                                 | 靠 catch 兜住，但判据与别人不同                        |

三者在 SSR、jsdom、隐私模式下**行为不同** —— 只判 `window` 的那几处，
外层 `try` 兜住的其实是「另一件事」（`JSON.parse` 失败），隐私模式下它们
会走到 `catch` 里当成「没有数据」。**看起来都对，行为不一样。**

另外两个语义决定各写各的：**坏数据算不算「没存过」**（`canvas-store` 回落默认值、
`workflow-run-store` 的 `hydrate` 静默丢弃）、**写失败谁来表达**（全部静默，
但理由各不相同，且**没有一处**把「这次没记住」告诉用户）。

##### 出口：`~/lib/browser-storage`

| 导出                                                         | 管什么                                                                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `hasBrowserStorage()`                                        | **两个判据都要**：`window` 判 SSR、`localStorage` 判隐私模式。访问 `localStorage` 本身可能抛，整段包在 try 里               |
| `readStorageItem` / `writeStorageItem` / `removeStorageItem` | 字符串键的读写删。写 / 删返回 `boolean`（让**在意**的调用处能表达「本次会话内有效但没记住」），不需要的丢弃返回值           |
| `readStorageJson` / `writeStorageJson`                       | JSON 键。`readStorageJson` 的第三个参数是**可选的窄化函数**（`Number.parseInt` / `raw === "preset" ? …`），省掉各处重写一遍 |

三条口径：**没有浏览器 = 没有这个键**（两种情况下调用处该做的事完全一样）——
需要区分时用 `hasBrowserStorage()` 单独判；**坏数据与「没存过」都回落默认值**
（这是全库既有写法的并集，让异常冒出去的那几处实际都在紧邻一层又接住了）；
**写失败静默**（记忆是增强不是功能），但返回 `false` 让在意的调用处能说。

> ⚠️ 判据取 `getItem` 的返回值、**不是**解析结果 —— 所以「键不存在」与
> 「键存在且值为 `null`」分得开。用 JSON 的落点存的都是对象 / 数组，
> `null` 从来不是它们的合法载荷，所以这条区分不会给调用处添分支。

##### 判据：P25（硬闸）

锚 `localStorage.getItem/setItem/removeItem/clear` 这个**调用形态**。
**不数 `typeof localStorage`**：那只是它的一个前置判据，而这条账里更差的
一半正是「压根没判」（与 P13 / P18 同源）。

#### 16.2.4.29 「在输入框里按 Enter 提交」有十一处写法（P26 硬闸）

全库 **11 处**各在 `onKeyDown` 里判键（模型标签新增与改名、画布缩放、
项目重命名、工作流标签、角色名、工坊项目标题、数值输入框、Agent 对话、
剧本导入 …）。而差别在**两个语义决定**上：

| 决定的                            | 写法 A                                                                 | 写法 B                                                                                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Enter 要不要 `preventDefault`** | 写了（6 处）                                                           | **没写（5 处）** —— 输入框在 `<form>` 里时 Enter 触发隐式 submit，「回车新增标签」变成「回车提交整页」。唯一没被波及的落点靠的是「它恰好不在 form 里」 |
| **Esc 取消要不要复位草稿**        | 复位（3 处：`editable-label` / `NodePreviewCard` 的兄弟写法 / 设置页） | 只关编辑态、草稿留在原值（「再点开看到上次输入一半的内容」）                                                                                           |

同一条账里还有**一族更差的写法**：**组合键不判 IME** —— `AgentOverlay` 的
「Enter 发送、Shift+Enter 换行」用中文输入法时，**拼音未上屏的 Enter 会被当成
发送**（把半截拼音发给 AI）。它在「两个决定的表格」里看不出来，
只有真去用中文输入法才会撞到。

##### 出口：`~/components/ui/use-enter-commit` 的 `enterCommit` / `isCommitKey`

形态取「返回 `onKeyDown` 属性对象」而不是 hook：调用点在 JSX 里，
`onKeyDown={…}` 拿到的是属性包（与 `mediaDragSourceProps` 同款 ——
硬做成 hook 会逼着每个调用点先拆组件）。

四件事一次给全：

- **`preventDefault` 恒开**（进 `<form>` 不会被连带提交）；
- **`onCancel` 给了才接管 Esc**（「只提交不取消」是合法形态，如「输入框 +
  添加按钮」）；
- **`ignoreIme` 默认开**：`nativeEvent.isComposing`（React 把合成事件的它透在
  `nativeEvent` 上）+ `keyCode === 229`（旧宿主上的等价信号）两条都判；
- **`excludeShift` 默认开**：Shift+Enter 是换行，不是提交。

##### 不在本出口范围内的那一类

**`role="button"` / `role="tab"` 元素在 `onKeyDown` 里复刻浏览器对原生按钮的
默认行为**（`ShellTabs` / `TitleBar` / `RgthreeBodies` / `MultiModeSelect`
选项行 / `NodePreviewCard` 头部，共 6 处）。那**不是**「输入框回车提交」，
要的是**用真正的按钮**：《Button》/ 原生 `<button>` 自带 Enter/Space。
本批顺手把其中两处改成基元（`RgthreeBodies` 的旁路开关 → `<Button variant="ghost">`，
`NodePreviewCard` 的折叠头 → `<Button variant="ghost" className="rounded-none …">`，
外观由 `className` / `style` 逐条接管，§16.2.4.2 第 9 条「渲染结果不变」）。
P26 因此**显式不数**「同一段里同时判了 `" "`（Space）」的块 —— 那是这类的签名。

##### 判据：P26（硬闸）

锚 `onKeyDown` 块里出现 `"Enter"` 判据，且**不是**「复刻按钮默认行为」
（同一段里不得出现 Space 键位判据）。够不着挂在 `window` / `document` 上的
全局快捷键 —— 那是 P20 的账（出口 `use-hotkey`）。

#### 16.2.4.30 「把一次异步动作的结果接到反馈通道上」有二十一处写法（P27 硬闸）

按形态扫描撞出来的第三批账。全库 **21 处**各写一遍同一段样板 ——
「置忙 → 调用 → 成功一句 / 失败一句 → `finally` 清忙」，而它对三件事各判各的：

| 决定的             | 写法 A                                                            | 写法 B                                                                                                                       |
| ------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **失败文案从哪来** | `errorMessage(e, "保存失败")`（设置页 12 处、工作流库、模型标签） | 一句写死的 `toast.error("删除失败")`（历史列表），或自己再抄一遍 `e instanceof Error ? e.message : String(e)`（另 **3 处**） |
| **反馈通道是谁**   | 整页提示条（设置页的 `showFlash`，带 `ok`/`err` 两态）            | toast（历史详情 / 工作流库）/ 行内 `setError`（模型标签）/ 工坊的 `setNotice` / 节点上的 `onFailed`（画布拖放）—— **四种**   |
| **成功要不要说**   | 给一句陈述（「已保存」「已删除任务」）                            | 给服务端返回的 `detail`（`result.ok ? "ok" : "err"` 配 `detail`）/ **成功静默**（列表刷新即结果）                            |

也就是说 —— **「这个动作失败了界面说不说、说什么」取决于它是哪一处写的**。
这类差异没有报错、没有告警（两种写法都合法、都编译）；更隐蔽的是**成功那一侧**：
「成功静默」与「忘了写成功分支」在代码上完全一样，只有把参数显式化之后才分得开。

还有一族**更差的写法**：非 `Error` 抛值。tRPC / fetch 的拒绝值不保证是 `Error`
实例，自己拼 `e instanceof Error ? e.message : String(e)` 的落点会把对象渲染成
`[object Object]` —— 用户看到的是一句看不懂的提示，而真实原因一个字都没带上。

##### 出口：`~/lib/async-action` 的 `runAsyncAction` / `toActionResult`

| 导出                            | 管什么                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `runAsyncAction(action, opts)`  | 跑一次动作 + 接反馈通道。返回 `{ ok, detail }`（**失败不抛**，调用处拿它决定要不要回滚乐观更新）                   |
| `toActionResult(raw, fallback)` | 任意形状 → `{ ok, detail }`（`{ok,detail}` / `{triggered,detail}` / 布尔 / `void` / **业务对象**五种，不抛即成功） |
| `ActionReport`                  | 通道的类型：`(kind: "ok" \| "err", detail: string) => void`                                                        |

三条口径：

- **失败文案一律走 `errorMessage`**（硬规则 4）：网络层原文（`Unexpected token '<'`）
  由 `~/lib/error-message` 翻译成人话，调用处不必再判一次；非 `Error` 抛值回落
  `failureText`（不给 `[object Object]`）；
- **成功文案三层优先级**：`successText`（调用处手写的）→ 信封里的 `detail`
  （服务端说的，如「已启动」）→ 什么都不报。中间那一档是必须的：
  `{ ok: true, detail: "已启动" }` 这类 `detail` 是端点自己探出来的结论，
  调用处不该把它抄一遍；
- **通道由调用处注入**（`report`）。设置页接整页提示条、历史接 toast、
  工坊接行内提示行 —— 那是**表现层选择**，不是出口的判据。出口只负责
  「什么时候报、报什么」。

##### 判据：P27（硬闸）

锚 `try` 块 + `catch` 块这个**组合**，两个条件同时成立：

1. `try` 块里真的 `await` 了（不是同步的 `JSON.parse` 那种）；
2. `catch` 块里**既**出现反馈通道的调用（`toast.error` / `setError` / `setErr` /
   `setMsg` / `showFlash` / `onFailed` / `setImportErr` / `setActionError`）、
   **又**出现错误取值（`errorMessage` / `instanceof Error` / `String(`）。

⚠️ 三条边界都是踩出来的：

- **不数「没有反馈通道的 catch」**：读缓存失败静默回落那一族是合法的降级
  —— 只判「有 await 的 try/catch」会把它们一起算上；
- **不数服务端**（`src/app/api/**` 与 `src/server/**`）：那边的「反馈通道」是
  响应信封与 logger，不是用户可见出口（与 P12 / P13 / P24 跳过 `app/api` 同款）；
- **`hooks/` 不豁免本条**（见 §16.2.3 的 `HOOKS_ALSO_SCANNED`）：这条账的大头
  恰恰在逻辑层（21 处里 19 处），按目录粗放豁免等于对整条账视而不见。

##### 豁免（显式，每条写清「为什么这一处不属于该判据」）

| 落点                                             | 为什么不走出口                                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CanvasNode/hooks/use-workflow-modes.ts`         | 失败时**必须回滚本地模式状态**，而回滚要用 `catch` 现场那个 `modes` 快照；挪进 `action` 里会读到已经改过的新值                                    |
| `project-canvas/hooks/use-history-panel.ts`      | 取数失败要按**竞态守卫**决定报不报（`if (cancelled) return`）—— 卸载/切筛选后到达的旧响应不该往界面写任何东西，包括错误文案                       |
| `app/(main)/settings/hooks/use-settings-page.ts` | 仅 `openComfy` 一处：动作里有**多分支域判据**（未运行 / `embed` / `blocked`）+ 失败后无论如何都要刷新状态行。该文件其余 **12 个动作**已全部走出口 |

#### 16.2.4.31 「一张媒体图的自然尺寸是多少」有五种写法（P28 硬闸）

同一批扫描撞出来的账：全库 **5 处**读 `naturalWidth` / `naturalHeight`
（视频是 `videoWidth` / `videoHeight`）再算，而差别不在「读哪两个属性」，
在**两个语义决定**上：

| 决定的               | 做法 A                                                                                            | 做法 B                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **读不到尺寸怎么办** | `if (el.naturalWidth && el.naturalHeight)` —— 把 `0` 当缺值**静默跳过**（`WorkflowImagePreview`） | 拿到 `0` 照算 → 比例是 `NaN` / `Infinity`，渲染成「0 × 0」或把容器高度算崩 |
| **算成什么**         | `{ w, h }` 原样显示（「1102 × 834」）                                                             | 宽高比（`w / h`）给容器定高 / 「是不是竖图」一个布尔                       |

`0` 这个读数需要单独说明：媒体元素在**图片解码完成前 / 视频元数据到达前**，
四个属性全都读作 `0` —— 那是「还不知道」，不是「尺寸是 0」。
把两者压成同一个值的写法会让下游的除法产出 `Infinity`，
而它在界面上表现为**一个塌掉的盒子**，看不出原因。同一张（读失败的）图
在一个面板显示 `—`、在另一个显示 `Infinity`，就是这么来的。

##### 出口：`~/lib/media/natural-size`

| 导出                     | 管什么                                                                         |
| ------------------------ | ------------------------------------------------------------------------------ |
| `readNaturalSize(el)`    | 图片读 `natural*`、视频读 `video*`；任一读不到（0 / NaN / 负 / 无限）→ `null`  |
| `naturalAspectRatio(el)` | 宽 / 高；读不到 → `null`（**不是** `NaN` / `Infinity`）                        |
| `isPortraitMedia(el)`    | 竖图判据，**三态**：`true` / `false` / `null`（「还不知道」≠「确定不是竖图」） |
| `formatNaturalSize(el)`  | 展示文案（`1102 × 834`）；读不到 → `null`，由调用处决定显示什么                |

两条口径：

- **`null` 而不是 `{0, 0}`**：见上文「`0` 是还不知道」；
- **竖图是三态**：压成布尔会让「还没加载完」被当成横图渲染一次，图片到位后
  再跳一次（列表滚动时的抖动来源之一）；
- **`×` 用 U+00D7**（不是字母 `x`）：它是标记里手写的那一个字符，各处必须一致
  —— 收口前预览用 `×`、另一处用 `x`，并排看像两种数据。

##### 判据：P28（硬闸）

锚**属性名**（`naturalWidth` / `naturalHeight` / `videoWidth` / `videoHeight`），
不锚「调用了什么函数」—— 这条账里更差的一半正是那几个**压根没判 0** 的落点，
它们没有任何函数调用可锚（与 P13 / P18 的「更差的那种也要数」同源）。

#### 16.2.4.32 「把一组值写成查询串」有两种写法（P29 硬闸）

全库 **两种写法并存**，且各自的语义决定各不相同：

| 写法                         | 代表落点                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `new URLSearchParams({...})` | 日志会话列表、素材列表、几处测试                                                                      |
| 手拼模板串                   | `/api/images` 的 5 处、`/api/logs/current`、`/api/llm/models`、子图下钻、调试源码、工坊草稿、生成日志 |

两种写法**都编译、都运行、类型都对**，差别在四个语义决定上：

| 决定的                       | `URLSearchParams`                                                                                   | 手拼模板串                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **哪些参数会「被丢掉」**     | `undefined` 会被写成**字符串** `"undefined"`（不是省略！）—— 所以可选参数那几处还得自己 `if` 包一层 | 用 `${x ? `&y=${…}` : ""}` 三元 —— **同一个判据两处各写一遍**，且写法不一样 |
| **空串算不算「有这个参数」** | `set("q", "")` 产出 `?q=`（服务端读到的是一次空搜索）                                               | `if (q)` **整个省掉**这个键（`/api/materials` 的 `q` 为空时回落按分类取）   |
| **重复键怎么办**             | `append` 产出 `?a=1&a=2`、`set` 覆盖                                                                | 压根表达不了这一层                                                          |
| **编码是谁的责任**           | 自动                                                                                                | 调用处自己写 —— 12 处手拼里 **3 处漏了** `encodeURIComponent`               |

最后一条的后果最重：素材文件名带 `#`、子目录名带 `&` 时，
`/api/images?filename=a#b.png` 的 `#` 会把之后的部分变成**片段标识符**，
请求静默打到另一个参数组合上（服务端答 400 或答错内容），界面上是一张裂图。

##### 出口：`~/lib/query-string`（+ 媒体预览地址再收一层）

| 导出                                                           | 管什么                                                                                                                        |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `buildQueryString(params, opts)`                               | 一组键值 → 查询串（**不带**前导 `?`）；空串返回 `""`                                                                          |
| `withQuery(path, params)`                                      | 接上 `?`（没有参数时**原样返回路径** —— 收口前手拼的落点在这里有三套写法，其中一套无条件带 `?`）                              |
| `readQueryParam(qs, key)`                                      | 从已有一句查询串里读值；「键不存在」（`null`）与「键存在但值为空串」（`""`）分得开；坏转义不抛                                |
| `~/lib/media/media-url` 的 `comfyImageUrl` / `mediaPreviewUrl` | 媒体引用 → 可渲染地址。**空引用给 `null`**（不拼出 `?filename=` 让服务端去报错）；「以 `/` 开头即已是可渲染路径」也只在这里判 |

四条口径（本文件是全库唯一的定义处）：

- **`undefined` / `null` → 省略整个键**（不写 `"undefined"`、不写空值）；
- **空串 → 省略**（空串与「不传」在服务端是同一个意思）。确实要「显式空值」的
  落点用 `keepEmpty: true` —— 那是域决定，必须显式；
- **值一律 `encodeURIComponent`**（编码是出口的责任，调用处不可能漏）；
- **重复键 → 数组值**（`{ tag: ["a","b"] }` → `tag=a&tag=b`），
  **布尔 → `"true"` / `"false"`**（不写 `"1"`/`"0"`：那与数字混淆），
  **数字 `0` 照常写**（`?offset=0` 是「从头上读」，省略它服务端会按自己的
  默认游标回答 —— 与 `display-value` 的 `0` 判据同源）。

##### 判据：P29（硬闸）

锚**「键名 + `=` + 内联值」**这一个签名：`?<键名>=` / `&<键名>=` 之后**紧跟
`${` 或一个字符串字面量**，且 `?` 的前置字符在允许集里（词字符 / `/` / `.` /
`-` / 引号 / 反引号 / `(` / 行首）。

⚠️ 三条边界都是实测踩出来的（判据太宽会逼下一个人改坏代码去迎合它）：

1. **要求真有值被内联**：只数 `?<键名>=` 会把**写死的 `href` 字面量**
   （`href="/workspace?tab=canvas"`）与**正则字面量**（`/\|?msg=([^|]*)/`）
   一起算上 —— 那两处都不是「把一组值写成查询串」；
2. **`?` 的前置字符必须在允许集**：路径末字符是词字符
   （`/api/images?filename=` 的 `?` 前面正是 `s`）、模板串开头的 `?id=${x}`
   前面是反引号 —— 两者都必须算，否则「第一个参数」那条写法能整片溜过；
3. **不数「变量名后面接 `?`」**（`${id}?${handleId}` 这类**边 id** 的拼接）：
   那种 `?` 后面没有 `=`，与查询串同形而不同源。

**不数**「另一个协议的地址」：`drizzle-studio` 的 `?port=` 与 ComfyUI 的 WS
`?clientId=` 是**连接地址**，不是「发给本应用端点的查询串」—— 与 P22
「不数对内路由跳转」同款（它们的地址本身由各自的连接口径给出）。

#### 16.2.4.33 「同一块错误条服务多个条目」有两处写法（P30 硬闸）

按形态扫描时撞出来的账：`use-model-tags` 这类
**一屏多条目**的逻辑层，错误状态写的是 `useState<string | null>(null)` ——
也就是「最近一次操作的草稿」：

```
新增失败 → 错误条出现 → 用户改删另一条 → 错误条被**同一块**覆盖，
而上一条那行已经不再标红（提示说的是哪一条，只能靠用户自己回忆）。
```

差别不是「谁写得好看」，而是**错误的生命周期**：

|                        | 语义                                                     | 文件                                                                                                                                                                                            |
| ---------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 「最近一次操作的草稿」 | 下一条消息必然把它盖掉（**时间维度的状态**）             | `use-model-tags`（新增 / 删除 / 重命名共用一个 `error`）、`useStoryboardPlanner` 的 `polishError`（逐镜头润色）、`CharacterDesigner` 的 `aiError`（逐角色润色）、`ScriptGenerator` 的 `aiError` |
| 「按条目挂」           | 错误属于**那一条**，改别处不该动它（**对象维度的状态**） | 出口 `useItemErrors`                                                                                                                                                                            |

两者在代码上长得几乎一样（都是 `setError(string)` + 一块行内错误条），
所以这类差异没有报错、没有告警，tsc / eslint 也都不看。

##### 出口：`~/components/ui/use-item-errors` 的 `useItemErrors`

```tsx
const errors = useItemErrors(tags.map((tag) => tag.name));
// 逐条写入：错误挂在**那一条**上
errors.report(tag.name)("err", errorMessage(e, "删除失败"));
// 无条目归属的那档（新增失败 / 列表刷新失败）
errors.report(null)("err", detail);
// 视图里
{
  errors.get(tag.name) && <p>{errors.get(tag.name)}</p>;
}
```

**五个方法各对应一件事**：`get`（这一条有没有错）、`hasAny`（要不要渲染
错误条容器）、`report`（接给 `runAsyncAction` 的 `report` —— 一次动作一个
key；成功时清掉该条**与**无 key 那档）、`clear` / `clearAll`。

**生命周期收敛是刻意设计的**：`keys` 给出「当前屏幕上真正存在的条目」，
被删掉的那条的错误会随之消失 —— 否则删掉一条失败后留下一个指向已不存在
条目的错误条，用户找不到它说的是什么。`keys` 按**内容**比较（调用处几乎
都是 `tags.map(t => t.id)`，每次渲染都是新数组，按引用比较会每次重建错误表，
让上一次的错误闪一下）。

##### 与 `~/lib/async-action` 的分工

`runAsyncAction` 的 `report(kind, detail)` 回答的是「这次动作**说什么**」；
本出口回答的是「这句话**挂在谁身上**」。两者配合的形态见 `use-model-tags`。
**取消授权**：`setError` 这一族的通道选择仍归调用处。

##### 判据：P30（硬闸）

形态取两个锚点，**两个条件同时成立**：

1. **错误位** —— 变量名带 `error` 语义的字符串 state
   （`const [xError, setXError] = useState("")` 或 `<string | null>(null)`）；
2. **逐条写入点** —— 调用这个 setter 的函数**有除错误对象之外的实参**
   （`polishOne(shot)` / `handleAICard(character)`）。

⚠️ **两条边界都是实测踩出来的**：

- **变量名里的 `error` 是必须的**：`useState<string | null>(null)` 这一条
  **本身就是 P14/P15 那些忙碌位选择器的形态**（`polishBusyId` / `aiBusyId` /
  `editingId`：它们天生就是「当前是哪一条在忙」，写成单值是**正确**的，因为
  同一时刻只有一条在忙）。把它们当错误位算进来，会让判据逼着人改坏代码。
- **判据不能取 `.map(`**：同一个符号在同一文件里既可能是「逐条渲染」
  （`characters.map(c => <Row …>)`）也可能是**状态更新助手**
  （`setXs(prev => prev.map(c => c.id === id ? {…c, …patch} : c))`）——
  后者离 setter 的调用点很近，实测会把 `CharacterDesigner` 的 `setGenError`
  （一句话生成**整批**角色，合法的单槽）误判成逐条写入。

**反例**（必须不被计）：批量错误位（`genError` / `aiError` 全片拆镜 /
`loadError` / `actionError` —— 它们各自只有一个写入点，在无参的批量函数里）；
忙碌位选择器；已走 `useItemErrors` 的落点。

**不数** `~/lib/async-action` 的 `report` 通道（那是「这次说什么」），
也**不数**服务端路由（那边的错误归响应信封，是 P32 的账）。

#### 16.2.4.34 「取数 effect 里的作废守卫」有八处写法（P31 硬闸）

同一段样板：

```ts
let cancelled = false;
void (async () => {
  const rows = await fetchX();
  if (cancelled) return; // ← 卸载或换了参数，这一轮不要了
  setRows(rows);
})();
return () => {
  cancelled = true;
};
```

在**八个文件**里各写一遍，而它对三件事各判各的：

1. **作废的时机** —— 浏览器会在 effect 重跑前先跑清理，所以「卸载」与
   「依赖变化」在 React 里本就是同一件事；但写法上分叉出「有没有接依赖」；
2. **读法** —— `if (cancelled) return;` 与 `if (!cancelled) setX(...)`
   两种都在用，后者在有两个 `setState` 时把守卫抄两遍；
3. **`finally` 里的读法** —— 这一处最容易写错：`setLoading(false)` 若不看
   守卫，A 轮的 `finally` 会在 B 轮已经开始后才落地，把「B 轮正在加载」
   错报成「加载完了」。八处里有六处写对了，另外两处
   （`use-content-asset-gallery` / `ExtractModelSelect`）干脆没有 loading 态
   —— 差别不是风格，是**有没有这个 bug**。

##### 出口：`~/lib/stale-run` 的 `beginStaleRun`

```ts
const guard = beginStaleRun();
try {
  const rows = await fetchHistoryTasks(params);
  guard.commit(() => setTasks(rows));
} catch (e) {
  /* 错误文案与清空列表都属于「这一轮的结论」，一起过守卫。 */
  guard.commit(() => setError(errorMessage(e, "读取历史记录失败")));
} finally {
  guard.commit(() => setLoading(false));
}
return () => guard.dispose();
```

三个方法各对应上面那三件事：`isStale` 是判据、`commit` 是「按轮次提交」、
`dispose` 是清理。**`commit` 是一段原子写入** —— 用它就不必在每个
`setState` 之前各抄一遍 `if (cancelled) return;`。

##### 它表达的是「非失败状态」

这不是异常，也不是 `runAsyncAction` 的失败分支：**「这一轮作废」是正常结果**，
只是它的结果不该写进界面。因此它不走 `catch`、也不报任何提示 —— 这正是
§16.2.4.30 里 `use-history-panel` 那条 P27 豁免的成因
（`runAsyncAction` 表达不了这件事），也是这条账一直没被追到的原因。

##### 为什么不收 `AbortController`

真正把网络请求中断掉（而不只是丢弃结果）需要在**每一层**都传 `signal`：
域客户端、`fetch`、以及 tRPC 的调用选项 —— 而八处落点里有一半走的是 tRPC
客户端与 `EventSource`，它们的取消语义各不相同。本出口管的是
**「结果还要不要」**这一侧：它与「请求有没有被真正中断」是两件事，且前者
是这八处**共同**欠下的那一条（后者各自都有）。需要真中断的落点
（如 `use-generate` 的轮询）可以在本出口之上自己再传 `signal`，两者不冲突。

##### 判据：P31（硬闸）

形态取**变量声明 + 置位**两个锚点（不取具体变量名）：

1. `let <名> = false;`，且该名字带 `cancel` / `abort` / `stale` / `alive` /
   `disposed` 语义（八处收口前用的都是 `cancelled`，但名字不该写死）；
2. 同文件里既有 `if (<名>)` / `if (!<名>)` 的**读**，又有
   `<名> = true;` 的**置位**。

两条一起才不误伤「一个只读不改的局部布尔」。

#### 16.2.4.35 「服务端错误信封」有十二处写法 / 六个读法（P32 硬闸）

按形态扫描时撞出来的账：`src/app/api/**` 里有十二处逐字同形的

```ts
return NextResponse.json({ error: errorMessage(e, "读取素材库失败") }, { status: 500 });
```

而**读它们的客户端有六种写法**（都在 `src/lib/**`）：

| 落点                                                     | 读法                                                                         |
| -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `readMaterialError` / `readBgmError` / `readUploadError` | 三份**逐字相同**的「取 `body.error` 字符串」，各自在文件内声明一次           |
| `readApiErrorMessage`（workshop 通道）                   | 多认一种 `{error:{message}}`（且空串会被当成文案）                           |
| `readComfyErrorMessage`                                  | 三种形态（`detail` / `{error}` 字符串 / `{error:{message}}`）                |
| `debug-source-client`                                    | 在 `unknown` 上直接取 `body?.error`                                          |
| `ollama-client`                                          | 自己 `as { error?: string }` 断言                                            |
| `agent/client`                                           | **只认** `{error:{message}}` —— 服务端回 `{error: "…"}` 时被读成「请求失败」 |

也就是说 —— **「服务端失败了，客户端读到什么」取决于它是哪一处读的**。

##### 口径（两条，先定下来再做）

1. **文案由 `errorMessage(e, fallback)` 产出**（与 UI 侧同一枚口径）：
   网络层原文翻成人话、未知抛值有兜底。`fallback` 是**这一路动作**的标题
   （「读取素材库失败」），不是通用兜底 —— 十二处各自给的就是它。
2. **信封形状是「REST 侧」与「tRPC 侧」各一套，不许第三套**：
   - **纯错误**（无业务字段）→ `~/server/lib/error-response` 的 `errorResponse(e)`
     （`{ error: { code, message } }`，见规范 10 §10.9）；
   - **带业务字段的失败** → 本出口。因为「业务失败」与「请求失败」不是同一件事：
     `/api/materials` 的上传失败要连带回 `folders: []` / `items: []`
     （客户端拿它当列表），`/api/upload` 要带 `hint: "comfyui-unreachable"`
     让客户端知道可重试。这两种**不能**走 `errorResponse`（那是纯错误响应）。

##### 出口：`~/lib/api-error`

写侧（服务端）：

```ts
return NextResponse.json(apiErrorBody(e, "读取素材库失败", { folders: [], items: [] }), {
  status: 500,
});
```

读侧（客户端，`src/lib/**` 的网络层）：

```ts
const body = await readJsonBody(res);
if (!res.ok) throw new Error(readApiError(body) ?? "上传失败");
```

四个导出各管一件事：`apiErrorDetail`（取值）、`apiErrorBody`（带业务字段的
失败体，业务字段不会顶掉 `error` 键）、`readApiError`（读，两种历史形态都认：
字符串 `error` 与 `{error:{message}}` 的结构化信封）、`readJsonBody`
（非法 JSON 按空对象 —— 后端 500 可能返回 HTML）。

##### 为什么它不是一个「用户可见出口」

这条账此前一直没做，是因为它与 `~/lib/async-action` 混在一起讨论过
（「这十二处也是失败路径」）。两者**不是同一件事**：那边管「动作失败怎么变成
用户可见反馈」，这边管**响应体怎么编码**。先把这个口径定下来，收口才成立。

##### 判据：P32（硬闸）

形态取**「构造响应体」与「亲手拼 `error` 键」同时成立**：

- **写侧**：`NextResponse.json(…)` / `JSON.stringify(…)` 的片段里出现
  `error: errorMessage(…)` / `error: apiErrorDetail(…)`；
- **读取侧**：`isRecord(body)` 式收窄（或 `<名>` 带 body / json 语义的断言）
  紧跟着判 `<同一个名>.error`。

⚠️ **两条边界都是实测踩出来的**：

1. **只数 `{ error: errorMessage(...) }` 会把本地对象字面量算上**
   （`cacheExtractPatch({ error: errorMessage(e, "导入失败") })` 是往缓存里
   写一条状态记录，不是 HTTP 响应）—— 判据因此要求同一片段里有「构造响应体」
   的动作；
2. **只数 `typeof x.error === "string"` 会把 SSE 帧与已落库的解析记录算上**
   （`msg.error` / `firstErr.error` 是**各自协议的业务字段**）—— 判据因此
   要求「收窄后紧接着判同名变量的 `error`」。

**不数**：`errorResponse(e)`（纯错误出口，是对的写法）；`detail` / `hint`
（它们不是错误文案，是业务字段）；`{ ok: false, detail }` 这类**200 信封**
（`/api/llm/test*` 走这条，`detail` 是探测结论）。

#### 16.2.4.36 「给一条新记录分配 id」有六处写法（P33 硬闸）

按形态扫描时撞出来的账：全库有 **6 处**各自从零写一遍「时间戳 + 序号」：

| 落点                                    | 写法                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| `log-store`                             | `` `${Date.now().toString(36)}-${n.toString(36)}` ``，`n = (n + 1) % 1_000_000` |
| `message-center-store`                  | `` `msg_${Date.now().toString(36)}_${seq.toString(36)}` ``，同样取模            |
| `use-workshop-agent`（对话 + 工具运行） | `` `agent-msg-${Date.now().toString(36)}-${++n}` `` / `tool-run-…`              |
| `script-parser`                         | `` `${prefix}_${Date.now().toString(36)}_${++n}` ``                             |
| `ToastProvider`                         | `` `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` ``               |
| `canvas-helpers`                        | `` `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` ``               |

写法看着都对，**判据却各不相同**，而且分三派：

- **计数器取模**（`(entryId + 1) % 1_000_000`）—— 转一圈之后同一毫秒内的两条
  会拿到**同一个 id**。日志按 id 去重（`seen` 集合）会把新的那条当成旧的丢掉；
  消息中心按 id 标记已读 / 删除，撞 id 的表现是「删一条把另一条一起删了」；
- **随机后缀**（`Math.random()`）—— 靠概率避重，而且取值范围与长度写在
  **三个不同的调用处**（`.slice(2, 6)` / `.slice(2, 7)` / `.slice(2, 8)`）；
- **裸 `Date.now()` 毫秒数**直接拼进去 —— 与上面两派的**字典序完全不同**
  （36 进制与 13 位十进制不可比），于是「同前缀的记录按 id 排序」
  在一半落点成立、另一半不成立。

还有一处更隐秘的：**连线 id**（`use-canvas-connections`）写的是
`` `e_${c.source}-${c.target}-${Date.now()}` `` —— 同一毫秒内连两条**同样的**线
会撞 id，而 React Flow 以 id 为键做边的增删改，撞 id 的表现是
「新连的那条把上一条顶掉」。

也就是说 —— **「两条同一毫秒产生的记录会不会撞 id」取决于它是哪一处生成的**。

##### 出口：`~/lib/unique-id` 的 `nextId` / `uniqueStamp` / `randomToken`

| 导出                           | 管什么                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `nextId(prefix, { now })`      | **同一前缀内严格递增**的 id。**序号不回绕** —— 撞 id 的代价（列表错位复用、去重丢掉新记录）远高于「序号位数变长」                  |
| `uniqueStamp(prefix, { now })` | **一次性** id（随机段）：界面元素 `key`、连线 id、落盘文件名 —— 这些没有「枚举」问题，但「同一批生成的两条会不会撞」仍要由出口回答 |
| `randomToken(bytes)`           | 只取可读短标记（不参与任何判据）                                                                                                   |

三条口径：

1. **id = 前缀 + 时间戳（36 进制）+ 序号**，前缀由调用处给（`msg_` /
   `agent-msg-` / `log-`），出口只负责形状；
2. **序号每前缀一套** —— 否则两个互不相干的列表会互相把对方的号推走；
3. **`now` 由调用处注入**：同一批导入的记录要共享同一个时刻（`log-store`
   的解析层已有 `now`），否则同一批里靠前的记录时间戳反而更晚。

> **不收**：`crypto.randomUUID()`（那是**全局唯一**的 id，与这里「同一时刻、
> 同一前缀内有序」的判据不是同一件事）；服务端的 id（归数据库）；
> `log-store` 的 `seq`（那是「入库序」**排序次键**，与 id 是两种判据）。

##### 判据：P33（硬闸）

形态取「`Date.now()` 参与 id 的拼装」这一个签名，两个条件同时成立：

1. **出现在模板串或字符串拼接里**（不是被当值用）；
2. **同一串里另有 id 语义线索** —— `id` 前缀、`Math.random()` 随机段、
   `.toString(36)`。

⚠️ **两条边界都是实测踩出来的**：

1. **只数模板串里的 `Date.now()` 会把「把时刻当值用」的落点一起算上**
   （SSE 心跳注释行 `: hb ${Date.now()}`、超时截止 `Date.now() + 10 * 60 * 1000`
   —— 都不是记录 id，不参与任何去重 / 排序 / 引用判据）。判据收窄后，
   收口前那 6 处**每一处**仍命中（收口后全部为 0）；
2. **拼接形态要求 `Date.now()` 的另一侧是字符串字面量** ——
   否则 `Date.now() + 10 * 60 * 1000` 这类算术会被算上（`VideoStudio`
   的轮询 deadline 就是这么撞上的）。

#### 16.2.4.37 「ComfyUI 报错 → 可行动建议」有两份词表（P34 硬闸）

同一批扫描撞出来的账：**两处**各写一份「拿报错原文去跑一串正则，
命中就给一句人话建议」——`history-utils` 的 `suggestFix`（任务历史卡）与
`CanvasNode/error-suggestions` 的 `suggestForError`（画布节点错误面板）。

两份都编译、都运行，而**同一句 ComfyUI 报错在两处会得到不同建议**：

| 报错形态         | 历史卡                                                  | 画布面板                                                |
| ---------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| `out of memory`  | 「降低 batch size / 分辨率，或切换到更小的模型」        | 「把工作流拆成更小的批次 / 关闭其他任务 / …」           |
| checkpoints 缺失 | 「检查 `ckpt_name` 是否存在于…」                        | 「请放入该 .safetensors（或 .ckpt），或换一个已下载的」 |
| 连接被拒 / 超时  | 「检查本地 ComfyUI 服务是否在线、端口是否被防火墙阻挡」 | 「确认本机 ComfyUI 进程还活着、最近没在初始化大模型」   |

另一处更隐蔽的不一致：**告警词表互相漏项**。历史卡认 `queue` 与
`prompt|empty`，画布面板认 `server_busy|503|429` 与
`prompthelperror|input type mismatch` —— 也就是说，「队列满了」这条
**在画布节点上根本没有建议**，而「服务忙」这条在历史卡上也没有。

##### 出口：`~/lib/comfyui/error-advice`

| 导出                            | 管什么                                                 |
| ------------------------------- | ------------------------------------------------------ |
| `adviseOnError(err)`            | 报错原文 → 一行建议；**未识别给 `null`（不编造建议）** |
| `adviseWithFallback(err)`       | 同表，未命中回落 `GENERIC_ERROR_ADVICE`                |
| `shouldAutoExpandError(err, n)` | 「这条错误值不值得自动展开面板」（可行动即展开）       |

三条口径：

1. **规则表只有一处**，顺序即优先级（UUID 形态与结构化校验排最前 ——
   它们同时含 `not found` 子串，会被模型缺失那条抢走）；
2. **建议文案是「用户此刻能做的动作」**，不重复报错原文（原文由调用处渲染），
   也**不带「建议：」前缀** —— 那是渲染层的事；
3. **未识别不编造建议**（`adviseOnError` 给 `null`）。只有「界面上那一行
   **位置固定**」的落点才用 `adviseWithFallback`（历史卡的建议行在失败原因下方
   恒定存在，缺了会跳一次布局）；画布面板的「建议」块是条件渲染的，
   未识别时**不显示**比显示一句无用的更有用。

> **不收**：`shouldAutoExpandError` 里的判据是「可不可行动」而不是「给哪句建议」
> —— 它随出口一起来，但语义与建议表无关；报错文案本身的翻译归
> `~/lib/error-message`（它管传输层原文）。

##### 判据：P34（硬闸）

形态取**两个条件同时成立**：同一文件里既有 `建议：` 这类行文开头，
**又有**「报错形态」的正则（`out of memory` / `checkpoint` / `econnrefused` /
`not installed` 这类 ComfyUI 报错的特征词）。

⚠️ **只数「建议」会把界面上任何一句提示算上；只数特征词会把「读过原文并
原样展示」的落点算上** —— 后者是**对的**写法，判据要拦的是「自己又写了一份
词表」（与 P22 / P31 同款：判据锚在唯一的签名上）。

#### 16.2.4.38 「把新节点放进画布」有四个入口各写一遍（P35 硬闸）

同一批扫描撞出来的账：**四步**（取落点 → 换算 → 组节点 → 追加）各写一遍，
而每一步的判据都不一样。

> **第四条是判据自己抓出来的**：人工梳理时只找到三处，P35 写完之后 pre-commit
> 当场报出 `CanvasNode/hooks/use-generate.ts`（工作流跑完自动孵化下游节点）。
> 那一处的落点既不是指针也不是视口中心，而是**源节点右侧 340px** —— 也让出口
> 多出一支 `flowPosition`（坐标本身已在画布坐标系里，不再换算）。
> 这条恰好复现了 §16.2.4.6 的方法论：**人工按「目录名 / 函数名」找会漏，
> 判据按形态找不会**。

| 决定的               | 写法 A                                                                       | 写法 B                                                                                   |
| -------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **落点从哪来**       | 拖放用指针（`e.clientX` / `e.clientY`）                                      | 右键菜单用手写菜单坐标（`menu.x` / `menu.y`）；「加入画布」按钮**没有落点** → 用视口中心 |
| **视口中心怎么算**   | `window.innerWidth / 2`（`ProjectCanvas` 与 `use-canvas-drop` **逐字相同**） | 工坊侧的 `placeMediaNode` 用容器尺寸 —— 第三份口径                                       |
| **节点数据怎么补**   | `{ ...defaultData(kind), mediaPath, … }`                                     | 少写 `...defaultData(kind)` 会让新节点缺 20 个必需字段                                   |
| **mediaPath 从哪来** | 拖放要先 `importOutputAsInput`（字节拷回 ComfyUI 输入目录）                  | 按钮入口复用同一函数                                                                     |

而 `use-canvas-drop` 的注释里**把 `screenToFlowPosition` 的入参含义写反了**
（注释说传 client 坐标、代码传的是 flow 坐标）—— 收口后那段注释连同三份
「四步」一起消失，只剩「落点从哪来」这一件真正属于调用处的事。

##### 出口：`~/lib/project-canvas/canvas-helpers` 的 `placeCanvasNode`

```ts
setNodes((nds) =>
  placeCanvasNode({
    nodes: nds,
    point: menu,                    // 缺省 → 视口中心
    flow: { screenToFlowPosition },
    data: { ...defaultData("workflow"), workflowId: … },
  }),
);
```

- **四步一次给全**：取落点（缺省 `viewportCenter()`）→ 换算 → 组节点
  （id / `type: "canvasNode"` / `position`）→ 追加（返回**新数组**）；
- **`nodeTypes` 那个特例跟着走**：纯视觉的 `workflowArdot` 节点没有数据，
  它借 `defaultData("workflow")` 过一下（出口不认 `NodeKind` 之外的节点类型）；
- **「新节点带什么数据」留在调用处** —— 那是域判据（媒体节点带 `mediaPath`、
  工作流节点带 `workflowId`），出口只负责**基座**。

> **不收**：「落点从哪来」（拖放 vs 菜单 vs 按钮是调用处的表现层选择）、
> `importOutputAsInput`（那是媒体域的 IO）、节点数据的字段构成（域判据）。

##### 判据：P35（硬闸）

形态取「**同一片段里同时出现 `type: "canvasNode"` 与 `position:`**」
（窗口 300 字符）。

⚠️ **三条边界都是实测踩出来的**：

1. **不用「花括号配对」取块** —— 节点对象里**必然**嵌套 `position: { x, y }`，
   `\{[^{}]*\}` 这种非嵌套匹配会整片漏掉（本轮自己的反面用例先挂了，
   才发现的）；
2. **只数 `id: makeNodeId()` 会把「只改 data 的节点更新助手」与
   `makeNodeId` 的单测一起算上**；
3. **只数 `position:` 会把连线的锚点与菜单坐标算上**。

#### 16.2.4.39 「把一棵树画成缩进列表」每层各写一遍（P36 硬闸）

`~/components/ui/expansion-set`（§16.2.4.17）收的是**状态**那一侧 ——
「哪些行是展开的、某个键有没有被表过态」。渲染那一侧当时没动：一棵树每往下
走一层，都要再手写一遍「**缩进档 + 子行集合容器**」。

`NodesTab` 是这条账的完整样本，一棵树三层，三层的子容器各写各的：

| 层       | 子容器                                                |
| -------- | ----------------------------------------------------- |
| 父目录行 | `border-t p-2`（**无缩进档**，靠边框分隔）            |
| 子包行   | `ml-3 border-l-2 border-dashed pl-3`（缩进 + 引导线） |
| 节点卡   | 卡片内自己的分区（又是另一套）                        |

三处都编译、都运行、外观「看着都对」，差别只在**缩进的语义**上：引导线的颜色
取自哪一档、缩进是 `ml-3` 还是靠 `border-t` 分隔、「这个容器属于哪条父行」
有没有说出来。这类差异没有报错、没有告警，tsc / eslint 也都不看 ——
只能靠「同一件事只允许一处实现」从结构上消除。

##### 出口：`~/components/ui/tree-rows` 的 `TreeChildren` / `TreeRow` / `indentClass`

它与另外两个出口是**同一件事的三层**，配合使用、不互相替代：

| 出口                       | 回答的问题                                   |
| -------------------------- | -------------------------------------------- |
| `ExpansionSet`（.17）      | **哪些行**折着（状态）                       |
| `Disclosure`（.13）        | **一行**怎么折（交互与 a11y）                |
| `TreeRow` / `TreeChildren` | 一棵树的**层级关系**怎么画（缩进与子行归属） |

- **缩进档与引导线是一组语义**：`TREE_INDENT_STEP` + `TREE_INDENT_RAIL`
  同处一个常量，`indentClass(depth)` 一次给全 —— 分开写就有机会只写一半
  （`NodesTab` 此前正是「父级那层只有 `border-t` 没有引导线、子包那层两样
  都有」）；`depth <= 0` 表示「这一层的子行由父行自己承载」（父行是卡片 /
  分组头时不给缩进）。
- **行与它的子行绑成一对**：`TreeRow` 的 `children` 就是「这一行的子行集合」，
  「子容器属于哪条父行」不再靠 JSX 相邻位置目测。
- **「这一行长什么样」留在调用处**：`className` / `railClassName` /
  `childrenClassName` 承载间隔、底色与**引导线的状态色**（那是调用处的域判据）。
- **折叠交互不在这里**：需要折叠时 `row` 传一个 `Disclosure`。

> **不收**：一行的外观（调用处）、折叠开关的键盘与 a11y（`Disclosure`）、
> 展开集合的状态（`ExpansionSet`）。

##### 判据：P36（硬闸）

形态取「**同一个 class 串里既有 `ml-*`/`pl-*`，又有引导线 `border-l-*`**」
（那正是「子行集合」的形态），**且**同文件另有展开判据
（`isExpanded(` / `expanded &&` 这一族）。

⚠️ **两个条件必须同时成立**：

- 只数缩进档会把界面上的**卡片左内边距**、列表项的常规缩进算上（全库几百处）；
- 只数展开判据会把**任何条件渲染**算上（那是无处不在的合法写法）。

窗口取 400 字符（够跨过 `cn(...)` 里那几行，又不至于把相邻的两个容器连起来）。

#### 16.2.4.40 「一屏多条目、一次只忙一条」四处各写一遍（P37 硬闸）

「一条目一按钮、点下去只忙那一条」这段执行态在四处各写一遍，写法看着都对，
**语义却各判各的**：

| 落点                   | 忙位                                       |
| ---------------------- | ------------------------------------------ |
| `use-history-list`     | `retryingId`（重试任务）                   |
| `CharacterDesigner`    | `aiBusyId`（单个角色的 AI 润色）           |
| `useStoryboardPlanner` | `polishBusyId`（单个镜头的提示词润色）     |
| `use-workflow-library` | `bundleBusy` + `resyncBusy`（下载 / 同步） |

差别不在「忙标记怎么写」（那一眼就看得出），而在三个**语义决定**上：

1. **忙的那一条是怎么判的** —— 四处都在视图 / 详情层写
   `busyId === item.id`，于是「这个按钮该不该禁用」这条判据也散在四处；
2. **失败之后忙标记怎么落** —— 三处走 `finally`，工作流库那两处是手写的
   `setXBusy(null)` 铺在 `await` 之后（漏一处就留下一个永不解除的忙标记）；
3. **同一条能不能重复点** —— `setBusyId(id)` 是**异步**落状态，同一次事件
   循环里连点两下时读 `busyId` 还是旧值 —— **四处没有一处防了这个**
   （与 §16.2.4.25 的 `useExternalAction` 是同一个坑：那里的 `busy` 用同步
   ref 判重入，这里同样用 ref）。

也就是说 —— **「点了这一条之后，其它条目还能不能点、忙标记什么时候落」
取决于它是哪一处写的**。这类差异没有报错、没有告警，tsc / eslint 也都不看。

##### 出口：`~/components/ui/use-item-action` 的 `useItemAction`

```ts
const action = useItemAction(items.map((i) => i.id));
await action.run(item.id, async () => {
  …
}); // 忙标记 + 判重入 + finally 一次给全
data - busy = action.isBusy(item.id); // 判据也在出口里
disabled = action.anyBusy; // 整表动作看这个
```

- **同一条重复点直接忽略**（同步 `ref` 判，不等 `setState`），返回 `undefined`；
- **不同条之间不互斥** —— 想互斥的调用处看 `anyBusy` 禁用**别的**条目
  （「一条在跑时不让开第二条」是调用处的域判据）；
- **`keys` 收敛生命周期**：条目被删掉后它的忙标记随之消失，否则 `anyBusy`
  会永远为真、整表动作再也点不动（与 `useItemErrors` 的 `keys` 同款）；
- **它不接管 `runAsyncAction`** —— 四处落点的失败通道各不相同（行内错误条 /
  toast / 节点 data），按 §16.2.4.30 的口径由调用处注入。

> **刻意不收的那一处**：`CanvasNode/use-generate` 的 `retryGenerate`。
> 它的状态写进**节点 data**（`patch({ status: "running", … })`）—— 那是画布上
> **持久化的节点相位**，不是「这一刻哪一条在忙」的界面执行态：节点卸载 / 重挂后
> 相位要留着，而 `useItemAction` 的忙标记随组件卸载消失。两者形态相近、语义
> 不同，硬合并会把「节点死后还显示运行中」这条既有语义弄丢。
> **判据也据此放行它**（P37 数的是「当前哪一条忙」的界面执行态）。

##### 判据：P37（硬闸）

形态是**两样之一**：① 单值忙碌位的声明
（`useState<string | null>(null)`，变量名带 `…BusyId` / `…retry…Id`）；
② 把它与条目 id 比较（`<busy 名字> === x.id`）。

⚠️ **不能只数 `useState<string | null>`** —— 那是全库「当前选中项」的通用写法
（菜单 id / 激活项 / 悬停项），会把几百处合法代码算进来；忙碌语义由**变量名**
给出（与 P30 同款：变量名是这条账里唯一能区分「忙碌位」与「选中位」的记号）。

⚠️ **不能要求「同一文件里同时出现两样」** —— 控制器的声明（`use-history-list`）
与视图的比较（`HistoryList`）常常分处两个文件，那个条件会让两边都漏掉。

#### 16.2.4.41 「量一个元素的几何」五处各写一遍（P38 硬闸）

全库有五六处在「读一个元素的盒子，再把量出来的值用于某个判据」：

| 落点                            | 量的是什么                                    |
| ------------------------------- | --------------------------------------------- |
| `use-custom-nodes-settings`     | 目标行相对日志面板的偏移（两个 rect 相减）    |
| `LogPanel`                      | 滚动视口的尺寸（`ResizeObserver` + 等值判断） |
| `WorkflowLibraryCanvas`         | 画布底图的尺寸（同上，另一份）                |
| `ScriptMarkdownEditor`          | `scrollHeight / lines.length` 估行高          |
| `WorkflowStores` → 浮层锚点矩形 | 触发芯片的 `DOMRect` 冻结成可存对象           |

五处的差别不在「读哪几个属性」，而在三个**语义决定**上：

1. **量不到时算什么** —— ④ 直接算（未挂载时 `scrollHeight` 是 0 → 行高 0 →
   滚到底）；②③ 用兜底常量；① 提前 `return`。同一件事在五处有三种处理；
2. **「还没量」与「量出来是 0」分不分得开** —— 元素未挂载 / `display:none` 时
   所有读数都是 0，那是「还不知道」而不是「尺寸是 0」；
3. **相对谁量** —— ③ 量容器自己、① 量「目标相对面板」、⑤ 量「锚点相对视口」。
   三者的 rect 相减方向与是否加 `scrollTop` 各写一遍，错一处就是「滚不到那一条」
   这种只有在特定滚动位置才复现的 bug。

##### 出口：`~/lib/dom-rect`（读一次）+ `~/components/ui/use-element-box`（什么时候读）

**纯算术**（`~/lib/dom-rect`，顶层单例，与 `progress` / `list-filter` 同款）：

- `readElementBox(el)`：尺寸 + 视口位置 + 内容尺寸；**量不到给 `null`，
  不返回「全 0 的盒子」**（`{0,0}` 在 `~/lib/media/natural-size` 已经踩过一次）；
- `offsetWithin(inner, outer)`：`inner` 相对 `outer` 的纵向偏移
  （两个 rect 相减 **+ outer 的 `scrollTop`**）—— 「不能用 `offsetTop`」
  那条注释连同算式一起收在这里；
- `isWithinViewport`：同一个坐标系，所以「要不要滚」与「滚到哪」用的是同一份读数；
- `readLineHeight` / `centerLineScrollTop`：行高估算与居中落点；
  **行数为 0 给 `null`**（收口前那句 `el.scrollHeight / lines.length` 会给出
  `Infinity`，把 `scrollTo({ top: Infinity })` 交给浏览器）；
- `rectToAnchorRect` / `anchorRectToVirtualElement`：活着的 `DOMRect` 冻成
  可存对象（进 store）与装配成 Floating UI 的 VirtualElement 分开 ——
  前者是存储形状、后者是接口形状，合并会让 store 里躺着一个带方法的对象。

**接线**（`~/components/ui/use-element-box` 的 `useElementBox`）：
首帧量一次 + `ResizeObserver` 在尺寸变化时再量 + **等值判断**
（取值没变就返回原引用 —— 这个 hook 的 `setState` 落在观察者回调里，
不判等会让拖拽面板时每帧重渲染）+ `ResizeObserver` 不可用时的退化。

- **接法是回调 `ref`**（返回 `[ref, box]`）：元素什么时候挂上由 React 调这个
  回调告诉 hook，不需要在渲染期读 `ref.current`（**首帧那个还是 `null`**），
  也不需要在 effect 体里同步 `setState`（会触发级联渲染，ESLint 的
  `react/set-state-in-effect` 明确禁止）。调用处已经有 `ref` 对象时在
  回调里一并写进去即可（如画布的 `containerRef`）。
- **元素卸载时渲染期直接回 `null`**，不靠 effect 去清 —— 「未挂载」与
  「尺寸为 0」因此天然分得开。
- **不收**「量到之后画什么」（调用处）与「量不到时用哪个兜底值」
  （如画布底图的 `LAYOUT_SIZING` 是本画布的域判据）。

##### 判据：P38（硬闸）

形态取**算式**，不取「有没有调 `getBoundingClientRect`」：

1. 两个 `getBoundingClientRect()` 出现在同一个减法 / 加法表达式里；
2. `scrollHeight` 与另一个量做除法（估行高）；
3. 用 `clientHeight` / `clientWidth` 算落点（除以 2、加偏移）；
4. **自己接线量测**：`new ResizeObserver(` **且**手写等值判断落状态
   （`prev.x === next.x` 这一族）。

⚠️ **为什么④要两个条件同时成立**：单数 `new ResizeObserver(` 会把合法用途
算上 —— `use-library-wire-flow` 用它观测**节点内容变化**并调
`updateNodeInternals`，那是 React Flow 的约定用法，不是「量一个元素的盒子」。

⚠️ **为什么锚点不取 `getBoundingClientRect` 本身**：只读尺寸不写（对齐检查）
是合法的；这条账里更差的一半恰恰是**先减了、再滚**（或先除了、再定位）那几处，
而它们的 `getBoundingClientRect` 看着都正常 —— 与 P13「更差的那种也要数」
同源。

#### 16.2.4.42 「等一帧再做事」八处各写一遍（P39 硬闸）

按**形态**扫描时撞出来的账：全库有八处写「先让 React 提交 / 浏览器布局，
下一帧再读 DOM 或算视口」——而它们对同一件事各判各的：

| 落点                                                                                | 原来                                                          |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `WorkflowEditorInner`（重新居中）                                                   | 裸的一帧，挂在 `useCallback` 里（接不下清理）                 |
| `use-custom-nodes-settings`（三处滚动定位）                                         | 裸的一帧，**写在 effect 里而没有清理**                        |
| `ui/json-viewer`（高亮重注入）                                                      | 同上（带取消的那处是「命中居中」，另一处没有）                |
| `ui/json-viewer`（命中居中）/ `ui/select-menu` / `ui/confirm-dialog`                | 一帧 + `cancelAnimationFrame`，变量名各写各的（`raf` / `id`） |
| `canvas-helpers` 的 fitView 调度器 / `use-workflow-persistence` 的 `afterNextPaint` | **双 rAF**，两处各写一份、理由各写一遍注释                    |

差别在三个**语义决定**上：

1. **一帧还是两帧** —— 读刚渲染出来的 DOM 一帧就够；等 React Flow 这类
   「先被喂数据、再按测量结果摆位」的三方库要两帧。同一份代码里两种答案并存，
   而选错的表现只有「刚展开/折叠过节点时贴合不到位」这种慢机器上才稳定复现的现象；
2. **要不要能取消** —— 落点几乎全在 effect / 事件回调里，而 effect 会因依赖抖动
   重跑：不取消就是「上一轮的延迟动作落在这一轮的界面上」（往翻走的面板滚、
   给已换内容的列表注入高亮）。八处里四处没有取消；
3. **谁负责这件事** —— 双 rAF 那段此前在 `canvas-helpers` 与
   `use-workflow-persistence` 各有一份，两处注释都把「为什么要两帧」重讲一遍。

##### 出口：`~/lib/next-frame` 的 `onNextFrame` / `afterNextPaint`

| 出口                 | 等谁                                | 用在哪                                                |
| -------------------- | ----------------------------------- | ----------------------------------------------------- |
| `onNextFrame(cb)`    | React 提交 / 浏览器布局完成（一帧） | 读 DOM 尺寸、聚焦刚挂上的节点、滚到刚渲染出来的那一行 |
| `afterNextPaint(cb)` | 浏览器**真的画完**（两帧）          | React Flow 这类「提交 + 按新尺寸重排」两拍的三方库    |

- **两者都返回取消函数**（`() => void`）：直接作 effect 的清理值即可 ——
  「不取消」是这条账里真实的一半缺陷，所以它不是一个可选的讲究；
- **不接管「等多久」的域判据**：去抖 / 防连点归各自的域（定时器轮询走
  `~/components/ui/use-interval`），本出口只管「下一帧」这件事。

> **不收**：**帧循环**（`use-fps` 的 rAF 自递归采样、`WorkflowEditorInner` 的
> 贴合收敛循环）—— 它们的形态是「每帧做一次、直到条件满足」，
> 不是「等这一轮落定再做下一件事」。判据也据此放行（见下）。

##### 判据：P39（硬闸）

形态取「**裸的一帧调度**」，且**排除回调里再次 rAF 自己的帧循环**：

⚠️ **为什么不能只数 `requestAnimationFrame(`** —— `use-fps` 与
`WorkflowEditorInner` 的贴合循环都调它，而它们是合法的采样器 / 收敛循环。
两个条件必须同时成立：调了 rAF，**且**回调体里没有再次 rAF 同一个形参。

⚠️ **双 rAF 同样计入**（`rAF(() => rAF(cb))`）—— 它是同一件事的另一档，
换用 `afterNextPaint` 即可。

#### 16.2.4.43 「复制到剪贴板之后给什么反馈」六种答案（P40 硬闸）

IO 本身早已收口：`~/lib/browser-io` 的 `copyText` 是全库唯一的剪贴板写入
（§16.2.3 的 P5 硬闸）。**收口之后剩下的问题**是——写完之后的成败怎么告诉用户，
而 14 个落点给出**六种答案**：

| 落点                                                                            | 成败之后                                           |
| ------------------------------------------------------------------------------- | -------------------------------------------------- |
| `ShellTabs` / `DebugChainFooter` / `ResultCard` / `ErrorPanel`×2 / `log-export` | 完全静默（`void copyText(…)`），三处理由还各不相同 |
| `ProjectOutputs` / `WorkflowNodeJsonPopover` / 设置页用量测试                   | `useFlashState` 亮一下（**只是成功**才亮）         |
| `use-history-detail-actions`（路径复制）                                        | `toast.success` + `toast.error` 两条               |
| `use-history-list`（「重试」实为复制）                                          | 进 `runAsyncAction` 的成功 / 失败文案              |
| `logs/LogRow`                                                                   | 三态 `setOutcome("done" ｜ "failed")` + flash      |
| 设置页加载错误 / `ui/json-viewer`                                               | `if (await copyText(…))` —— **没有失败分支**       |

差别不是风格：**「复制失败」在一半落点下连按钮都不变**，用户以为复制成功了。
浏览器要「非安全上下文 / 无剪贴板权限」两条同时不成立才会失败 —— 所以这条在
开发机上几乎复现不出来，只在打包后的 `http://` 里出现（正是 §16.2.4.10 记的
「可选链把失败吞掉」那类）。

`logs` 那条还牵出一处**注释与实现不符**：`log-export.ts` 写着「面板的按钮已经
给了视觉反馈」，而面板的复制按钮与 `wrap` 共用一排、自己没有任何状态 ——
那段反馈**并不存在**，`copyLogText` 把结果吞掉之后，界面上完全看不出来。

##### 出口：`~/components/ui/use-copy-feedback` 的 `useCopyFeedback` / `useCopyResult`

```tsx
const copy = useCopyFeedback({
  onSuccess: () => copied.flash(), // 成功分支：亮一下
  onFailure: () => toast.error("复制失败", "请手动选中后复制"), // 失败分支
});
<Button onClick={() => copy(text)}>复制</Button>;
```

- **成败各给一条出口**：出口只保证「两条路都有出口」，说什么由调用处给
  （与 `~/lib/async-action` 同款：反馈形态是表现层选择）；
- **`onFailure: "silent"` 是显式静默** —— 让「故意静默」与「忘了写失败分支」
  在代码上长得不一样（正面例子：`ShellTabs` 的地址复制，旁边就印着那段地址，
  用户能手动选中）；
- **`copy(() => …)` 现算形态**：文本由点击那一刻取（日志面板的「复制全部」
  要先从 store 取当前筛选的全部行再拼串）；
- **同步 `ref` 判重入**：`setState` 是异步的，同一次事件循环里连点两下读不到
  刚写的值 —— 与 `useItemAction`（§16.2.4.40）是同一个坑；
- **`useCopyResult`**：只给成败、**不报反馈**，给「调用处自己要把结果接进另一条
  通道」的落点（历史列表的「重试」实为复制，成败是它喂给 `runAsyncAction` 的输入）。
  两件事分成两个 hook 而不是给一个对象加方法 —— 否则调用处看不出这次到底报没报，
  而「报没报」正是这条账的全部内容。

##### 判据：P40（硬闸）

形态取「**调了剪贴板写入出口**」（`copyText(` / `copyLogText(`），不取
`navigator.clipboard`（后者已由 P5 收口）。

⚠️ **豁免三处**，逐条写清理由（不是按目录模糊放行）：

- `~/lib/browser-io.ts` —— `copyText` 的**定义处**（判据数的是调用）；
- `~/components/ui/use-copy-feedback.ts` —— 出口自身的实现；
- `logs/log-export.ts` + `logs/log-store.ts` —— 日志这一域的**转发与纯编排**
  两层：前者把成败原样返回，后者取行拼串后向上返回 `Promise<boolean>`，
  反馈落在 `LogPanel` 的按钮上。在这两层弹提示反而是分层倒置。

#### 16.2.4.44 REST 路由的入参收窄十一处各写一遍（P41 硬闸）

`src/app/api/**` 的 POST 路由里，「读 JSON 体 → 判它是不是对象 → 不是就回 400」
这三步被写了十来遍 —— 而它们对同一件事各判各的：

| 形态                                     | 落点                                                                                                     | 后果                                                                                                                                         |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 逐字相同的 12 行                         | `agent/chat`、`workshop/draft`、`workshop-api/config`、`workshop-api/generate`、`workshop-local/prepare` | 无（但它就是「照着抄」的模板）                                                                                                               |
| `await req.json().catch(() => ({}))`     | `custom-nodes`、`llm/test`                                                                               | **畸形 JSON 被静默当成空对象** —— 同一个坏请求在这里走到「action 不认识」/「字段缺失」分支，在别处回「请求格式错误」，用户看到的原因完全不同 |
| `isRecord` 就地展开成三元                | `workshop/logs`                                                                                          | 语义同上，但写出来看不出是同一件事                                                                                                           |
| **类型断言** `as { label?: unknown; … }` | `logs/export`                                                                                            | **断言不是校验**：畸形体在下一行属性访问处抛 TypeError → 被 catch 兜成 500（用户看到「服务端错误」，而病因是他的请求体）                     |
| 自带的 `BodySchema.parse`                | `llm/route`（保留）                                                                                      | 字段语义与 `LLMRequestOptions` 绑定，是这一域的判据                                                                                          |

另有 **9 份**逐字相同的 `isRecord` 实现（4 份在 REST 路由、2 份在 `lib` 导出、
3 份在 `lib` 本地，唯一的差别是形参叫 `v` 还是 `value`）。

##### 出口：`~/server/lib/request-body` + `~/lib/is-record`

```ts
const body = await readJsonRecord(req); // 读体 + 收窄一次给全
if (isErrorResponse(body)) return body; // 格式不对：已带 400
const kind = body.kind; // 到这里已经是 Record
```

- **返回 `NextResponse` 而不是抛**：调用处需要原样把它返回，而 `try/catch` 会把
  「格式错误」与「业务失败」混进同一条控制流（那正是 `llm/route` 现在难读的原因）；
- **畸形 JSON 不再被当成空对象**：坏请求得到准确的原因；
- **数组算「不是对象」** —— 用 `isPlainRecord` 而不是 `isRecord`：JSON 数组也是
  `typeof "object"`，放进去会让 `body.xxx` 静默拿到 `undefined`；
- **错误信封走 §10.9**：`ValidationError` → `{ error: { code, message } }`。
  这个类此前**只在规范里存在**（§10.9 的对照表一直写着它，而 `core/errors.ts`
  当年按「无生产调用方不立类」的裁决把它删掉了）—— `readJsonRecord` 是它的
  第一个真实调用方，按那条裁决，这时才值得立类；
- **`isRecord` 放 `src/lib` 根**（`DOMAIN_EXEMPT` 登记）：客户端
  （`media/materials-client` 收窄 fetch 响应）、服务端域模块
  （`llm/usage-test.server`、`workshop/api-channel-shared`）、REST 路由与视图
  逻辑层都在读它 —— 进任何子域都会让其余三侧反向依赖它（与 `dom-rect` /
  `list-filter` 同款：顶层单例）。

> **不收**：**字段级**校验（`messages` 不能为空 / `image` 必须存在 / `stage` 要能
> 解析）—— 每个端点的字段语义各不相同，那是域判据，留在各自的路由里。
> 也刻意**不**提供通用的 `requireString`：那会诱导所有人把各自的字段错误文案
> 收成一句，丢掉「哪个字段错了」这条用户可见信息。

##### 判据：P41（硬闸）

形态取**两样之一**：① 自己定义 `isRecord`；② POST 路由里
「`req.json()`」与「带 `error` 的 400 信封」同现。

⚠️ **字段级校验不在这条账里**（`llm/route` 的 `BodySchema` 保留）；
⚠️ 出口自身两处（`lib/is-record.ts`、`server/lib/request-body.ts`）豁免。

#### 16.2.4.45 错误文案的「动作前缀」四处各写一遍（P42 硬闸）

`~/lib/error-message` 的 `errorMessage` 早已是**详情**那一半的唯一出口（它把
`Unexpected token '<'` 这类无信息量的原文翻成人话）。但「**是哪个动作失败了**」
那一半在收口前有四种写法并存：

| 写法                                | 实例                                                                                                                                                                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 模板串硬拼                          | `` `工作流列表加载失败：${errorMessage(e, "未知错误")}` ``（`use-workflow-library` ×2、`server/film/orchestrator` ×2、`use-cancel-task`）                                                                         |
| `+` 拼                              | `"无法读取文件：" + errorMessage(e, "未知错误")`（`use-workflow-import`）                                                                                                                                         |
| **绕开 `errorMessage`**             | `"读取配置失败：" + String(e)`（`use-custom-nodes-settings` ×4）、`` `${err instanceof Error ? err.message : "未知错误"}` ``（`usage-field-editor`）、`"启动解析进程失败：" + e.message`（`api/custom-nodes` ×2） |
| 动作名当 `errorMessage` 的 fallback | `errorMessage(e, "保存失败")` —— **不算违规**（结果本就正确），但它表达不了「动作 + 详情」两段式                                                                                                                  |

第三档才是真正的缺陷：`String(e)` 对 `new Error("")` 产出 `"Error"`、对 tRPC
的对象抛值产出 `"[object Object]"`，而且**绕过网络层翻译** —— 同一个文件里其它
落点走 `errorMessage`，于是用户会在同一块面板上看到两种质量并存的文案。

**判据跑出来比人工梳理多 20+ 处**：`src/lib/**` 里 `app-update-client` /
`api-channel-core` / `comfyui/*`（executor-ws / reaper / executor-scheduler /
executor-cli / executor-continuation / lifecycle-launch / status）/
`drizzle-studio/lifecycle` / `shell/open-in-browser` / `workshop/media-source.server` /
`server/workshop/final-compose` / `comfy/comfy-embed` / `comfyui/importSource`
都用同一个 `instanceof Error ? e.message : String(e)` 兜底 —— 这是本仓库那条
方法论的又一次验证：**人工按目录名 / 文件找会漏，判据按形态找不会。**

##### 出口：`~/lib/error-message` 的 `errorText`

```ts
errorText(e, "读取配置"); // "读取配置：连接被拒绝或中断，…"
errorText(e, "打开 ComfyUI", "启动失败"); // 详情取不到时 → "打开 ComfyUI：启动失败"
```

- **分隔符由出口给**（全角冒号）：调用处不必各自决定用全角还是半角、后面带不带空格
  （收口前两套都在用）；
- **`fallback` 只兜详情**，动作前缀一定出现在结果里。裸调
  `errorMessage(e, "保存失败")` 在取不到 message 时会把**动作名当详情**，于是
  「保存失败：保存失败」—— 前缀分开之后那种重复不可能再出现。

##### 判据：P42（硬闸）

取「**动作前缀 + 冒号 + 紧跟一个错误取值动作**」这个签名，两个条件必须同时成立：

1. 冒号前 40 字符内出现**出错语义**的字面量 —— `失败` / `异常` / `错误` / `出错` /
   `无法` / `不能` / `未找到` / `不存在`（**词表取实测出来的四类**：只认「失败」
   会把 `无法读取文件：` 那一处整个漏掉，而它恰恰是最常见的一档）；
2. 冒号后 60 字符内出现 `errorMessage(` / `String(e|err|error)` /
   `e|err|error.message` / `instanceof Error` 之一。

只数冒号会把任何「标题：正文」的界面文案算上（那是合法的）；只数 `String(` 会把
日志里别的转换算上。

> **豁免两条，各带理由**：
> ① `~/lib/error-message.ts` 自身（出口实现要拼那个冒号）；
> ② `~/lib/llm/server.ts` 的 `describeFetchFailure` —— 它是**域诊断**而不是两段式：
> 前缀里带 `（${base}）`（用户要看到是哪个 Base URL 出的问题），且按 undici 错误码
> 分了四档各不相同的人话，`errorText` 的两段式表达不了。该文件已改用
> `errorMessage` 取详情（原先的裸 `e.message` / `String(e)` 已收口）。

#### 16.2.4.46 复制失败的固定提示句五处变体（P43 硬闸）

这是 P40（§16.2.4.43）的**下一层**。P40 让「复制成败说不说」收口之后，剩下的是
**说了什么** —— 实测 10 个落点给失败提示时每一处都手写同一句话，而有 **5 种变体**：

| 变体                               | 次数 |
| ---------------------------------- | ---- |
| `请手动选中后复制`                 | 5    |
| `请手动选中复制`（**漏了「后」**） | 1    |
| `请在下方展开后手动选中复制`       | 2    |
| `请手动选中日志后复制`             | 1    |
| `请到创作台手动重跑`               | 1    |

也就是说 —— **浏览器为什么拒绝写剪贴板**（非安全上下文 / 无权限）这件事在同一句
提示里说了五种说法，其中一处还漏了半个字。

##### 出口：`copyFailureText(target?)`

```tsx
copyFailureText(); // "复制失败：剪贴板不可用，请手动选中后复制"
copyFailureText("日志列表"); // "复制失败：剪贴板不可用，请手动选中日志列表后复制"
copyFailureText("下方展开区"); // "…请手动选中下方展开区后复制"
```

**为什么固定句走出口、位置走参数**：位置那半句是**界面事实**（同一个面板的布局
变了，说法就该跟着变），而「浏览器拒绝了剪贴板」与落点无关 —— 它该只有一处定义。

##### 判据：P43（硬闸）

取固定句的**语义内核** `剪贴板不可用`，**不取**标题「复制失败」四个字 —— 后者是
标题，与 `errorText` 的动作前缀同族，各面板本来就该说得不一样。
出口自身（`use-copy-feedback.ts`）豁免。

#### 16.2.4.47 列表项的 React key 用下标（**这一条刻意不做门禁**）

`UsageTestDialog` 此前是这样渲染字段行的：

```tsx
{
  d.usageFieldsToSend(usageTest).map((f) => {
    const i = usageTest.fields.indexOf(f);
    return <div key={i}>…</div>; // ← 下标当 key
  });
}
```

`i` 作为**动作参数**（`patchField(i, …)`）每次渲染现算都正确；但**不能拿它当
`key`** —— 删中间一行会让后面所有行的下标整体左移，React 于是复用错误的 DOM 节点：
用户在某一行刚输入的内容会「闪到隔壁字段」。

修法：`UsageField` 增加 `id`（**不参与序列化** —— `usageFieldsToJson` 只读
`key` / `value`，请求体里不会多出这个字段），由 `~/lib/llm/usage-test-config` 的
`makeUsageField` **一处**生成。任何新建字段的地方都必须经它（新建落点有 5 处：
`addField` / `addPresetField` / 两处 mode 写入 / `rescueMediaFromMode` 的搬移）。

**为什么不做门禁**：机器判不出「这个 list 会不会换序 / 过滤」。
`key={i}` 在「静态切段」（ANSI 文本分段、固定长度占位）里是**正确**写法 ——
位置天然就是身份，硬换成一个造出来的 id 反而多此一举。因此这一档由 Code Review
与 §13.1 自查清单兜，机器判据只落在**能判的那一半**：`usage-field-editor.test.ts`
断言「删中间一行后其余行的 `id` 逐个不变」（此处若退回「生成字面量对象」，用例当场红）。

#### 16.2.4.48 「把一段文本按最大长度截断」有十余处写法（P44 硬闸）

三套上限散落全库，而**没有一处说明它们为什么不同**：

| 落点                                 | 上限 | 它被什么约束                                              |
| ------------------------------------ | ---- | --------------------------------------------------------- |
| `error-message` 的 `rawErrorDetail`  | 600  | **日志 detail 字段的可读预算**（人读的一行）              |
| `executor-errors` 的 `friendlyError` | 4000 | **DB 列体积**（`task.error` 是 text，避免单行撑到 MB 级） |
| `trace` 的 `TRACE_MAX_LINE`          | 8000 | **诊断文件体积**（trace 是排查用的，不是给人读的一行）    |
| `app-runtime` 的 `MAX_MSG_LEN`       | 2000 | **落盘日志文件体积**                                      |
| 各处内联的 200 / 240 / 500 / 900     | —    | **界面文案预算**（塞进一句话里的截断）                    |

**结论：上限取值不该统一。** 它们被不同东西约束 —— 本条的病灶不是「数字不一样」，
而是三件事各写各的，且**没有任何一处能说清为什么不同**：

1. **上限**：裸数字散在十余处，改一处时看不出动的是哪条约束；
2. **方向**：绝大多数保留头部（`slice(0, n)`），但日志会话那一路要保留**尾部**
   （`slice(-n)`）—— 两者在界面上看不出差别，改错了也没人会发现；
3. **标记**：`…` / `\n…(truncated)` / `…(truncated, 原始 N 字符)` / **什么都不加**
   —— 最后一档最危险：用户看到一段被腰斩的内容，却不知道它被切过。

##### 出口：`~/lib/text-clamp`

```ts
clampText(text, { maxLength: LOG_DETAIL_MAX }); // 保留头部 + `…`
clampText(text, { maxLength: N, direction: "tail" }); // 保留尾部（标记在**前**）
clampText(text, { maxLength: N, annotation: "truncated" }); // `…(truncated)`
clampText(text, { maxLength: N, marker: "" }); // 不标记（行内拼接用）
```

- **`maxLength` 是返回值上限**，标记自己也占额度 —— 否则「上限」名不副实；
- **具名上限各带约束说明**（`LOG_DETAIL_MAX` / `TASK_ERROR_MAX` / `TRACE_LINE_MAX`
  / `RUNTIME_LOG_MESSAGE_MAX` / `INLINE_*` / `TITLE_MAX` / `PROMPT_TITLE_MAX` /
  `SUMMARY_MAX`）—— 本条账要的正是「一处能说清差异」的落点；
- **`TITLE_MAX = 31` / `PROMPT_TITLE_MAX = 41`** 是**保持收口前的取值**（原来写成
  「`length > 32` 就 `slice(0, 30)` + `…`」，等价于上限 31）—— 「只搬定义、不动取值」。

##### 判据：P44（硬闸）

取「**文本截断**」这个签名，两个条件必须同时成立：

1. `slice(0, N)` / `substring(0, N)`，且 **N ≥ 24**；
2. 同一条语句的 40 字符内出现省略标记（`…` / `truncated`）。

**为什么 N ≥ 24 是判据的一部分（而不是随手取的门槛）**：本仓库里 `slice(0, 8)`
/ `slice(0, 12)` 大量出现在「id / sha 短码」上（`taskId.slice(0, 12)`、
`hash.digest("hex").slice(0, 8)`）—— **那些不是本条账**：短码旁边的 `…` 是显示
约定，不是「这段被切了」。两条账的分界是**量级**：prose 的预算是「一句话 / 一行」
（≥ 24），短码是「几个字符」（≤ 16）。判据放宽到「有 slice + 有省略号」会一次
把 20+ 处短码全算进来，逼人把 `…` 删掉去迎合判据 —— 那正是「判据太宽会逼人改坏
代码」。豁免一条：`text-clamp.ts` 自身（`clampText` 的定义处）。

#### 16.2.4.49 「一个异步动作重试几次、退避多久」在三处各写一份（P45 硬闸）

三处重试策略，而三处的形状其实只有两种 —— **但此前没有任何一处说明「为什么这一处
用指数退避、那一处用固定间隔」**：

| 落点                                                               | 策略                                            | 场景（= 为什么是这个形状）                                                                               |
| ------------------------------------------------------------------ | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `executor-ws` 的 WS 重连                                           | **指数退避 + 上限** 1s→15s、`2 ** attempt` 夹 8 | 对端可能**长时间不可用** —— 固定间隔会一直以同样压力砸一个已宕掉的服务                                   |
| `executor-history` 的 history 轮询                                 | **固定间隔 + 有界次数** 12 × 250ms              | 对端**一定就绪、只是慢一拍**（ComfyUI 先发 `execution_success` 才写 history）—— 退避只会让它更晚拿到结果 |
| `use-settings-page` 的 Ollama 就绪轮询                             | **固定间隔 + 有界次数** 20 × 2s                 | 冷启动要几十秒，固定 2s 是为让状态行尽快反映就绪                                                         |
| 三条**停止探针**（`lifecycle` / `drizzle-studio` / `ollama-stop`） | 固定间隔 + 有界次数（5×500 / 8×400 / 10×500）   | 等进程树退出，且都在**界面同步路径**上（总时长一旦过长，用户会以为「点了没反应」）                       |

另外那三处探针此前连「等多久」都没有一个名字 —— 数字内联在 `for` 循环里。

##### 出口：`~/lib/retry-policy`

```ts
backoffDelayMs({ shape: "exponential", baseMs, maxMs, maxAttempt, attempt }); // 退避算术（纯函数）
backoffDelayMs({ shape: "fixed", baseMs, attempt }); // 固定间隔（与 attempt 无关）
```

具名策略：`WS_RECONNECT` / `HISTORY_READ` / `OLLAMA_READY` / `COMFY_STOP_PROBE` /
`DRIZZLE_STOP_PROBE` / `OLLAMA_STOP_PROBE`。

- **`backoffDelayMs` 只算时长**（纯函数，不 sleep、不循环）—— 睡眠与循环留在
  调用处，因为各自的循环体是**域逻辑**（history 每轮要 trace「第几轮拿到」、
  就绪轮询每轮要探一个具体服务）。硬塞进一个通用 `retryAsync` 只会把这些差异
  挤进回调里，读起来比现在更绕；
- **`maxAttempt` 不是「最多重试几次」**：它是 `2 ** attempt` 的**防溢出夹取**
  （`attempt` 涨到 1024 时 `2 ** 1024` 是 `Infinity`）。这个歧义此前正是内联在
  `Math.min(s.reconnectAttempts++, 8)` 里、最容易被误读的一处 —— 现在写在参数
  注释里。「最多几次」由具名策略的 `maxAttempts` 表达。

##### 判据：P45（硬闸）

取**指数退避的算术**这个签名：`* 2 ** …`（含 `Math.pow(2, …)`）。

**为什么不数固定间隔那一侧**：`for (let i = 0; i < 5; i++)` 到处都是，数它只会
逼人把循环写成别的形状去迎合判据。固定间隔一侧由具名常量（`retry-policy` 的
`*.baseMs` / `*.maxAttempts`）在 Code Review 与 import 侧约束；而 `2 **` 在本仓库
**唯一的用途就是退避**（没有第二类用法），因此它是精确的锚点。豁免一条：
`retry-policy.ts` 自身。

> **顺手清掉的两处「零消费中转」**：收口后 `runner-state` 里的
> `RECONNECT_BASE_MS` / `RECONNECT_MAX_MS` 已无消费方（`executor-ws` 直接
> `backoffDelayMs({ ...WS_RECONNECT, attempt })`）—— `check-dead-exports` 把它们
> 抓出来，已删除。留着「转发常量」会让「重试策略有几处定义」这件事又多一处
> 看不出消费方的中转。

#### 16.2.4.50 「把一个日期写成可读格式」的日期档有三处写法（P46 硬闸）

`time-format` 早先收了**相对时间**（`timeAgo`）与**时刻**（`formatClock`），
但**只写日期**那一档与**本地时间戳**没有出口，于是：

| 档                    | 收口前的写法                                                                                                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `YYYY-MM-DD`          | `history-utils` 的 `dateBucket` / `MessageCenterPanel` 的 `fmtTime` / `generation-log` 的 `generationLogFileName` **三处各拼一遍**                                                                                                   |
| `MM-DD`               | `logs/log-format` 的行首前缀又一份                                                                                                                                                                                                   |
| `YYYY-MM-DD HH:mm:ss` | **6 处逐字相同**（`comfyui/lifecycle`、`drizzle-studio/lifecycle`、`ollama-start`、`ollama-stop`、`log/app-runtime-log`、`comfyui/trace`），每处的 `const p = (n) => String(n).padStart(2, "0")` 也各写一遍（其中两处多一个 `.mmm`） |
| `YYYYMMDD-HHmmss`     | `api/logs/export` 的导出文件名一份                                                                                                                                                                                                   |

三处日期拼装**恰好都用半角连字符** —— 那是同一件事的三种写法的直接证据
（不是「碰巧一样」）。

##### 出口：`~/lib/time-format` 的四个档

```ts
formatDate(value); // YYYY-MM-DD（日期桶 / 消息时刻 / 按天文件名）
formatShortDate(value); // MM-DD（日志行首前缀）
formatLocalStamp(value, { millis }); // YYYY-MM-DD HH:mm:ss[.mmm]（runtime / 诊断日志行首）
formatCompactStamp(value); // YYYYMMDD-HHmmss（导出文件名：冒号在 Windows 路径里非法）
```

- **用本地时间而非 UTC**：这些落点全是给本机用户对照时钟看的，`toISOString()`
  在 +8 时区会凭空差出 8 小时（从凌晨的日期归错、到日志时间戳对不上本机时钟）
  —— 这正是那些模块当年各自写一份 `localTimestamp` 的由来；
- **四个档各自成形，不互相替代**：`formatDate` 写全年份，`formatShortDate` 只补
  月-日（同一份日志里年份不重要，写全会把紧凑的行首撑开），`formatCompactStamp`
  无分隔符（为进文件名）。「几个形态」不等于「几份实现」。

##### 判据：P46（硬闸）

取**手拼日期的形态**：「`getFullYear()` 后面紧跟 `}-`」（即
`` `${d.getFullYear()}-…` `` 这个串）—— 它精确到「正在把年拼进一个日期串」，
不会命中 `getMonth()` 的其它用法（如同天判定里的 `a.getMonth() === b.getMonth()`）。
豁免一条：`time-format.ts` 自身。

#### 16.2.4.51 「扩展名 ⇄ MIME」有六份互不相同的映射表（P47 硬闸）

按形态扫出来的账：同一件「这个扩展名对应什么 MIME / 这个 MIME 该落成什么
扩展名」，全库有 **6 份**并列实现，而**它们互相矛盾**：

| 落点                                        | 方向     | 条数 | 收口前缺什么                             |
| ------------------------------------------- | -------- | ---- | ---------------------------------------- |
| `api/generated/[...path]/route.ts`          | EXT→MIME | 13   | 还背了 `text/plain` / `application/json` |
| `lib/workshop/media-source.server.ts`       | EXT→MIME | 7    | 无 svg / mkv / avi                       |
| `lib/workshop/character-portrait-client.ts` | MIME→EXT | 5    | 无 `image/png` 项（靠兜底）              |
| `api/workshop-local/prepare/route.ts`       | MIME→EXT | 4    | **无 `image/webp`**                      |
| `api/film/bgm/route.ts`                     | EXT 切片 | —    | `path.extname() \|\| ".mp3"`             |
| `api/upload/route.ts`                       | EXT 切片 | —    | `lastIndexOf(".")` 手切                  |

**差异不是「覆盖面不同」这一件小事**：同一个上传文件在「走
`resolveMediaBytes` 兜底」与「走 prepare 路由落盘」两条路径上，会得到
**不同的扩展名与 Content-Type**（`image/avif` 只在一半表里有）。

##### 出口：`~/lib/media/mime-ext`

```ts
mimeForExt(ext); // "png" / ".PNG" → "image/png"；非媒体 / 未知 → null
extForMime(mime); // "image/jpeg; charset=utf-8" → "jpg"；未知 → null
extOfPath(p); // "a/b/c.PNG?x=1" → "png"；无点 / 隐藏文件 → ""
stemOfPath(p); // "bgm.mp3" → "bgm"（与 extOfPath 配对）
contentTypeForPath(p); // 媒体走上面那张表；txt/json/其它 各一档
```

- **两张手写表，不是「一张 + 反转」**：`jpeg` 与 `jpg` 映到同一个 MIME，
  反转时该保留哪个是不确定的 —— 手写才说得清；
- **兜底值不塞进出口**：`?? "png"` 是「当图片存」、`?? "application/octet-stream"`
  是「我不知道」，两件事不该共用一个默认值。调用处写出来，差异才看得见；
- **覆盖取六份旧表的并集，且只取媒体这一侧**：`contentTypeForPath` 里那一小段
  非媒体档（txt/md/log/json/二进制）是 `api/generated` 的**域需求**
  （它服务磁盘上的任意产物文件），收在这里是为了「谁是媒体」只有一处定义。

##### 判据：P47（硬闸）

取**映射表的形态**：一条形如 `"image/x": "ext"` 或 `".ext": "image/x"` 的
字面量对。它精确到「正在把扩展名与 MIME 记成一张表」，**不数**单个
`?? "image/png"` 兜底 —— 那是调用处的域选择，不是一张表。豁免一条：
`mime-ext.ts` 自身。

##### 顺手修掉的一处后缀重复

`api/film/bgm/route.ts` 收口前写的是 `` `${safe}${ext}` ``，而 `safe` 仍是
**含后缀的整名**（`bgm.mp3` + `.mp3` → `bgm.mp3.mp3`）。那个 `|| ".mp3"`
只在 `file.name` **没有点**时才被用上，所以这条一直在但没人看见 ——
`stemOfPath` 就是为这对「展示名 + 后缀分开放」准备的，顺手把它修掉了。

#### 16.2.4.52 「`unknown` 当宽松对象视图读」有四份、且各叫各的名字（P48 硬闸）

同一件「把 `unknown` 变成一个可下钻的 `Record` 视图」，收口前有四份实现，
而**它们的名字不同、其中一份与另一份同名不同义**：

| 落点                                  | 名字                | 行为               |
| ------------------------------------- | ------------------- | ------------------ |
| `components/studio/workflow-utils.ts` | `asRecord`          | 宽松（含数组）     |
| `lib/comfyui/raw.ts`                  | `asRecord`（导出）  | 宽松（含数组）     |
| `lib/workshop/api-channel-core.ts`    | **`isPlainRecord`** | **宽松（含数组）** |
| `components/.../use-param-wiring.ts`  | `isPlainRecord`     | 严格（排除数组）   |

第三处最危险：它与 `~/lib/is-record` 的**严格版 `isPlainRecord` 同名不同义**，
谁按名字理解就会拿到意外的收窄结果。

##### 出口：`~/lib/is-record` 的三个函数（语义各一）

```ts
isRecord(v); // 类型守卫：是不是对象（含数组）
isPlainRecord(v); // 类型守卫：是不是「非数组的普通对象」
asRecord(v); // 宽松视图：转成 Record 或 null（调用处接着写 ?.prop）
```

新增的是 `asRecord`：与 `isRecord` 的差别是**返回值**（视图 vs 布尔），
与旧 any 代码的运行时语义一致。四份消费点里 `api-channel-core` 那处按它
**实际的**行为改名为 `asRecord`（`pickStringByPath` 那处按点分路径下钻，
显式用 `isRecord` 保留「数组也算」的原行为 —— 数组索引 `"0"` 取得到元素）。

##### 判据：P48（硬闸）

取**转成视图**的那一处形态：`typeof X === "object" && X !== null` 之后紧跟
`as Record<string, unknown>`（**同一变量名**，反向引用钉住）。

⚠️ **刻意不数另外两种形态** —— 第一版判据把它们一起算进来，实测报出 **24 处**，
其中一半是这两类，硬套出口只会逼人改坏代码：

- `typeof e === "object" && e !== null && "message" in e` —— **就地读一个字段**。
  套出口要写成 `asRecord(e)?.message` 再判类型，反而多一层
  （`error-message.ts` / `repository-user.ts` 属此类）；
- `if (typeof body !== "object" || body === null) return null` —— **取反早退的守卫**，
  收窄后立刻用掉，没有「视图」这回事（`api-error.ts` 属此类）。

与 P44「N ≥ 24」、P45「不数固定间隔」同一条教训：**判据太宽会逼人改坏代码**。
豁免一条：`is-record.ts` 自身。

#### 16.2.4.53 「把一段文本变成安全的文件名片段」有四份正则（P49 硬闸）

同一件「非法字符换成 `_`」在全库有 **四份各不相同的正则**，而**差异没有一处
写下来**（其中 `lib/comfyui/trainer.ts` 一份随炼丹功能废弃已删除，下表存形态账）：

| 落点                                             | 正则               | 保留点 | 保留 CJK |
| ------------------------------------------------ | ------------------ | ------ | -------- |
| `api/film/bgm/route.ts`                          | `/[^\w.\-一-龥]/g` | ✅     | ✅       |
| ~~`lib/comfyui/trainer.ts`~~（已随炼丹废弃删除） | `/[^\w一-龥-]+/g`  | **❌** | ✅       |
| `server/workshop/comfyui.ts`（两处）             | `/[^\w.-]/g`       | ✅     | **❌**   |

差异是**互相矛盾**而不是「覆盖面不同」：同一个中文名在 bgm 上传路径被保留、
在工坊产出目录被替换成下划线；同一个带点的名字在工坊里保留点、在 Lora 文件名
里把点吃掉（`v1.2` → `v1_2`，与另一条路径产出的名字对不上）。

##### 出口：`~/lib/safe-name` 的两个具名档

```ts
safeFileNameSegment(raw); // 只留 ASCII：字母数字 / 下划线 / 连字符 / 点
safeDisplayName(raw); // 额外保留 CJK（`一-龥`）
```

**「保留哪些字符」是各域的域需求，该有各自的名字** —— 但「有一件事在把非法
字符换成 `_`」这个形状只该有一处定义。为什么分两档：通用片段进
ComfyUI 子目录 / URL 路径，这些下游由 Python 侧与浏览器各自解码，中文名在
不同宿主的编码与规范化（NFC vs NFD、Windows 的 GBK 回退）下不保证往返一致，
ASCII 是唯一确定性的形态；而**要给用户认的名字**（上传的 BGM、Lora 名）
保留 CJK 才有意义，否则「背景音乐.mp3」存成「_.mp3」之后用户在文件管理器里
再也认不出它。

> `~/lib/media/materials` 的 `sanitizeFileName` **不并入本模块**：它做的是
> 另一件事（剥目录成分 + 防 Windows 保留字符 + 长度判据 + 返回 `null` 表示
> **拒绝**），语义是「这个名字能不能用」而不是「把坏字符换掉」。
> 一句话判据：**要「换掉坏字符」用 `safe-name`；要「这个名字能不能用」用
> `materials`。**

##### 判据：P49（硬闸）

取那条**替换形态**：`replace(/[^…]/g, "_")`（含 `+` 变体）—— 精确到
「把一批字符换成下划线」。**不数**别的 `replace`（`.` → `-`、空格归一、
去掉尾斜杠都不在此列）。豁免一条：`safe-name.ts` 自身。

#### 16.2.4.54 「把一个数字按某档精度写成字符串」有 26 处（P50 硬闸）

按**形态**扫出来的账：全库 26 处 `toFixed(`，其中画布设置的 6 个 `format`
回调各写各的小数位。四派写法**都编译、都运行、类型都对**，差别只在几个
语义决定上：

| 决定的                   | 做法 A                                         | 做法 B                                                                 |
| ------------------------ | ---------------------------------------------- | ---------------------------------------------------------------------- |
| **小数位从哪来**         | 写死 `.toFixed(2)`                             | 来自 props（`NumberField` 的 `decimalPlaces`）/ 来自「这个值量纲是几」 |
| **末尾的零要不要留**     | `1.00`（`toFixed(2)`）                         | `1`（剥尾零）—— 而 ComfyUI 存的就是剥过零的形态                        |
| **整数要不要也进格式化** | `Number.isInteger(v)` 提前 `String(v)` → `"3"` | 直接 `toFixed(2)` → `"3.00"`                                           |
| **大数值要不要绕开**     | `value >= 10000` 提前返回                      | 照常格式化                                                             |

还有一处更隐蔽的：`(Math.round(value * 100) / 100).toFixed(2)` ——
先手动舍入到两位再 `toFixed(2)`，那是**两层舍入**（先十进制舍、再二进制舍），
与直接 `toFixed(2)` 在边界值上给出不同答案。

##### 出口：`~/lib/number-format`

```ts
fixed(value, digits); // "0.50" / "1.00"；非有限数 → null
trimmed(value, digits); // "1" / "0.5"（剥尾零；"-0" 归一到 "0"）
trimFixed(value, digits); // 整数不带小数点（Number.isInteger 判据）
alphaText(value); // CSS 的 alpha 段，固定 3 位不剥零
```

- **精度是调用处的域决定**：本模块给具名档，不替调用处选小数位 ——
  把上限也统一成一个数，会把「`1.00` 与 `1` 是两种观感」这件事抹掉；
- **非有限数一律 `null`**（不给 `"NaN"` / `"Infinity"` 字面量）：
  `NaN.toFixed(2)` 是 `"NaN"`，渲染出来是一个**假的值**，
  调用处该走缺值占位（`~/lib/display-value`）；
- **`alphaText` 不剥尾零**：那不是「给人读的数」，而是交给 CSS 解析的
  语法片段 —— 一处写 3 位、一处写 1 位会让「同一件事有一处定义」重新变得
  看不出来；
- **`trimmed` 对负零归一**：`(-1e-9).toFixed(2)` 是 `"-0.00"`，剥完尾零剩
  `"-0"` —— 显示出来会让用户以为「这个值小于 0」（它其实是被舍成 0 的）。

##### 判据：P50（硬闸）

取 **`toFixed(` 这个 API 本身** —— 它是本条账唯一的签名
（`Math.round(v * 100) / 100` 那类写法里也必然有一个 `toFixed`）。
**不数** `Math.round(` 或 `padStart(`：那些是别的账（像素取整 / 补零），
数进来会逼人改坏代码。

#### 16.2.4.55 「把一组值去重 / 合并成有序集合」的排序口径不一（P51 硬闸）

`[...new Set(xs)]` 与 `Array.from(new Set(xs))` 在全库混用，而比选型更要紧的
是**排序口径也不一**。收口前有四种形状，差的是**判据**不是风格：

| 形状                             | 实例                                                                                     |
| -------------------------------- | ---------------------------------------------------------------------------------------- |
| ① 去重，保留首次出现             | `[...new Set(dropped.map((i) => i.innerNodeId))]`                                        |
| ② 去重 + **字典序**              | `Array.from(new Set(rows.map((r) => r.fileName))).sort((a, b) => a.localeCompare(b))`    |
| ③ 去重**同时按字段做键**         | 手写 `for` 循环：`const seen = new Set(); … if (seen.has(key)) continue; seen.add(key);` |
| ④ 两路来源取**并集**（先到先得） | 逐路 `merged.add(o)` 再 `Array.from(merged)`                                             |

②的关键：**`localeCompare` 与 `<` 不是同一个判据** —— 前者让
`"apple" < "Zebra"`（按当前区域设置），后者让 `"Zebra" < "apple"`
（按 UTF-16 码位）。两种混用会让同一份文件列表在不同面板顺序相反。

③的关键：写成 `[...new Set(xs)]` **表达不了**「按哪个字段去重」——
键（`file.absPath`）与值（整个 `LocalWorkflowFile`）是两件事，
于是各处又手写一遍 `for` 循环。

##### 出口：`~/lib/ordered-set`

```ts
unique(values); // 去重，保留首次出现
uniqueSorted(values, cmp?); // 去重 + 字典序（默认 compareText）
uniqueBy(values, keyOf); // 按字段去重，保留首次出现的整项
union(...sources); // 多路来源并集，先到先得
compareText(left, right); // 区域设置比较器（全库唯一）
```

- **顺序是显式参数，不是默认行为**：去重必然产生「留哪一个」的判据；
- **`uniqueBy` 的键为空值即跳过**（`null` / `undefined` / `""`），
  但 **`0` / `false` 是真实键**（收口前那些 `if (!key) continue` 会把它们
  一起丢掉）；
- **不做取交集 / 差集**：目前没有落点，不预置「将来可能用到」的 API。

##### 判据：P51（硬闸）

取一处**形态**：`.sort((…, …) => ….localeCompare(` —— 手写「按当前区域
设置排序」。**不数**不带比较器的 `.sort()`（按码位排是**另一个判据**，
合法且另有所指），也不数数值比较器。

#### 16.2.4.56 「拼一个 data: URL / 读回它的载荷」两处各写一遍（P52 硬闸）

`data:${mime};base64,${…}` 手拼 **3 处**，读回的一侧 **6 处**各写一遍
「从头开始找第一个逗号，后面的就是 base64」。三处读法**互相矛盾**：

| 写法                              | 落在哪                                                   | 缺逗号时                                                                                             |
| --------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `src.slice(src.indexOf(",") + 1)` | `server/workshop/comfyui`、`server/workshop/api-channel` | `indexOf` 给 `-1`，`slice(0)` 把**整串**当 base64 交给解码器（它跳过非法字符）→ **静默解出垃圾字节** |
| `url.split(",")[1] ?? ""`         | `llm/video-task-util`                                    | 判了逗号，但**写成空串** → 写一个 0 字节文件冒充产物                                                 |
| `src.slice(5, comma)` + 读 meta   | `workshop/media-source.server`                           | 只有这一处给得出 MIME                                                                                |

另有一类被无条件忽略的合法输入：**非 base64 的 data URL**
（`data:text/plain,hello`）—— 它的载荷是百分号编码的文本，三处读取实现
都按 base64 解，静默出乱码。

##### 出口：`~/lib/media/data-url`

```ts
isDataUrl(v) / isInlineMedia(v); // 要不要走网络
toDataUrl(bytes, mime); // 字节 → data URL
wrapBase64(base64, mime); // 已有 base64 串 → data URL（上游回 b64_json）
toBase64(bytes); // 只编码（含浏览器侧分块 btoa）
parseDataUrl(v); // { mime, base64 } 或 null
base64PayloadOf(v); // 只要载荷，或 null
```

- **畸形输入给 `null`，不静默解垃圾**：`Buffer.from(垃圾, "base64")`
  **不报错**（它跳过非法字符），所以「有没有逗号」必须显式判；
- **非 base64 形态显式拒绝**（本仓库没有落点用到它；真要支持时在这里加
  一条分支，而不是让每个调用处各判一次）；
- **服务端与浏览器两侧都给**：收口前 3 处写入全在服务端，而读取侧的
  `character-portrait-client` 在浏览器里 —— 只覆盖 Node 分支等于让
  「浏览器上能不能编码」没有任何判据（`toBase64` 里 `Buffer` 分支与
  分块 `btoa` 分支都有用例）。

##### 判据：P52（硬闸）

取**三条只在本条账出现的形态**：

1. 字面量 `data:${…};base64,${…}`（模板串拼接）；
2. `indexOf(",")` —— 精确到「从这里切 base64 载荷」；
3. `split(",")` **且同文件出现 `data:` 前缀** —— **更差的那一种写法**。
   这一条必须一起数：与 P13「只数合规的那种、漏掉更差的那种」同款 ——
   判据漏掉更差的写法，被拦下的就永远只是合规者
   （`video-task-util` 的 HEAD 版本正是 `split(",")` 那一档）。
   但 `split(",")` 在本仓库另有 CSV 解析的用法，故要求 `data:` 前缀同现。

**刻意不数 `startsWith("data:")`** —— SSE 帧前缀也是这个写法
（`lib/llm/browser` / `lib/llm/server` 的 `data: {...}`），数进来会把
**流式解析**误判成本条账。

#### 16.2.4.57 「按键就做一件事」有三处各写一遍键判据（P53 硬闸）

按**形态**扫出来的账：全库 **3 处**在一个元素上自己实现键盘动作，
而它们对三件事各判各的：

| 决定的                      | 收口前的三处                                                                      |
| --------------------------- | --------------------------------------------------------------------------------- |
| **键名叫什么**              | `ShellTabs` / `TitleBar` 判 `"Enter"` 或 `" "`；`ScriptMarkdownEditor` 判 `"Tab"` |
| **要不要 `preventDefault`** | 三处都写了，但混在**同一个 `if`** 里 —— 看不出「吞掉默认行为」是谁决定的          |
| **`event.repeat` 收不收**   | 三处都没收                                                                        |

**第一条是真缺陷，但它是「碰巧」的**：无修饰单键的 `event.key` 是**带 Shift
的大写字符**（`Shift+Space` 给 `" "`、`Shift+a` 给 `"A"`）—— 直接拿调用处
手写的 `" "` / `"Enter"` 去比，命中与否取决于那个键**恰好**叫什么。
页签那两处**碰巧**没事（`" "` 与 `"Enter"` 带不带 Shift 都一样），
但「Space 键」在 UI 上通常显示成 `Space`，判据写成 `" "` 就**没人能一眼
确认它对不对**。`ScriptMarkdownEditor` 那处反过来：它是**唯一**吞掉
Shift+Tab 的落点（本该放行）。

##### 出口：两个落点、一个判据

```ts
// 键名归一（唯一出口，`~/lib/keyboard`）
normalizeKeyName("Space") === "space"; // 与 " " 同一个键
normalizeKeyName("A") === "a"; // 带 Shift 的单字符
KEY.Enter / KEY.Space / KEY.Escape; // 具名键的字面量
isKeyIn(event.key, [KEY.Space, KEY.Enter]);

// 元素上的那一个 onKeyDown（`~/components/ui/simple-key-handler`）
<div role="tab" tabIndex={0}
  {...simpleKeyHandler(["Space", "Enter"], () => select(id))} />;
```

- **两个落点共用一份归一规则**：`simpleKeyHandler` 内部调
  `normalizeKeyName`，**不自己记一份键名表** —— 再记一份就是本条账要消除的
  那种重复；
- **`preventDefault` / `ignoreRepeat` 都是显式选项**（默认 `true`）：
  「吞掉默认行为」「按住不放不连发」都是决定，不是顺带；
- **与 `useHotkey`（§16.2.4.23）分工**：那个管**全局**监听（挂 `document`、
  有 `enabled` / `filterInput` / 生命周期），本出口管**元素上**的那一个
  `onKeyDown`；
- **与 `enterCommit`（§16.2.4.29）分工**：那个管**输入框**里的 Enter 提交 /
  Esc 取消（含 IME 与 Shift 排除），本出口管**其它键**。两者共用
  `~/lib/keyboard` 的归一，**不各自判一次**。

##### 判据：P53（硬闸）

锚**键盘事件对象上的 `.key` 与一个字面量比对**（`e.key === "…"` /
`event.key !== "…"`）—— 精确到「拿事件里的键名去和调用处手写的字符串比」。

**锚点必须落在事件对象上，不能只锚 `.key`**：本仓库的 `UsageField.key`
（结果字段名）也叫 `.key`，只锚 `.key` 会一次报出 6 处
「`f.key === "mode"`」这种**数据字段比较**（实测）。故要求左侧是
**键盘事件名**（`e` / `ev` / `evt` / `event` 或 `…Event` 结尾者）。
这也把「`onKeyDown` 只转发不判键」正确放过。

**不数** `onKeyDown` 本身（那会把「只转发事件」一起算进来），也不数修饰键
（`ctrlKey` / `metaKey`，那是 `useHotkey` 的账）。

**已知边界（刻意不判）**：把键名**解构**出来再比
（`({ key }: KeyboardEvent) => key === "Tab"`）不在本判据内 —— 那个 `key`
已经脱离了「事件对象」这个名字，机器判不出它是事件字段还是数据字段。
与 P37「忙碌位」、P30「错误位」同款：按名字判的部分只判能判的那一半。

三个落点在 `EXEMPT_FILES.P53` 里**显式登记**：`~/lib/keyboard` 与
`simple-key-handler`（出口自身的实现）、`use-enter-commit`（IME 与 Shift
排除的域判据）、`use-hotkey`（修饰键组合与全局生命周期）。

#### 16.2.4.58 「剥掉 / 判断 SGR 转义序列」有四处、且判据各不相同（P54 硬闸）

同一件「把 `\x1b[…m` 从文本里处理掉」在全库有 **4 处**，而它们的**判据不同**：

| 落点                                                          | 它做什么                           | 判据                                                                               |
| ------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------- |
| `lib/log/log-ansi` 的 `SGR_RE`                                | 剥 SGR，用于解析成带样式片段       | 转义符**必须在**（`\x1b[`）                                                        |
| `logs/log-record` 的 `stripSgr`                               | 切记录**之前**剥残留颜色码         | 连**残缺颜色码**（只剩 `[90m` / `[0m`，转义符在管道里丢了）一起剥                  |
| `logs/log-row-style` 的 `hasAnsi`                             | 决定「按 ANSI 上色还是走词法上色」 | **只判不改**                                                                       |
| `session-banner.server` + `log-sessions`（均已随 #1326 撤掉） | 画横幅 / 认横幅                    | **写侧与读侧**各持一份同样的颜色码字面量（教训：同一件事的输入与判据不该各存一份） |

三件事此前**没有一处写下来**：

1. **要不要连残缺码一起剥** —— `stripSgr` 剥了，`SGR_RE` 没剥。少剥那一层
   的表现是面板上显示成 `[[OK]【[90m[OK[0m] …`；
2. **读侧与写侧用的是同一个颜色** —— 写侧改了横幅色、读侧就**认不出自己写的
   横幅**（会话切分会把那条边界当成普通文本行）。这一对已随 ISSUE #1326
   「一次启动一份文件」撤掉（边界由文件名承担），但**教训留着**：它当年不是
   「重复代码」，而是同一件事的输入与判据分成两处；
3. **「只判」与「剥掉」是两条账** —— 混在一个函数里会让「谁在剥、谁在看」
   只能靠读实现去猜。

##### 出口：`~/lib/log/log-ansi`

```ts
hasSgr(text); // 只判：有没有完整 SGR
stripSgr(text, { includePartial }); // 剥；`includePartial` 默认 true
stripAnsi(text); // 剥全部（含光标 / 清屏序列）
```

（`BANNER_ANSI` 横幅色板已随会话横幅一起撤掉 —— 它零消费方，见上一条。）

- **`includePartial` 是显式参数**：那个分歧此前只存在于 `stripSgr` 的实现
  里，现在它是调用处能看见的决定（默认取「剥得更全」那一档 —— 留在正文里的
  `[90m` 会原样显示给用户）；
- **同一件事的输入与判据不许分两处**（`BANNER_ANSI` 当年的教训）：色板撤了，
  但「写侧取的那个字面量 = 读侧比的那个字面量」这条要求在别处仍成立；
- **转义符字面量只在本模块写**：其余三处都从它取。

##### 判据：P54（硬闸）

锚**转义符字面量**（`\x1b[` / `\u001b[` 打头、紧跟数字分号、以 `m` 收尾）。
**不数**单独的 `\x1b`（光标移动 / 清屏是另一条账）。

#### 16.2.4.59 「标识符的两种书写法怎么换算」的判据写在表达式里（P55 硬闸）

全库只有 **1 处**做这件事（`lib/shell/overlay-z` 的 `zClass`）：

```ts
const kebab = tone.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
```

看起来是「一行小工具」，但它的产物要与 `globals.css` 的 `@theme` 变量
**逐字一致**（`z-canvas-ui` / `z-canvas-max` …），而**写错时是静默的**：
Tailwind 找不到类名不会报错，只是那一层**没有 `z-index`**（浮层该压过谁
就压不过了）。判据既然写在表达式里，「`canvasUi` 该变成 `z-canvas-ui` 还是
`z-canvasui`」这件事就只能靠读代码的人在心里跑一遍正则。

##### 出口：`~/lib/case-token`

```ts
toKebabCase("canvasUi"); // "canvas-ui"
toCamelCase("canvas-ui"); // "canvasUi"（与上面成对收在同一处）
```

三条**刻意不做的花活**（每一种都有人以为「该这样」，写下来才不会有人来加）：

1. **不处理连续大写**（`HTTPServer` → `h-t-t-p-server`）—— 本仓库档名全是
   单驼峰，要处理缩写就得引入「哪里是词边界」的猜测；
2. **不 `trim` 连字符**（`_base` → `_base`）—— 前导下划线是「私有」的语义；
3. **不转数字与符号**。

`toCamelCase` 目前**没有消费方**（为「读回自己的输出」准备）—— 它
**有用例、没有调用处**是刻意：判据先立着，比等人再猜一次划算。

##### 判据：P55（硬闸）

锚**那条替换形态**：`/[A-Z]/g` 且同串出现 `${` 插值（即「大写字母前插
连字符」）。**不数**别的 `[A-Z]` 用法（`toUpperCase()`、校验正则）。

⚠️ 两类「看起来像」的替换**不属于本条账**，别硬搬进来：`replace(/:/g, "-")`
（把时刻写进文件名）是「哪些字符非法」的账；`replace(/[^…]/g, "_")`
（文件名安全化）见 §16.2.4.53 的 `~/lib/safe-name`。

#### 16.2.4.60 「把一段路径拼成可展示的一行」有 18 个文件各写各的（P56 硬闸）

同一件「把一条文件系统路径变成界面上的一行」在全库散着三种写法，而它们对
**三件事**各判各的：

| 落点                                | 相对谁                           | 分隔符                               | 超长怎么办          |
| ----------------------------------- | -------------------------------- | ------------------------------------ | ------------------- |
| `api/logs/list` / `api/logs/export` | `path.relative(LOG_ROOT, …)`     | `.replace(/\\/g, "/")`               | 交给 CSS `truncate` |
| `api/debug/source`                  | `path.relative(PROJECT_ROOT, …)` | `.split(path.sep).join("/")`         | 原样（弹窗里滚动）  |
| `api/update-check`                  | `path.relative(REPO_ROOT, …)`    | 不归一                               | 不展示              |
| `CustomNodesSettings/parsing`       | 不相对（原样绝对路径）           | `.replace(/\\/g, "/")`               | 交给 CSS `truncate` |
| `NodesTab` / `SettingsParts`        | 原样绝对路径                     | 不归一                               | CSS `truncate`      |
| `SettingsParts` 的进度行            | 原样                             | `split(/[\\/]/).slice(-2).join("/")` | **取末 2 段**       |

三处差异的**代价**：

1. **同一个文件在不同面板显示成三种样子** —— 日志列表面板给
   `log/exports/a.txt`，自定义节点设置给 `F:\AI\…\log\exports\a.txt`；
2. **用户会把界面上这行文本复制到终端 / URL / `vscode://file/` 里去用**，
   而 `\` 在那一侧是转义符不是分隔符 —— 8 处归了一、2 处用 `path.sep` 归、
   其余不归，于是「能不能复制去用」取决于落在哪个面板；
3. **视图侧清一色 `truncate`（CSS `text-overflow: ellipsis`）只留头部**，
   而路径的**语义在尾部**（哪个文件 / 哪个包）：`F:\AI\Other\Comfy-APP-T3\src\components\studio\workflo…`
   —— 被切掉的恰好是用户要看的那一段。全库唯一「保留尾部」的写法在
   `SettingsParts` 里，且只保留最后 2 段、不含省略标记。

##### 出口：`~/lib/path-display`

```ts
toDisplayPath(raw, base?); // 相对 base + 归一分隔符（相对不上就原样返回）
stripPathPrefix(raw, "ComfyUI-"); // 剥固定前缀（不是「根目录」，是「命名约定」）
lastSegments(raw, 3); // 取末 N 段（路径太长只留「是哪个包 / 哪个文件」）
ellipsisMiddle(text, 40); // 超长省略中段（保头保尾，标记占自己的额度）
normalizeSlashes(raw); // 反斜杠 → 正斜杠 + 剥前导 ./
```

三条口径：

- **相对不上就不剥**（不做 `..` 推导）—— 展示层要的是「相对这台机器上的哪个
  根」，`../../..` 那一串对用户没有信息量；
- **`lastSegments` 按「段」切，不按字符切** —— 段是不会被切一半的语义单位，
  比字符级中段省略更符合直觉；
- **`ellipsisMiddle` 与 `~/lib/text-clamp` 的 `clampText` 分工**：那个只保一头
  （服务诊断文本：报错原因在前 / 日志最新在后），本函数保两头（服务有结构的
  短标识：路径 / URL / id，头尾都有信息量、中段没有）。

##### 判据：P56（硬闸）

锚**「手工把路径变成展示文本」的三种形态**：

1. `path.relative(` —— 但**排除包含判据**（`rel.startsWith("..") || path.isAbsolute(rel)`
   是判断「这个路径在不在 root 里」的标准写法，不是展示）；
2. `.split(/[...]/).pop()` / `.split("/").pop()` —— 取末段（`path.basename`
   **不算**：它是 Node API，在「解析已有路径」里是正确的）；
3. `.replace(/\\/g, "/")` —— 分隔符归一。

**刻意不数** `path.join` / `path.resolve` / `path.dirname`（那些在拼路径，
不是展示），也不数 `path.basename`（同上）。

两个**显式豁免**（题面差异，不是遗漏）：

- `~/lib/media/mime-ext`：`extOfPath` / `stemOfPath` 是**扩展名解析**
  （§16.2.4.51 的 P47 出口），它的「取最后一段」要的正是 `split().pop()` 的
  语义 —— `"a/b/"` 这种**目录形态**必须给出空段，而 `lastSegments` 刻意跳过
  空段（展示层不希望显示成 `a//b`）。两者对空段的判据不同；
- `~/components/ui/media-drag-source` 的 `displayNameFromUrl`：判据是「最后
  一段为空就**回退到整串**」—— `/a/b/` 取末段给空串、于是回退到 URL。
  这条已有用例钉住。

#### 16.2.4.61 「剔掉私有 prop 再透传」的剔除表有 4 份、且类型与运行时是两份（P57 硬闸）

十几个基元都有同一段「从 props 里摘掉自己的私有字段、剩下的 `...rest` 原样
透传给底层元素」，而**剔除表各写各的，且类型侧与运行时侧是两份**：

```ts
interface XxxProps extends Omit<React.ComponentProps<"input">, "type" | "value" | "onChange"> { … }
function Xxx({ type, value, onChange, ...props }: XxxProps) { … <input {...props} /> }
```

两处必须逐字一致，而它们**没有任何机器判据**：

- **表里有、解构里漏** → 该字段**静默透传给 DOM**。React 19 对未知属性只是
  一条 console 警告（构建与测试都不拦），而 `value` / `onChange` 这类受控字段
  漏掉的表现是**双份受控**：既有基元的受控状态、又有调用处经 DOM 直接写进去的
  值 —— 界面表现为「输入框里有值但状态没变」；
- **解构里有、表里漏** → TS 报错，这一侧安全（所以真正会漏的只有上一条）；
- **同一件事（如 `className` 的合并）在两处各写一遍表**，改一处漏一处的代价是
  「同一个基元在两个文件里形态不同」。

##### 出口：`~/lib/dom-props`

```ts
const OWN_PROPS = ["type", "value", "onChange"] as const; // 表只写一遍
type Props = OmitOwnProps<React.ComponentProps<"input">, (typeof OWN_PROPS)[number]> & { … };
const { own, rest } = splitDomProps(props, OWN_PROPS); // 同一份表，运行时剥
commonOwnProps(["src", "alt"], ["src", "poster"]); // 两表**取交集**（不是并集）
```

- **`commonOwnProps` 是取交集**：基元同时扩展两类底层（`img` + `video`）时，
  该剔的是**两个底层共同接管的**那几个。写成 `[...A, ...B]`（并集）会把只属于
  一个底层的字段也剔掉 —— 那个底层再也拿不到它该有的属性，且**没有报错**；
- **`splitDomProps` 只做「搬」**：不给默认值、不合并 `className`（那是调用处的
  域决定，放进这里会让「这个字段到底是不是被改过」只能去读实现）；
- **未传的私有键不凭空补 `undefined`**（`k in rest` 而非 `k in schema`）。

##### 判据：P57（硬闸）

锚**「类型侧写了一张私有字段表」这个形态**：`Omit<` 的基类型是**底层元素 /
组件的属性集**（`React.ComponentProps<…>` / `HTMLAttributes<…>` /
`…Primitive.…Props` / `LucideProps` / `typeof <组件>`），且第二个参数是字符串
字面量键。

**刻意不数** `Omit<SomeModel, "id">` 这类**数据模型**的排除（它们不是「透传给
DOM 的属性」，`Omit` 在那里只是表达「这条记录还没有 id」）—— 形态上的分界线是
**Omit 的基类型**。

#### 16.2.4.62 「给一个异步结果加超时」的定时器样板有 8 处（P58 硬闸）

`Promise.race` + `setTimeout` 的样板散在六处，而它们对三件事各判各的：

| 落点                                  | 定时器谁来清                 | 超时之后                              | 时长 / 文案            |
| ------------------------------------- | ---------------------------- | ------------------------------------- | ---------------------- |
| `use-workflow-detail-loader`          | `.finally(clearTimeout)`     | `reject`                              | 参数化 + 自算秒数      |
| `comfyui/firstframe`                  | 三个分支各清一次             | `reject`                              | 硬编码 `5 * 60 * 1000` |
| `process/process-launch`              | 只在 `exit` 分支清           | `finish(null)` 哨兵                   | 参数化                 |
| `server/film/orchestrator`            | `close` / `error` 两分支各清 | `cp.kill("SIGKILL")` + `resolve` 哨兵 | 参数化                 |
| `api/llm/ollama-start`                | `done()` 里清                | `settle({ok:false})`                  | 硬编码 grace           |
| `workshop/ShotStudio` / `VideoStudio` | `onSettled` 里清             | `close()` + `resolve`                 | 硬编码 30 分钟         |

差异的**代价**：

1. **漏清一处就是悬挂的定时器** —— 把子进程 / 流引用留到超时才释放，
   长跑下来是「进程还在占 GPU，而代码以为早放弃了」；
2. **「超时算失败还是算一种结果」没一处写下来** —— 同一件事在
   `firstframe` 里 `reject`、在 `runFFmpeg` 里 `resolve({code:-1})`，
   调用方只能逐个去读实现；
3. **时长的量纲换算重复** —— 三处自己算 `${ms / 1000}s`、三处硬编码。

##### 出口：`~/lib/with-timeout`

```ts
withTimeout(promise, ms, { label, message, onTimeout }); // 超时**抛** TimeoutError
withTimeoutResult(promise, ms, fallback, { onTimeout }); // 超时**给兜底值**（不抛）
sleep(ms); // 「等一会儿」（不是本条账，但同属定时器一族，收在一处）
```

- **两条出口共用一条「胜出即清定时器」的收尾** —— 成功 / 失败 / 超时三条路径
  都经同一个收尾，调用处不再各写一遍 `clearTimeout`；
- **`onTimeout` 是显式钩子**：把「超时不只是放弃等待」（杀子进程 / 退订）收进来，
  而且**钩子抛错不顶替超时结论**（收尾失败不该改变「这是一次超时」）；
- **`withTimeoutResult` 的 `fallback` 是值不是工厂** —— 调用处要「按当时的状态
  算兜底」请自己包一层，出口不猜兜底值依赖什么。

##### 判据：P58（硬闸）

锚**「一个定时器在赛跑里把 Promise 结算掉」这个形态**，两种写法都数：

1. **`Promise.race(` 与 `setTimeout(` 同现**；
2. **`setTimeout(` 回调里 `resolve(` / `reject(`**（不用 race 而靠「谁先结算谁
   算数」的那一档），以及回调里调一个**本地结算助手**（`finish(` / `settle(` /
   `done(`）。

**刻意不数**：

- `new Promise((r) => setTimeout(r, ms))`（「等一会儿」的 sleep，没有赛跑、
  没有对手 —— 但它收在同一文件的 `sleep` 里）；
- **看门狗 / 防抖**（`setTimeout(() => void fail(…))`：定时器到点**做事**，
  不结算任何 Promise）—— 实例是 `executor-ws.armWatchdog` 与 `runner-state`
  的三处 debounce；
- **两路来源抢跑**（`Promise.race` 但无 `setTimeout`）—— 实例是
  `comfyui/status` 的「权威查询 vs 抢跑探测」：没有定时器、没有要清的东西；
- **有 `setTimeout` 但没有 `clearTimeout` 的文件**（该等一个窗口就等完，
  没有别的路径能先赢）—— 实例是 `external-open.detectFolderHelper`。

#### 16.2.4.63 「把一个数夹进一个区间」有 27 处各写一遍（P59 硬闸）

全库 **27 处**手写 `Math.min` / `Math.max` 的夹取，写法分四派 —— **四派都编译、
都运行、类型都对**，差别只在几个从没被写下来的**语义决定**上：

| 决定的              | 做法 A                                                            | 做法 B                                                            |
| ------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| **参数顺序**        | `Math.min(max, Math.max(min, x))`                                 | `Math.max(min, Math.min(max, x))`                                 |
| **整数从哪来**      | 夹在取整**内层**（`Math.min(max, Math.max(min, Math.round(x)))`） | 夹在取整**外层**（`Math.round(Math.min(max, Math.max(min, x)))`） |
| **非有限数**        | `Number.isFinite` 守卫，返回兜底值                                | 直接进 `Math.max` —— `Math.max(0, NaN)` 是 `NaN`                  |
| **只有下限 / 上限** | 写成半个夹取（`Math.max(0, x)`）                                  | 另写一个具名函数                                                  |

**参数顺序这一条最要紧，因为它在类型上不可分辨**：`clamp(x, min, max)` 与
`clamp(min, max, x)` 都是 `(number, number, number) => number`，传反了不会
报错，只在边界值上给出不同答案。

**「非有限数怎么办」的代价是静默的**：`NaN` 交给 `style={{ width: NaN }}` 是
无效值、交给数据库是 `null`、交给 `Math.round` 还是 `NaN` —— 它会在整条链路上
一路传下去。收口前只有少数几处有守卫。

**取整顺序的代价**同样是静默的：先取整再夹，在 `[0, 0.4]` 区间里 `0.6` 会先
变成 `1`、再夹成 `0.4` —— 得到一个**不是整数的整数值**。收口前
`media-source.server` 是「先夹后整」、`video-studio-utils` 是「先整后夹」，
两处都「对」只是因为它们的区间端点恰好是整数。

##### 出口：`~/lib/clamp`

```ts
clamp(value, min, max); // 夹进 [min, max]；NaN → min（Infinity 按大小夹）
clampInt(value, min, max, { mode }); // 夹取 + 取整（先夹后整）
```

- **签名把被夹的值放第一位**（`clamp(value, min, max)`）—— 与调用处「先有值、
  再定区间」的读法一致，也让人一眼看出哪个是被夹的那个；
- **`NaN` 返回 `min`，`±Infinity` 按大小夹取** —— 前者是「算不出来」，
  后者是「明确大了 / 小了的数」，两件事分两种处理；
- **区间本身不做校验**（`min > max` 时结果落在 `min`）—— 那是调用处的常量
  写错，在这里悄悄换序只会把错误藏起来；
- **`clampInt` 先夹后整**，取整模式（`round` / `floor` / `trunc`）是显式选项，
  因为帧数取整与分页取整确实是**域决定**；
- `~/lib/progress` 的 `clampPct` **改用本出口实现**（它自己仍带「非有限数 → 0」
  的域口径），不再各写一份 `Math.min(PROGRESS_MAX, Math.max(0, …))`。

##### 顺带修掉的一处真缺陷

`comfy/comfy-readiness-client` 的 `Math.min(opts.pollMs ?? POLL_MS, Math.max(timeoutMs, 1))`
看着像夹取，**实则漏了下限**：`opts.pollMs` 传 `0` 或负数时会真给 `0`，
轮询变成**不等待的死循环**。改成 `clamp(…, 1, timeoutMs)` 后才是它本来想表达的
「夹在 `[1, timeoutMs]`」。

##### 判据：P59（硬闸）

锚**两种 Math 的嵌套**这个形态签名：`Math.max(` 里包着 `Math.min(`、或反过来。

**刻意不数**：

- **同一种 Math 的嵌套**（`Math.max(1, 1 / Math.max(zoom, 0.01))`）—— 那是
  **取值**不是夹取，实例是 `NodeFrost`；
- **半个夹取**（`Math.max(0, filtered.length - n)` 只有一个边界）—— 那表达的
  是「不许为负 / 不许超过 n」，不是「放进区间」，实例是 `LogPanel` /
  `log-virtual` 的防负索引；
- **出口自身的实现**（`lib/clamp.ts`）。

#### 16.2.4.64 「把一个外来串归一成大写记号」有 30 处各写一遍（P60 硬闸）

全库 **30 处**各写一遍 `(x ?? "").trim().toUpperCase()` 这一族，而它们
**不是同一件事**，差别只在两个语义决定上：

| 决定的           | 做法 A                            | 做法 B                                 |
| ---------------- | --------------------------------- | -------------------------------------- |
| **要不要吃空白** | `.trim().toUpperCase()`           | 只有 `.toUpperCase()`                  |
| **缺省给什么**   | `(x ?? "").toUpperCase()`（空串） | `(x ?? "*").toUpperCase()`（放开记号） |

**「要不要 trim」这一条决定匹配成败**：ComfyUI 的 `object_info` 里类型字段
带尾随空白的形态真实存在，而模式码来自用户输入（前后空格是手滑的常态）。

收口前的实况是**同一个文件里两种写法并存**：`lib/workshop/model-mode-contract.ts`
的 `builtInModeContract` 用 `mode.trim().toUpperCase()`、同文件的
`modeContractEntries` 用 `(mode ?? "").toUpperCase()` —— **同一个模式码，
经过前者匹配得上、经过后者匹配不上**，而两处都看不出来自己在做不同的事。

##### 出口：`~/lib/upper-token`

```ts
upperToken(value); // 吃空白、折大写；缺省（含非字符串）给 ""
upperTokenOr(value, fallback); // 缺省给具名兜底（默认 "*"）
```

- **只有一个口径：吃空白**。想「不吃空白」的调用处没有正当理由（空白从来不
  携带语义），所以刻意**不提供开关** —— 提供开关就等于把那条分歧留在库里；
- **参数接受 `unknown`** —— 这是相对手写版的一处**收窄**：`rec.mode` 这类外来
  值的类型是 `unknown`，手写版各写一遍 `typeof x === "string" ? … : ""`；
- **`upperTokenOr` 的兜底不做 trim / 大写** —— 那是调用处自己的常量；
- **刻意不数 `x.toUpperCase()`**（`x` 是类型上非空的 `string`）—— 那是
  「把已知值画成大写展示」，不是「归一外来串」，实例是 `log-store` 的行内
  级别与 `StyleSwitcher` 的档名展示。数进来会逼人改坏代码。

#### 16.2.4.65 「跨组件广播一条应用事件」有 11 处裸写（P61 硬闸）

全库 **5 条**自定义事件散在 **6 个文件**里订阅或派发，而它们的**命运各不相同**
—— 这不是重复代码，是**同一份字面量的两端分开两处**：

| 事件                                    | 事件名的定义处                                  | 订阅侧                  | 派发侧                   |
| --------------------------------------- | ----------------------------------------------- | ----------------------- | ------------------------ |
| `comfyapp:canvas-store-changed`         | `lib/project-canvas/canvas-store`（**不导出**） | 视图侧 3 处硬编码字符串 | 同定义处                 |
| `canvas:produce`                        | **没有**                                        | 1 处硬编码              | 2 处硬编码               |
| `open-task`                             | **没有**                                        | 1 处硬编码              | **已经不存在**（死监听） |
| `comfyapp:local-workflows-path-changed` | 订阅方自己的模块常量（**不导出**）              | 同定义处                | 视图侧硬编码             |
| `custom-nodes:updated`                  | `config/custom-nodes`（**导出了**）             | 视图侧 import           | 同定义处                 |

前四条的失效模式是同一种，**且全是静默的**：

1. **写侧改名、读侧认不出自己** —— 与 §16.2.4.58 的横幅色板同款；
2. **写侧删掉、读侧永远等不到** —— 实测有**两条死监听**：`open-task` 的注释
   还写着「VideoQueueModal 的详情按钮通过它请求打开详情」，而那个派发早已搬走；
   `comfyapp:local-workflows-path-changed` 更彻底，全库只有监听侧。
   **没有任何构建、测试会报它们**；
3. **载荷类型只在读侧写一遍** —— `canvas:produce` 的
   `{ id, resultPath, resultMediaType }` 只在订阅侧有个 `as {...}` 断言，
   派发侧多写一个字段不会有人发现。

##### 出口：`~/lib/app-events`

```ts
emitAppEvent("canvas:produce", { id, resultPath }); // 带载荷
emitAppEvent("comfyapp:canvas-store-changed"); // 纯信号（派发普通 Event）
const off = subscribeAppEvent("canvas:produce", (p) => {
  /* p 类型已知 */
});
```

- **事件名与载荷类型同处定义**（`AppEvents` 表）—— 名字与形状在同一行上，
  改名时编译期就能看见所有读侧；
- **订阅与派发各一个带类型的函数** —— 读侧不必再 `as` 断言；
- **无 `window` 时派发直接返回、订阅返回空操作** —— 调用方可以无条件
  `return subscribeAppEvent(…)`，不必自己判环境；
- **刻意不做「排队重放」**：事件是「此刻的广播」，补发一条上一轮的广播会让
  读侧拿到过期的载荷；
- **刻意不做事件总线 / 订阅中心**：这是 DOM 的 `window` 事件原样转发，多一份
  注册表就多一处能泄漏的地方。

##### 判据：P61（硬闸）

锚**两种形态**：① `new CustomEvent(`；②
`window.addEventListener("<带冒号的名字>"`（应用事件的命名空间形态）。

**刻意不数** `addEventListener("click")` 这类 DOM 原生事件名（没有冒号），
也**豁免**出口自身（`emitAppEvent` 的定义处当然要 `new CustomEvent`）。

⚠️ **`src/config` 因此进了扫描根**：`custom-nodes:updated` 的派发侧住在
`src/config/custom-nodes.ts` —— 只扫前四条根等于让这条事件的一半落在扫描面
之外（与 `src/lib` 加进来同款）。

#### 16.2.4.66 「把一组 props 转成另一个键的 props」有 42 处（P62 硬闸）

按形态扫出来的账：全库 **42 处** `onChange={(e) => FUNC(e.target.value)}`
（含 `checked` 那一半）。它们都做同一件事 —— 把 DOM 事件里取出来的**值**，
交给一个只关心值的回调。而写法分四派，每一派都编译、都运行、类型都对：

| 决定的         | 做法 A                   | 做法 B                                                                                      |
| -------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| **取哪个字段** | `target.value`           | `target.checked`（复选框 / 开关）                                                           |
| **事件参数名** | `event`                  | `ev` / `e`（三种混用，看不出是不是同一件事）                                                |
| **就地转换**   | `Number(e.target.value)` | `e.target.value.replace(/[^\d]/g, "")` —— 转换散在视图里                                    |
| **去处**       | 一个 setter              | `{ ...prev, k: e.target.value }` / `patch({ model: e.target.value })` —— **键名靠人眼对齐** |

前两派是纯样板。真正的病灶在后两派：

- **转换散在视图里**时，「这个输入框收不收小数 / 允不允许负号」就变成每处
  各自实现的行为 —— 同一个「时长」字段在两处各判各的，用户能在其中一处
  打出另一处打不出的字符；
- **键名靠人眼对齐**时，与 `value={cfg.model}` 的键名写错一个字符就编译通过、
  运行时**静默写到另一个字段上**。

##### 出口：`~/lib/form-props`

| 导出                               | 用途                                                        |
| ---------------------------------- | ----------------------------------------------------------- |
| `textHandler(onValue, transform?)` | 文本 / `textarea` / `select`：取 `target.value`             |
| `checkedHandler(onValue)`          | 复选框 / 开关：取 `target.checked`                          |
| `numberHandler(onValue, fallback)` | 数字框：取 `value` 再转数，**读不出来时给调用处说的那个值** |
| `bindKey(patch, key)`              | 值回调 → 对象改写（键名只出现一次）                         |
| `readTextInput(event, onValue)`    | 就地取值（给「同一事件里还要做别的事」的落点）              |
| `digitsOnly`                       | 「只要数字」这条过滤规则的**一处定义**                      |

```tsx
<input value={q} onChange={textHandler(setQ)} />
<input value={n} onChange={numberHandler(setN, 5)} />
<input type="checkbox" onChange={checkedHandler(setFlag)} />
```

两条刻意的口径：

1. **`numberHandler` 的 `fallback` 是必填的** —— `Number("abc")` 是 `NaN`
   （一路传播到 `style` / 落库），而 `Number("")` 更隐蔽：它是 **`0`**，
   `Number.isFinite` 拦不住。不判空串，「用户把输入框清空」会被写成
   「设为 0」。实测这一条是写实现时被自己的用例抓出来的；
2. **回调只收值，不收事件** —— 视图不再接触事件对象。少数必须在同一个事件里
   读 `scrollHeight` 的落点走 `readTextInput`（取值仍只有一处）。

##### 判据：P62（硬闸）

锚**两种形态**：`X => FUNC(X.target.value)` 与 `X => FUNC(X.target.checked)`。

**刻意不数**带语句体的 `onChange={(e) => { … }}`：那一族常常要在同一个事件里
做别的事（调高度、按值分派多个字段），数它只会逼人把多步逻辑塞进一个表达式
去迎合判据。

#### 16.2.4.67 「给一个列表做分页 / 窗口切片」有 8 处（P63 硬闸）

按形态扫出来的账：全库做「从一个列表里切出一段」的算术。而它们不是同一件事
的几种写法，是**三种方向相反**的窗口 —— 此前从未被写下来：

| 族           | 语义                          | 收口前落点                                                                                                                                                                                    |
| ------------ | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **倒序分页** | 第 1 页**最新**，往前翻看更早 | `log-store` 的 `selectPageLogs` + `LogPanel` 的「之后还有多少条」                                                                                                                             |
| **尾部窗口** | 恒取最后 N 条                 | 两个日志弹窗的 `logs.slice(-300)`（**逐字相同**）、`workflow-run-store`、`generation-log.server`、`use-runtime-log-source`、`executor-cli` 的 stderr 尾部、`app/api/logs/sessions` 的会话清单 |
| **平行分块** | 从头按片长切                  | `ui/code-block` 的 `chunkIndex * CHUNK_LINES` + `ceil(total / CHUNK_LINES)`                                                                                                                   |

三者的**边界处理各不相同，而每一种差异都是静默的**：

- **空列表**时 `end` 可能为负（`slice(0, -5)` 不是空窗口，而是「从末尾倒数」）；
- **页码越界**（用户在 3 页时删到只剩 1 页）—— 表现成「看着第 1 页、state 里
  却是第 9 页」；
- **`pageSize` 传 0 / 负数**—— `ceil(total / 0)` 是 `Infinity`，页脚渲染成
  「第 1 / Infinity 页」；
- 同一个 `300` 在两处各写一遍，**谁都没说为什么是 300**。

##### 出口：`~/lib/page-window`

| 导出                                | 回答的问题                                      |
| ----------------------------------- | ----------------------------------------------- |
| `tailPages(items, page, size)`      | 倒序分页的第 N 页（越界钳回，并返回钳过的页码） |
| `countAfterPage(total, page, size)` | 这一页之后还有多少条更新的                      |
| `tailWindow(items, size)`           | 最新的 N 条（**不含页码**，与分页不是同一支）   |
| `chunkRange(total, size, index)`    | 平行分块的第 index 块覆盖的范围                 |
| `LOG_MODAL_MAX_ROWS`                | 日志弹窗的行数预算（那个 `300` 的出处）         |

三条刻意的口径：

1. **`Infinity` 与 `NaN` 分开处理** —— `NaN` 是「算不出来」→ 落回第 1 页 /
   第 0 块；`±Infinity` 是「明确超出范围」→ 交给 `clamp` 撞到那一端。
   ⚠️ 这一支实测踩到过：最初写的 `Number.isFinite(x) ? … : 默认` 会把
   `Infinity` 一起归成第 0 块，而 `slice(Infinity, Infinity)` 静默给空；
2. **`pageSize` 一律按「至少 1 条」处理**，负数 / 0 / `NaN` 都不许变成
   `Infinity` 页；
3. **越界页码钳回并把钳过的页码返回** —— 调用处才能据此把 state 归位。

##### 判据：P63（硬闸）

锚**三种形态**：`… .length - … * …`（倒序分页的偏移）、
`Math.ceil(… / …)`（总页数 / 总块数）、以及**接收者像集合**的 `.slice(-N)`。

两条刻意的边界（判据太宽会逼人改坏代码）：

- **不数通用 `slice`** —— `slice(0, 6)` 取短码、`slice(1)` 去前缀到处都是；
- **`.slice(-N)` 的接收者必须像集合**（`logs` / `items` / `entries` / `lines`…）——
  `id.slice(-4)` 与 `.toString(36).slice(-4)` 是**取短码**（显示位数），
  与「取列表尾部 N 条」不是同一件事。

#### 16.2.4.68 「把一次进度回调节流后写进 state」有 6 处（P64 硬闸）

`watchTask` 的 `onProgress` 是**高频**回调 —— SSE 每收到一帧进度就调一次，
一次生成可以调几百次。而全库 **6 处**把它直接接到 `setState` 上：

| 落点                         | 收口前                                 |
| ---------------------------- | -------------------------------------- |
| `VideoStudio`                | 回调里直接以 `shotId` 为键展开进度表   |
| `ShotStudio`                 | **逐字相同**的一行                     |
| `use-workshop-pipeline`      | 同形状，值多带一个 `label`             |
| `use-character-portrait`     | 同形状，但只在「焦点还是这个角色」时写 |
| `use-workflow-run-resume`    | 经一层 `handlersRef` 转发              |
| `use-encapsulation-test-run` | 直接 `setProgress(pct)`                |

差别不在「怎么写这一行」，而在**三个从未被写下来的决定**上：

1. **多久写一次** —— 六处**没有一处节流**。一帧进度一次 `setState`，而 React
   的批处理只合并**同一个事件循环内**的更新；SSE 帧是宏任务，每一帧都会引发
   一次独立渲染。生成期间面板的重渲染次数与任务时长成正比；
2. **写进去的是不是同一个值** —— `{ ...prev, [shotId]: p }` **无条件新建对象**：
   `p` 与上一次相同时照样触发重渲染（React 只在 `Object.is` 相等时才跳过，
   新对象永远不等）；
3. **卸载之后还写不写** —— 六处里没有一处带守卫。`watchTask` 返回的 `close`
   由调用处负责，而「组件卸载时有没有调到它」是另一件事：漏了就是「在已卸载
   组件上 setState」（React 18+ 不再告警，**静默**）。

##### 出口：`~/components/ui/use-throttled-progress`

| 导出                                      | 给谁用                                           |
| ----------------------------------------- | ------------------------------------------------ |
| `useThrottledProgress(initial?, tickMs?)` | **单值**进度（一次只跑一个任务）                 |
| `useThrottledProgressMap(tickMs?)`        | **按条目**的进度表（一屏多条目同时在跑）         |
| `createThrottleGate()`                    | 值不是数字、或要在别处做判断时，**只借那条闸门** |

```ts
const pct = useThrottledProgressMap();
watchTask(taskId, {
  onProgress: (p) => pct.report(shotId, p),
  onSettled: () => pct.flush(shotId, 100), // 终值不允许被窗口吃掉
});
```

四条刻意的口径：

1. **首帧立即写**，之后按窗口采样 —— 进度是**单调推进的读数**，用户要看到它动；
   所以这里是**节流**不是防抖（防抖会推迟到「安静下来之后」，而进度条恰好在
   一直不安静时最需要更新）；
2. **同值短路**（`prev === next` 时返回原引用）—— 收口前无条件 `{ ...prev, … }`
   让同值也重渲染；
3. **窗口内不排定时器** —— 下一个窗口的第一次调用会把值写进去（进度是持续的，
   总有下一次；若没有，说明任务已停，那时调用处调 `flush`）。不排定时器的好处是
   「组件卸载后定时器还在跑」这一类泄漏**从结构上不存在**；
4. **按条目独立窗口** —— 三条镜头同时在跑时，共用一个窗口会让先报的那条把
   后报的那条挤掉（读数变得随机取决于谁先来）。

##### 判据：P64（硬闸）

锚**「进度回调这一形态」**：`onProgress: (…) => setXxx(` —— 即「订阅回调用的是
setter」。

**刻意不取 `setProgress(` 这个函数名**：那条名字在全库既是「进度」也是
「上传进度」「提取进度」，按名字数会连「不是订阅回调的写入点」一起算进来。

#### 16.2.4.69 「同一时刻只跑一件」的重入闸门有五种做法（P66 硬闸）

按**形态**扫出来的账：全库有 45 处「一次异步动作的执行态」（上一节那条账），
而其中防重入的做法散成五族：

| 族                          | 写法                                                           | 落点                                                                                                  |
| --------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| ① **没有闸门**              | 靠读 state 判：`if (busy) return;`                             | 多数（`use-model-tags` / `use-material-library` / 两个批处理）                                        |
| ② **自建 ref 闸门**         | `const xxRef = useRef(false)` + 读它判重入 + 置位 / 复位各一处 | `use-copy-feedback` / `use-external-action` / `use-encapsulation-test-run` / `use-character-portrait` |
| ③ **store 里的布尔**        | zustand 的 `checking` + 调用处自己 `try/finally`               | `update-check-store`                                                                                  |
| ④ **读「忙标记不是 idle」** | `if (appUpdateBusy !== "idle") return;`                        | 设置页的应用自更新                                                                                    |
| ⑤ **出口**                  | `useReentrancyLock()`                                          | 本批收口后                                                                                            |

**①与④是同一类缺陷，且它的代价随动作变贵而放大**：React 的 `setState` 不会
立刻改掉本次事件回调里读到的值 —— 同一次事件循环里的两次点击都读到旧值，
两次都发出去。复制按钮双击只是两次剪贴板写入（用户看不出来），
「测试连接」双击是**两次真实模型调用**（花两次钱），批处理双击是两轮串行
批处理同时在跑（产物互相覆盖），上传双击是同一份文件落两份。

> **②/③/⑤ 的差别不是「对不对」，是「写几遍」**：`use-copy-feedback` 与
> `use-external-action` 的注释都逐字写着同一个坑（「`setState` 还没提交，
> 第二次调用读到的仍是旧值」），而那段「同步 ref + 读 + 置 + 复位」各写一份；
> 复位位置还各不相同（`.finally` / 两分支各清 / 三分支各清）。

##### 出口：`~/lib/reentrancy-lock`

```ts
const lock = useReentrancyLock();
if (!lock.tryEnter()) return; // 已经在跑 → 直接返回
try {
  await doIt();
} finally {
  lock.exit(); // 无论如何归还
}
createReentrancyLock(); // 跨组件实例 / 非 hook 场景（模块级、服务端编排、测试）
```

三条刻意的口径：

1. **`tryEnter` 与 `exit` 是同步的** —— 这正是本出口存在的全部理由。
   它表达的是「这一刻这件事是不是已经在跑了」，而 `useState` 的忙碌位表达的是
   「界面该显示成什么样」；前者不能是异步的；
2. **不接管忙碌位** —— 界面上「忙」的形态各不相同（按钮禁用、转圈、行内文案、
   进度表），而重入判据只有一条。把两者揉在一起会让「只需要单飞、不需要忙碌位」
   的落点（批处理、服务端编排）被迫重建一份界面状态；
3. **不排队、不引用计数** —— 第二次调用直接丢弃（用户连点的意图是「再来一次
   同一件事」，而前一次还在跑时重跑只会产出两份等价结果）；多持有者要的是池 /
   队列，那是另一套语义。

##### 判据：P66（硬闸）

锚**「自建的重入闸门」这一形态**：一个 `useRef` 声明的名字带
`busy` / `pending` / `inflight` / `locked` / `running` / `checked`，
且在同一段里有**写**（`.current = …`）与**至少两处读**（判重入 + 复位）。

**刻意不数**纯「最近一次的值」镜像 ref（`justDraggedRef` / `prevCfgData` /
`projectIdRef`）—— 它们只写一次或只读，不是闸门。形态上的分界线是
**名字所指的语义**与**「写一次 + 读两处」**这两个条件同时成立。

出口自身的实现 `src/components/ui/use-reentrancy-lock.ts` 在 `EXEMPT_FILES.P66` 里显式登记
（那张表在 `scripts/ui-primitives/ui-primitives-exempt-files.cjs`，`re` 逐字写着这个路径；
**不在 `src/lib/` 下** —— 旧写法把它放进了 lib，照那句话去 lib 里找会一无所获）。

> ⚠️ **①（读 state 判）不在判据范围内** —— 「`if (busy) return;`」与
> 「`if (!busy)` 才渲染」在文本上是同一件事，机器分不出这个 `busy` 是拿来做
> 重入判据还是拿来做展示判据。这一族因此**没有机器判据**，靠的是评审与
> 本节这条口径：**判重入必须读同步可见的值**。

#### 16.2.4.70 「按需求重新跑一遍取数」有四种表达（出口，非判据）

同一件事（用户在面板上点「刷新 / 重试」）在全库有四种做法：

| 写法                                         | 落点                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------- |
| 自增整数的 `useState` + `useCallback` 换票号 | `use-history-panel` / `use-material-library`                         |
| **声明了票据却从不自增**                     | `workspace/page.tsx` 的 `recentsKey`（注释还写着「自增以重新读取」） |
| 直接调取数函数（`load()`）                   | 多处                                                                 |
| 靠应用事件                                   | 首页的 `comfyapp:canvas-store-changed`                               |

差异都是静默的：**票据 vs 直接调**混用时，同一个面板的刷新语义取决于它用哪支
（票据在依赖变化时重跑、直接调不会）；**忘了接上**的那一处构建与测试都不报，
只是用户点了没反应。

##### 出口：`~/lib/refresh-ticket`

```ts
const { ticket, refresh } = useRefreshTicket(); // 初值 0，每次 +1
useEffect(() => {
  void load();
  return () => guard.dispose();
}, [scope, ticket]);
```

两条刻意的口径：**不暴露 setter、不暴露当前值**（调用处要的是「重新跑一遍」
这个动作，不是票号是多少 —— 暴露数值会让它被拿去当缓存键）；**不做防抖 / 合并**
（连点两次「重试」发两次取数，这是用户点出来的意图；要防重入的落点用
`~/lib/reentrancy-lock`，两者可以并用）。

**为什么它不成判据**：「自增票据」与「`useState(0)` 的计数器」在文本上
完全一样，机器分不出这个计数器是刷新票据还是组件内的普通计数
（`json-viewer` 的 `hitIndex`、`ScriptMarkdownEditor` 的 `historyIndex` 都是后者）。
判据太宽会逼人给普通计数器改名去迎合门禁。

#### 16.2.4.71 「一次异步动作的忙碌位」有 45 处（P65 硬闸）

「先置忙碌位、跑完再复位」这段执行态在全库有 45 处，而它们对**复位的位置**
各判各的：

| 复位位置                     | 处数   | 代价                                  |
| ---------------------------- | ------ | ------------------------------------- |
| `finally` 里                 | 25     | ✅ 正确                               |
| **`await` 之后的成功路径上** | **20** | ❌ 动作抛错 → 忙碌位**永远停在 true** |

第二族的用户可见结果是：界面从此显示「正在保存…」/ 「测试中…」/ 「批量生成中…」，
按钮再也点不动，**只有刷新页面才恢复**。而它触发得并不罕见 ——
`await` 之后那一行（`setXxx`、`load()`、`readNdjson` 的回调）抛出来就够了。

实测 20 处分布在设置页 6 个启停动作、工坊两个批处理、影片台、训练页、
历史详情、模型标签、工作流导入、工作流保存等处（登录页已移除）。

##### 出口：`~/components/ui/use-busy-action`

```ts
const save = useBusyAction();
<Button disabled={save.busy} onClick={() => void save.run(() => doSave())}>
  {save.busy ? "保存中…" : "保存"}
</Button>
```

三条刻意的口径：

1. **复位的判据是 `finally`，不是「正常路径走完了」** —— 这是本出口存在的
   全部理由；
2. **不吞错** —— `try/finally` 没有 `catch`：动作抛错时忙碌位落下、异常继续
   往上走（硬规则 4：失败路径必须有可见出口，而那个出口由调用处选，不是本出口
   替它选一个静默）；
3. **提供 `set`** —— 少数落点的忙碌位跨越多个 `await` 之间的一段
   （「先探测、再打开、再等结果」），那段不是单个 `action` 能表达的；
   但推荐优先用 `run`。

**store 级的忙碌位**（多个非嵌套组件都要读它）不走本出口 —— 那份实现是
`~/components/update-check/update-check-store` 的 `runChecking`：
「置忙 → 跑 → `finally` 复位」这段编排收在 store 里，组件只调它。

##### 判据：P65（硬闸）

锚**「复位的位置」**这一形态：

1. 同名 setter 有 `setX(true)` 与 `setX(false)` 两态同现；
2. 两者之间跨了 `await`（它是「一次异步动作」的执行态，不是同步开关）；
3. 而 `setX(false)` 之前**没有** `finally` / `catch`（复位只在成功路径上）。

**豁免看「真实 import」而不是一处固定写法**：文件里只要 import 了
`use-busy-action`（单 / 双引号、多行、相对路径均可）或直接调用了
`useBusyAction(...)`，整文件跳过 —— 「换用出口即自动合规」是这条判据的
承诺；把豁免钉在一种引号 / 一种路径上，会让合规者换一种写法就重新被拦。

**刻意不数**「复位写在 `finally` 里」的那些 —— 那形态本身是对的
（`use-workflow-detail-loader` 的竞态令牌、`use-custom-nodes-settings` 的按子包
忙碌位都属于这一类），数它们只会逼人改坏代码。

#### 16.2.4.72 零引用基元再复查一轮：按形态接上两个（P84 / P85 硬闸）

§16.2.4.6 那一轮按形态复查的是 **7 条**（`tabs` / `accordion` / `scroll-area` /
`avatar` / `alert` / `dropdown-menu` / `form`）。此后 `ui/` 又长出不少基元，
本批重新数了一遍「业务侧引用数 = 0」的，实测 **20 条**：

```text
accordion aspect-ratio avatar breadcrumb button-group context-menu empty
form-rhf hover-card input-group item label menubar native-select
navigation-menu pagination radio-group scroll-area slider table
```

**20 条不能整批按 §16.2.4.6 那套「有落点 / 选型未发生 / 外观会变」逐条展开** ——
其中多数（`menubar` / `navigation-menu` / `hover-card` / `input-group` /
`button-group` / `item` / `label` / `empty` / `aspect-ratio` / `radio-group` /
`slider` / `native-select` / `pagination` / `context-menu`）在本应用里**确实没有
对应形态**（桌面应用的顶栏不是 `Menubar`、没有菜单栏层级导航；`native-select` 的
零落点是因为唯一那处来源筛选**刻意**用了 `ui/select`，理由写在
`LogPanelOriginSelect` 里：原生 `<option>` 只收纯文本、排不出四列数字表）。
把它们逐条展开写进文档，等于把「我没有对应形态」这句话抄 14 遍 —— 那也是一种
会过期的账。所以本批只**接上真有落点的两条**，其余记录为「按 §16.2.4.6 的形态
复查口径已复查、无落点」：

| 基元            | 库内实际的对应形态（按形态找，不按名字）                                                                                                                                                                                                                                                 | 结论        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `ui/breadcrumb` | **两处**手搓的「路径行」：素材库抽屉 `MaterialLibraryPanel` 与资源库页 `ResourceLibrary`，各自 `breadcrumbSegments.map` + `i > 0 && "/"` + `isLast ? span : Button`，**class 串逐字相同**（只有分隔符的 `mx-1` / `mx-1.5` 不同）；另有 `WorkflowEditorTopbar` 那份**不是路径行**（见下） | ✅ **接上** |
| `ui/table`      | **一处**裸 `<table>` + `<thead>`/`<tr>`/`<td>`：尺寸表配置弹窗 `SizePresetTableModal` 的「比例 × 分辨率档」表                                                                                                                                                                            | ✅ **接上** |

##### 出口一：`~/components/ui/breadcrumb-path` 的 `BreadcrumbPath`

「一段路径 `A / B / 当前 C`」的**唯一实现**，建在 `ui/breadcrumb` 的整套 slot 上：

```tsx
<BreadcrumbPath
  segments={breadcrumbSegments} // { label, key }[]，key=null 表示不可导航
  navigable={!searching} // 搜索态：层级已失效，全部段不可点
  onNavigate={enterFolder}
/>
```

**收的是语义，不只是排版**：手搓的 `span` + `/` 里既没有 `ol`/`li` 的层级、
也没有 `aria-current="page"` —— 读屏器读到的是一串无结构的文本。换成基元之后
这两样跟着来，而调用处的 `class` 一个字没写。

**一处不迁，理由与 §16.2.4.6 的「应用级页签不接 `Tabs`」同类**：
`WorkflowEditorTopbar` 那份虽也长成 `A / B / 当前 C`，但它是**页头标题本身** ——
首段 18px 粗体（`font-title` + `text-[ 18px ]`，与顶栏别的标题同档）、子图段 14px、
**当前段带紫色选中药丸**（`border-primary-500/40` + `bg-primary-500/15`）、每段包
`Hint` + `title=`。迁过去只会让这些外观全部让位给基元默认（§16.2.4.2 第 9 条：
验收标准是**渲染结果不变**）。它在脚本的 `EXEMPT_FILES.P84` 里登记并写了理由。

> 「按形态找」的教训在这里复现了一次：如果按名字扫（「有没有出现 `breadcrumb`
> 这个词」），`MaterialLibraryPanel` / `ResourceLibrary` 两处**一个都不会被数到**
> —— 它们的变量叫 `breadcrumbSegments`、渲染出来的是 `span` 与 `/`，
> 全文没有 `Breadcrumb` 这个标识符。这正是 §16.2.4.6 记的「按名字比会误判」。

##### 出口二：`~/components/ui/table`

尺寸表弹窗的裸 `<table>` 换成 `Table` / `TableHeader` / `TableRow` / `TableCell` /
`TableHead` 一族。**这也是 `ui/table` 全库零引用状态的第一个消费点** ——
它自己的 story 里早就写着「整族没被用过（零消费点）」，现在那句话可以撤了。

##### 判据：P84 / P85（硬闸，不留存量）

两条都锚**形态**，同批清零后直接进硬闸（存量本就只有 2 处 / 1 处，不像 P1~P3
那样需要先冻结）：

- **P84** 两件同时出现才算：① 一个**分隔符 span** —— JSX 里一段文本**只有 `/`**
  的元素；② 一个**段数组的 `map`**，回调里有末尾判定（`isLast` / 下标与长度比较
  那一族）。只看 `/` 会把分数、除法、路径字面量全算上；只看 `.map(` 会把任何
  列表算上 —— 两件同现才收窄到「路径行」。
- **P85** 锚 `<table` 标签起始形态（同 P76 对 `<select` 的口径）：后面必须接
  空白 / `>` / `/`，`tableData` / `Table` 组件名都不误伤。

两条都带正例用例（`tests/check-ui-primitives.test.ts`：喂一段手搓代码断言它被数到
并阻断），因为「0」只有在「数得出来」时才可信 —— P82 那次粗锚漏计 79 处的教训。

**「零引用基元」这条账的用法**：下一轮再数「谁零引用」时，**不要**按目录名扫
「有没有出现这个词」，而要按**形态**找「谁在实现这件事」（本节的两条落点、
§16.2.4.6 的七条，都是这么找到的）。

#### 16.2.4.73 一屏两名：页头标题、侧栏项、页签说的必须是同一个名字（ISSUE #1423）

用户反馈的原话是「主页的页签很多都有 2 套名字，一个简称一个全称」，
附的截图里那一屏同时出现四个名字：

```text
侧栏项「队列」 → 页签「队列」 → 屏内 h1「队列与运行」 → 副标题再解释一遍怎么轮转
```

同一件事说了四遍，而标题区（1.5rem 的 `h1` + 副说明 + 上下的 `py-8`）把首屏
上沿吃掉一大块。这一类账此前**没有任何判据在看**：P83 只管字阶档（是不是
`u-title-page`），各屏都写了；渲染用例只管标题在不在；tsc / eslint 对这种
「多一个名字」天然无感。

**根因不是「没人注意」，是「名字有四个家」**：侧栏项 / 页签 / 顶栏都从
`NavItems.tsx` 的注册表反查，而**屏内页头是各视图里自己的字面量** ——
`<h1>队列与运行</h1>` 与注册表里那一份没有任何判据把它们连起来，于是改一处
不会牵动另一处，分叉只需要一次「这里写全名更清楚吧」。

##### 收口：名字回到一处，结构也回到一处

| 层                       | 口径                     | 出处                                            |
| ------------------------ | ------------------------ | ----------------------------------------------- |
| 侧栏项 / 页签 / 窗口标题 | **导航**口径，短名       | `NavItems.tsx` 的 `label`                       |
| 屏内页头                 | **页面**口径，可以有全名 | `NavItems.tsx` 的 `viewLabel`（缺省 = `label`） |
| 三处取值                 | 唯一出口                 | `pageHeaderTitle(view)` / `viewTabLabel(view)`  |

`viewLabel` 的语义是「这一项的全名」，缺省与 `label` 同字 —— 而
**「全名比短名多了什么」这件事本身要过判据**：

- `tests/page-name-single-source.test.ts` 的 `viewLabel` 那一条：`viewLabel`
  不许**以 `label` 开头**（剥掉分隔符与短名之后还有剩余 = 只是同义扩写）。
  实测把第一版的 `history: label「历史」/ viewLabel「历史记录」` 抓了出来 ——
  多出来的「记录」两个字没多给任何信息，于是那一处**删掉 `viewLabel`**、
  页头与侧栏统一叫「历史」。
- 与 `label` **不同义**的全名是允许的，条件是它得说出点新东西；而「多出来的字
  是不是语义」机器判不了，所以判据取的是**形状**上的那一档：`viewLabel` 以
  `label` 开头就是同义扩写（`模型` → `模型库` 正是这一档 —— 残下的「库」不构成
  新语义，`models` 因此**不设 `viewLabel`**，页头与侧栏统一叫「模型」，
  ISSUE #1423/#1673）。真要去掉前缀、换个能多给信息的全名，才走得通。

结构那一侧收进 `ui/page-header`（`PageHeader`）：`h1` 的字阶档 + 一行副说明 +
右侧动作组，三件一处说清。**它同时把副说明从「没有判据」变成「有形状」**——
`description` 的用法在组件注释里写死：**写「答案在别处拿不到的那句话」**
（时间口径 / 数据来源 / 能做什么），**不传就不渲染那一行**。

> `description` 是这一刀里最容易被写歪的一格。收口前各屏的副说明里，
> 「管理你的模型」「这里可以查看历史记录」这类把标题换个说法再说一遍占了大半 ——
> 它们**不是错误**，只是把标题又写长了一遍，这正是用户抱怨的「标题占用区域过大」。
> 所以判据落在**结构**上（不传就没有那一行），文案那一半留给 review：
> 写不出新信息就不写，是这一条的默认动作。

##### 三处刻意不迁（与 §16.2.4.2 第 9 条同源：验收标准是渲染结果不变）

| 不迁的落点                                                                                                 | 为什么                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工具条形态页头（`WorkshopHeader` / `FilmStudioTopBar` / `WorkflowLibraryHeader` / `WorkflowEditorTopbar`） | 标题与工具栏同处一条横杆、四周带边框与内距，`justify-between` 的文档型页头结构套上去只会让每处逐个覆写。**但它们里面那两个「第二套名字」照样删了**：工坊顶栏的「工坊 · 全链路项目管线」（图标块已说明是工坊）、成片顶栏的「· 视频成片工作室」（与页签那项指同一件事） |
| 工作区型屏（`WorkspaceFrame` 那一族）                                                                      | 它们自己管内部滚动，页头形态由各自顶栏承担                                                                                                                                                                                                                            |
| 页头即数据（`ProjectHomePage` / `ProjectOutputs` 用项目名当标题）                                          | 「标题」是数据不是屏名。字阶档与副说明这两件仍然走 `PageHeader`，只是屏名**不进标题**（它已经在页签上了）—— 这就是那个「一屏一名」的推论                                                                                                                              |

`PageHeader` 的 `as` 因此留了 `"h1" | "h2" | "p"` 三档：标题是数据、或屏级 `h1`
在别处时，用 `h1` 会与它所在屏的屏级标题撞成两个（一屏一 `h1` 是读屏跳转的前提）。

##### 16.2.4.73.1 「一屏一名」的下半截：同一个名字说两遍也是重复（ISSUE #1693）

上面收掉的是**两个不同的名字**（「队列」/「队列与运行」），没收掉**同一个名字出现
两次**：页签写着「队列」、屏内 `h1` 也写着「队列」。后者读者什么都没多知道，标题区
却实打实吃掉一整行（`.u-title-page` 是 1.5rem 档）+ 一行副说明 —— 用户的原话是
「只留上面的小的就行，大的占空间，说明的直接显示也去掉，也占空间，可用弄个说明
按钮，悬浮显示详细说明」。所以 `PageHeader` 多了两件：

| 新增      | 语义                                                                  | 用在什么时候                                                         |
| --------- | --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `srTitle` | 省略可见 `title` 时**仍写进 DOM** 的屏名（`sr-only`）                 | 页签（或顶栏）已经在说屏名、而那一次出现是重复的屏                   |
| `help`    | 把那句解释收成一枚悬浮「说明」按钮（走 `ui/hint`，不用原生 `title=`） | 「读者偶尔才想知道」的解释；常驻显示白占一行、还挤压下方内容的那一类 |

三条口径：

1. **`title` 可选，但「一屏一个可跳转的标题」不变**。⭐ 这是最容易做错的一格：
   把 `h1` 整个删掉确实腾出了空间，可读屏用户也失去了那一次跳转（`h1` 是屏幕之间
   导航的主要锚点）。所以省略可见标题时**用 `srTitle` 把屏名留在 `sr-only` 里** ——
   「别占空间」与「没有标题」是两件事。
2. **`description` / `help` 二选一，同时传以 `description` 为准**（常驻优先）。
   两者说的是同一句话，同时生效就是**把用户抱怨的「说两遍」换个位置再说一遍**。
3. **没有可见标题时，说明钮并进右侧动作组**（不孤零零贴在最左边、与页签和动作组
   各隔一大片空白）；有可见标题时它跟着标题走 —— 读者在「这一屏叫什么」的地方
   顺路看见「还有一句解释」。

**改动面**（ISSUE #1693 那一批）：队列 / 历史 / 模型（`studio/` 与 `model/` 两处）/
资源库 / 控制台 六屏 —— 它们的屏名都在页签上、一行副说明都是「读者偶尔才想知道」
那一类。首页那批**刻意没动**的两类：设置（标题与说明同处一行、本来就是紧凑形态）、
「所有项目」/ 产出（`title` 是**数据**不是屏名，属于上面「页头即数据」那一档）。

**判据**：`src/components/ui/page-header.test.tsx` —— 省略 `title` 时 `h1` 带
`sr-only` 且不带 `u-title-page`（不占视觉空间、也不冒充可见标题）、不传 `srTitle`
时确实没有 `h1`（不凭空造标题）、`help` 渲染出的是带走 `data-slot="tooltip-trigger"`
的真按钮、`description` 在时不渲染悬浮钮。**形状那一半（P86）不受影响**：那一锚是
`.u-title-page` + `mt-1 text-sm` **同现**，省略可见标题后两个锚都不在，恰好放过。

**工具条形态的页头也吃这一条**（ISSUE #1847）：`WorkflowLibraryHeader` 那类「标题
与工具栏同处一条横杆」的页头不走 `PageHeader` 基元（见 §16.2.4.73 末段「什么时候
不要用它」），但**「同一个名字说两遍」的病一样会犯** —— 此前它手写一行
`<h1 className="font-title u-title-page shrink-0">工作流库</h1>`，而顶栏与页签常驻
已经写着同一个名字。改法与 `srTitle` 同口径：屏名退到 `sr-only`、名字仍从
`pageHeaderTitle("workflows")` 取（不另写字面量）。连带那条改动：`workflows` 这一项
的 `label` 从「流程」改成「工作流库」—— 主页那张功能卡一直写的是后者，导航这一项却
写「流程」，同一件事两个名字，用户点进去还得再认一次。

> ⚠️ **P83 为此开了 `sr-only` 这个形态的豁免**（`scripts/ui-primitives/ui-primitives-rules-p67-p86.cjs`
> 的 P83）：P83 判「屏级 `h1` 必须带 `.u-title-page`」，而 `sr-only` 的 `h1` 是
> **读屏锚点、不是可见屏级标题**，字阶档根本不该挂（挂了也不生效，还会让「屏级标题
> 一定有档」这句话变假）。判据认 `sr-only` 这个**形态**，不是给某个文件开白名单 ——
> 同一份源码里另有一条可见的 `h1` 缺档时，照旧红（正反例都在
> `tests/check-ui-primitives.test.ts` 的 P83 差分组）。此前 `ui/page-header` 的
> `srTitle` 没被 P83 计到，只是因为它落在 `ui/` 的 `EXEMPT_DIRS` 里 —— 视图层要写
> 同一个形态时，豁免必须写在**判据**上，写不到文件上。

##### 判据：`tests/page-name-single-source.test.ts`

按**形态**取锚（不按名字找，§16.2.4.6 的教训），五条：

1. 用页头的每一屏（`PAGE_HEADER_CONSUMERS` 那几位）都 import 了
   `ui/page-header`（收口没被绕开）；**清单长度不抄在本文里** —— 它每加一屏就变，
   实际条数看那份常量（用例名按 `PAGE_HEADER_CONSUMERS.length` 现算）；
2. `viewLabel` 不许只是 `label` 的同义扩写；
3. `pageHeaderTitle(view)` 对每一项都给得出非空字符串；
4. 屏内 `<h1>` 不许再出现裸字面量的屏名 —— 锚 `<h1 …>纯文本</h1>`，
   文本命中注册表里的屏名（含**退役名**，见下）；
5. 页头标题行里不许连写两个屏名（`·` / `・` 分隔那一族）。

第 4 条有一处**必须记下来的坑**：`known` 集合里除了当前屏名，还要装
`RETIRED_SCREEN_NAMES`（「队列与运行」「历史记录」）。判据若只认当前名字，
那么**把名字改短的那一次提交会同时抹掉它自己的计数能力** —— 形状还在
（有人改回裸字面量），判据却看不见了，而且不会有任何东西变红。本文件的第一版
正是这么漏掉的：加正例用例（喂进收口前的真实形状断言被数到）时才暴露。
「一份只认得新名字的守卫，等价于没有守卫。」

> 「0 只有在数得出来时才可信」（§16.2.4.72 末段 P82 粗锚漏计 79 处的同一条教训）。
> 第 4 条把判据抽成具名函数 `bareScreenNameHeadings(text)`，正例在同一个文件里：
> 喂进 `<h1 …>队列与运行</h1>` 必须数到 1。

这条判据进 `FIXED_STRUCTURAL_TESTS`（规范 11 §11.25 / §13.5.8）：它读的是源码 +
注册表，import 图一概追不到 —— 改一个视图的标题不会把它带进受影响集，
跟着改动走等于专挑它不在的时机跑。

##### 形状那一半：P86（`check-ui-primitives.cjs`，硬闸）

上面那份守卫**按名字**收口，而「这一屏的页头长什么样」是另一件事 —— 它此前
**没有执行者**，而这格在判据表里已经**占了 P86 这个编号**（ISSUE #1668）：

- 表里那行写着 P86 并标注「这一条不进硬闸」，读表的人会得出「P86 是一条已存在、
  只是走棘轮的判据」；
- 而 `grep -rn "\bP86\b" scripts/` 命中 **0**、脚本内最大编号是 **P85** ——
  它既不在硬闸也不在棘轮，是**占了编号的未实现**。这与 §13.5.12 立的案同族
  （判据自称在跑、实际没有执行者），只是这次的「自称」发生在**逐条点数的编号表**里，比正文写错更贵。

收口当时的真实执行者是上面那份 `page-name-single-source`，但它的
`PAGE_HEADER_CONSUMERS` 是**一份具名文件清单** —— 拦得住「清单上这几屏退回
手抄」，**拦不住下一个新屏自己拼**；而 P83 只判「屏级标题是不是 `.u-title-page`」，
**看不见形状**，手抄照样过 P83。

**P86 的锚是形态，两件必须同现**（缺一不算）：

| 件         | 形态                                             | 为什么是它                                       |
| ---------- | ------------------------------------------------ | ------------------------------------------------ |
| ① 屏级标题 | `.u-title-page`（P83 已要求的那一档）            | 屏级页头的标题档只有这一档                       |
| ② 副说明   | `mt-1` + `text-sm`，在①之后 **8 行**以内的窗口里 | 规范 03 §3.10 末尾给「新增一个屏时」写死的两个类 |

两条**必须记下来的口径**：

- **色类不进锚**。手抄样本（`src/app/(main)/models/page.tsx`）的副说明色类是
  `text-muted-foreground`，而基元里是 `text-ink-muted` —— 若把色类也写成判据的
  一部分，这条判据会**恰好漏掉唯一的现成手抄样本**、落在 0 上永远绿。
  色类归 §3.6.2 的语义 token 口径管，不归这里。「等式为 0 的判据若正则写漂会
  永远绿」正是本仓反复踩过的那条（P82 粗锚漏计 79 处、P75 一族）。
- **窗口按行、不按整文件**。「`.u-title-page` 起往后 8 行」而不是「同文件里
  有没有 `mt-1 text-sm`」：整文件口径下，一个屏里同时有页头与别的说明行时，
  它里面所有标题档都会被算上。

三处**刻意不迁**（上面那张表）的落点只有①、没有② —— 实测
`FilmStudioTopBar` / `WorkflowLibraryHeader` / `WorkshopHeader` /
`ProjectHomePage` / `SettingsShell` 的 `mt-1 text-sm` 命中数**全是 0**，
所以「①+②同现」恰好只挑出手抄页头、一处不误抓（判据在真实仓库上数出 1 处，
就是那个样本）。

引入时全库正好 **1 处**真存量，同批迁到 `ui/page-header` 后清零、**直接进硬闸**
（与 P84/P85 同款：存量本就只有一两处，不走棘轮那条路径）。正例 / 反向样本
四条在 `tests/check-ui-primitives.test.ts` 的 P86 组（喂的是**收口前的真实形状**，
连同那个 `text-muted-foreground`）。

迁的时候撞到一条结构性约束，一并记下：`pageHeaderTitle` 从 `"use client"` 的
`NavItems` 导出，**server component 调不到它** —— 那个手抄样本在路由壳
`src/app/(main)/models/page.tsx` 里，而壳是 server（它有 `export const metadata`，
与 `"use client"` 不能共存）。所以页头落在**屏的实现侧**
`src/components/model/ModelLibrary.tsx`，壳只留 `metadata` + 挂载。
「页头写在哪一层」因此不是风格问题：**它得跟调用处同侧**。
（`pages` / `consumers` 那份具名清单里，这一屏登记的是实现侧文件，不是壳。）

##### 16.2.4.73.3 同一个 ISSUE 的另一半：设置页的「返回」按钮与竖栏导航（用户反馈「不好看」，ISSUE #1423）

用户那句「设置页的界面不好看，优化，后退按钮去掉」与上一节是同一次反馈下的两面。
四条改动，每条都对应一个**没有判据会变红**的形态退化：

| 改掉的东西                                         | 它为什么是退化的形态                                                                                                                                                                                                   | 现在的形态                                                                                                                                                     |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 左上的「← 返回」（`router.back()`）                | 设置在本应用里是**一页页签**（页签自带关闭、侧栏永远在），那枚箭头是同一条出路的**第二条**；而独立路由 `/settings` 下它又变成「回到上一页」—— 同一个动作在两个入口下含义不同，且它唯一确定的作用只是把 `h1` 推离左边缘 | 删掉。`SettingsShell` 的 `onClose` prop 随之删除（两个挂载点都不传它 ⇒ 所属分支永远进不去，§12.16）                                                            |
| 192px 的竖栏导航                                   | 竖栏是「很多层级的设置」长出来的形状：分组的父项常年只有一个子项，分组层级没换来导航价值却吃掉四分之一屏宽，内容列在 `--container-medium` 里被挤窄                                                                     | 一条**单行** chip 带（「模型 / 后端 / 数据 / 应用」分段 + 竖线分隔），溢出横向滚、**不换行不压扁 chip**（§3.8.1）。**这一格后来被用户退回** —— 见 §16.2.4.73.2 |
| 各卡片正文开头那段「本分区是什么」                 | 它回答的是**导航问题**（「我现在在哪、这一节管什么」），读一遍就不再需要 —— 却常年占着正文最靠上的位置，把第一个控件推到折叠线以下                                                                                     | 收成标题右侧那一行（`settings-section-summary.ts`），卡片正文只留「答案在别处拿不到的那句」——与 `PageHeader.description` 同一条口径                            |
| 卡片标题 `text-base`(16px) vs 正文 `text-sm`(14px) | 相差 2px，同一屏里读不出层级 —— 于是「标题」看上去只是「稍大一点的正文」，而这是设置页**唯一**的层级手段                                                                                                               | 标题落到 `.u-title` 档（14px semibold），层级改由**字重 + 标题下的分隔线**承担；段内说明段落统一 `text-xs`（`text-sm` 是表单标签与控件值那一档）               |

两条口径值得单独记下来：

1. **分区导航的「哪几项排在一起」与「有哪些项」是两个出处**（`settings-section-summary.ts` 只管前者，项一律 `SETTINGS_SECTIONS`），因为**这张表的失效模式是静默漏项** —— 某个分区从导航上消失，而页面别的地方都不会说。判据按 id 集合**双向比对**（`SettingsShell.test.tsx`），且只比集合不比顺序（分段本来就允许重排）。这条用例第一天就抓到了分段与 `SETTINGS_SECTIONS` 顺序不一致的一处。
2. **缺省档必须是「不需要强调的那一档」**。设置页三条状态行（ComfyUI / Drizzle Studio / Ollama）各有三个动作，`StatusButton` 的缺省档是 `primary-solid` 时三颗同款品牌紫实心：用户看不出该点哪个，而**置灰的实心只是 50% 不透明度（仍是饱和紫），读起来像「可点但浅一点」而不是「现在不能点」**。现在缺省改成软底 `primary`，「当前这一态该按的那一颗」才由调用处显式提为实心（未运行时「启动」/ 运行时「关闭」），「看」走软底、并列出口走 `outline`。缺省实心会让**每个新加的动作都自动变成主按钮**，而「哪个是主要动作」本来就是调用处的判断。

##### 16.2.4.73.2 横排 chip 带被用户退回：分组与分区项**不能平权**（ISSUE #1694）

`16.2.4.73.3` 把 192px 的竖栏换成一条横排 chip 带，理由是「分组层级没换来导航价值
却吃掉四分之一屏宽」。那条账只算了一半：**窄了，但层级也没了**。用户隔天就退回：

> 「设置这里的还是树形结构显示标签吧，现在看着不舒服」（ISSUE #1694）

截图里那一行的形态是：

```text
模型  本地模型  远程模型  ｜  后端  创作后端  ｜  数据  数据库  备份与恢复  ｜  应用  外观  应用更新  退出与后台服务  ｜  日志
└组名┘└─ 可点项 ─┘         └组名┘└ 可点项 ┘       └组名┘└── 可点项 ──┘        └组名┘└──── 可点项 ────┘          └可点项┘
```

**分组名与分区项是同一行、同一种字号、同一种颜色**，唯一的区分是一个 `w-px` 的
竖线分隔符 —— 它在同一行里弱到看不见。用户读到的是一串**平权的词**，
分不清哪个是组（不可点）、哪个能点。这不是配色问题，是**形态问题**：
横排这条带子的表达能力上限就是「一个分隔符」，装不下两层。

**为什么当初没在判据里露出来**：`SettingsShell.test.tsx` 只判
「导航一项不漏不重」+「`aria-current` 恰好一项」—— 把组名换成任意一串不可点的
文字、把分组删光只留 9 个平铺按钮，两条用例都还是绿的。层级这件事**当时没有
执行者**，所以它只会以「用户看着不舒服」的形态回来。

**出路**：把层级还给**缩进**，导航从横排带子收成左侧一棵**竖向的树**
（`src/components/settings/SettingsShell.tsx` 的 `SettingsSectionNav`）：

| 层             | 形态                                                              | 出处                         |
| -------------- | ----------------------------------------------------------------- | ---------------------------- |
| 分组名（父行） | 弱一档（`text-ink-fainter` `text-xs`）、**不可点**、`aria-hidden` | `TREE_GROUPS` 的 `label`     |
| 分区项（子行） | 缩进 + 引导线（`TreeChildren`，§16.2.4.39）、可点、`aria-current` | 仍只来自 `SETTINGS_SECTIONS` |

- **缩进与引导线走唯一出口** `~/components/ui/tree-rows` 的 `TreeChildren` —— 视图
  不再手写 `ml-* / border-l-*`（那是 P36 硬闸的形态锚，§16.2.4.39）。
- **分组表只管「哪几项挂在一起」**，项本身与顺序仍一律来自 `SETTINGS_SECTIONS`
  （§12.18）——`SETTINGS_SECTION_GROUPS` 随之改名 `TREE_GROUPS`，语义从
  「排在同一行」变成「挂在同一个父行下」。
- **「诊断」从「应用」里分出来**：日志不是应用配置，横排时它挤在「应用」段尾
  看不出来，成了父行之后语义立刻显形。
- **代价是宽度恢复了**（左栏 `w-40` + `gap-6`）：这是用户**点名要的形状**，
  和 `16.2.4.73.3` 的取舍反过来了 —— 那一条的教训因此不是「竖栏不好」，
  而是「别用一个装不下两层的形态去省宽度」。

判据（`SettingsShell.test.tsx` 的第 3 条，随本次落地）：**分组名不在可点目标里**
（横排那版两者平权，这一条正是为「层级读得出来」而立的）+ **每个分组各带一个
`[data-slot="tree-children"]` 子行容器**（行与它的子行绑成一对）。
判据：`src/components/settings/SettingsShell.test.tsx`（见 §16.2.4.74 的判据表）；`e2e/critical-flows.spec.ts` 那条「打开设置后底部状态栏与视图出路都不被盖住」的锚从「返回」按钮换成分区导航第一项 —— 树形改造后它仍成立（`aria-label="设置分区"` 与按钮语义都没变）。

##### 同一屏的第二条路：`studio/ModelLibrary` 的裸字面量（ISSUE #1673）

页头收进基元之后，还留着一处**判据看不见**的同款现场，收在这里以免下一轮重开：

`/workspace` 那条链路的模型屏是 `src/components/studio/ModelLibrary.tsx`
（路由壳 `src/app/workspace/page.tsx` 按视图 id `models` 动态挂载），
它的 `PageHeader` 写着 `title="模型库"` —— **既走了基元、又是裸字面量**：

| 判据                              | 为什么抓不到它                                                                                              |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| P86（形状）                       | 它**走了** `ui/page-header`：文件里没有 `.u-title-page` + `mt-1 text-sm` 那两件，形态锚天然放行             |
| `page-name-single-source` 第 4 条 | 锚的是 `<h1 …>纯文本</h1>`。基元之后字面量搬进了 **prop**（`title="模型库"`），锚里根本没有 `<h1>` 这个标签 |

于是「注册表叫『模型』、页头叫『模型库』」这两个名字并存着，而没有任何东西会红
—— 与 #1423 的根因（名字有四个家）同形，只是这次第二个家藏在 prop 里。

**处置只做一件事：把那一处接回唯一出口** —— `title={pageHeaderTitle("models")}`。
这也**不是**在给那条线选口径：「`models` 要不要留一个全名」是
`viewLabel` 那一格的事（见上面「全名比短名多了什么」），而实测那一格
**只认形状**：`模型库` 以 `label`（`模型`）开头、残下「库」一个字，
按 `tests/page-name-single-source.test.ts` 的第 2 条就是同义扩写，加不上去。
所以 `models` 不设 `viewLabel`，页头与侧栏统一叫「模型」—— 这是判据已经定过的事，
本单只是把那条链路上漏掉的一处接上去。

> **留在这里的缺口（不给出口，只记现场）**：「prop 里的屏名字面量」这一类
> **当前没有执行者** —— 上面两条判据的分工天然把它漏在中间。
> 要不要再补一条按 prop 取锚的判据，是**另一条线的口径**，不在本次范围内；
> 本条只把这一处的现场、两条判据各自的盲区、以及复算入口固定在案。
> **复算入口**（只认 `<PageHeader>` 的 `title=` —— 别用全库 `title="`，
> 那会把 `EmptyState` / `Hint` / `Dialog` 的同名 prop 一起捞进来）：
>
> ```bash
> for f in $(grep -rl "PageHeader" src/components src/app --include=*.tsx \
>            | grep -v '\.test\.' | grep -v '\.stories\.'); do
>   awk '/<PageHeader/{flag=1} flag&&/title="/{print FILENAME": "$0; flag=0} \
>        flag&&/title=\{/{flag=0}' "$f"
> done
> ```
>
> 现还剩**一处**同款 —— `src/components/console/ConsoleView.tsx` 的
> `title="控制台"`（它与注册表那一项**正好同字**，所以是**同名不同源**：
> 今天看不出来，注册表改名的那天才会漂）。它与本处同族、同属上面那条缺口，
> 一并留在现场；两条判据的自查是
> `node scripts/gates/check-ui-primitives.cjs` 与
> `pnpm exec vitest run tests/page-name-single-source.test.ts`。

#### 16.2.4.74 设置页「一页到底」：导航是**目录**，滚动跟随是判据（ISSUE #1722）

`16.2.4.73.x` 两节处理的是**导航长什么样**（层级读不读得出来）。这一节处理另一半：
导航点下去之后**发生什么**。用户反馈：

> 「设置页的界面内容要做成一个滚动条可以从头滚动到尾，然后左侧选中项可以跟随滚动
> 变化，每一项在右侧展示区也要有对应标题」（ISSUE #1722）

此前是**一屏一节**：导航点一下把右侧换成另一份 JSX
（`{c.section === "comfyui" && <ComfyuiSection c={c} />}`）。三件事因此做不到：

| 用户要的             | 一屏一节的形态下为什么做不到                                                             |
| -------------------- | ---------------------------------------------------------------------------------------- |
| 一根滚动条从头到尾   | 滚动条是**每一节各自**的（`section` 切换 = 内容树换掉，滚动位置归零）                    |
| 左侧选中项跟随滚动   | 没有「滚动」这件事可跟 —— 选中项只由点击改                                               |
| 每节在右侧有对应标题 | 正文里**一个标题都没有**，只有卡片自己那行 `SettingsCard` 标题；滚到中段没有任何本地线索 |

**现在的形态**（`src/components/settings/SettingsShell.tsx`）：

```text
┌ h1 设置 ─────────────────────────────────┐
├ 导航树（目录，w-40）  │ 滚动容器（唯一一根滚动条）        ┤
│   模型                │   <section id="settings-llmLocal">  │
│     本地模型 ◀─高亮   │     h2 本地模型 + 一句话说明         │
│     远程模型          │     …卡片…                          │
│   后端                │   <section id="settings-comfyui">   │
│     创作后端          │     h2 创作后端 + 一句话说明         │
│   …                   │     …                               │
└───────────────────────┴────────────────────────────────────┘
```

四件必须一起成立的事，每条都对应一个**静默**的失效模式：

| 事                             | 失效模式（都没有报错、没有告警）                                     | 判据                                                            |
| ------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------------------- |
| 全部小节都在同一根滚动容器里   | 少渲染一节 ⇒ 滚动条短一截、导航有一项点了没反应                      | `SettingsShell.test.tsx`「全部小节铺在同一页」                  |
| 每节都有 `id` 与 `scroll-mt-*` | 点导航滚过去贴着标题行（无落点补偿）                                 | 同上（`getElementById` 逐个认锚点）                             |
| 每节都有**与导航同源**的标题   | 标题手抄一份 ⇒ 改名后导航与正文各说各的                              | 同上（`h2` 文案比 `SETTINGS_SECTIONS` 的 label）                |
| 正文顺序 = 目录顺序            | 正文按 `SETTINGS_SECTIONS` 排、导航按分组重排 ⇒ 按目录往下读**跳节** | 同上（DOM 里的 `<section>` 顺序逐个比 `SETTINGS_SCROLL_ORDER`） |

**要点一：滚动跟随的判据是「压过顶线」，而且下沿必须一起收。**

`src/components/settings/use-section-scroll-spy.ts` 用 `IntersectionObserver`，配置是

```text
rootMargin: -96px 0px -100% 0px      ← 上收一条线 + 下收整屏 = 把可视区压成那一条线
```

⚠️ **只上收（`-96px 0px 0px 0px`）是个会「看着对」的错**：容器的可视区仍是整屏，
于是 `isIntersecting` 退化成「看得见」—— 而整屏同时看得见三四个分区，
「文档顺序最后一个可见的」是**屏幕底部**那一节。实测症状：页面停在最顶上
（`scrollTop = 0`）而高亮已经跳到第四段（`16.2.4.74` 落地时就是这么发现的）。
收成一条线之后，一次只有真正压在线上那一节（至多两节交界的瞬间）算进入。

取压过线的那一批里**文档顺序最后一个**作为当前分区，按 `sectionIds` 自己排一遍
（`entries` 的次序不保证，不能拿浏览器给的那一个当结论）。

**要点二：正文顺序从 `TREE_GROUPS` 派生，不直接拿 `SETTINGS_SECTIONS`。**

`SETTINGS_SECTIONS` 回答「有哪些分区」，`TREE_GROUPS` 回答「哪几项挂在一起」。
一屏一节时后者只影响导航的视觉分组；**一页到底之后它决定正文的阅读顺序** ——
所以新增 `SETTINGS_SCROLL_ORDER = TREE_GROUPS.flatMap(g => g.sections)`，
顺序的唯一定义处是导航树的那一张表（§12.18：同一件事只留一个出处）。

**要点三：外壳的两种形态是判别联合，漏项由类型挡。**

```ts
type SettingsShellProps = { section; onSelect; className?; banner? } & (
  | { sections: Record<Section, ReactNode>; fallback?: undefined } // 就绪
  | { fallback: ReactNode; sections?: undefined } // 加载 / 失败 / 未就绪
);
```

- `sections` 收 `Record<Section, ReactNode>` 而不是 `ReactNode`：**少一节只是少渲染
  一个 `<section>`**，运行时完全静默（滚动条短一点），让类型挡住比再加一条判据直接。
- 三态走 `fallback`：那三态下每个分区都没有可渲染的正文，铺 9 份同样的占位/错误
  文案等于把同一句话重复 9 遍（也会把滚动条撑成 9 倍的假长度）。分区**导航仍在**。

**要点四：`IntersectionObserver` 不存在时退化，不假装生效。**

与 `useElementBox` 对 `ResizeObserver` 的口径一致（§16.2.4.41）：环境没有观察器
就不做跟随，但**点击导航仍可用**（走 `scrollIntoView`，不依赖观察器）。
不崩、不报错、也不把跟随伪装成可用。

**为什么不用 `scroll` 事件自己算距离**：那要在每次滚动事件里读**所有**分区的
`getBoundingClientRect`（9 个分区 = 每帧 9 次强制布局），而观察器由浏览器批量回调，
回答的正是「越没越过那条线」这个原生问题。

判据：`src/components/settings/SettingsShell.test.tsx`（**8** 条 —— 见上表四条 +
既有的「没有返回出口」「导航一项不漏不重」「分组名不可点且每段各带子行容器」
「`aria-current` 恰好一项」）；`src/components/settings/use-section-scroll-spy.test.ts`
（**4** 条，用可控的假 `IntersectionObserver` 钉住「越过顶线的最后一节成为当前分区」
/「没有一节越线时保留当前值」/「点导航立刻通知并滚到那一节」/「无观察器时退化」）。
`SettingsShell.stories.tsx` 的 `Long`（每节撑高）与 `LoadingFallback` 两屏供人工复核。

#### 16.2.4.75 「一排里选一个」的 chip 有 20 处各写一遍（ISSUE #1423 / #1925）

全库最密的一族「自实现」：**一排并列的选项，点一个切换当前选中项**。
收口前是 **20 处**逐字相同的三元选中态：

```tsx
<Button variant="outline" className={selected
  ? "border-primary text-primary bg-primary/10"   // ← 只写了「未选中之外」的那一半
  : "border-border text-muted-foreground hover:bg-subtle"}>
```

##### 坏在一个看不见的接缝上

`outline` 变体自带 `hover:bg-muted hover:text-foreground`（见 `ui/button.tsx`）。
选中分支**没有钉住悬停值** ⇒ 鼠标划到**已选中**的那一枚上时 `hover:` 胜出：
字色翻成 `foreground`、底色翻成 `muted` —— 一枚紫色选中的 chip 悬停后变成
白字灰底，看上去像「未选中」甚至像「另一个控件」。用户原话是
「按钮的选中状态悬浮和非悬浮一个紫色，一个白色」（ISSUE #1423）。

**关键点是：这个 bug 逐个调用点看不出来。** 三元表达式读起来是完整的
（选中给一套、未选中给一套），缺的那一半在 `buttonVariants.outline`
里。所以修法不是「把 20 处一起改」（§12.12 孪生对的修法是抽共享，不是两边
一起改），而是让**选中态拥有自己的悬停值**，把这条决定收进一处。

##### 出口：`~/components/ui/select-chip` 的 `SelectChip`

| 层   | 选中档（`aria-checked:`） | 未选中档                                       |
| ---- | ------------------------- | ---------------------------------------------- |
| 底色 | `bg-primary-soft`         | `bg-transparent`，悬停 `hover:bg-subtle`       |
| 字色 | `text-primary-strong`     | `text-muted-foreground`，悬停 `hover:text-ink` |
| 描边 | `border-primary`          | `border-border`                                |
| 字重 | `font-semibold`           | `font-normal`                                  |

**四层里任意一层失效，「选中」仍读得出来** —— 这是 §16.2.4.5「逐条定性」要求的
「不是只差一个近乎同值的底色」。与 `ui/toggle-group` 在 P67 补的三层（描边 /
字重 / 抬层）同一条口径。

**选中档的悬停为什么必须写死**：刻意把 `hover:` 钉回选中值
（`aria-checked:hover:bg-primary-soft`）而不是让它「自然叠加」。这不是为了好看，
是为了让「已选中」这一事实**在悬停期间仍然成立** —— 悬停是瞬时的、选中是持久的，
持久状态不该被瞬时状态改写。

**语义**：这是**单选**，一排里只有一个能选中，所以落 `role="radio"` +
`aria-checked`，不是 `Toggle` 的 `aria-pressed`（那是「这个开关开着吗」，可多项
同时为真）。因此本件**不**复用 `ui/toggle`。排那一层的 `role="radiogroup"` +
`aria-label` 由调用处给（一组 chip 的可访问名说的是**这一组在选什么**）。

**`shape` 轴**四档：`pill`（筛选 / 选择 chip，胶囊）/ `segment`（分段控件、
就近切换，方角）/ `compact`（编辑器里的次级 chip，`text-2xs` 上限）/
`dashed`（虚线「＋ 添加」动作档，**不是选中态**）。

##### 下划线页签那一族：走 `ui/tabs` 的 `line` 档

同一件事还有一形态是**下划线页签**（本项目 / 全部）。它另有布局缺陷：
选中给 `border-b-2 border-accent`、**未选中档根本没写那条边框** ⇒ 未选中的那枚
整体比选中的矮 2px，切来切去文字基线上下跳。出口是 `ui/tabs` 的 `variant="line"`：
选中态由 `data-active` 驱动（字色 + 下划线两层），两枚同高同基线。

##### 判据：不成机器判据（ISSUE #1925 收口的明确取舍）

**不新增扫描器。** 理由（§12.18 反面那条）：「一排里选一个」在文本上退化成
**一个 `<Button>` + 一个三元表达式**，与「一排并列但各自独立动作」的普通工具条
完全同形；「这一排是单选还是多动作」机器分不出。本件此前试过的一种写法是按
`aria-pressed` / `variant="outline"` 加 `bg-primary` 出现在同一个 `className`
字面量上找 —— 那会命中 `ui/option-list-popover` 的行、`StatusBadge` 与几处
「本来就该有底色」的显示态 chip，等于**逼人为了过闸把正确的代码改成错的**。
这一族的执行者留给人工评审（§13.1 自查清单）与既有台账：新增 / 修改
「一排里选一个」时**先查本件**（硬规则 24：写之前先查）。

已收口的落点见下表；**未收口**的同类落点若被发现，按 `SelectChip` 换过去，
并在本节登记。

> **这一族是开放集合，收口按批做。** #1423 的首批与 #1925 的三批之后仍可能有
> 新形态长出来 —— 所以台账要**跟着每一批更新**（而不是「一次收干净」）。
> #1925 第三批复查全库时用的是**形态**而不是名字：沿「`Button variant="outline"`
> / `variant="ghost"` + 一个选中三元」这一形状逐个看，再逐条判「它是不是单选」。
> 判完的结论是三类**不该换**的（开关 / 多选 / 卡片列表），已在上面的注里列清 ——
> **把不该换的也换掉，正是 §16.2.4.75 开头那条取舍要防的「逼人把对的代码改错」**。

| 落点                                                                                                | 形态                                        | 状态      |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------- |
| `workshop/ModelAdaptersView`、`workshop/mode-contract/dialog/ContractInputCatalog`                  | `pill` / `compact`（#1423 首批）            | ✅ 已收口 |
| `studio/history/HistoryList`                                                                        | `pill`（状态筛选，#1925 第一批）            | ✅ 已收口 |
| `model/ModelLibrary`                                                                                | `pill`（类型筛选，#1925 第二批）            | ✅ 已收口 |
| `studio/ModelLibrary`（原私有 `FilterChip`）                                                        | `pill`（类型筛选，#1925 第二批）            | ✅ 已收口 |
| `studio/project-canvas/HistoryPanel` 类型筛选                                                       | `pill`（#1925 第二批）                      | ✅ 已收口 |
| `studio/project-canvas/HistoryPanel` 作用域切换                                                     | `ui/tabs` `line`（#1925 第二批）            | ✅ 已收口 |
| `workshop/ShotStudio`、`workshop/VideoStudio.parts`、`workshop/CharacterPortraitStudio`「生成通道」 | `segment` / `compact`（#1925 第三批）       | ✅ 已收口 |
| `workshop/LLMContext` 提供方 + 模型清单                                                             | `segment` / `compact`（#1925 第三批）       | ✅ 已收口 |
| `studio/logs/TaskLogTimeline`、`studio/project-canvas/GlobalStepLogPanel` 级别筛选                  | `compact`（#1925 第三批）                   | ✅ 已收口 |
| `studio/project-canvas/MaterialLibraryPanel` 作用域切换                                             | `ui/tabs` `line`（#1925 第三批）            | ✅ 已收口 |
| `studio/project-canvas/CanvasPanelToolbar`（面板开关）                                              | **就地钉悬停值**（#1925 第三批）            | ✅ 已收口 |
| `ui/image-viewer` 缩放档位（适应窗口 / 原始大小）                                                   | `compact`（#1925 第四批）                   | ✅ 已收口 |
| `studio/VideoQueueModal`（生成队列 / 批量提交）                                                     | `segment`（#1925 第四批）                   | ✅ 已收口 |
| `HistoryPanel` / `MaterialLibraryPanel` / `library/ResourceLibrary` 网格·列表切换                   | `ui/display-density-toggle`（#1925 第四批） | ✅ 已收口 |
| `studio/WorkflowNodeJsonPopover`（RAW / 执行 视图）                                                 | 就地修：`active` 曾恒真（#1925 第四批）     | ✅ 已收口 |
| `library/ResourceLibrary` 作用域切换（本项目 / 跨项目）                                             | `ui/tabs` `line`（#1925 第五批）            | ✅ 已收口 |
| `app/(main)/settings/components/AppearanceSection` 三组（主题卡 / 圆角 / 标题字阶）                 | 就地钉选中档悬停值（#1925 第五批）          | ✅ 已收口 |

> **第四批（ISSUE #1925 复查）重推了一遍全库，抓到两种新形态。**
>
> ① **「网格 / 列表」图标密度切换 ×3**（画布历史抽屉 / 画布素材抽屉 / 素材库）：
> 三处**逐字相同**（连 `Hint` 文案、`size="icon-xs"` 与三元里的 `bg-surface-2` 都
> 一样）—— 又是 §12.12 的孪生对。坏法与 chip 同源：选中档只给底色、**没钉字色悬停**，
> 于是 `ghost` 的 `hover:text-foreground` 划过已选中那枚时把字色翻掉；而
> `bg-surface-2` 在浅色主题下与行头底色近值，本来就弱。出口是新基元
> `~/components/ui/display-density-toggle`（`radiogroup` + `radio`，两枚由 `value`
> 一处驱动）。**这一族是「图标按钮版」，不是 chip**，所以没有硬塞进 `SelectChip`。
>
> ② **`WorkflowNodeJsonPopover` 的页签曾整个失效**：`const active = tab === tab`
> —— 自比较恒真，**两枚页签永远同时高亮**，用户看不出当前是哪个视图。这比「悬停
> 翻色」硬得多：它不是样式弱，是**状态判据根本没接上**（内层 `tab` 参数遮蔽了
> `useState` 的 `tab`）。修法是把 map 参数改名 `key` 并让 `active` 真判；这一处
> **没有**改换基元 —— 它是带内联样式的浮层页签，换 `ui/tabs` 会连浮层的定位口径
> 一起动（ISSUE #717 的现场）。
>
> **这一批也纠正了「已收口」的乐观估计**：三批之后仍有 4 类落点漏网，其中一类
> 是真 bug。按批收口 + 每批重推全库（而不是只验上一批点过名的）是唯一靠谱的做法。

> **第五批（ISSUE #1925 再收一批）从零重推全库，结论是 2 处，并第一次把「为什么
> 机器分不出这一族」从取舍说成了可验的性质。**
>
> ① **`library/ResourceLibrary` 的作用域切换（本项目 / 跨项目）是「下划线页签」
> 那一族的第五处** —— 与 `HistoryPanel`、`MaterialLibraryPanel` 的作用域切换
> **逐字同形**，只是它此前藏在 `ToggleGroup` 里、靠 `after:bottom-[-13px]` 硬凑
> 对齐（未选中档不写下划线 ⇒ 两枚不同高、切来切去基线上下跳），所以沿「`Button` ＋
> 选中三元」这个形状扫**扫不到它**。出口仍是 `ui/tabs` 的 `line` 档。
> **教训**：这一族的形状判据要从「`Button` ＋ 三元」放宽到「**一排里选一个是
> 隐藏的取值判据**」——`aria-pressed` / `data-pressed` / `after:` 下划线都是它的
> 外衣，认外衣就会漏。
>
> ② **`AppearanceSection` 的三组（主题卡 / 圆角 / 标题字阶）选中档缺了那一半
> 悬停值** —— 它们底是 `Button variant="ghost"`（无条件 `hover:bg-muted`
> ＋ `hover:text-foreground`），选中档只钉了 `data-checked:bg-primary-soft`
> ＋ `data-checked:text-*`、没钉悬停 ⇒ 划过**已选中**那枚时被改写回「未选中」。
> 这一处**第一次把特异性算清了**，不再是「大概会被盖掉」：
> `data-checked:*` 编译出的选择器是 `.data-checked\:bg-primary-soft:where([data-state=checked])`
> —— `:where()` **零特异性**，整条 `(0,1,0)`；而 `hover:bg-muted` 是 `(0,2,0)`。
> **悬停档稳赢，与两条规则在产物里的先后无关**。所以「选中档必须先钉住自己的
> `hover:`」不是风格偏好，是被特异性强制的一条判据。
> 修法是**就地钉**（`data-checked:hover:*`）而不是换 `SelectChip`：这三组的
> 单选语义与方向键契约由 `RadioGroup` 基元给，换成 `SelectChip` 会把那条契约
> 丢掉（与第三批 `CanvasPanelToolbar` 同一条取舍）。
>
> **这一批确认了 4 类刻意不换的新形态**（不是漏，是判过）：
> `MessageCenterPanel` 之类的**浏览器式页签栏**（带关闭按钮、拖拽、`role="tablist"`，
> 两形态共用 `.u-tab-active`）、`ui/multi-mode-select` 的**多选 checkbox 行**
> （`role="checkbox"`，多项同时为真）、`ui/option-list-popover` / `ui/select-menu`
> 的**下拉选项行**（`role="option"`，已有唯一实现）、以及已在 P77 收口的
> `ToggleGroup`（`LogFilterBar` 那排日志级别就在这一档）。

> **第三批（ISSUE #1925 余量）多出一条口径：这一族不全都能换成 `SelectChip`。**
> 下面几种形态**刻意**留在原地，只在调用点补那一半接缝：
>
> - **`CanvasPanelToolbar` 的面板开关**（素材库 / 历史记录）—— 点**已打开**的那一枚
>   是**收起面板**（`onSelect(null)`），语义是开关不是单选，落 `role="radio"` 会
>   说错话（「一排里只能选一个」与「这一枚现在开着吗」是两件事）。它的坏法与 chip
>   同源（`ghost` 的默认悬停档改写「已选中」），修法也就地：选中档显式写
>   `hover:bg-primary/20 hover:text-primary-strong`（与常态同值）。
>   判据在 `CanvasPanelToolbar.test.tsx`。
> - **多选 / 复选行**（`MetaEditor` 的标签清单、`AttributeMultiSelect` 的选项行、
>   各处的 checkbox 行）—— 是**多项同时为真**，出口是 checkbox 或
>   `ui/toggle-group`（P77），不是单选 chip。
> - **「快速添加」动作排**（`UsageTestDialog` 的字段预设）—— 每枚是**独立动作**
>   （点一次加一行），不是选中态；即便某一枚因「已经加过」变色，那是**显示态**
>   不是选中态。
> - **可选卡片列表**（`FilmStudioShotListPanel` 的镜头行、`ProjectOutputs` 的产出
>   网格）—— 是一列可选**卡片**（含缩略图、多行信息），不是一排等宽 chip；
>   换 `SelectChip` 等于把卡片拍扁。

#### 16.2.4.76 扁平落地：「没问题」与「没人查」差一条判据（ISSUE #2031 · P87）

业主一句话：「UI 先都按扁平化来，不符合的都改掉」。落这一刀之前，仓里对「扁平」
其实已经有**三类执行者**，也真的在跑：

| 面向            | 执行者                                     | 它管住的是什么                                                                             |
| --------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 语义色 / 字面量 | `pnpm theme:check`（`check-theme-colors`） | 视图层不再写死 `#rrggbb` / `rgba(...)`；豁免 281 处逐文件登记了理由                        |
| 调色板类名      | P71 / P79（本节 §16.2.3 的硬闸）           | `dark:violet-500` 与 `bg-violet-500` 这类「绕开语义 token 的调色板档」                     |
| 分层阴影        | 无（靠 review）                            | 浮层阴影保留、按钮装饰发光撤掉 —— 这条在 `CHANGELOG-archive.md` 与 PR #2027 里各签过一次字 |

**这一刀补的是第四格与两处空洞**，逐条记下来（它们都不是「新想法」，是「没人查」）：

- **空洞一：P71/P79 从来没有扫过 `ui/`。** 这两条走 `EXEMPT_DIRS` 的 `ui/` 短路，
  而那条短路的理由是「`ui/` 是基元自己的实现」（对 P1/P2/P3 成立 —— 那三条数的是
  「业务侧有没有自己实现一份基元」）。可 P71/P79 数的是**色值怎么写**，与「这一层
  该不该有实现」无关：`ui/` 里写死一个调色板字面量，它下面**所有**调用点一起绕开
  语义 token。实测空转期间活下来 11 处（`task-type-chip` 6 / `error-boundary` 3 /
  `code-block` 1 / `editable-label` 1），同批清到 0 之后把两条加进
  `UI_ALSO_SCANNED`。**判据扩展与存量清零必须同批**，反了就是硬闸当场变红。
- **空洞二：品牌双色渐变有五份手抄。** 那五处都带着 `p71-allow`（理由是「品牌渐变
  是装饰、不该被状态色吃掉」—— 这条成立），但**理由成立不等于写法合法**：
  `violet-500`（`#8b5cf6`）早就不等于当前 `--color-primary-500`（`#8d50e2`），
  改品牌色时它们一处都不会动。出口补成 `.u-gradient-brand`，方向留在调用处
  （见规范 03 §3.12）。
- **第四格：整块容器的背景模糊没有判据。** 一次扫描 41 处 / 30 文件，分诊之后是
  **两件不同的事**：贴边条（顶栏 / 页脚 / 状态栏）的模糊是真的 —— 内容从条底下流过；
  而卡片 / 弹窗 / 浮层 / 抽屉下面是一层遮罩或静止页面，模糊 **0 像素效果**，
  代价是整树多一个合成图层。处置与判据（**P87**）见规范 03 §3.13。

**这一刀没做的事，写清楚免得被当成已完成**：

- **没动浮层的分层阴影**（`shadow-lg` / `shadow-2xl` / 画布浮件的投影）。它是叠放语义，
  `docs/DESIGN.md` §Elevation 签过字；这条与「按钮不要发光」是两件事，别一起清。
- **没动 `Button variant="gradient"` 与 `.btn-gradient`** 的三段色（§DESIGN 待定 4 已签字）。
- **没给 `--color-media-image|video|audio` 新造 token**。`TaskTypeChip` 的三档改走
  既有语义族（品牌紫 / 信息青 / 警告琥珀）之后，若今后要**彻底**把「图片类型」与
  「品牌紫」解耦，做法是补三颗两态类型色 token（与端口类型色同族），不是回到写死
  调色板。这条留在 `task-type-chip.tsx` 的文件头，改的人会先看见。

#### 16.2.4.77 host 元素原生 `title=` 治理线：P82 的宿主面补齐（ISSUE #3681 · P88）

P82 只盯 `<Button title=` 一个锚点 —— #3672 清掉 `<Badge title=…>`（走 `<Hint>`）之后，
视图层 host 元素（`<span>` / `<div>` / `<p>` / `<code>` / `<kbd>` …）上的**原生
`title=`** 照旧散落，而 P82 永远不会红：**治理线的口径比它自称的小**。业主在 #3681
下裁决「出口 A」= 把治理线扩到 host 元素面，做成与 P82 同款的判据（**P88**），不
动 P82 自身（它仍只管 `<Button>`，出口仍是 `<Hint>`）。

落地三步（与 P82 引入-治理-升硬闸同款顺序，**反了就会把硬闸建在看不见的存量上**）：

1. **让判据看见全部存量**：`countHostTitle()`（`scripts/ui-primitives/ui-primitives-engine.cjs`）
   与 `countButtonTitle` 同源——剥注释 → `scanJsxAttrs` 平衡扫描属性段 →
   `parseJsxProps` → 五档判定（clean/empty/static/dynamic/unknown，`violations =
   static + dynamic`）。差异只有一处：锚点从字面 `<Button` 换成**小写 host 标签**
   （capitalized 组件是组件 prop、不是原生 tooltip，不计）。门禁首轮实测
   **107 处 / 59 文件**（`span` 82 + `div` 17 + 其余标签）。
2. **棘轮冻结只许降不许升**：存量登记进 `scripts/gates/.ui-primitives-baseline.json`，
   P88 先只进 `RULE_TIERS`、不进 `HARD_GATE_RULES`。
3. **一次治理清零，升为硬闸**：107 处全部改写成 `<Hint label=…>`（`~/components/ui/hint`，
   Base UI Tooltip），基线归零、P88 进 `HARD_GATE_RULES` —— 基线里空对象是正常状态，
   不再登记任何仍是棘轮的规则。

三个治理时真踩到的坑，写下来免得下一批重来：

- **`key=` 不能留在内层**。`<Hint>` 成了映射迭代子的直属子元素后，内层
  `<span key=…>` 的 key 对 React 来说消失了 —— `react/jsx-key` 当场红。8 处 key 挪到
  `<Hint>` 上（`IoEndpointsSection` / `WorkflowParamCard` / `NodesTab` /
  `StepLogTaskPicker` / `key-value-rows`）。
- **`iframe` 的 `title` 不能搬**。它是 `react/jsx-a11y` 的强制项（`iframe-has-title`），
  删了无障碍名就没了 —— `ShellTabs` 那处保留原生 `title={tab.label}`，判据把
  `iframe` / `object` / `embed` 与 SVG `<title>` 一并豁免。
- **`.stories.tsx` 也在扫描面里**。治理当批漏扫 stories → 硬闸 `--update` 当场拒绝
  （1 处），补迁后才归零 —— 「粗计数面」与「门禁扫描面」本来就不一致，**以门禁为准**。

**P88 的生效面 = `pnpm ui:primitives` 的全扫描面**（含 stories；capitalized 组件
prop、注释里的 `title=`、spread 展开（unknown 单列人工抽查）都不计违规）；与
`pnpm ui:primitives` 同口径，pre-commit D 组照常跑。

#### 16.2.4.78 搜索防抖的两条出口：值侧与加载型（ISSUE #5249）

「搜索框输入 → 低频消费」在本仓曾有四套写法并存：`useDebouncedValue`（值侧地基）、
手写 `setTimeout` + `clearTimeout` 的 timer、`beginStaleRun` 作废守卫、以及二者
拼起来的「加载型防抖」。地基抽出来了，但消费侧分批铺开，老的两处（画风库 / 素材库）
在地基出现前就用手写 timer 解决了，各自还带着竞态语义 —— 于是「唯一出口」在文档上
成立、在代码上并存多套。裁决是**分两条并列出口、各管一件事**，不是把加载塞回值侧地基：

| 场景                                                                                               | 出口                                                           | 管什么                                                                |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------- |
| 把**值**降频喂给纯计算 / 查询缓存（markdown 预览解析、json 搜索、react-query 的 `q`）              | `~/components/ui/use-debounced-value` 的 `useDebouncedValue`   | 只返回防抖后的值；不碰加载、不作废                                    |
| 防抖词落地后要**跑一轮带竞态的加载**（发请求 → 旧轮次结果作废，含失败文案与 `finally` 清 loading） | `~/components/ui/use-debounced-loader` 的 `useDebouncedLoader` | 值一变就作废在途请求 + 窗口安静后才发这一轮，timer + 作废守卫一次给全 |

**为什么不套 `useDebouncedValue` 再在外面 `beginStaleRun`**：作废时机是加载型的语义
核心 —— 每敲一字就得丢掉上一轮在途请求，而防抖值的更新要等窗口结束；两层叠起来
会让在途旧请求多活一个窗口、短暂闪现旧结果。所以加载型出口把 timer + 守卫收在
自己内部，行为与原来两处手写实现逐字等价（逐字重排 timer + 立即作废）。

**边界（别越界）**：

- `useDebouncedValue` 保持纯粹：它只做值防抖，不负责「加载中 / 作废」。需要加载
  型语义的一律用 `useDebouncedLoader`，不要在调用处再手写 timer + `alive`。
- `useDebouncedLoader` 是**这两处加载型防抖的唯一出口**，不是所有 timer 的出口：
  「等一帧」（`~/lib/next-frame`）、「看门狗 / 赛跑」（P58）、「进度节流」
  （§16.2.4.68）各有自己的判据，别往这里塞。
- 两个差异用参数承载，**不复制实现**：空词立即加载传 `immediateWhen`；搜索词以外
  还会重开一轮的取数维度（scope / folder / 刷新票据）传 `deps`。`load` 每次拿当轮
  值，`commit` 里做这一轮的写入（含失败与清 loading）。
- 本条是记录型边界、**不成判据**（机器分不出「加载型防抖」与「普通 timer」，
  与 §16.2.4.70 刷新票据同理）；共识靠这一节，不新立 P 号。

落地后四处的归属：`use-character-library` / `use-asset-library` / `use-markdown-html`
/ `json-viewer` 接值侧地基；`use-style-library` / `use-material-library` 接加载型出口。

#### 16.2.4.80 基元组件层也归「原生 `title=`」治理线（ISSUE #6117 · P90）

同一条治理线此前有两个锚点：P82 只认 `<Button`、P88 只认小写 host 标签。两者之间
的**基元组件层**没有判据 —— `<Toggle>` / `<Checkbox>` / `<Badge>` / `<PopoverTrigger>`
/ `<FieldLabel>` / `<Textarea>` 这些组件把 `...props` 原样铺到 DOM 上，`title=` 照样
变成浏览器画的 tooltip：只有鼠标悬浮才看得到，键盘 Tab 与读屏拿不到。P88 整体跳过
capitalized 组件是有意的（静态判据分不清组件自有 `title` prop 与透传到 DOM 的原生
`title`），代价就是这一层全在盲区里。

修法两步（ISSUE #6117）：

1. **把调用点迁到 `<Hint>`**：15 处视图调用点 + `ui/**` 内部 15 处 `<Button>` 与
   21 处基元组件 `title=`（含 `ListBadge` 自己透传的 `title`）同批清零。`ListBadge`
   不再收 `title` prop，改为调用点 `<Hint label=…>` 包住；`SelectMenu` / `MultiModeSelect`
   / `OptionListPopover` / `SeedModeButton` 保留对外的 `title` / `triggerTitle` 参数，
   但内部改成包 `<Hint>`，DOM 上不再出现原生 `title`。
2. **补 P90**：锚点是 `scripts/ui-primitives/ui-primitives-engine.cjs` 的
   `TITLE_PRIMITIVE_TAGS` —— **逐个列出的基元组件名单**，不是按 `<[A-Z]` 前缀猜。
   这样 `<Toggle title=…>` 命中，而 `<EmptyState title=…>` / `<ConfirmDialog title=…>`
   这类组件自有 prop 不命中（正/反用例在 `tests/check-ui-primitives.test.ts`）。

**P82 同时补进 `UI_ALSO_SCANNED`**：`ui/**` 内部的 `Button title=` 此前也整层跳过，
而 `image-viewer` / `json-viewer` / `media-viewer-frame` / `number-field` / `wide-panel`
那批正是这个形态。P82 的 `ui/` 豁免只该放行「基元自己实现一份 `<button>`」那种账
（P1/P2/P3），不该放行「基元自己把说明写成浏览器 tooltip」。

判据五档与 P82/P88 逐条同口径（static / dynamic 计违规；empty 等同没写；
`{...props}` 展开的 unknown 单列人工抽查）。引入时实测 21 处 / 20 文件，一次清零后
直接进 `HARD_GATE_RULES`，不占棘轮档位。

#### 16.2.4.81 纯图标 Button 不许用文字档 size + 方形盒子（ISSUE #6235 · P91）

P81 要求 Button 里的 icon 带 `data-icon=`，但它不分 icon-only 与 icon+文字、也不看
size 档。于是「文字档 size + `p-0` + `data-icon`」看起来最省事，却必然偏心：
`buttonVariants` 的文字档自带 `has-data-[icon=inline-start]:pl-*`，只给左侧塞内边距，
`p-0` 压不住带 `has-data-` 前缀的条件类 —— 实测 28×28 的按钮里 icon 中心相对
按钮中心 `dx≈+3px`。

P91 的三条同时成立才计数（`countIconOnlyButtonBox`）：

1. `size` 缺省（= default）或静态值为 `xs` / `sm` / `default` / `lg`；
2. `className` 静态串里有 `size-<数字>`（同一个 utility 同时给宽高，盒子被压方形）；
3. `<Button>` **直接子级**有带 `data-icon=` 的 icon。

合规出口是 `size="icon-sm"` 等方形档。`size={expr}` / `className={cn(…)}` 这类动态值
静态判不了，**不计**（与 P81 的已知边界同一口径）；判据只出确定命中，避免逼调用点
为了过闸改掉动态 className 的正当写法。

### 16.3 新增一个组件的标准动作

```bash
# 优先用项目已钉版本（devDependencies.shadcn）：
pnpm exec shadcn add dialog form input select
# 未装依赖的临时环境才用 dlx（注意 @latest 会漂版本）：
pnpm dlx shadcn@latest add dialog form input select
```

- 生成后校验：文件名 kebab；导入路径用 `~/components/ui/<name>`。
- shadcn CLI 默认写 `@/` 别名（`components.json` 的 alias 是 `~/`，CLI 生成的
  组件仍可能带 `@/`）；本仓库用 `~`，生成后**顺手把 `@/` 改成 `~/`**，
  保持 `~/components/ui/<name>` 一致。这条不再靠人记：`scripts/gates/check-import-alias.cjs`（R13，见 [12 §12.8.0](12-代码组织与文件结构.md#1280-import-别名只有一种issue-640机器强制)）
  会在提交阶段拦下 —— 而 `ui/` 是「工具生成、尽量不手改」的目录，正是漂移的高发区。
- 不要从 radix 版 shadcn 仓库复制组件；遇到缺失原语用 `shadcn add` 生成 base-ui 版。

### 16.4 表单方案：shadcn Form + react-hook-form + Zod（schema 驱动 + 自动校验）

#### 现状核对（2026-09-02）

| 所需                             | 状态               |
| -------------------------------- | ------------------ |
| `zod`（schema）                  | ✅ 已具备 `zod@^4` |
| `@base-ui/react`                 | ✅ 已具备          |
| `react-hook-form`                | ❌ 缺失            |
| `@hookform/resolvers`            | ❌ 缺失            |
| `src/components/ui/form-rhf.tsx` | ❌ 未生成          |

#### 一次性启用（注意 registry 阻塞）

> 本仓库 `components.json.registries` 当前为空。shadcn 4.x 采用 registry 模型，裸 `shadcn add form` 会**静默不生成**（仅打印 "Checking registry" 后退出）。这是 registry 配置问题，不是方案问题。

启用步骤：

1. 确认/配置团队 shadcn registry（或临时用 `shadcn add @shadcn/form`）。生成产物为 **base-nova / base-ui 版** `src/components/ui/form-rhf.tsx`——底层 `@base-ui/react` 已导出 `Form`（`onFormSubmit(formValues)`、`validationMode`）与 `Field` 原语，shadcn 的 `form.tsx` 即 RHF `Controller` + base-ui `Field` 的封装。
   ⚠️ 这句讲的是**库里有什么**，不是**本仓用了什么**：复算入口是 `node_modules/@base-ui/react/form/Form.d.ts`（`onFormSubmit` 与 `validationMode` 都在里面）与同级的 `field/` 目录。而**本仓那份 `form-rhf.tsx` 一个都没用** —— 它的全部 import 只有 `react`、`react-hook-form`、`cn`、`~/components/ui/label`。把这句读成「form-rhf 的底层是 base-ui」就会在文件里找不到 base-ui 的 import（下面第 3 条同批订正）。
2. 安装运行时依赖（若 `shadcn add` 未自动装）：
   ```bash
   pnpm add react-hook-form @hookform/resolvers
   ```
3. 校验：`src/components/ui/form-rhf.tsx` 存在，且**没有引入 `@radix-ui/*`**（它只用 `react-hook-form` + 项目 `Label` + `cn`；base-ui 并不在这条链上）。

> 当前状态（2026-09-02，已补齐）：`zod@4` ✅；`react-hook-form@7.87` ✅；`@hookform/resolvers@5.9.1` ✅；`src/components/ui/form-rhf.tsx` 已生成（base-ui 兼容：RHF `Controller` + 项目 `Label`，`FormControl` 用 `cloneElement` 透传 `id`/`aria-*`，未引入 radix 依赖）。开箱即用。
> ⚠️ 那三个版本号是**那一天那次核对的读数**（`react-hook-form` 现在钉在更高的 patch 上），别当现值引用 —— 现值一律取 `package.json`，一条命令的复算法见 15 §15.1。
> ⚠️ 这句里的「已补齐 / 开箱即用」说的是**这份绑定层可用**，不是「RHF 已接进业务」：`ui/form-rhf.tsx` 的模块头自己就登记着「当前 src 内 **0 消费点**，为将来预留」，而「不接入 RHF、字段级校验住 `src/lib/<domain>/*-schema.ts`」是 §16.2.4.8 的决策。上面第 3 条那句「import 来自 `@base-ui/react`（非 `@radix-ui/*`）」**两头都不成立**：那份文件全部 import 只有 `react`、`react-hook-form`、`~/lib/utils` 的 `cn`、`~/components/ui/label`（原生 `<label>` 的薄封装），既没有 `@radix-ui/*`，也没有任何 `@base-ui/react` —— 照那句话去文件里找 base-ui 的 import 会一无所获，而它想表达的「没有把 radix 那套拉回来」这一半是对的。

#### 最小范式（schema 驱动 + 自动校验）

```tsx
"use client";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form-rhf";
import { Input } from "~/components/ui/input";
import { Button } from "~/components/ui/button";

// 1) schema 单一真相源
const schema = z.object({
  email: z.email("邮箱格式不正确"),
  password: z.string().min(8, "至少 8 位"),
});
type LoginValues = z.infer<typeof schema>; // 前后端共用此类型

export function LoginForm() {
  const form = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
    mode: "onBlur", // 校验时机：失焦校验，可改 onChange/onsubmit
  });
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((v) => submit(v))} className="grid gap-3">
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel>邮箱</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {/* password 同理 */}
        <Button type="submit" disabled={form.formState.isSubmitting}>
          登录
        </Button>
      </form>
    </Form>
  );
}
```

- 校验时机：`mode` 默认 `onSubmit`；交互场景用 `onBlur` / `onChange`。
- **服务端复用同一 `schema`**（`z.infer` 出类型）→ 前后端类型一致，杜绝漂移。
- 错误信息集中在 `schema` 的第二个参数；文案与规则绑定，改动只在一处。

### 16.5 方案评判与备选（请给出结论）

| 方案                                | 类型安全                   | 性能                   | 与 shadcn 集成                         | 本项目适配               |
| ----------------------------------- | -------------------------- | ---------------------- | -------------------------------------- | ------------------------ |
| **RHF + Zod + shadcn Form**（推荐） | 良（`z.infer`）            | 优（非受控，少重渲染） | 官方范式，`form.tsx` 已对 base-ui 适配 | ✅ 最契合                |
| TanStack Form                       | 极佳（编译期推断、无 ref） | 优                     | 需手动接 shadcn                        | 可选，追求极致类型时评估 |
| 受控 + `zod.safeParse`              | 良                         | 差（每次按键重渲染）   | 无                                     | 仅极简小表单             |
| Conform                             | 良                         | 优（渐进增强）         | RSC 向                                 | 本客户端重 SPA 不太契合  |

**结论**：本项目（Next 16 + React 19 + `@base-ui/react` + shadcn `base-nova`）采用 **react-hook-form + Zod + shadcn Form** 为最佳默认：

- shadcn 官方范式，`form.tsx` 已对 base-ui 适配，开箱即用；
- 非受控、校验与 UI 解耦、生态最大、文档最全；
- 与既有 `zod@4` 无缝衔接，schema 同时驱动前后端类型。

### 16.6 团队 Registry（本地，base-ui 兼容）

> 没有公共 shadcn registry，团队自建本地 registry，供 `shadcn add @comfy-app-t3/<comp>` 使用。

#### 目录（本地，独立于项目仓库）

```
{{registry.dir}}/
├── index.json            ← 注册表索引（= r/registry.json）
├── r/
│   ├── registry.json     ← 索引副本（shadcn list 需要）
│   ├── form.json         ← 各组件 manifest（含内联源码 content）
│   ├── button.json
│   ├── input.json
│   ├── label.json
│   ├── textarea.json
│   ├── select.json
│   └── switch.json
├── serve.mjs             ← 本地静态服务（Node，修复 Windows 路径）
└── gen.mjs              ← 批量生成器：从 src/components/ui/*.tsx 抽依赖并写 r/<name>.json
```

`index.json` + `r/registry.json` 已登记并内联全部 28 个 `ui/` 组件源码（base-ui 版）。

#### 启动本地服务（必须，shadcn CLI 不支持 `file://`）

双击 `tools\shadcn-registry\start-shadcn-registry.ps1`（或手动）：

```bash
node {{registry.dir}}/serve.mjs {{registry.port}}
# → http://127.0.0.1:{{registry.port}}   （前台运行；关掉终端即停；端口占用会提示已在运行）
```

#### 项目侧注册（`components.json` 已配）

```json
"registries": {
  "@comfy-app-t3": "http://127.0.0.1:{{registry.port}}/r/{name}.json"
}
```

#### 使用

```bash
# 列出团队组件
pnpm exec shadcn list @comfy-app-t3
# 查看单个组件 manifest
pnpm exec shadcn view @comfy-app-t3/form
# 安装（生成的 base-ui 版会写入 src/components/ui/）
shadcn add @comfy-app-t3/form @comfy-app-t3/select
```

#### 新增/更新一个团队组件

- **批量（推荐）**：改完 `src/components/ui/*.tsx` 后跑 `node {{registry.dir}}/gen.mjs`，自动抽依赖、写 `r/<name>.json`、重建 `index.json` + `r/registry.json`（已存在的 manifest 不会被覆盖，保留手调内容）。
- **手动**：复制源码到 `r/<name>.json` 的 `files[].content`（`target` 指定落地 `src/components/ui/<name>.tsx`），并在 `index.json` + `r/registry.json` 的 `items` 登记 `name`/`type: registry:ui`/`title`/`description`/`dependencies`/`registryDependencies`。
- 服务已在跑则立即生效，无需重启。

> 注意：`components.json` 指向的是本地 dev 服务 `127.0.0.1:{{registry.port}}`，仅本机/团队内网可用；若要对外共享，把 `registry/` 推到任意可 HTTP 访问的位置并改 URL 即可。

**何时换 TanStack Form**：当表单出现"超复杂动态字段 + 极致类型推导"需求（如字段级条件联动、嵌套数组的严格推断），TanStack Form 的 headless + 编译期类型推断更省心（无 `Controller`/`ref` 心智负担）。其余情况保持 RHF + Zod。

### 16.6.1 base-ui 注意事项

- 所有 shadcn 组件须为 **base-ui 版**（风格 `base-nova`）。
- 若 `shadcn add form` 生成的 `form.tsx` 误引 `@radix-ui/*`，改回 `@base-ui/react` 对应导出（Label/Form 原语）。
- 不要从 radix 版 shadcn 复制组件进 `ui/`。

### 16.7 不碰 ui/ 的硬规则（与 §12 一致）

- 文件名 kebab（R1(ui) 硬规则，提交即卡）。
- 不手工编辑 `ui/` 内组件源码；界面变更通过 `shadcn add` 重生成，或在使用处以 `className` 覆盖。
- 业务表单/页面放在 `src/components/<feature>/`、`src/app/`，只 `import ~/components/ui/*`。
- 新增原语一律走 `shadcn add`，不要把整段 UI 逻辑写进 `ui/`。
- **新增视图代码前先查 `ui/` 有没有现成基元**（§16.2.3 的棘轮会在提交阶段拦下
  手写 `<button>` / 自建 portal / 自写 spinner）。需要覆盖样式就在使用处以
  `className` 覆盖或扩展 `cva` 变体，**不要**在原地另起一份实现。

**`ui/` 基元登记**（`scripts/gates/.ui-primitive-registry.json`）：两列 —— `shadcn` 是
shadcn 官方 registry 里的原件（本仓在官方版上加过定的那些仍归这一列），`local` 是本项目自写的
基元 / 钩子 / UI 控件总览页组件。`ui/` 下每个 `.ts` / `.tsx`（不含 `.test` / `.stories`）都必须
落在两列之一，登记 ⇄ 磁盘**双向一致**由 `tests/ui-primitive-registry.test.ts` 判（登记过期 =
排除规则静默失效、漏登记 = 悄悄多出一份没人认领的文件）。它还是重复候选清单的判定输入：
`pnpm code:dup-candidates` 按 `shadcn` 列排除原件之间的天然相似（口径见 §12.18 与
`scripts/gates/check-code-duplication.cjs`）。

### 16.8 `ui/` 本地改动台账（覆盖前必读）

`ui/` 是**工具生成目录**（§16.7：不手工编辑、界面变更靠 `shadcn add` 重生成）。
但本仓库确实在 8 个基元上做过**有意改动**，而"哪些文件不能被覆盖"此前没有任何地方
记着，只能靠人事先记得。实测代价（2026-09-22 用 `--dry-run` 量的）：`shadcn add
command` 会覆盖 `button` / `input` / `textarea` / `dialog` 四个文件 —— 其中
`button.tsx` 与 `dialog.tsx` 的定制一旦被冲掉，前者让全库 40 多个文件里的
`variant="danger"` 一类调用**编译不过**，后者让浮层不再让出标题行（`check-title-bar-clearance`
当场红）；它还会顺手引入新依赖 `cmdk`。

**口径两条**：

1. **与官方版有语义差异的文件**：文件头带一行标记
   `/* ui-customized: … */`（`"use client"` 文件放在指令行之后，其余放第一行），
   并在下表登记。判据 `scripts/gates/check-ui-customizations.cjs`（**标记 ⟺ 台账**，双向
   一致，零网络，已挂 pre-commit）——只登记不标记、或只标记不登记，提交即卡。
2. **只在 import 别名（`~/lib/utils` 那层 `cn` 间接）、class 串顺序、注释中文化上
   与官方不同的文件**：不登记、不带标记。覆盖它们不丢行为，可以当官方原版用
   （实测属于这一档的：`accordion` / `avatar` / `badge` / `card` / `input` /
   `label` / `progress` / `scroll-area` / `separator` / `skeleton` / `slider` /
   `sonner` / `switch` / `tabs` / `textarea`）。

**`className` 的位置是这张表里最容易被冲掉的一条**（ISSUE #6230）：`Button` 现在写成
`cn(buttonVariants({ variant, size, className }))` —— `className` 是 `cva()` 的最后一个实参，
合并序列里**排在基串 / 变体 / 尺寸之后**，同组时赢的是调用处。改回
`cn(className, buttonVariants(…))` 会让视图层几十处 `text-2xs` / `px-2` 一类覆盖整片失效
（读代码以为写了，渲染出来是基元那一档）。这条有判据：`check-cn-lost-classes.cjs`
（§16.2.3.3），顺序被改反时它当场亮。

**覆盖前的标准动作**（三步，别跳）：

```bash
pnpm exec shadcn add <name> --dry-run -y          # ① Files 里的 overwrite 是否命中下表
pnpm exec shadcn add <name> --diff src/components/ui/<file>.tsx   # ② 看具体差异
# ③ 命中下表：不要直接 add —— 用 --view 只取需要的新文件；确实要覆盖就先照「覆盖后怎么补」一列补回并恢复标记
```

| 文件                  | 本仓库的定制                                                                                                                                                                                                                                                                                   | 为什么                                                                                                                                                                                                                                                                                                                                                                                                                                 | 覆盖后怎么补                                                                                                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `button.tsx`          | 官方版 + 9 个语义色变体（`primary` / `danger` / `success` / `warning` / `info` 软底，以及 4 个 `*-solid`）+ `ButtonLink`                                                                                                                                                                       | P1 按钮棘轮把全库手写 `<button>` 收口到基元后，「语义角色」需要一个变体出口（§3.6.2 取角色不取色名）；`ButtonLink` 是 base-ui Button 没有 `asChild` 的补偿                                                                                                                                                                                                                                                                             | 把 9 个变体与 `ButtonLink` 加回 `cva` 与导出，并恢复标记；**`className` 仍必须是 `cva({…})` 的最后一个实参**（顺序反了调用处的覆盖整片失效，见 §16.2.3.3 的判据）                                                                                                                   |
| `dialog.tsx`          | backdrop 收敛到 `dialogBackdropClass()`；新增 `popupClassName`；去掉 `sm:max-w-sm`；层级走刻度表的 `z-modal`                                                                                                                                                                                   | ① 浮层必须让出标题行（ISSUE #310）；② `sm:max-w-sm` 让「加宽」按钮按了没反应（ISSUE #720）；③ 层级走刻度表（§16.2.5）                                                                                                                                                                                                                                                                                                                  | 四处改动逐条加回（`dialog-overlay.ts` 与本文件的 import 是连着的）                                                                                                                                                                                                                  |
| `sheet.tsx`           | backdrop 走 `dialogBackdropClass()`；层级 `z-modal`                                                                                                                                                                                                                                            | 同 `dialog` 的 ①③（遮罩由两处收敛到一份）                                                                                                                                                                                                                                                                                                                                                                                              | 加回 `dialogBackdropClass()` 与层级档                                                                                                                                                                                                                                               |
| `alert.tsx`           | 官方版 + 4 个语义色变体（`warning` / `info` / `success` / `danger`）                                                                                                                                                                                                                           | 与 `button` 同源的软底语义色，通知块需要按严重度上色（`8189c8d0`）                                                                                                                                                                                                                                                                                                                                                                     | 加回 4 个变体                                                                                                                                                                                                                                                                       |
| `dropdown-menu.tsx`   | 层级走刻度表的 `z-popup`；`Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）                                                                                                                                                                                               | 浮层层级收成一张刻度表（`ee0abfd8`）                                                                                                                                                                                                                                                                                                                                                                                                   | 把 `z-50` 一族换成刻度表档位                                                                                                                                                                                                                                                        |
| `popover.tsx`         | 层级 `z-popup` + 两态化（深底压浅字）；`Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）；Popup 加 `max-h-(--available-height)` + 纵向滚动（浮层不超出视口，ISSUE #4188）                                                                                                 | 同上；下拉/浮层在两套主题下的对比度（`56ff17a7`）；限高用定位器算出的真实可用空间，写死整屏比例在触发点靠下时照样溢出（ISSUE #4188）                                                                                                                                                                                                                                                                                                   | 加回层级档与对比度类；补回 `max-h-(--available-height)` 与纵向滚动                                                                                                                                                                                                                  |
| `select.tsx`          | 层级 `z-popup` + 下拉归位 / 选中项对比度；`Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）                                                                                                                                                                               | 同上（`d73e4f4a` / `4ca5fae3`）                                                                                                                                                                                                                                                                                                                                                                                                        | 加回层级档与定位/对比度修正                                                                                                                                                                                                                                                         |
| `tooltip.tsx`         | 层级 `z-popup`；`TooltipProvider` 的 `delay` 默认 **300**；`TooltipContent` 的 `collisionPadding` 默认 **12**（可被调用处覆盖）+ 浮层加 `break-words`；`Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）；Popup 加 `max-h-(--available-height)` + 纵向滚动（ISSUE #4188） | 层级同上；`delay` 定档 300 是给 P82 出口 `hint.tsx` 那批调用点留节奏 —— 原生 `title=` 本来就是延迟出现，落在 0 会让划过工具条时浮层连弹（Base UI 给 trigger 的默认值是 600）。`collisionPadding` 把基元默认的 **5px** 抬到 12：贴边控件（右上角 / 右下角那批工具条按钮）上的气泡右边缘会紧贴窗口边（实测 1435/1440），窗口边框与内阴影正好压住最后几个像素，长文案读起来像「被屏幕裁掉了」—— 定位没错，是**夹得太靠边**（ISSUE #1295） | 把 `z-50` 换成刻度表档位；`delay` 默认值补回 300；`collisionPadding` 默认值补回 12（含 `TOOLTIP_COLLISION_PADDING` 常量与 `break-words`）；补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `useOverlayBoundary()`）；补回 `max-h-(--available-height)` 与纵向滚动 |
| `context-menu.tsx`    | `Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）                                                                                                                                                                                                                         | 锚定浮层的让位写不出固定的 `top-*`（位置由锚点决定），只能表达成「参与定位计算的可用区域不把标题行算进来」。漏了的表现：Base UI 的 `flip` 只对**视口**判溢出，气泡在 TopBar 那一排（y≈46）往上摆时顶部落在 y≈14，视口内绰绰有余 → 不翻转；而标题行 `z-chrome`(2000) 比气泡 `z-popup`(100) 高一个数量级 → 气泡上半截被盖掉，用户只看到一条白边加一个箭头。**不能靠抬气泡层级修**：那会吃掉页签与窗口按钮的可点区域（§16.2.5 判据 4）。  | 补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `~/components/ui/use-overlay-boundary` 的 `useOverlayBoundary()`）                                                                                                                                                |
| `hover-card.tsx`      | `Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）；Popup 加 `max-h-(--available-height)` + 纵向滚动（ISSUE #4188）                                                                                                                                                        | 锚定浮层的让位写不出固定的 `top-*`（位置由锚点决定），只能表达成「参与定位计算的可用区域不把标题行算进来」。漏了的表现：Base UI 的 `flip` 只对**视口**判溢出，气泡在 TopBar 那一排（y≈46）往上摆时顶部落在 y≈14，视口内绰绰有余 → 不翻转；而标题行 `z-chrome`(2000) 比气泡 `z-popup`(100) 高一个数量级 → 气泡上半截被盖掉，用户只看到一条白边加一个箭头。**不能靠抬气泡层级修**：那会吃掉页签与窗口按钮的可点区域（§16.2.5 判据 4）。  | 补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `~/components/ui/use-overlay-boundary` 的 `useOverlayBoundary()`）；补回 `max-h-(--available-height)` 与纵向滚动                                                                                                  |
| `navigation-menu.tsx` | `Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）                                                                                                                                                                                                                         | 锚定浮层的让位写不出固定的 `top-*`（位置由锚点决定），只能表达成「参与定位计算的可用区域不把标题行算进来」。漏了的表现：Base UI 的 `flip` 只对**视口**判溢出，气泡在 TopBar 那一排（y≈46）往上摆时顶部落在 y≈14，视口内绰绰有余 → 不翻转；而标题行 `z-chrome`(2000) 比气泡 `z-popup`(100) 高一个数量级 → 气泡上半截被盖掉，用户只看到一条白边加一个箭头。**不能靠抬气泡层级修**：那会吃掉页签与窗口按钮的可点区域（§16.2.5 判据 4）。  | 补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `~/components/ui/use-overlay-boundary` 的 `useOverlayBoundary()`）                                                                                                                                                |
| `select-menu.tsx`     | `Positioner` 传 `collisionBoundary`（锚定浮层让出标题行，ISSUE #1377）；Content 限高改 `max-h-(--available-height)`（ISSUE #4188）                                                                                                                                                             | 锚定浮层的让位写不出固定的 `top-*`（位置由锚点决定），只能表达成「参与定位计算的可用区域不把标题行算进来」。漏了的表现：Base UI 的 `flip` 只对**视口**判溢出，气泡在 TopBar 那一排（y≈46）往上摆时顶部落在 y≈14，视口内绰绰有余 → 不翻转；而标题行 `z-chrome`(2000) 比气泡 `z-popup`(100) 高一个数量级 → 气泡上半截被盖掉，用户只看到一条白边加一个箭头。**不能靠抬气泡层级修**：那会吃掉页签与窗口按钮的可点区域（§16.2.5 判据 4）。  | 补回 `collisionBoundary={boundary ?? undefined}`（`boundary` 取自 `~/components/ui/use-overlay-boundary` 的 `useOverlayBoundary()`）；补回 `max-h-(--available-height)`                                                                                                             |
| `toggle-group.tsx`    | `ToggleGroupItem` 的选中档补 `data-pressed:ring-1 ring-primary/45` + `font-semibold` + `z-10`                                                                                                                                                                                                  | 官方版只给 `bg-muted`，而 `toggleVariants()` 的**悬停档与选中档是同一个值** —— 划过未选中项时它立刻长得像「当前选中」，分段控件等于没有选中态。补的描边/字重基元不在 pressed 上设，不与悬停撞；`z-10` 保证 spacing=0 时描边不被邻项盖住。底色不在此处改，留给调用方按需叠（日志级别那排还要叠主色淡底，见 §16.2.4.5）                                                                                                                  | 补回选中档的三层（描边 / 字重 / 抬层），悬停档保持官方版                                                                                                                                                                                                                            |

> **为什么不干脆"重来一遍、以官方为底"**：实测官方 registry 今天的内容已经与当初
> 引入的那版不同（例如 `accordion` 今天带文档站自己的 `IconPlaceholder` shim、
> `cn` 也从 `cn` 包直接导入），照今天的官方重写会把**未审的上游变化**混进来；
> 而我们的定制是「在官方基础上做加法 / 收敛」（有 git 基线与本表为证），
> 所以正确动作是**保住定制 + 把它登记清楚**，不是重写。
