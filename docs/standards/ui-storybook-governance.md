# UI 故事与注入层治理

> 本分篇承接 [16-shadcn-ui与表单校验.md](16-shadcn-ui与表单校验.md) 的 §16.2.3.2–§16.2.3.15：故事覆盖率、数据依赖、Args/注入层与画布层口径。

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
触发器的 props 整个吞掉**。`Menu.Trigger` 这类基元的接管方式是「把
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

##### 16.2.3.3 `cn()` 这条路：能立的是「类还在不在」，不是「写法对不对」（改判）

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

###### 判据：`cn()` 静默丢类（硬闸）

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
「全库没有丢类」（13 §13.5.25 那条「读不到输入被读成没有问题」）。

**它不改基元的档位写法**：全仓 `<Button className="…">` 的调用点数以百计，逐个重排是在
赌样式回归。基元那一侧的接缝只有一句，写在 `button.tsx` 的文件头与 §16.8 台账里 ——
**覆盖按钮时 `className` 必须排在 `buttonVariants` 之后**；现在这个位置是对的，
改回「`cn(className, buttonVariants(…))`」会让调用处整片失效，本判据当场亮（那是它的反向证据）。

##### 16.2.3.4 故事里的枚举清单从 props 派生，**不要**从 `cva()` 的返回值上取

Storybook 接入的那一轮踩到一个只在**运行时**发作的坑，值得单立一条：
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

**为什么不用 `vi.mock` / MSW**：测试侧确实有 MSW（`tests/harness/trpc-msw.ts`），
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
出口（规范 16 §16.2.3 的 P35）：手写 `{ id, position, data: { kind: "image" } }` 只填了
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
