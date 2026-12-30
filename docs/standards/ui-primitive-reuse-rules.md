# UI 基元复用与治理

> 本分篇承接 [16-shadcn-ui与表单校验.md](16-shadcn-ui与表单校验.md) 的 §16.2.3、§16.2.4 与 §16.2.4.5；原 §16.2.4 的逐条台账复查流水已剥离，当前规则以下文与门禁脚本为准。

#### 16.2.3 混合形态台账与「自实现」棘轮（机器强制）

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

##### 16.2.3.1 分层：预计算层 + 判据分档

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
| **P91**     | 纯图标 Button 误用文字档 size + 方形盒子（`size` 为 default / xs / sm / lg，静态 `className` 含 `size-<数字>`，直接子级 icon 带 `data-icon`）                                                                                                                                  | `size="icon-sm"` 等方形档：文字档自带 `has-data-[icon=inline-start]:pl-*`、只补左侧，icon 必偏心                                                                                                                |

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

##### 16.2.3.16 浮层的「位置由谁定」：有锚点就必须交给 Positioner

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
| SGR 转义序列             | ~~同一条形态 `\x1b\[[0-9;:]*m` 在 **4 处**各写一遍，而**判据不同**：`log-ansi` 的 `SGR_RE`（转义符必须在）、`logs/log-record` 的 `stripSgr`（连**残缺颜色码**一起剥 —— 少剥这层会在面板上显示成 `[[OK]【[90m[OK[0m] …`）、`logs/log-row-style` 的 `hasAnsi`（只判不改）、`session-banner.server` 与 `log-sessions` **写侧与读侧**各持一份同样的颜色码字面量（写侧改色，读侧就认不出自己写的横幅；那一对已随 「一次启动一份文件」撤掉）；且「要不要连残缺码一起剥」这条差异**没有任何一处写下来**~~                                                                                                                                                                                                                    | `~/lib/log/log-ansi` 的 `hasSgr`（只判）/ `stripSgr(text, { includePartial })`（判据成为**显式参数**）/ `stripAnsi`（色板 `BANNER_ANSI` 已随会话横幅撤掉）；**P54 硬闸**                                                                                                                                                                                                                                                   | ✅ **见 §16.2.4.58**                        |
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
   它的尺寸与底盘是为「窄窗退化顺序」专门设计的。换成 `<Button>`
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
注释里的 `` 被误判成 3 位色值）。剥离后 P1 立刻多降 2 处
（`studio/RequiredSummary.tsx` 与本模块），说明此前一直在为注释记账。
**字符串/模板字面量不剥离** —— `"<button"` 同样是「自己实现一份」的信号。

**`app/(main)/settings/` + `components/settings/` 这批评测出的三条口径**：

6. **「本页主按钮」这种局部原语要换成基元的包装，不是平行实现**。设置页
   `SettingsPrimitives` 的 `Btn` 此前是第二个 `<button>`（自拼尺寸类 +
   自拼配色 `bg-primary hover:bg-primary-hover text-white`）。改法不是「把
   `<button>` 换成 `<Button>` 但保留全部自拼类」—— 那只是换了个标签名。正确
   拆法是**分工**：配色交给 `variant`（`primary-solid` / `success-solid`），
   本模块只留该页特有的**排布契约**（`statusButtonClass`：不许换行 / 不许被
   flex 压扁 / 行框归位）。这与顶栏的 `topBarButtonClass` 是同一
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

`ui/` 的基元数一直在 29~33 之间，但首轮体检实测：**只有 3 个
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

| token                    | 变化                  | 说明                                                                                                                                                                                                                                                                                             |
| ------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--color-muted`（深）    | `#9a9aad` → ``        | 名字归位：它是 shadcn 的**表面**语义（`bg-muted`），浅色档本就如此                                                                                                                                                                                                                               |
| `--secondary`（深）      | `#16161c` → ``        | 归一化到 `--color-subtle`（浅色档不变；原深色档与浅色档语义不一致）                                                                                                                                                                                                                              |
| `--sidebar-accent`（深） | `#16161c` → ``        | 同上。⚠️ **这一族不是「零引用」**：`ui/sidebar.tsx` 里 `hover:bg-sidebar-accent` / `active:bg-sidebar-accent` / `text-sidebar-accent-foreground` 共 6 处在用，且同文件登记着「此前悬停与选中**共用同一档底色**（`--sidebar-accent`）」——这档是被专门拆过的那一档，改它会动侧栏按钮的悬停与选中态 |
| `--sidebar`（浅）        | `#ffffff` → `#f0f1f5` | 归一化到 `--color-panel-deep`。`--sidebar` 基色由 `ui/sidebar.tsx` 的 `bg-sidebar` 一族 utility 消费（复算：`grep -c "bg-sidebar\b" src/components/ui/sidebar.tsx`），**也不是零引用** —— 动这档之前先读那些调用处                                                                               |

另新增两颗项目 token：`--color-on-brand`（品牌实心底上的文字色）与
`--color-ring-shadow`（浮层 1px ring，原先只存在于别名里）。**编译产物的
utility 类集与合并前逐字节一致**（`bg-muted` / `text-muted` 这类靠桥生成的
类没有掉过一个），用脚本对过全量清单。

**顺带修掉的语义错位**：`var(--color-muted)` 被 6 处当「弱文字」用
（`globals.css` 的 `.u-chip` / `.u-ghost`、`WorkflowNodeJsonPopover` ×4），
它的正主是 `--color-ink-muted` —— 那 6 处已改到正确 token 上。

**③ 余量主题色**：上一批把**表面/文字语义**的写死色值清了 27 处
（142 → 115），本批把剩下的 115 处**逐条定性完毕**（详见 §16.2.4.5）。

### 16.2.4.5 状态色收口与「逐条定性」（机器强制）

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

**③ 密集列表行的内联小徽标：`ui/list-badge`。**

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

> **传宽度只传 `w-*`，不要传 `max-w-*`**：基类里曾有带变体的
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
