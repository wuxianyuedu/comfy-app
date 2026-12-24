#!/usr/bin/env node
/**
 * ui-primitives-rules-p67-p86b.cjs —— P77~P86 分片（从 ui-primitives-rules-p67-p86.cjs 拆出）。
 */
const {
  stripCommentsCached,
  stripP71AllowBlocks,
  readJsxAttrsPastTag,
  countButtonTitle,
  isP81IconName,
} = require("./ui-primitives-engine.cjs");

module.exports = {
  P78: {
    label:
      "视图层裸写 <label>（表单行应走 ~/components/ui/form-field 的 FormField 或 ~/components/ui/field 的 FieldLabel；checkbox/radio 点击区走 ~/components/ui/{checkbox,radio-group} 的 children 语义）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      return (t2.match(/<label[\s/>]/g) ?? []).length;
    },
  },

  /* ── P77「视图层手写 aria-pressed」（硬闸，shadcn forms.md）────────────
   * shadcn `forms.md` 原文：`Option sets (2–7 choices) use ToggleGroup. Don't loop Button with manual active state.`
   *
   * 项目里 `~/components/ui/toggle-group` 装了（shadcn base-nova 版，内部
   * 走 Base UI `ToggleGroup` / `ToggleGroupItem`），但视图层里出现
   * `aria-pressed={cond}` = 这个文件在**手写一份"哪一个是选中"的状态契约**。
   * `aria-pressed` 是 toggle 语义的 ARIA 硬要求，Base UI 的 `ToggleGroupItem`
   * 会自己打这一份、并给键盘 / 读屏器 / `data-state="on|off"` 一致的样式；
   * 手写 `<Button aria-pressed>` 循环少了这一层：读屏器只能听到"按下"但
   * 拿不到组内互斥关系（`role="group"` 与 `aria-labelledby` 都得手写），
   * 视觉的 active 态也得每处 `className={\`${cond ? A : B}\`}` 重抄。
   *
   * 判据按形态取：视图里出现 `aria-pressed\s*=` 字面量 = 该文件手搓了一份
   * toggle 状态。`ui/toggle-group.tsx` 是这条账要收口的唯一实现、`ui/` 走
   * EXEMPT_DIRS 天然豁免；`ui/image-viewer.tsx` 里的两处 `aria-pressed`
   * 是**项目自定义基元**内部的形态（视图模式切换器），也在豁免范围内、
   * 视图层不该学它。
   *
   * 走棘轮（非硬闸）：本批评据上线时视图层实测约 6 处存量（LogFilterBar /
   * FilmStudio ×2 / LlmLocalSection / UsageTestDialog / RgthreeBodies），
   * 冻结起点、只许降。下一批按域分片把每个循环 `<Button aria-pressed>`
   * 迁到 `<ToggleGroup>` + `<ToggleGroupItem>`，与 P71 / P76 / P78 引入
   * 节奏一致（先冻结、后治理）。
   *
   * P77 号回填：**这条**在 P76（原生 `<select>`）与 P78（裸 `<label>`）
   * 之间的跳空位、由这一批填上（P73 / P74 / P75 三条 Separator / Alert /
   * EmptyState 判据的锚点还需打磨、留下批）。 */
  P77: {
    label:
      "视图层手写 aria-pressed（2–7 项的选项组应走 ~/components/ui/toggle-group 的 ToggleGroup + ToggleGroupItem；shadcn forms.md）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      return (t2.match(/aria-pressed\s*=/g) ?? []).length;
    },
  },

  /* ── P79「视图层无 dark: 前缀的浅色原色板」（硬闸，shadcn styling.md）──
   * P71 只管 `dark:` 前缀的调色板（把同一件事在明暗两处各写一遍），P79 补上
   * **无前缀的浅色版原色板** —— shadcn `styling.md` 原则 4 原文：`Use semantic colors. bg-primary, text-muted-foreground — never raw values like bg-blue-500.`
   *
   * 项目的 `--color-primary-strong` / `--color-info` / `--color-success-strong`
   * / `--color-warning-strong` / `--color-destructive` / `--color-subtle`
   * / `--color-border-strong` 等 token 内部已含浅/深两态（`globals.css`），
   * 视图里出现 `bg-violet-500/40` / `text-fuchsia-700` / `border-sky-400`
   * / `ring-emerald-400` / `from-red-*` / `to-amber-*` 这类**具体 palette
   * 色名 + 数字档位**（无论是否带 `dark:` 前缀）就是绕开语义 token、把主题
   * 色硬编码。改主题跟不动、深浅两态一致性靠人肉。
   *
   * 锚点复用 P71 的调色板色名表 + 前缀集，做两点收窄：
   *   · **去掉 `dark:` 前缀强制**（这一条就是数无前缀的浅色版）；
   *   · **再排除掉已经命中 P71 的**（带 `dark:` 的归 P71 管、避免双计）。
   *
   * 例外块复用 P71 的 `p71-allow:start … p71-allow:end` —— 同一族账：
   * palette 字面量本身就是语义（ANSI SGR 8 色 / workshop 域专有装饰色 /
   * 媒体类型色 / 文件夹黄橙 / 品牌渐变端点 …），不能被 token 化，走同一份
   * allow 块；一条 `p71-allow` 覆盖两条判据，比再造一个 `p79-allow` 更省
   * 也更难漏标。
   *
   * 走棘轮（非硬闸）：本批上线时实测视图层约 60 处（`studio/**` 35、
   * `workshop/**` 9、`ui/**` 自研件 12、其它 4），冻结起点、只许降。下一批
   * 按域分片迁语义 token（与 P71 治理同批节奏）。P79 号回填：填 P78 之后
   * 下一个可用号（P73/P74/P75/P76/P77 都已用或留）。 */
  P79: {
    label:
      "视图层无 dark: 前缀的浅色原色板（应走语义 token，shadcn styling.md 原则 4；例外块走 p71-allow 与 P71 共享）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(stripP71AllowBlocks(t));
      /* 与 P71 同款前缀集 + 色名表，但**不带 `dark:` 前缀**。用 `(?!dark:)`
       * 前瞻把带前缀的排掉、避免与 P71 双计。 */
      return (
        t2.match(
          /(?:^|[\s"'`{])(?!dark:)(?:bg|text|border|ring|from|to|shadow|fill|stroke|outline|decoration|accent|caret|divide|placeholder|file)-\[?[a-z-]*?(?:emerald|green|rose|red|amber|sky|cyan|violet|blue|purple|fuchsia|indigo|teal|lime|orange|yellow)-[0-9]/g,
        ) ?? []
      ).length;
    },
  },

  /* ── P80「视图层 w-N 与 h-N 同值应换 size-N」（硬闸，shadcn styling.md）──
   * shadcn `styling.md` 原则：`Use size-* when width and height are equal.
   * size-10 not w-10 h-10.` `size-N` 是 `w-N h-N` 的简写、由 tailwind
   * 内建；同一份 `w-N h-N` 手写会：
   *   · 让「改尺寸」要动两处、且两处不同步就会漂（`w-8 h-9` 是不是有意
   *     的还是漏改？机器看不出来）；
   *   · 与 `rounded-full` / `size-*` 混用时视觉一致性问题（圆点用 size
   *     表达"这是个圆"，用 w/h 表达的是"两个方向独立设"）。
   *
   * JS 正则**支持 backreference**（不像 ripgrep 默认不支持），锚点用两个
   * 方向都数一次、避免顺序漂移：`w-N ... h-N` 与 `h-N ... w-N`。数字
   * 支持小数（`w-1.5 h-1.5` 也是同款形态）。
   *
   * ⚠️ 只管 className 字符串里的**等值** w/h 对；不等值（`w-8 h-9` 之类）
   * 是**有意**的宽×高、不算这条账。也不看 style 属性里的 `width: N; height: N`
   * （那是另一层、动态尺寸常见）。
   *
   * `ui/` 走 EXEMPT_DIRS 天然豁免；`ui/avatar.tsx` 里 size-* 变体表本身就是
   * 这条判据要推荐的写法。视图层实测约 90 处，走棘轮冻结起点。 */
  P80: {
    label:
      "视图层 w-N 与 h-N 同值（应换 size-N，shadcn styling.md「Use size-* when width and height are equal」）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      let n = 0;
      /* 扫每个 `className="…"` / `className='…'` / `className={\`…\`}` 字符串，
       * 收集里面出现的 w-N 与 h-N 的数字集，看交集。同字符串里 w-8 与 h-8
       * 只算一处（`size-8` 是唯一修法）；不同 className 之间相互独立。
       * 夹在中间的其它 utility（`w-8 rounded-lg h-8`）不影响判定，也不
       * 会被数字前后有 `.` `/` 之类的分隔符（如 `w-1.5`）误伤。 */
      const clsRe =
        /className\s*=\s*(?:"(?<doubleQuoted>[^"]*)"|'(?<singleQuoted>[^']*)'|`\([^`]*`\s*)/g;
      for (const m of t2.matchAll(clsRe)) {
        const cls = m.groups?.doubleQuoted ?? m.groups?.singleQuoted ?? "";
        if (!cls) {
          continue;
        }
        const ws = new Set();
        const hs = new Set();
        /* 前面必须是**行首 / 空白 / 引号**（`(^|[^-\w])` + 捕获后续），
         * 否则会把 `min-h-0` / `max-w-md` 这类带前缀的容器写法误当
         * 成 `h-0` / `w-md`（JS 正则 `\b` 在 `-h-` 处也算边界）。 */
        for (const x of cls.matchAll(/(?:^|[^-\w])w-(?<width>\d+(?:\.\d+)?)(?=\s|$)/g)) {
          ws.add(x.groups?.width ?? "");
        }
        for (const x of cls.matchAll(/(?:^|[^-\w])h-(?<height>\d+(?:\.\d+)?)(?=\s|$)/g)) {
          hs.add(x.groups?.height ?? "");
        }
        for (const w of ws) {
          if (hs.has(w)) {
            n++;
          }
        }
      }
      return n;
    },
  },

  /* ── P81「视图层 `<Button>` 内 icon 缺 `data-icon=`」（硬闸，shadcn composition.md）──
   * shadcn `composition.md`：`Icons in buttons need data-icon="inline-start"
   * or "inline-end" (Base UI + Tailwind v4 has-* selector).` 项目 `ui/button.tsx`
   * 的 `buttonVariants` size 变体（default / xs / sm / lg）里显式依赖这个 hook：
   *   `has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2`
   * —— **有 `data-icon` 才切内边距**。视图里 `<Button>` 直接放 icon 但忘了标
   * `data-icon=` 的表现：按钮左右内边距停在 `px-2.5`（无 icon 档），文字
   * 与 icon 挤在一起、或纯 icon 按钮宽度不对；改主题或换尺寸档时得逐处补。
   *
   * 判据按形态取：视图层 `<Button>...</Button>` 块内、**深度 1**（Button 的
   * 直接子节点）处出现 icon-like 起始标签、且该标签开括号里不含 `data-icon=`
   * 即计一处。icon-like 判据（`isP81IconName`）：
   *   · 项目自研 `<Icon name="…">`、原生 `<svg>`；
   *   · 后缀是 `Icon` 的 PascalCase（`ChevronLeftIcon` 等 lucide 别名约定）；
   *   · 已知 lucide 组件名集合（视图里目前用到的 25 项，够覆盖 111 处
   *     实测存量、避免全量 lucide 名单在扫描里做前缀匹配的假阳）。
   *
   * 深度 1 之外不算：`<Button><span><Plus/></span>Label</Button>` 里 Plus
   * 被 span 包着、shadcn 的 `has-data-*` 选择器只吃**直接子级**、那种写法
   * 就算加了 `data-icon` 也不生效，不属这条账。
   *
   * 走棘轮（非硬闸）：本批上线时视图层实测 111 处（跨 52 文件 · 见
   * `changelog.d/0-p81-gate.md`），冻结起点、只许降。下一批按域分片
   * （studio / workshop / message-center / ui 内部）把每个 icon 补上
   * `data-icon="inline-start" | "inline-end"`（前者是「icon 在文字前」、
   * 后者是「icon 在文字后」），再走一次清零 → 升硬闸。 */
  P81: {
    label:
      '视图层 <Button> 直接子 icon 缺 data-icon="inline-start|end"（shadcn composition.md；buttonVariants 的 has-data-[icon=*] 选择器只吃直接子级）',
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      let n = 0;
      for (const m of t2.matchAll(/<Button\b[^>]*>(?<inner>[\s\S]*?)<\/Button>/g)) {
        const inner = m.groups?.inner ?? "";
        let depth = 0;
        /* tag 匹配：`<` 后紧跟 `[A-Za-z]` 起始的名字、属性段允许引号字面量
         * 与 `{…}` 表达式（不递归平衡、够用即可）、以 `>` 或 `/>` 收尾。
         * 未闭合的 `<` 在 TSX 泛型里存在（`<T,>` 带尾逗号）—— 那条不像
         * JSX 标签、这里靠 `[^>]*` 会吞到下一行；作为棘轮判据、少计一次
         * 不影响清零节奏。 */
        for (const tg of inner.matchAll(
          /* 属性段按「首字符互斥」拆成四支：引号串 / 单引号串 / 花括号表达式 /
           * 其余单字符。四支的首字符集合两两不交（`"` `'` `{` 已从末支排除），
           * 引擎在每个位置只有一条路可走 —— 这就是 #17（`js/redos`）要求的
           * 「不许指数回溯」：旧写法末支 `[^>]` 与引号串都能吃 `"`，`""` 连排
           * （`<A """"…`）时两种切法相乘。花括号支支持两层嵌套（`{…{…}…}`），
           * 覆盖 `style={{ … }}` 这类常见属性；更深的嵌套不是本棘轮的面。
           * 语言等价性：在合法 TSX 属性里与旧式逐字符等价（差分实测见 PR）。 */
          /<(?<closingSlash>\/?)(?<tagName>[A-Za-z][A-Za-z0-9]*)(?<attrs>(?:"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\}|[^>"'{])*?)(?<selfClosingSlash>\/?)>/g,
        )) {
          const closing = tg.groups?.closingSlash === "/";
          const name = tg.groups?.tagName ?? "";
          const attrs = tg.groups?.attrs ?? "";
          const selfClose = tg.groups?.selfClosingSlash === "/";
          if (closing) {
            if (depth > 0) {
              depth--;
            }
            continue;
          }
          if (depth === 0 && isP81IconName(name) && !/\bdata-icon\s*=/.test(attrs)) {
            n++;
          }
          if (!selfClose) {
            depth++;
          }
        }
      }
      return n;
    },
  },

  /* ── P82「视图层 `<Button>` 原生 `title=`（应走 `<Tooltip>`）」（硬闸）────
   * shadcn `composition.md`：`For icon-only or hover-help affordances use
   * Tooltip, not native title.` 原生 `title=` 的三个短板：
   *   · 屏幕阅读器多数浏览器只读一次、且不参与 aria 关系（读屏器对 `title`
   *     的支持在 Chrome / Firefox 长期不一致，Safari 上 VoiceOver 直接忽略）；
   *   · 显示延迟不可控、移动端不显示；
   *   · 样式不能主题化（浏览器原生 tooltip 灰底、脱离设计 token 系统）。
   * 合规出口是 `~/components/ui/hint` 的 `<Hint label=…>`（`Tooltip` +
   * `<TooltipTrigger render={…} />` 的薄封装 · Base UI render prop · 不用
   * asChild）；三个 prop 分别挡「条件态提示不出」「图标按钮丢可访问名」
   * 「禁用按钮弹不出原因」三类场景。
   *
   * 判据按形态取：视图层 `<Button` 后紧跟空白 / `>` / `/`（不误伤
   * `<ButtonLink>`）时，**平衡扫描**它的整个开标签、解析出属性、再判
   * `title=` 的取值档位（见 `countButtonTitle`）：
   *   · 属性段边界交给扫描器（`scanJsxAttrs`），不用 `[^>]*` 那种粗锚 ——
   *     箭头函数 `onClick={() => …}` 里的 `>` 会让粗锚早停、把后面带 `title=`
   *     的 Button 漏掉（引入时粗锚实测 78 处、AST 复扫 157 处）；
   *   · 属性名**整名匹配**（`parseJsxProps` 里 `-` `.` `$` `:` 都算名字字符）——
   *     旧的 `\btitle\s*=` 会把 `data-title=` / `aria-label="title=x"` 误报；
   *   · 取值分五档，只有 static（`title="文字"`）与 dynamic（`title={expr}`）
   *     计违规；empty（`title=""` / `{undefined}` / `{null}`）等同没写、不计；
   *     `{...props}` 展开的 unknown 单列人工抽查（静态判不了，见 `--report`
   *     的 `P82-unknown` 通道）。
   *   ⚠️ 已知边界：**字符串 / 模板字面量里**字面出现的 `<Button title=…>`
   *   （如测试夹具的字符串）仍会被命中 —— 这一档只有 AST（`@babel/parser`
   *   开 jsx 插件或 ts-morph 遍历 `JsxOpeningElement`）能根治；本仓库实测
   *   该形态真实出现 0 处（落在注释里的已被 `stripComments` 剥掉），故不在
   *   正则/扫描器上继续打补丁（§12.18）。 */
  P82: {
    label:
      "视图层 <Button> 用原生 title=（应走 ~/components/ui/hint 的 <Hint label=…>；shadcn composition.md）",
    /* 五档判定（见 countButtonTitle）：只有 static / dynamic 计入违规；
     * empty（空值等同没写）与 unknown（{...props} 展开、静态判不了）不进
     * 这条硬闸，后者单列人工抽查。 */
    count: (/** @type {string} */ t) => countButtonTitle(t).violations,
  },

  /* ── P83「屏级标题不走字阶档 / 在 h1 上硬写字号」（硬闸）─────────────────
   * `globals.css` 里 `.u-title-page` 注明就是「页面级标题（h1）统一规范」，可它
   * 引入至今只有 1 处消费者；屏级标题实际写在 11 个 h1 上，尺寸有 18 / 20 / 24 /
   * 34px 四五种 —— 同一个角色在不同屏大小不一，而 `.u-title` / `.u-title-page`
   * 的数值本身也是工具类里的硬编码字面量（规范 03 §3.2 反对的那一类）。
   *
   * 判据只管 **h1（屏级）**：属性段里必须出现屏级档 `.u-title-page`，且不得再叠硬写字号
   * （`text-lg`、`text-[34px]` 这类）。
   *
   * 从前这里还认第二个出口 `text-page`。**已经收掉了**：那颗 token 乘 `--font-scale`、
   * 只该经 `.u-title-page` 使用，而它当时住在 `@theme` 里 ⇒ Tailwind 顺带生成了
   * `.text-page` 这个 JSX 可用的类（实测产物里有，零消费者）。留着它同时踩两个坑 ——
   * `cn()` 把不认识的 `text-<名字>` 归进**颜色**组、吃掉同行状态色；而调用点写下的
   * 是「一个会随设置页变的字号」。token 移到 `:root` 之后那个 utility 根本不再存在，
   * 这条出口也就没有东西可认了（同上面 `u-title-hero` 那条的口径：**档退役之后判据
   * 不许还把它当合规出口**）。
   *
   * 曾经还放行一档 `u-title-hero`（首页欢迎区那块大标题）。该次现场 把首页
   * 那块欢迎区整个删了（标题是句口号、副标题把四张入口卡的说明重说一遍，两者占掉
   * 首屏上沿约 150px），`--text-hero` 与 `.u-title-hero` 随之成为零消费者 —— 于是
   * 这里只剩下唯一那一档。**别把这一档当「以后可能用得上」留着**：留着的代价是
   * 「唯一档」这句话在后一个想写 `text-[34px]` 的人面前就不成立了。
   *
   * 区块级标题（h2 / h3）**不入本条**：那里刻意保留 11–14px 的多档微排版，
   * 并成一档会压平信息层次，那是另一件事，不该由这条判据顺手管。
   * （从前写的是「10.5–14px」—— 那是把 52 处元信息行的落点登记成了标题例外，
   * 实测只有 1 处落在 `h3` 上；10.5px 已整批并入 `text-2xs`，见契约 §Shapes ⑥。）
   *
   * `sr-only` 的 h1 **也不入本条**：它不占视觉空间、不冒充可见
   * 标题，只是留给读屏的跳转锚点（`h1` 是屏幕之间导航的主要锚点，见规范 16
   * §16.2.4.73.1 第 1 条）。屏名已由常驻页签 / 顶栏给出时，视图里的 `h1` 退到
   * `sr-only`（`ui/page-header` 的 `srTitle` 就是这一形态，此前只靠 `ui/`
   * 的 `EXEMPT_DIRS` 天然豁免才没被计数）—— 那时字阶档根本不该挂（挂了也不生效，
   * 还会让「屏级标题一定有字阶档」这句话变假）。判据认 `sr-only` 这个**形态**，
   * 不是给某个文件开白名单。
   *
   * 属性段用 `readJsxAttrsPastTag` 平衡扫描（同 P82 的教训）：`className={cn(...)}`
   * 里的 `>` 不提前收尾、`className={[..].join("")}` 的数组形态也能读全 ——
   * 粗锚 `[^>]*` 会在这两种写法上漏计。 */
  P83: {
    label:
      "屏级标题 <h1> 未走字阶档 u-title-page，或在 h1 上硬写字号（字号由档位给，不在调用点写）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      let n = 0;
      const re = /<h1(?=[\s/>])/g;
      while (re.exec(t2) !== null) {
        const attrs = readJsxAttrsPastTag(t2, re.lastIndex);
        if (attrs === null) {
          continue;
        }
        /* `sr-only` = 只给读屏的跳转锚点，不占视觉空间、不冒充可见标题 ——
         * 不是「屏级标题不走档」，而是根本不该有档。 */
        if (/\bsr-only\b/.test(attrs)) {
          continue;
        }
        const hasTier = /\bu-title-page\b/.test(attrs);
        const hardSize = /\btext-(?:xs|sm|base|md|lg|xl|2xl|3xl|4xl|5xl)\b|\btext-\[/.test(attrs);
        if (!hasTier || hardSize) {
          n++;
        }
      }
      return n;
    },
  },

  /* ── P84「视图层手搓面包屑」（硬闸，规范 §16.2.4.72）───────────────────
   * 锚**形态**（「谁在砌一段 `A / B / 当前 C` 的行」），不按名字找
   * （§16.2.4.6 的教训：按目录名扫会得出「没场景」的误判）。
   *
   * 形态是两件同时出现，缺一不算：
   *   ① 一个**分隔符 span**：JSX 里一段**文本只有 `/`** 的元素
   *      （`<span …>/</span>`，可带 class / 转义）；
   *   ② 一个**段数组的 map**：回调里出现末尾判定（`isLast` / 下标与长度比较
   *      那一族）—— 这只是把「路径段」与任何别的 `.map` 区分开。
   *
   * 出口是 `~/components/ui/breadcrumb-path` 的 `<BreadcrumbPath>`
   * （它自己建在 `ui/breadcrumb` 的整套 slot 上）—— 把 `ol` / `li` 的层级
   * 与 `aria-current="page"` 一并给到，而手搓的 `span` + `/` 里这两样都没有。
   */
  P84: {
    label:
      "视图层手搓面包屑（`/` 分隔 span + 段数组 map；应使用 ~/components/ui/breadcrumb-path 的 BreadcrumbPath）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      /* ① 分隔符 span：`<span …>` 的内容只有 `/`（允许前后空白）。
       *    属性段放开到 `[^>]*`，但**要求不以 `/` 结尾**（避开自闭合
       *    `<span … />` 这种不承载文本的形态）。 */
      const sepRe = /<span\b[^>]*>\s*\/\s*<\/span>/g;
      if (!sepRe.test(t2)) {
        return 0;
      }
      /* ② 段数组的 map：回调里有末尾判定。三种常见写法都算。 */
      const tailRe =
        /\bisLast\b|\bi\s*===\s*[^\n]*\.length\s*-\s*1\b|\bindex\s*===\s*[^\n]*\.length\s*-\s*1\b/;
      const mapRe = /\.map\s*\(/g;
      let m;
      while ((m = mapRe.exec(t2)) !== null) {
        /* 看 map 回调这一小段（到下一个 `)` 或 200 字符，够判末尾判定了）。 */
        const window = t2.slice(m.index, m.index + 400);
        if (tailRe.test(window)) {
          return 1;
        }
      }
      return 0;
    },
  },

  /* ── P85「视图层手写 `<table>`」（硬闸，规范 §16.2.4.72）───────────────
   * 锚 `<table` 标签起始形态（同 P76 对 `<select` 的口径，不误伤
   * `tableData` / `Table` 组件名 —— 后面必须接空白 / `>` / `/`）。
   *
   * 出口是 `~/components/ui/table`：它此前**全库零引用**（`ui/` 里躺着
   * 一整套 `Table` / `TableHeader` / `TableRow` / `TableCell` / `TableHead`，
   * 而视图里手写裸 `<table>` + `<thead>` / `<tr>` / `<td>`）。直接写裸标签
   * 会丢掉基元给的 `data-slot` 与统一排版（边框 / 悬停 / 末行去边框）。
   */
  P85: {
    label:
      "视图层手写 <table>（应使用 ~/components/ui/table 的 Table / TableHeader / TableRow / TableCell / TableHead）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      return (t2.match(/<table[\s/>]/g) ?? []).length;
    },
  },

  /* ── P86「视图层手搓屏级页头」（硬闸，规范 §16.2.4.73）───────────────────
   * 规范 16 的判据表里这一行早就占了编号，而脚本里没有对应实现 ——
   * 表里紧挨着的一句是「84 条全部是硬闸」，读表的人会得出「P86 是条已存在、
   * 只是走棘轮的判据」。它既不在硬闸也不在棘轮，是**占了编号的未实现**
   * 。
   *
   * 出口是 `~/components/ui/page-header` 的 `<PageHeader>`：它一处管三件事
   * ——屏级 `h1` 走 `.u-title-page` 字阶档、一行副说明走已定档的
   * `.text-sm` + 语义色、右侧动作组 `shrink-0` 不被压扁。
   *
   * ## 判据锚的是形态，不是名字
   *
   * 收口当时真正在守的是 `tests/page-name-single-source.test.ts`，但它的
   * `PAGE_HEADER_CONSUMERS` 是一份**具名文件清单**（7 屏）—— 拦得住
   * 「这 7 屏退回手抄」，拦不住第 8 个新屏自己拼页头。而 P83 只判「屏级标题
   * 是不是 `.u-title-page`」，**看不见形状**：手抄照样过 P83。
   *
   * 形态是**两件在同一次页头块内同现**，缺一不算：
   *   ① `.u-title-page` 的屏级标题（P83 已要求的那一档）；
   *   ② 紧接着一行**副说明**：`.mt-1.text-sm` —— 规范 03 §3.10 末尾给
   *      「新增一个屏时」写死的那两个类（色类两种写法都算，见下）。
   *
   * ## 为什么第二锚敢收得这么窄（实测过的）
   *
   * 三处**刻意不迁**的落点（工具条形态页头 / 工作区型屏 / 页头即数据）
   * 都只有 ①、没有 ② —— 实测 `FilmStudioTopBar` / `WorkflowLibraryHeader` /
   * `WorkshopHeader` / `ProjectHomePage` / `SettingsShell` 的 `mt-1 text-sm`
   * 命中数**全是 0**，所以「①+②同现」这一锚恰好只挑出手抄页头、一处不误抓。
   *
   * ⚠️ 色类**不写进锚**：手抄样本 `src/app/(main)/models/page.tsx` 用的副说明
   * 色类是 `text-muted-foreground`，而基元里是 `text-ink-muted` —— 若把
   * `text-ink-muted` 也写成判据的一部分，这条判据会**恰好漏掉唯一的现成手抄
   * 样本**、落在 0 上永远绿（正是本仓反复踩的那条：等式为 0 的判据若正则写漂
   * 会永远绿）。色类归 §3.6.2 的语义 token 口径管，不归这里。
   *
   * ## 窗口为什么是「按行邻域」而不是整文件
   *
   * 整文件口径下，只要一个文件里**任何地方**有 `mt-1 text-sm`，它里面所有
   * `.u-title-page` 都会被算上 —— 一个屏里同时有页头与别的说明行时会误抓。
   * 收成「`.u-title-page` 那一行起、往后 8 行内」后严格同形，反向样本三条
   * 同批在册（见 tests/check-ui-primitives.test.ts 的 P86 组）。
   */
  P86: {
    label:
      "视图层手搓屏级页头（`.u-title-page` 标题 + `mt-1 text-sm` 副说明同现；应使用 ~/components/ui/page-header 的 PageHeader）",
    count: (/** @type {string} */ t) => {
      const t2 = stripCommentsCached(t);
      const lines = t2.split("\n");
      let n = 0;
      for (let i = 0; i < lines.length; i++) {
        if (!/\bu-title-page\b/.test(lines[i])) {
          continue;
        }
        /* 那枚标题行起、往后 8 行内（含自身）出现副说明档即算 ——
         * `mt-1` 与 `text-sm` 同处一枚 class 串，但两枚 token 的先后
         * 不固定（`mt-1 text-sm` / `text-sm mt-1` 都见过），所以分开判。 */
        const window = lines.slice(i, i + 9).join("\n");
        if (/\bmt-1\b/.test(window) && /\btext-sm\b/.test(window)) {
          n++;
        }
      }
      return n;
    },
  },
};
