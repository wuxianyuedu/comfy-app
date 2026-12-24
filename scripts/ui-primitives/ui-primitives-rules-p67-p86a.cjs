#!/usr/bin/env node
/**
 * ui-primitives-rules-p67-p86a.cjs —— P67~P76 分片（从 ui-primitives-rules-p67-p86.cjs 拆出）。
 */
const { stripCommentsCached, stripP71AllowBlocks } = require("./ui-primitives-engine.cjs");

module.exports = {
  P67: {
    label:
      "ui/ 层自造组件绕开已装 shadcn 基元（Badge / Progress / Slider / Empty / Field —— 规范 §16.2.3 / §12.18）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      let hits = 0;

      /* a. Badge 绕开：`export function X(Badge|Chip|Tag)` 命名形态，且没
       *    import `~/components/ui/badge`。shadcn 已装基元（avatar/combobox/
       *    sidebar）内部的 `function AvatarBadge` / `function ComboboxChip` /
       *    `function SidebarMenuBadge` 都**不带 export function**（只在文件
       *    末尾 `export { ... }` 聚合导出），判据以 `export function` 为形态
       *    锚点即可精准避开——不用逐个基元走 EXEMPT_FILES。
       *    实测 2026-09-23：命中 status-badge / list-badge / source-tag /
       *    task-type-chip 四处真轮子；badge.tsx 自身（`function Badge`）不命中。 */
      if (
        !/from ["']~\/components\/ui\/badge["']/.test(t2) &&
        /export function \w*(?:Badge|Chip|Tag)\s*\(/.test(t2)
      ) {
        hits++;
      }

      /* b. Progress 绕开：手写 `role="progressbar"` 却没用 shadcn Progress
       *    也没直接引 base-ui Progress。`ui/progress.tsx` 自身走的是
       *    `ProgressPrimitive.Root`（base-ui 会自己挂 role），源码里不含
       *    字面 `role="progressbar"`——因此不需 EXEMPT_FILES。 */
      if (
        !/from ["']~\/components\/ui\/progress["']/.test(t2) &&
        !/from ["']@base-ui\/react\/progress["']/.test(t2) &&
        /role=["']progressbar["']/.test(t2)
      ) {
        hits++;
      }

      /* c. Slider 绕开：原生 `<input type="range">` 却不用 shadcn Slider。
       *    `ui/slider.tsx` 自身是 base-ui 复合控件，源码里不含字面
       *    `type="range"`（已实测）。 */
      if (
        !/from ["']~\/components\/ui\/slider["']/.test(t2) &&
        !/from ["']@base-ui\/react\/slider["']/.test(t2) &&
        /type=["']range["']/.test(t2)
      ) {
        hits++;
      }

      /* d. Empty 绕开：`export function Empty*` 命名形态。`ui/empty.tsx` 已装
       *    （Empty / EmptyHeader / EmptyTitle / EmptyDescription / EmptyMedia /
       *    EmptyContent，业务侧已有多处消费），所以这条没有「起点」可言，须为 0。
       *    ⚠️ 别拿 `components.json` 当安装判据：它只有 aliases / registries 这些
       *    配置键，**不记录装过哪些组件**（本条原先就以「里面没有 empty」为据把
       *    判据放软过，那个前提从来不存在）。安装与否看磁盘：`ui/empty.tsx`。 */
      if (
        !/from ["']~\/components\/ui\/empty["']/.test(t2) &&
        /export function Empty\w*\s*\(/.test(t2)
      ) {
        hits++;
      }

      /* e. Field 绕开：手拼 `<label htmlFor=` 与 `aria-describedby=` 的表单
       *    行 —— `ui/field.tsx` 已装（Field / FieldSet / FieldGroup / FieldContent /
       *    FieldTitle / FieldLabel / FieldDescription / FieldError / FieldSeparator /
       *    FieldLegend），本仓库的薄封装是 `ui/form-field.tsx`，两条都算「用了基元」。
       *    当年列进起点名单的那两条，现在这样定性：
       *      · `ui/form-field.tsx`（真轮子，见 outputs 审计报告 A5）—— 它就是被
       *        本条要替换掉的那一侧，靠 `ui/form-field` 治理批次清零；
       *      · `ui/form.tsx`（shadcn 已装、react-hook-form 集成版，
       *        `FormLabel` 就是 `<Label htmlFor>` + 内部挂 `aria-describedby`）
       *        —— 走 EXEMPT_FILES 显式豁免（它是**已装基元**，不算轮子）。
       *    aria-describedby 的锚点**必须同时吃两种写法**：JSX 属性
       *    （`aria-describedby="…"`）与 JS 对象键（`"aria-describedby": …`
       *    —— form-field.tsx 通过 a11y 对象把三条 aria-* 透传给 children，
       *    只有后者），否则真轮子会漏检。 */
      if (
        !/from ["']~\/components\/ui\/field["']/.test(t2) &&
        /<label[\s\S]{0,60}?htmlFor=/.test(t2) &&
        /aria-describedby["']?\s*[:=]/.test(t2)
      ) {
        hits++;
      }

      return hits;
    },
  },

  /* ── P68「视图层手写 `<input>` 或 `<textarea>`」（硬闸，§16.2.3 / §12.18）─────
   * P67 是 ui/ 层判据（UI_ONLY_RULES），P68/P69 是**视图层**判据（默认作用域：
   * view + app + server，`ui/` `hooks/` `lib/` 走原有 EXEMPT_DIRS 短路）。
   * 2026-09-23 治理 settings/ 目录 9 处 raw input 之后，全库还剩约 40 处
   * 视图层轮子（workshop / studio / login / model 等）；本条按棘轮冻结起点、
   * 后续按域分片治理。
   *
   * 锚点分两半：
   *   ① 显式 `type="text|number|password|url|email|search|tel"` 的 `<input>`
   *     （`type` 属性可能换行、用 `[\s\S]{0,80}` 窗口匹配）；
   *   ② `<textarea>`（本项目 textarea 一律走 `ui/textarea`，无正当原生
   *     落点）。
   *
   * 未列 `<input>` 无 type（默认 text）与 `type="file"`：前者实测视图层没有
   * 出现（都写了显式 type）、判据先保守；后者由 P7（file-picker 硬闸）管，
   * 不重复计。`type="checkbox|radio"` 走 P69。
   *
   * 已 import `~/components/ui/{input,textarea,number-field}` 的文件短路
   * 清零（换用基元即自动合规）。 */
  P68: {
    label:
      "视图层手写 <input> 或 <textarea>（应使用 ~/components/ui/{input,textarea,number-field}）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/from ["']~\/components\/ui\/(?:input|textarea|number-field)["']/.test(t2)) {
        return 0;
      }
      const inputs =
        t2.match(/<input[\s\S]{0,80}type=["'](?:text|number|password|url|email|search|tel)["']/g) ??
        [];
      const textareas = t2.match(/<textarea[\s\n>]/g) ?? [];
      return inputs.length + textareas.length;
    },
  },

  /* ── P69「视图层手写 `<input type="checkbox|radio">`」（硬闸，§16.2.3 / §12.18）
   * shadcn `ui/checkbox.tsx` 与 `ui/radio-group.tsx` 早已装（PR  拉齐到
   * 最新形态），但视图层仍有多处原生 `<input type="checkbox">` + `accent-*`
   * 着色档——浏览器 OS 级控件、深色主题下勾选态与整站焦点档不协调、
   * `accent-color` 跨浏览器渲染不一致。本条按棘轮冻结起点、后续按域分片治理。
   *
   * 已 import `~/components/ui/{checkbox,radio-group}` 的文件短路清零。 */
  P69: {
    label:
      "视图层手写 <input type=checkbox|radio>（应使用 ~/components/ui/{checkbox,radio-group}）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      if (/from ["']~\/components\/ui\/(?:checkbox|radio-group)["']/.test(t2)) {
        return 0;
      }
      return (t2.match(/<input[\s\S]{0,80}type=["'](?:checkbox|radio)["']/g) ?? []).length;
    },
  },

  /* ── P70「视图层用 space-y-N / space-x-N」（硬闸，shadcn styling.md）─────
   * shadcn `styling.md` 明确「No `space-x-N` or `space-y-N`. Use `flex` with
   * `gap-*`.」`space-y-N` 靠给子元素加 `margin-top`（`:not(:last-child) > *`
   * 选择器）实现间距，与 flex / grid 的 `gap` 是两套机制——混用会让
   * 「改间距」要同时找 `space-y-*` 与 `gap-*` 两种写法，且 `space-y-*` 在
   * 嵌套 flex 容器里会被父级的 `gap` 叠加出非预期间距。
   * 2026-09-24 一次治理把全库 107 处 `space-y-*` 清零，本条从此是硬闸。 */
  P70: {
    label: "视图层用 space-y-* / space-x-*（应使用 flex + gap-*，shadcn styling.md）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      return (t2.match(/space-[xy]-\d/g) ?? []).length;
    },
  },

  /* ── P71「视图层手写 dark:palette 色（应走语义 token）」（硬闸，§4.11.1）───
   * shadcn `styling.md`「No manual `dark:` color overrides. Use semantic
   * tokens」+ 规范 §4.11.1「映射表里的颜色也必须走语义 token」。项目的
   * `--color-success` / `--color-warning` / `--color-destructive` 几类
   * `--color-primary-*` 等 token 内部已含深浅两态，写 `text-amber-700
   * dark:text-amber-400` 这种「字面量 + 手写 dark:」等于把同一件事在明暗
   * 两处各写一遍，改主题跟不动。
   *
   * 锚点：`dark:` 前缀 + Tailwind 调色板色名 + 数字档位（覆盖
   * `dark:text-red-400` 这类红 / `dark:bg-emerald-500/15` 这类绿 /
   * `dark:border-amber-*` 这几条字面量）。`text-ink-*` / `bg-subtle` / `text-muted-foreground` 这类语义类
   * 不含调色板色名 + 数字档，天然不命中。
   *
   * 例外块：`// p71-allow:start <一句话理由>` 与 `// p71-allow:end` 之间的
   * 代码整段不计入 P71。用于 §3.6.1 文档化例外——palette 字面量本身就是
   * 语义（例如 ANSI SGR 终端 8 色，代表 terminal color identity、不是主题
   * 状态色），不能被 token 化；用它比留一堆永久基线债更诚实。理由文本
   * 写短、写具体，别拿它当「随手关掉一条判据」的逃生口。
   *
   * 棘轮（非硬闸）：2026-09-24 全界面扫网实测视图层 230 处存量，本批折叠
   * log-level 色系统后冻结为 215 处起点、只许降。「精确等值」的状态文字
   * （text-amber-700/red-700 配 dark:）已在本批折叠；其余（状态底色
   * bg/border、品牌紫 violet→primary、类型青 cyan）token 值非精确等值、
   * 需逐案视觉核对，按域分片降基线。 */
  P71: {
    label: "视图层手写 dark:palette 色（应走语义 token，shadcn styling.md / §4.11.1）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(stripP71AllowBlocks(t));
      return (
        t2.match(
          /dark:(?:bg|text|border|ring|from|to|shadow|fill|stroke|outline|decoration|accent|caret|divide|placeholder|file|space)-\[?[a-z-]*?(?:emerald|green|rose|red|amber|sky|cyan|violet|blue|purple|fuchsia|indigo|teal|lime|orange|yellow)-[0-9]/g,
        ) ?? []
      ).length;
    },
  },

  /* ── P72「模态无可访问名」（硬闸，shadcn composition.md / WCAG 4.1.2）─────
   * `<DialogContent>` / `<SheetContent>` 打开的模态必须能被读屏器播报"这是
   * 什么面板"。base-ui（Radix 同）在缺少标题时不会自动补 aria-labelledby，
   * 用户进入模态只能听到"对话框"、上下文完全丢失。合规写法二选一：
   *   · 组件树里放 `<DialogTitle>` / `<SheetTitle>`（可以是 sr-only）；
   *   · 在 `<DialogContent>` / `<SheetContent>` 上直接给 `aria-label` 或
   *     `aria-labelledby`。
   * 本仓库形态约定是「自绘 header + 关闭」，多数落点走第二条；两种都放行。
   *
   * 判据按**标签块**扫（`<DialogContent` … `</DialogContent>`、
   * `<SheetContent` … `</SheetContent>`），块内既无对应 Title 组件又无
   * aria-label/labelledby 即计 1。`ui/` 层通过 EXEMPT_DIRS 短路（基元自身
   * 是这些标签的实现处、不该被自己扫到）。 */
  P72: {
    label:
      "视图层 <DialogContent>/<SheetContent> 缺可访问名（应加 <DialogTitle>/<SheetTitle> 或 aria-label/aria-labelledby，shadcn composition.md）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      let n = 0;
      /** @type {[string, string, RegExp][]} */
      const pairs = [
        ["<DialogContent", "</DialogContent>", /<DialogTitle\b/],
        ["<SheetContent", "</SheetContent>", /<SheetTitle\b/],
      ];
      for (const [open, close, nameRe] of pairs) {
        /* `indexOf` 找不到回 `-1`，按游标推进直到找不到匹配。 */
        let cursor = 0;
        let start = t2.indexOf(open, cursor);
        while (start !== -1) {
          const end = t2.indexOf(close, start);
          if (end === -1) {
            cursor = start + open.length;
            start = t2.indexOf(open, cursor);
            continue;
          }
          const block = t2.slice(start, end);
          if (!/aria-label\s*=|aria-labelledby\s*=/.test(block) && !nameRe.test(block)) {
            n++;
          }
          cursor = end + close.length;
          start = t2.indexOf(open, cursor);
        }
      }
      return n;
    },
  },

  /* ── P73「视图层自闭合 <div className="border-t">」（硬闸，shadcn composition.md）──
   * shadcn `composition.md`：`Use Separator instead of <hr> or
   * <div className="border-t">.`
   *
   * 视图里出现「**自闭合** `<div>` + className 含 `border-{t|b|l|r}`」=
   * 用 border 手搓了一条线、该走 `~/components/ui/separator` 的 `<Separator>`。
   * 与含子内容的卡片结构边框（`<div className="border-t ...">文字…</div>`）
   * 区分开——那种是"容器边框的一部分"、不是分隔线、不该被算。锚点**必须
   * 要求自闭合**（`/>` 收尾、无 children）。
   *
   * 本会话内一次治理 4 处清零（SectionHeader / GroupedControls /
   * IoEndpointsSection ×2 · 全是 `flex-1 border-t border-dashed` 类虚线
   * 填充线 · 迁 `<Separator className="... border-dashed bg-transparent
   * h-0/h-px" />` 保留原视觉）· 直接进硬闸。 */
  P73: {
    label:
      '视图层自闭合 <div className="border-{t|b|l|r}">（应使用 ~/components/ui/separator 的 <Separator>，shadcn composition.md）',
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 自闭合 div + className 含 border-{t|b|l|r}。用 `[^>]*?/>` 而非
       * `[^/>]*?/>` 是因为 className 值可能带 `/`（如 `w-1/2`），但 `>`
       * 是硬边界、不能跨。 */
      return (t2.match(/<div\b[^>]*?className="[^"]*\bborder-[tblr]\b[^"]*"[^>]*?\/>/g) ?? [])
        .length;
    },
  },

  /* ── P75「视图层手搓空态卡」（硬闸，shadcn composition.md · Empty 基元）───
   * `pnpm dlx shadcn@latest add empty` 已装 `~/components/ui/empty.tsx`
   * （`<Empty>` + `EmptyHeader/Title/Description/Content/Media` 组合）、
   * 项目自立 `~/components/ui/empty-state.tsx`（`<EmptyState>` · page/error/hint
   * 三档 · 是官方 Empty 的薄封装 · 补 icon 位与最小高度）。视图层里出现
   * 「自闭合之外、className 含 border-dashed + rounded-(xl|2xl|3xl)、含子文本、
   * 无 onClick / cursor-pointer」= 手搓了一张"这里现在是空的"占位卡、该走
   * `<EmptyState>` 或 `<Empty>` 组合。
   *
   * 判据是**三重条件**、少一条都不算：
   *   ① className 里 `border-dashed` + `rounded-(xl|2xl|3xl)` 双有；
   *   ② **非自闭合**（自闭合的是 P73 那条虚线、或 flex-1 装饰填充线）；
   *   ③ className 里**不含** `cursor-pointer`、inner 里**不含** `onClick=`
   *     （排除"点击添加占位卡"这类合法交互 · HomePage 里"新建项目" dashed
   *     按钮就是这种）；
   *   ④ inner trim 后至少 5 字符（排除装饰性空 div）。
   *
   * 走棘轮（非硬闸）：本会话摸底命中 12 处（都是清晰"空态卡"· 见
   * `changelog.d/0-session-final`）· 冻结起点。下一批按域分片把每个
   * `<div>` 迁到 `<EmptyState variant="page" title="…" description="…" />`
   * 或 `<Empty>` 组合 · 清零后独立 PR 升硬闸。
   *
   * P74 编号跳过：`bg-X/N + text-X-strong` 组合锚点在本仓库**命中 0** ·
   * 手搓 callout 里同用两件事的模式稀有 · 判据立起来会变"死判据"（无假阳 ·
   * 也几乎无真命中）· 若将来发现真需要 · 由更精的 AST 扫描器做 · 不塞进
   * 这条正则棘轮。 */
  P75: {
    label:
      '视图层手搓空态卡 `<div className="border-dashed rounded-xl/2xl/3xl">`（应使用 ~/components/ui/empty-state 的 <EmptyState> 或 ~/components/ui/empty 的 <Empty>，shadcn composition.md）',
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      let n = 0;
      /* 扫每个 `<div>` 起始标签 · 三重条件命中才计一次。 */
      const openRe = /<div\b(?<attrs>[^>]*)>/g;
      for (const open of t2.matchAll(openRe)) {
        const attrs = open.groups?.attrs ?? "";
        /* 排除自闭合（`/` 结尾 · 那是 P73 虚线的账）。 */
        if (attrs.trimEnd().endsWith("/")) {
          continue;
        }
        const cm = attrs.match(/className=["'](?<cls>[^"']+)["']/);
        if (!cm) {
          continue;
        }
        const cls = cm.groups?.cls ?? "";
        if (!/\bborder-dashed\b/.test(cls)) {
          continue;
        }
        if (!/\brounded-(?:xl|2xl|3xl)\b/.test(cls)) {
          continue;
        }
        if (/\bcursor-pointer\b/.test(cls)) {
          continue;
        }
        /* 找匹配的 </div> · 简化：从 open.index 起、扫第一个 </div> ·
         * 不递归嵌套（视图里"空态卡"极少嵌套同层 div · 简化足够）。 */
        const after = t2.slice(open.index + open[0].length);
        const close = after.indexOf("</div>");
        if (close === -1) {
          continue;
        }
        const inner = after.slice(0, close);
        if (/\bonClick=/.test(inner)) {
          continue;
        }
        /* 装饰性空 div（padding 或 min-h 撑位）不算。 */
        if (inner.trim().length < 5) {
          continue;
        }
        n++;
      }
      return n;
    },
  },

  /* ── P76「视图层裸写 <select>」（硬闸，规范 §16.2.3 / §12.18）───────────
   * P68 拦住了裸 `<input>` / `<textarea>`、P69 拦住了裸
   * `<input type=checkbox|radio>`；`<select>` 是同一族里的漏项。
   * 项目里已有两个合规出口：
   *   · `~/components/ui/native-select` 的 `<NativeSelect>`（保留原生外观 +
   *     统一样式与 a11y 契约）
   *   · `~/components/ui/select-menu` 的 `<SelectMenu>`（Base UI 派，与
   *     项目里其它富 ReactNode 标签的下拉同一口径）
   * 视图里出现 `<select` = 这个文件在**第三处**手拼同一件事。
   *
   * 判据按形态取（`<select` 标签字面量），只看视图与业务落点：
   * `ui/native-select.tsx` 是这条账要收口的唯一实现、走 EXEMPT_DIRS 天然豁免。
   *
   * 走棘轮（非硬闸）：本批评据上线时视图层实测 13 处存量，冻结起点、
   * 只许降。下一批按域分片把每个 `<select>` 迁到上述两个出口之一，
   * 与 P71 的引入节奏一致（先冻结、后治理）。
   *
   * P72 / P76 编号跳空是**有意**的：P73 / P74 / P75 预留给 Separator /
   * Alert / EmptyState 三条同批的判据、下一批落地；本批只做「模态可访问名
   * （硬闸，）」与「原生 select（棘轮，本条）」两条最独立、迁移路径最
   * 明确的判据。 */
  P76: {
    label:
      "视图层裸写 <select>（应使用 ~/components/ui/native-select 的 NativeSelect 或 ~/components/ui/select-menu 的 SelectMenu）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* 只数 `<select` 标签起始形态（后接空白、`>`、`/` 之外的字符），
       * 不误伤 `selectedValue` / `select-none` 这类同前缀的标识符与类名。 */
      return (t2.match(/<select[\s/>]/g) ?? []).length;
    },
  },

  /* ── P78「视图层裸写 <label>」（硬闸，规范 §16.2.4.26 / §12.18）─────────
   * 与 P23 是同一族账的两层：
   *   · **P23**（硬闸，视图层已清零）数的是「`<label>` + 控件同文件出现」的
   *     **表单行组合形态**——15 处已收口到 `~/components/ui/form-field` 的
   *     `FormField`（内部走 shadcn `ui/field` 的 `FieldLabel`，`htmlFor` 与
   *     `aria-describedby` 由 FormField 派生）。
   *   · **P78**（本条，棘轮）数的是**任何** `<label` 起始标签——包含那些
   *     没配显式控件、只做视觉分组或给 Base UI Checkbox 当点击区的孤立 label。
   *     这类不该套 `FormField`（它是一行表单），但 shadcn `ui/field` 里的
   *     `FieldLabel` 或 Base UI `Checkbox` 的 children 才是合规出口——
   *     裸 `<label>` 缺 `htmlFor` 时点标签不聚焦控件、读屏器把它读成孤立文本。
   *
   * 判据按形态取（`<label[\s/>]`），不误伤 `labelClassName` / `label=` 这类
   * 同前缀属性名（后面接的是标识符字符而不是空白/`>`/`/`）；`ui/` 通过
   * EXEMPT_DIRS 天然豁免（`ui/label.tsx` 与 `ui/field.tsx` 自身要写 `<label>`）。
   *
   * 走棘轮（非硬闸）：本批评据上线时视图层实测 15 处存量，冻结起点、只许降。
   * 下一批按域分片把每个 `<label>` 迁到 `FieldLabel` / `FormField` /
   * Base UI `Checkbox`（children 形式），与 P71/P76 引入节奏一致。
   *
   * P77 号**故意跳过**：P77 预留给 ToggleGroup 判据（`<Button aria-pressed>`
   * 循环），锚点需要「同一 map 里出现 aria-pressed」这种跨行组合、下一条
   * 独立 PR 更稳。 */
};
