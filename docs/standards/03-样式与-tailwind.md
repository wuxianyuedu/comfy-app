## 3. 样式与 Tailwind

> 本项目使用 Tailwind CSS v4（`@theme` 配置）+ 少量 CSS 变量。样式规则的目标是：一致性、可维护性、暗色模式可切换。

### 3.1 Tailwind v4 规范类名写法

v4 支持任意透明度百分比直接写在斜杠后；方括号 alpha 是 v3 遗留写法，编辑器（suggestCanonicalClasses）会持续提示改写：

```tsx
// ❌ 旧写法：方括号 alpha 值
"hover:bg-white/[0.06]";

// ✅ 正确：任意百分比直接写（v4 canonical，编译为 color-mix 6%）
"hover:bg-white/6";
```

同类规范写法迁移还有六组（历史存量已清零，新代码禁止旧写法）：

```tsx
// 渐变更名：
"bg-linear-to-br"; // ✅ v4
"bg-gradient-to-br"; // ❌ v3 旧名

// CSS 变量任意值有专用简写：
"w-(--panel-right-width)"; // ✅ v4
"w-[var(--panel-right-width)]"; // ❌ v3 写法

// 负值：负号移入括号内（前缀负号是 v3 形式）：
"top-[-20%]"; // ✅ v4
"-top-[20%]"; // ❌ v3 写法

// 纯整数任意值用裸数字（z / order / duration 等数值工具类同理）：
"z-99"; // ✅ v4
"z-[99]"; // ❌ 多余括号

// 断词工具类 v4 更名（`break-words` 仍能编出，但已非 canonical）：
"wrap-break-word"; // ✅ v4
"break-words"; // ❌ v3 旧名

// important 修饰符写在**值后面**（前缀 `!` 是 v3 形式）：
"border-port-surface! size-2.5!"; // ✅ v4
"!border-port-surface !size-2.5"; // ❌ v3 写法
```

> **后两组为什么没进 codemod**（前五组由 `scripts/tw4/tw4-canonical-codemod.cjs` 批量迁移）：
> `!x` 在 JS 里与前缀否定同形（`!ok` / `!ready` 遍地都是），纯文本替换必然误伤；
> 它只能限定在 className 字符串内改，而「引号感知」这件事正则做不到既准又稳
> —— 误伤一行比漏一处的代价大得多。这一组靠编辑器（`suggestCanonicalClasses`
> 的快速修复）与 review 兜住，自查：`grep -rEn 'className="[^"]*![a-z]' src`（应为 0）。
> `wrap-break-word` 那条已进 codemod（`break-words` 这个 token 不是合法 JS 标识符，
> 全局替换不会撞上别的含义）。

同族还有一类「任意值可写成 spacing scale 倍数」（编辑器同样会提示，如
`min-h-[ 22px ]` → `min-h-5.5`，`5.5 × 0.25rem = 22px`）。它**不进文本 codemod**：
`text-[ 13px ]` 与 `h-[ 22px ]` 形态一模一样，但前者走 font-size、后者走 spacing，
按前缀猜必然改错量纲。判据交给 **Tailwind 引擎**，收在
`scripts/tw4/tw4-spacing-canonical.mjs`（幂等，dry-run 默认）：

- 换算后的裸数值候选必须**真能编出规则**（`candidatesToCss` 非空）；
- 它的声明里必须出现 `var(--spacing)`（= 该工具确实挂在 spacing scale 上）；
- 原候选本身也必须是合法候选。

三条同时成立才改写；换算前提（`--spacing` 仍是默认 0.25rem）由脚本自己断言，项目
一旦重定义就直接报错退出、不会改出一批算着错的类名。它同时按 P80 把同值
`w-K` / `h-K` 合并成 `size-K` —— 那是换算之后才暴露出来的形态（`w-[ 10px ] h-[ 10px ]`
在方括号里时 P80 数不到）。存量已清零，新代码按编辑器提示写。

> **这条不进钩子，但不再是一句谁都能忘的人为提醒**：`tw4-spacing-canonical.mjs` /
> `tw4-canonical-report.mjs` 都**不在** `.githooks/pre-commit`（它们要起 Tailwind
> 引擎、单次约 6s，且判断的是「CSS 等价改写」而非正确性，成本判据同 13 §13.5.25）。
> **实测的教训（数字是当时那次事故的账）**：storybook 那批新 stories 一次性带进来
> 「96 处」`w-[ 30rem ]` / `h-[ 32rem ]` 这类缩写候选（全仓现已各 0 处），直到手工跑
> `pnpm theme:scan` 才浮出来 —— 那时它只是「没人跑就没人
> 知道」。现在两者各带一个**硬闸判定档**（要求 2 起步、 的
> tw4 项翻成硬闸，判据执行者台账见 `scripts/gates/check-gate-executors.cjs`）：
>
> ```bash
> node scripts/tw4/tw4-canonical-report.mjs --check   # 源文件 canonical 候选数须为 0
> node scripts/tw4/tw4-spacing-canonical.mjs --check  # 待改写处数须为 0
> ```
>
> 两者**都不再有基线**（曾经各带一份 `total: 0` 的棘轮， 翻闸时删掉）：
> 存量清零之后棘轮的两个动作都无事可做，留下的却是一条「手改那份 JSON 就能把新候选
> 登记成已知存量」的通道 —— 那正是硬闸类本来没有的中间态（§13.6.2 的两类对照）。
> 红了就 `--write` 落盘；测试文件里的候选按人判断（`--write` 默认不碰，见脚本头注）。
> 硬闸形态由两份用例守着：`tests/tw4-canonical-ratchet.test.ts`（**形状** ——
> 判定档还在、放宽通道没被加回来、扫描走共享内核）与
> `tests/tw4-hardgate-behaviour.test.ts`（**行为** —— 真候选即退 1、注释里的示例
> 不算候选、`--update` 这个出口已经不存在；形状守卫读文本，判不出「判定档真的会
> 退 1」）。执行者与「为什么不进钩子」登记在 `scripts/gates/.gate-executor-ledger.json`。
>
> **翻闸时撞出来的两件事值得记在这**（tw4 这一项不只是删基线）：
>
> ① 两份工具的字符串字面量取法此前各写一遍「全文件正则」，于是**注释里用反引号引的
> 示例与真 className 同形**、被当成候选。修法是从两处收成一处
> `scripts/tw4/tw4-scan-core.mjs`：扫描前先按逐字符状态机**剥注释**（保长、保换行），
> JS/TS 走它、`.css` / `.snap` 仍按字面量粗取。这不只是少一条误报 —— 剥之前那份
> 正则还会被注释里的引号**打乱配对**，把注释之后**真的**类名字符串整段漏掉。
>
> ② 上面这件事修好之后 `WorkflowNode.tsx` 当场浮出 2 处**真**候选（`px-[ 14px ]` → `px-3.5`、
> `h-[ 43px ]` → `h-10.75`）—— 它们一直合规地存在，只是被 ① 那句配对错位挡住了。
> **「判据报了不该报的」与「判据漏了该报的」常是同一个根因的两面。**

**「更名 / 别名 / v3 遗留」那一类**（`!x`、`break-words`、`flex-shrink`、
`overflow-ellipsis`、`bg-gradient-to-*` …）由 `scripts/tw4/tw4-canonical-report.mjs`
汇总：它直接问 design system 的 `canonicalizeCandidates`「有没有另一种写法生成
**完全相同**的 CSS」，与编辑器的 `suggestCanonicalClasses` 同源。正因为判据是
「CSS 相同」而不是「长得像 spacing 工具类」，`text-[ 13px ]` 不会被误报成
`text-3.25`（那不是等价替换，是改量纲）。它与上一条**互补**：各扫一类，互不重叠
——`canonicalizeCandidates` 不认 `[22px] ↔ 5.5`（一个是字面量、一个是
`calc(var(--spacing) * …)`，不逐字相同），而上一条不认更名类。

**规则**：透明度一律 `/百分比`（小数合法，如 `/1.5`——tailwindcss 内部正是以 `parseFloat(alpha)*100` 做规范化的）。

#### 3.1.1 语义颜色一律写类名，禁止 `X-(--color-…)` 内联变量

v4 的 `bg-(--color-canvas-deep)` 这种「属性前缀 + 内联变量」写法**能编出 utility**
（`background-color: var(--color-canvas-deep)`），`hover:` / `dark:` 修饰符也**生效**。
所以它不是「编译不过」，而是**越过了语义层**：

- **拿不到语义名**：`text-(--color-ink-muted)` 与 `text-ink-muted` 是两份 class，
  同一处设计改一处漏一处；@theme 里的 token 改名/换值，内联写法**不会**跟着变。
- **拿不到该 token 的兄弟**：`border-(--color-canvas)` 的真实意图是「端口的载体色」，
  但 canvas 是**画布背景** token —— 浅色下画布浅灰、描边与端点糊在一起。
  写成类名时才会被迫问一句「我该用哪个 token」，进而发现缺一个
  `--color-port-surface`。内联变量把这个设计问题藏起来了。
- **`typecheck` / lint 看不见**：类名写错会被 Tailwind 的 canonical-class 提示抓到，
  变量名写错只是一个不生效的声明。

```tsx
// ❌ 属性前缀 + 内联变量：编得出来，但绕过语义层
"bg-(--color-node-accent) border-(--color-primary)/35 text-(--color-ink-icon)";

// ✅ 语义类名（@theme 里 --color-* 会自动生成；% 透明度同样适用）
"bg-node-accent border-primary/35 text-ink-icon";
```

**这条现在有机器执行者**（`scripts/gates/check-theme-colors.cjs`，`pnpm theme:check`，硬闸、
存量 0）：判据形状只认一个 —— `-(` 紧邻 `--color-…)`，也就是上面那一族写法。
下面这几条边界要说清：

- **扫描面是 `src/**` 的 `.ts` / `.tsx`**（与本脚本其余判据同一面），且**只看代码行**
  （去注释后）。这一道在承重：组件文件里写一句「原写法是 `border-(--color-canvas)`、已
  token 化、勿回退」的说明注释**不该被自己判红**，有用例钉它必须通过。
  ⚠️ 别把这条边界安在 `globals.css` 上 —— 那处反例散文不红是因为 **CSS 根本不在这一条的面上**。
- **这一面不覆盖 CSS 侧的 `@apply`**：`@apply bg-(--color-node-accent)` 也能写出同一族
  越层写法，本条看不见（实测今天面上 3 条 `@apply`、0 条带 `--color-`，所以这是「面划在
  这里」而不是「已经在漏」）。要扩这一面得先回答「CSS 的注释怎么剥」—— 脚本里的
  `stripComments` 是按 JS/TS 写的，别顺手加。
- **只认 `--color-` 前缀**，刻意不扩成「任何 `-(--x)`」：非颜色那半
  （`w-(--panel-right-width)` 这类）没有对应的语义层主张，扩它等于替别人立新规。
- **它补的是另外几条判据的共同盲区**：这类写法编得出来、`hover:` 也生效、那颗变量
  又确实有定义 ⇒ 未豁免写死色值、幽灵 token 两条全绿。文档里那句「能不能写成类名」
  是**人读的口径**，这一条是它的机器形。

**允许保留 `var(--color-…)` 的两类场景**（都在 `style={{}}` 里）：

1. **动态计算值**：值由运行时数据决定，Tailwind 静态提取不可能覆盖 ——
   连线 stroke、节点 accent 色、`boxShadow` 里的色相；
2. **需要非 Tailwind 属性承载**：React Flow 的 `maskColor`、`Handle` 的
   `borderColor` 这类组件 props。

这两类**也要给随主题的 token**，不要把「浅色观感」写死成兜底值：
`var(--color-ink, #EDEDF2)` 的兜底只在变量未定义时生效，看着像浅色安全，
实际永远取不到；真正需要两态时，就该像 `--color-port-surface` 那样
**新增一个 token 并两态赋值**，而不是挑一个「深色下大概能看」的兜底。
**这条也有机器执行者**：同一份脚本的「已定义 token 上的色值兜底」判据，形态与边界
（只认色值字面量兜底、`var(--color-x, currentColor)` 属已放行写法）见 §3.6.1.1。

> 判据很简单：**能不能写成一个类名？** 能，就必须是类名。
> 只剩「值在运行时才知道」时才落 `style={{}}`。

### 3.2 避免魔法字符串：提取到主题/Design Token

```tsx
// ❌ 错误：魔法透明度值散落各处
"bg-white/4 hover:bg-white/8 border-white/6";

// ✅ 方案 A：@theme 扩展语义色（Tailwind v4 用 CSS 配置，见 src/app/globals.css）
// @theme { --color-surface-1: rgba(255,255,255,0.04); }
// 组件里用 bg-surface-1 引用，禁止直接写 bg-white/4 散落各处

// ✅ 方案 B：用 cva 管理变体（推荐用于复用按钮/面板）
import { cva } from "class-variance-authority";
const panelVariants = cva("rounded-2xl border transition-colors", {
  variants: {
    tone: {
      default: "bg-white/2 border-white/6",
      active: "bg-violet-500/10 border-violet-500/30",
    },
  },
  defaultVariants: { tone: "default" },
});
```

### 3.3 Tooltip 必须加 z-index —— 且取自刻度表

```tsx
// ❌ 错误：tooltip 可能被右侧内容覆盖
<span className="absolute left-full ml-2 ...">

// ❌ 也不对：随手挑一个数，等于又编一档（谁也说不清它比谁高）
<span className="absolute left-full z-50 ml-2 ...">

// ✅ 正确：层级取自浮层刻度表（16 §16.2.5）
<span className="absolute left-full z-popup ml-2 ...">
```

**层级不是一个「随便挑个够大的数」的自由参数**：它是**刻度表**里的一档 ——
`z-base` / `z-canvas-ui` / `z-canvas-max` / `z-modal` / `z-popup` / `z-toast`
（行内写法用 `Z.*`，见 `src/lib/shell/overlay-z.ts`）。见
[16 §16.2.5](ui-overlay-z-index.md#1625-浮层层级是一张刻度表p2--p4机器强制)；
写了表外的数由 `pnpm ui:overlay-z` 在提交阶段拦下。

### 3.4 图标统一用 lucide-react

```tsx
// ❌ 错误：内联 SVG 导致视觉噪音、风格不一致（strokeWidth 有的是 1.8 有的是 2）
<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
  <path d="..." />
</svg>;

// ✅ 正确：统一图标库（tree-shakeable、风格一致）
import { Home, Zap, FolderOpen, Search, X } from "lucide-react";
<Home size={20} strokeWidth={1.8} />;
```

**数据驱动的图标名**（API 返回字符串 key、配置项/数据模型选图标）走中央解析组件，不直接 import：

```tsx
// ✅ 动态 key：中央 Icon 组件（src/components/ui/icon.tsx，内部已带 aria-hidden）
import { Icon } from "@/components/ui/icon";
<Icon name="plus" size={16} strokeWidth={2} />;
```

新增图标时先在 `icon.tsx` 的 lucide import 与 `ICON_MAP` 各加一行再使用；静态图标直接 import lucide，动态/可序列化 key 一律走 `<Icon name>`。

**例外**：项目品牌图标、复杂插画、需要精细控制的装饰性 SVG（如 Aurora 极光晕）可保留内联 SVG/组件。

### 3.5 CSS 注入用静态文件，不用 JS 动态注入

```tsx
// ❌ 可接受但不推荐：模块级变量防重复注入，代码分割后可能失效
let INJECTED = false;
if (!INJECTED) {
  document.head.appendChild(style);
}

// ✅ 正确：放到 globals.css 或独立 .css 文件 import
import "@/styles/json-viewer.css";
```

**AuroraBackground 模式**：极光装饰光晕作为可复用装饰组件集中管理（`src/components/ui/aurora-background.tsx`），不要在多个页面内联重复相同的 radial-gradient 块。

**门禁（机器强制）**：`scripts/gates/check-inline-style.cjs`（挂在 `.githooks/pre-commit`；CI 已删除，见 §13.5）扫描 `src/**`，
渲染出的 `<style>` 一律阻断——判据只看「有没有 `<style>` 元素」，不做按文件豁免
（只有注释里解释历史写法的引用放行，因为那是口径本身）。
这条判据来自**同一个形态在本仓库犯过两次**：`WorkflowEditorCanvas` 与
`ui/code-block` 的 `CODE_BLOCK_CSS` 都是「组件私有 CSS 字符串 + 渲染时注入」。
第一次改完只留了注释说明，第二次照样犯 —— 所以必须有机器判据，而不是「下次记得」。
回归测试见 `tests/check-inline-style.test.ts`。

---

## 分篇导航

本章已超单篇软预算（见 [README](README.md#超大章拆分分篇)），按主题拆为下列分篇；主章只留前面几节，其余小节按主题见下表。

| 分篇                                                           | 承接小节    |
| -------------------------------------------------------------- | ----------- |
| [主题 token 与暗色模式](style-theme-and-dark-mode.md)          | §3.6        |
| [布局、渐变、模糊与源扫描面](style-layout-blur-and-surface.md) | §3.7–§3.13  |
| [间距节奏、视觉主次与动效](style-rhythm-and-motion.md)         | §3.14–§3.17 |
