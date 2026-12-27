const fs = require("node:fs");
const path = require("node:path");

const isTestFile = (/** @type {string} */ rel) =>
  /\.test\.[cm]?[jt]sx?$/.test(rel) || rel.endsWith(".snap") || rel.includes("/__tests__/");

/* ── 写死色值的识别 ──────────────────────────────────────── */

/** `#rrggbb` / `#rgb` / `#rrggbbaa`（8 位），以及 `rgba(...)` / `rgb(...)`。 */
const HEX_RE = /#[0-9a-fA-F]{3,8}\b/g;

/** 函数色**不加 `\b`**：候选名用 `_` 代替空格，`_rgba(` 前是单词字符会整条漏扫（口径见 03 §3.6.2）。 */
const FUNC_COLOR_RE = /rgba?\s*\(/g;

/**
 * 3~4 位短色值（`#f00` / `#abc4`）的**颜色语境**判据：`#` 前面这一段要出现过
 * 「这是个颜色的属性名」的字样（`color` / `fill` / `stroke` / `bg-` / …）。
 *
 * **为什么必须有这么一条**：`相关记录` 这类 **ISSUE 引用**在字符集上与 3 位 hex
 * 完全同形（`346` 全是 hex 字符，长度也对），而 `HEX_RE` 的 `{3,8}` 是贪婪的
 * —— 无差别收就会把每一处 `ISSUE #NNN` 与 `相关记录` 报成漏改。收窄只能靠语境：
 * 短写法带颜色属性名时才算色值（`bg-[#f00]`、`fill="#abc"`），否则跳过。
 *
 * **只对短写法生效**：5 位以上（`相关记录` 这类）本身就不可能是行号形态，
 * 因此仍是一律收 —— 长写法不需要也不该带语境要求。
 *
 * ⚠️ 这条判据的**失效形态与同类门禁不同**，所以它值一段注释：把收窄删掉时
 * 判据不会红 —— `HEX_RE` 的 `{3,8}` 是贪婪的，短色值**照样会被它收到**，
 * 「删掉收窄」在「短色值是否被拦」这条断言上照绿。真正会红的只有
 * `ISSUE #NNN` 变成假红这一面。同一个形状当年还留下一枚只声明不引用的
 * `SHORT_HEX_RE`：死的那半谁都不报，活的那半「看起来还在工作」。
 * 两侧因此都在 `tests/check-theme-colors.test.ts` 钉住（短色值必须红、
 * ISSUE 号必须绿），口径见规范 03 §3.6.2 末段。
 */
const COLOR_CONTEXT_RE = /(?:bg|text|border|fill|stroke|color|background|COLOR)[^#]*$/i;

/**
 * 去掉 `//` 行注释与 `/* … *\/` 块注释（保留行数，便于报行号）。
 *
 * 注释里写色值（如「Card #16161C / border #26262E」的设计稿说明）**不是代码**，
 * 计入扫描只会产生噪声；且注释里的 `相关记录` 是 ISSUE 号，误报概率最高。
 */
function stripComments(/** @type {string} */ text) {
  let out = "";
  let i = 0;
  const n = text.length;
  let inBlock = false;
  let inLine = false;
  let inStr = null;
  while (i < n) {
    const ch = text[i];
    const nx = text[i + 1];
    if (inLine) {
      if (ch === "\n") {
        inLine = false;
        out += ch;
      } else {
        out += " ";
      }
      i++;
      continue;
    }
    if (inBlock) {
      if (ch === "*" && nx === "/") {
        inBlock = false;
        out += "  ";
        i += 2;
        continue;
      }
      out += ch === "\n" ? "\n" : " ";
      i++;
      continue;
    }
    if (inStr) {
      if (ch === "\\") {
        out += ch + (nx ?? "");
        i += 2;
        continue;
      }
      if (ch === inStr) {
        inStr = null;
      }
      out += ch;
      i++;
      continue;
    }
    if (ch === "/" && nx === "/") {
      inLine = true;
      out += "  ";
      i += 2;
      continue;
    }
    if (ch === "/" && nx === "*") {
      inBlock = true;
      out += "  ";
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * 该行是否「像」一个颜色字面量行（**先去过注释**）。
 *
 * 判据是**值本身**，不是所在目录 —— 与规范 §3.6.1 的边界一致：
 * 「这行色值是『内容自己的颜色』还是『某个表面的颜色』？」
 * 这一层只负责「这行有没有写死色值」，分堆交给 `EXEMPT_*` 清单。
 */
function colorHitsInLine(/** @type {string} */ line) {
  const hits = [];
  for (const m of line.matchAll(HEX_RE)) {
    const v = m[0];
    // 3~4 位短写法（`#f00`）只在「有颜色语境」时才收：`相关记录` 这类 ISSUE 引用
    // 恰好也是 3 位合法 hex 字符，无差别收会把每一处 `ISSUE #NNN` 报成漏改。
    if (v.length <= 5 && !COLOR_CONTEXT_RE.test(line.slice(0, m.index))) {
      continue;
    }
    hits.push(v);
  }
  for (const m of line.matchAll(FUNC_COLOR_RE)) {
    hits.push(m[0].replace(/\s*\($/, "("));
  }
  return hits;
}

/* ── 豁免判定 ────────────────────────────────────────────── */

/**
 * 计算「每行身处哪个顶层声明」：从文件头往下扫，记录当前最近的顶层声明名。
 *
 * 顶层声明有四种豁免粒度（见 `EXEMPT_TABLES` 条目的字段）：
 *   · `exports: ["X"]`  只豁免声明 `X` 的作用域；
 *   · `exports: []`     整文件豁免（仅限「整个文件就是一张类型色常量表」）；
 *   · `lines: [164]`    只豁免指定行（表外内联、比整函数豁免更精确）；
 *   · 都不给 = 整文件豁免（同 `exports: []`）。
 */
function scopeResolver(/** @type {string} */ text) {
  const lines = text.split("\n");
  /** @type {(string | null)[]} */
  const scopeAtLine = Array.from({ length: lines.length }, () => null);
  /** @type {string | null} */
  let current = null;
  let depth = 0;
  /* 顶层声明名：`export const NODE_META: Record<` 这类**跨行声明**必须能认出来 ——
   * 名字后面紧跟 `:` / `=` / `(` / `{` 即视为声明开始，随后逐行按括号配对跟踪，
   * 直到配平（回到 depth 0）才关闭作用域。若在 depth 0 时又遇到新声明，直接切换。 */
  const DECL_RE =
    /^\s*(?:export\s+)?(?:const|let|var|function|class)\s+(?<name>[A-Za-z_$][\w$]*)\s*[:=({<]/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const decl = line.match(DECL_RE);
    if (depth === 0 && decl) {
      current = decl.groups?.["name"] ?? null;
    }
    scopeAtLine[i] = current;
    let opened = false;
    for (const ch of line) {
      if (ch === "{" || ch === "(" || ch === "[") {
        depth++;
        opened = true;
      } else if (ch === "}" || ch === ")" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
    }
    /* 只有「开过括号并配平」才算这次声明结束；`export const X = 1;` 这种
     * 单行声明由下一个声明的出现自然切换，不必在这里清空。 */
    if (depth === 0 && opened) {
      current = null;
    }
  }
  return scopeAtLine;
}

/* ── 幽灵 token：引用了从未定义的 --color-* ─────────────────── */

/**
 * 字面写 `var(--color-x)`，而 `--color-x` 全仓没人定义时**什么错都不报**：
 * 属性退成初值 —— SVG 的 `fill` 变黑、`stroke` 变 `none`，图标变黑块、描边类图形
 * 整条消失。这比留一处写死色值更糟：写死至少还是设计稿里那个颜色。
 *
 * 实测来历：`ui/seed-mode-button.tsx` 的 5 颗 `--color-seed-*` 是在一次目录归并
 * 里从写死色值改成 `var()` 引用的，`globals.css` 却没补上定义，四个 seed 图标
 * 从此静默失效。同一件事的另一面是「该文件的主题色豁免不再命中任何东西」——
 * 死豁免把它暴露了出来，所以两条判据同批补。
 *
 * **为什么判据从「属性形态」泛化成「任何字面引用」**：第一版只认 `fill=` / `stroke=`
 * 这类属性，于是 `--color-canvas-grid-line`（从未定义，靠 `<Background color=…>` 的
 * 兜底值活着）本来就抓不到；更讽刺的是，把三处网格线收进一个出口函数之后，引用变成
 * 了出口里的模板串（`color-mix(… var(--color-canvas-grid-line) X% …)`），**连属性形态
 * 都不是了** —— 集中化这个动作本身会把引用搬出判据的视野。所以判据只认两个条件：
 * **字面量**、**带 `--color-` 前缀**，不再关心它挂在哪个语法位置上。
 *
 * **判据边界**（说清不覆盖什么，别以为这条能抓所有未定义变量）：
 *   · 覆盖**任何字面量** `var(--color-…)` 引用 —— 不限于呈现属性：SVG 的
 *     `fill=` / `stroke=` / `stopColor=`、React Flow `<Background color= bgColor=>`、
 *     `style={{}}`、Tailwind 的 `[var(--color-x)]`，以及**收在出口函数里的模板串**
 *     （`gridLineColor()` 就是这种 —— 只按属性形态判的话，集中化本身就会把引用
 *     搬出判据视野，这个洞是本次改动实测踩出来的）；
 *   · **带不带兜底都判**（④）：`var(--color-x, #fff)` 里 x 从未声明时渲染结果确实
 *     确定（永远走兜底），所以它不是「看不见」那类失效，而是**装饰性 indirection** ——
 *     读代码的人以为这行随主题，实际是一个硬编码值冒充 token，把 §3.6.1 的
 *     「单一事实来源」悄悄换成局部常量。上一版把带兜底列为「明确不覆盖」，
 *     而 `--color-canvas-grid-line` 正是靠那条豁免活了好几轮，故本次收回该豁免；
 *   · **运行期注入的变量不判**：`--transform-origin` / `--available-height` /
 *     `--sidebar-width` 这些由 base-ui 与宿主代码写入的名字不带 `--color-` 前缀，
 *     天然落在本判据之外；实测 Tailwind 裸变量写法 310 处里 43 处「CSS 查无此名」
 *     全是这一类 —— 静态硬判会误报一片，那部分交给 review。
 *     （`--color-*` 命名空间内**没有**运行期注入的正当用法：实测全仓 `setProperty`
 *     与 style 对象键里都不出现 `--color-` 名字，所以带前缀就足以排除噪声。）
 *   · **拼接出来的名字判不到**，交给下面「拼接 token 名」那条。
 *
 * 实测口径：非测试代码里字面 `var(--color-…)` **175 处，查无定义 0 处**；
 * 带兜底的 **0 处**（唯一那处就是刚被收掉的网格线）。早先只认属性形态时是 28 处 ——
 * 泛化把覆盖率放大到 6 倍而不引入任何误报。
 */
const COLOR_VAR_REF_RE = /var\(\s*(?<token>--color-[\w-]+)\s*(?<close>[),])/g;

const CSS_VAR_DECL_RE = /^\s*(?<token>--color-[\w-]+)\s*:/gm;

/**
 * ③ **拼接出来的 token 名** —— 上面那条幽灵判据唯一看不见的引用形态。
 *
 * `var(--color-node-${kind})` / `"--color-" + name` 这类名字不是字面量，
 * 「引用了但没定义」根本无从比对；更糟的是 Tailwind v4 会 **tree-shake 未被引用的
 * `@theme` 变量**，而它判断「有没有被引用」靠的是**源码里出现过这个字面名** ——
 * 拼出来的名字它同样看不见，于是那颗 token 连产物都进不去（实测：往 `@theme` 塞一颗
 * 谁都不引用的 `--color-zprobe-unused`，编译产物里出现 **0 次**；而 globals.css 声明的
 * 111 颗里有 24 颗被 shake 掉，这 24 颗在 `src/**` 里连名字都没出现过）。
 *
 * 所以规定的写法是**整名写全**：JS 里要按当前主题取色就走
 * `useCssColorToken("--color-node-mix-base", "#ffffff")` —— 该地基出口内部
 * `getPropertyValue(name)` 是本仓库唯一合法的间接层（它是出口，不是绕开），
 * 两个调用点传的都是完整字面名，因此 token 名在源码里可见、既过幽灵判据也不被 shake。
 *
 * **只判两种形态**：模板插值出现在 token 名里、或字符串相加拼 token 名。
 * 实测存量 **0**。刻意**不判**「反引号里出现 `--color-` 前缀」这类宽形态 ——
 * 那种正则会在 `globals.css` 的说明注释里命中 103 处散文引用，
 * 全是「这个名字被 shake 是因为没人用」的正确形态（同 §12.18 别造误报机）。
 */
const COMPOSED_NAME_RES = [/--color-[a-z0-9-]*\$\{/, /["'`]--color-[a-z0-9-]*["'`]\s*\+/];

/**
 * ⑤ **跨面相等主张** —— 用「与 `--color-primary` / `--color-accent` 同值」这类句子
 * 去正当化一颗裸色值（写在注释里，或写在**本脚本自己的豁免理由**里）。
 *
 * 为什么这条必须存在：token 改了，句子不会跟着红。实测事故 —— 品牌紫深化把
 * `--color-primary` 从 `#7C5CFC` 改成 `#8557de`，而四处「与品牌 token 同值 / 1:1」
 * 的说法（三条豁免登记理由 + 一处代码注释）**当场变成假话**，`pnpm theme:check` 那一路
 * 全绿：它只数「有没有未登记的品牌裸值」，**不读理由里的主张**。
 *
 * 口径是**禁止这种写法**，不是「校验主张是否成立」：后者要在每次改 token 后重算一次，
 * 长出来就是 §12.18 明写不要的那种「扫豁免理由的启发式」。正确的写法只有两条 ——
 * 要么直接取 `var(--color-primary)`（那就不需要主张，跟着走是机制），
 * 要么写明它是**独立的内容色**（类型色表、装饰表），那就不必再跟品牌比大小。
 *
 * 判据形状（收窄到品牌家族的名字，别当宽形态用）：
 *   · 只认「与/跟 + `--color-primary*` / `--color-accent*` + 同值|相等|1:1|同一个值|逐字节同」；
 *   · 只认 `与 globals.css token 1:1` 这一条真实发生过的变体；
 *   · **不判**泛指 token 的散文（`与 --color-subtle 在浅色主题下是同一个值`、
 *     `--color-muted … 与 --color-ink-muted 逐字节同值`）—— 那些是 token 之间的关系说明，
 *     不承载「这行裸值归品牌管」的错误预期；宽形态实测会在 globals.css 的注释里命中一片，
 *     与上面第 ③ 条留下的教训同形（别造误报机）。
 */
const EQUALITY_CLAIM_RES = [
  /(?:与|跟)\s*[`'"]?--color-(?:primary|accent)[\w-]*[`'"]?[^。\n）)]{0,16}(?:同值|相等|1:1|同一个值|逐字节同)/,
  /(?:与|跟)\s+globals\.css\s+token[^。\n）)]{0,12}(?:同值|相等|1:1)/,
];

/**
 * 「属性前缀 + 裸 CSS 变量」 —— `bg-(--color-node-accent)`、`text-(--color-ink)/35`
 * 这一族 Tailwind v4 的裸变量写法（规范 §3.1.1 的 ❌ 条）。
 *
 * 为什么这条非有不可：它**编得出来**、`hover:` 也照常生效，所以不是编译错误，
 * 而是**越过语义层** —— 拿不到语义名、拿不到兄弟 token，tsc / eslint / 本脚本的
 * 写死色值判据全绿（那颗 token 是「定义过的」，所以连幽灵判据也不报）。文档里那句
 * 「能不能写成一个类名？能，就必须是类名」是人读的口径，这条就是它的机器形。
 *
 * 判据形状只认**一个**：`-(` 紧邻 `--color-…)`。实测存量 **0**。
 * 扫描面与本脚本其余判据同为 `src/**` 的 `.ts` / `.tsx`，且只看代码行（`codeLines`）。
 * 两道都点名，别把因果安错地方：`src/**` 里这一族只剩一处字面形态，长在 `globals.css`
 * 的**反例清单注释**里（讲「曾这样写、已 token 化、勿回退」），它不红是因为
 * **CSS 不在这一条的面上**（本文与用例里那些讲它的散文同理）；
 * 而「只看代码行」这一道靠的是用例 —— 夹具把同一句散文写进 `.tsx` 的块注释，必须绿
 * （没有那道用例，`codeLines` 就是个没人验证的装饰）。
 * 说清**不覆盖**什么：CSS 侧的 `@apply` 也能写出这一族，本条看不见它 ——
 * 实测今天面上共 3 条 `@apply`、0 条带 `--color-`，所以这不是「已经在漏」，而是
 * 「面划在这儿」。要扩这一面得先回答「CSS 的注释怎么剥」（`stripComments` 是按
 * JS/TS 写的），别顺手加。
 * 刻意**不**收成「任何 `-(--x)`」：非颜色那半（`w-(--panel-right-width)` 这类）目前没有
 * 对应主张，扩它等于替别人立新规 —— 与「跨面相等主张」那条「宽形态会在注释里命中一片」
 * 同一个教训。
 */
const BARE_VAR_CLASS_RES = [/-\(\s*--color-[\w-]+\s*\)/];

/**
 * 「已定义 token 上的装饰性兜底」 —— `var(--color-ink, #EDEDF2)`（规范 §3.6.1.1 / DESIGN 的 ❌ 条）。
 *
 * 与幽灵 token 判据**不重不漏**：那颗名字**没**定义时归幽灵那条（它已经在报
 * 「带兜底 = 装饰性 indirection」并 `continue`），这里只收**有定义**的那一半 ——
 * 也就是最容易骗过人的形态：看着完全合法、token 也真存在，但那行**永远取不到兜底**，
 * 于是幽灵那条比对得到、当场放过；更糟的是下一个人删掉声明时这一行会**静默改变外观**。
 * 需要两态就新增一颗 token 并两态赋值（`--color-port-surface` 就是这么来的）。
 *
 * 兜底只认**色值字面量**（`#hex` / `rgb()` / `hsl()` / `oklch()` / `color-mix(` 那一族）。
 * 为什么不收成「任何兜底」：`var(--color-x, currentColor)` 这一族是**已判定放行**的防御性写法
 * （SVG 的 stroke 拿 CSS 关键字兜底，不写「浅色下大概能看」的那个颜色），本仓库有一份
 * 用例专门钉它必须通过 —— 收紧到「任何兜底」就会把那条决定翻掉，那是改口径、不是补执行者。
 *
 * 与「未豁免写死色值」的分工（也是这条闸存在的唯一理由）：`#hex` 兜底顺带会被那条抓到，
 * 但**那条在豁免文件里闭嘴**（§3.6.1 的类型色表照样能写出这种兜底），而这一条**不看豁免表** ——
 * 它判的是「这行是不是谎称随主题」，与那颗值归谁管无关。
 * 规定写法 `useCssColorToken("--color-node-mix-base", "#ffffff")` 不会被这条命中 ——
 * 它是函数实参、没有 `var(` 外壳；那两处调用点的 `#ffffff` 由豁免层放行（「混色种子值」）。
 */
const FALLBACK_ON_DEFINED_RES =
  /var\(\s*(?<token>--color-[\w-]+)\s*,\s*(?:#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|hwb\(|lab\(|lch\(|oklab\(|oklch\(|color-mix\()/g;

function walk(/** @type {string} */ dir, /** @type {string[]} */ out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === ".next") {
        continue;
      }
      walk(p, out);
    } else {
      out.push(p);
    }
  }
  return out;
}

module.exports = {
  isTestFile,
  HEX_RE,
  FUNC_COLOR_RE,
  COLOR_CONTEXT_RE,
  stripComments,
  colorHitsInLine,
  scopeResolver,
  COLOR_VAR_REF_RE,
  CSS_VAR_DECL_RE,
  COMPOSED_NAME_RES,
  EQUALITY_CLAIM_RES,
  BARE_VAR_CLASS_RES,
  FALLBACK_ON_DEFINED_RES,
  walk,
};
