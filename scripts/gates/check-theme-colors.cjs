#!/usr/bin/env node
/**
 * 主题色扫描 —— 规范见 docs/standards/03-样式与-tailwind.md §3.6 / §3.6.1。
 * 背景（ISSUE #75「取消暗色优先，全应用浅色主题彻底铺开」）：
 * 专项推进过程中反复出现同一件事 —— **每轮扫描都要重新判定一次「哪些写死色值
 * 是有意保留、哪些是漏改」**。判定口径虽然写在规范 §3.6.1 里，但规范是人读的、
 * 扫描是机器跑的：没有机器可读的豁免清单，同一批「类型色」（端口类型色 /
 * 节点类别色 / 参数分组色，约 320 处）每轮都被当成漏网再报一遍，白耗一轮。
 *
 * 本脚本把这件事机器化，分三层：
 *   ① **豁免层**（`EXEMPT_TABLES` / `EXEMPT_FIXED_DARK`）：按 §3.6.1 的两类
 *      例外**逐条显式**放行 —— 「类型色例外」（成组集中的端口类型色 / 节点类别色 /
 *      参数分组色常量表）与「固定暗色清单」（画布极小面积叠层）。豁免项从此
 *      不再进入报告；
 *   ② **判定层**（**硬闸**）：豁免后剩下的未 token 化写死色值须为 **0**
 *      （命中即退 1，无基线、无 `--update`）。翻转前它是棘轮
 *      （`scripts/.theme-color-baseline.json`，基线 `total: 0`）；存量清零后棘轮
 *      只剩一条「手改那份 JSON 就能把新色值登记成已知存量」的通道 ——
 *      而硬闸类**本来没有**这个中间态。真正的出口仍是豁免层（逐条写理由），
 *      不是放宽基线；
 *   ③ **反向层**（同为硬闸）：
 *      （下面这些 bullet 与正文注释里的 ③④⑤⑥⑦ 是**判据个体**的速记：③ 拼接 token 名、
 *       ④ 幽灵 token、⑤ 跨面相等主张、⑥ 属性前缀 + 裸 CSS 变量、⑦ 已定义 token 上的
 *       色值兜底 —— 与上面那套「层」的编号（①–④）不是一回事，也和规范 03 §3.6.1.1 里
 *       那组小节内的「①②③」不同源。定位判据一律**按名字**。）
 *      · **死豁免**：登记在表上却一处都不命中的条目 = 负债，会把该文件今后的
 *        写死色值静默放行，出现即阻断（口径按文件、不按条目，见下方注释）；
 *      · **幽灵 token**：字面 `var(--color-…)` 引用了从未定义的 token —— 不报错、只是
 *        颜色消失（`fill` 退黑、`stroke` 退 none），出现即阻断；**带兜底值的同样阻断**
 *        （那种渲染结果确定，但等于用硬编码值冒充 token，叫「装饰性 indirection」）；
 *      · **拼接 token 名**：`--color-${x}` / `"--color-" + x` —— 前一条比对不到它，
 *        而 Tailwind v4 按源码里的**字面名**决定保留哪颗 `@theme` 变量，拼出来的名字
 *        看不见 → 那颗 token 连产物都进不去（实测无人引用的声明在产物里出现 0 次）。
 *        实测存量 0，出现即阻断；
 *      · **跨面相等主张**：注释或**本脚本自己的豁免理由**里写「与 `--color-primary` /
 *        `--color-accent` 同值 / 1:1」给一颗裸色值背书 —— 这是第二份账，token 改了
 *        句子不会红（品牌紫深化那批就是四处这样的主张同时过期而门禁全绿）。
 *        改法只有两条：该行归品牌管就写 `var(...)`，是独立内容色就把句子删掉；
 *      · **属性前缀 + 裸 CSS 变量**（`bg-(--color-node-accent)` 这一族）：编得出来、hover 也生效，
 *        所以**不是编译错误**，而是越过语义层 —— 拿不到语义名、拿不到兄弟 token，而写死色值
 *        与幽灵两条判据都不会响（那颗变量是定义过的）。实测存量 0；扫描面与本脚本其余判据
 *        同为 `src/**` 的 `.ts` / `.tsx`，面上只看代码行（去注释后），所以组件文件里**讲这种
 *        写法的说明注释**不会把自己判红（有用例钉）。见规范 §3.1.1；
 *      · **已定义 token 上的色值兜底**（`var(--color-ink, #EDEDF2)`）：幽灵判据只认「查无此名」，
 *        而这一半**名字是有定义的** —— 那行永远取不到兜底，等于谎称随主题，且下一个人删掉声明时
 *        外观**静默改变**。「未豁免写死色值」那条顺带能抓到那颗 hex，但它在**豁免文件**里
 *        闭嘴、而这条不看豁免表；
 *        只认色值字面量兜底，`var(--color-x, currentColor)` 那类关键字兜底是**已放行**的防御性
 *        写法（有用例钉着）。规定写法 `useCssColorToken(整名, 兜底)` 形态不同、不抓它；见 §3.6.1.1。
 *   ④ **报告层**（`--report`）：只出清单不判失败，供盘点/排批次用。
 *
 * ⚠️ 豁免必须**显式**：清单里逐条列出「文件 + 该文件里被豁免的顶层标识符 + 理由」，
 * 不做「按目录/按关键字通配」的模糊放行 —— 模糊放行会让真正的漏改混在豁免里
 * 悄悄溜过。新增豁免一律在本脚本 `EXEMPT_TABLES` 里写清理由，并在 PR 描述里
 * 说明；与 `globals.css` 的「固定暗色清单」及规范 §3.6.1 保持同源。
 *
 * 判定口径：
 *   检查  = 遍历 `src/**`，统计每个文件的写死色值，减去显式豁免；
 *   通过  = 未豁免计数为 0，
 *           且「无死豁免」「无幽灵 token」「无拼接 token 名」「无跨面相等主张」
 *           「无属性前缀 + 裸 CSS 变量」「无已定义 token 的装饰性兜底」六条硬闸都过；
 *   失败  = 出现未豁免的写死色值 / 死豁免 / 幽灵 token / 拼接 token 名
 *           / 跨面相等主张 / 裸变量类名 / 装饰性兜底（退出码 1），并列出行号。
 *
 * 用法：
 *   node scripts/gates/check-theme-colors.cjs            # 检查（硬闸：命中即退 1）
 *   node scripts/gates/check-theme-colors.cjs --report   # 只出报告，不判失败（盘点用）
 */

// 豁免声明层拆在同目录的 theme-color-exemptions.cjs(ISSUE #1811):
// EXEMPT_TABLES 一张表就 232 行,与判定逻辑混在一份 901 行的文件里。
const { EXEMPT_TABLES, EXEMPT_FIXED_DARK } = require("./theme-color-exemptions.cjs");
const { scriptArgs } = require("../lib/cli.mjs");

const fs = require("node:fs");
const path = require("node:path");
const {
  BARE_VAR_CLASS_RES,
  COLOR_VAR_REF_RE,
  COMPOSED_NAME_RES,
  CSS_VAR_DECL_RE,
  EQUALITY_CLAIM_RES,
  FALLBACK_ON_DEFINED_RES,
  colorHitsInLine,
  isTestFile,
  scopeResolver,
  stripComments,
  walk,
} = require("./theme-colors-gate-parts.cjs");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(scriptArgs());
const REPORT_ONLY = ARGS.has("--report");

/* ── 扫描范围 ────────────────────────────────────────────── */

/** 只扫应用源码：src/**（含 .ts/.tsx），排除测试与快照。 */
const SCAN_DIR = "src";
const SOURCE_EXT = /\.(?:ts|tsx)$/;

/** @type {Map<string, any[]>} */
const EXEMPT_INDEX = new Map();

/** @param {string} rel */
function classifyFile(rel) {
  const entries = EXEMPT_INDEX.get(rel) ?? [];
  if (entries.length === 0) {
    return null;
  }
  const wholeFile = entries.some((e) => (e.exports ?? []).length === 0 && !e.lines);
  const names = new Set(entries.flatMap((e) => e.exports ?? []));
  const lines = new Set(entries.flatMap((e) => e.lines ?? []));
  return { wholeFile, names, lines };
}

const rel = (/** @type {string} */ p) =>
  p
    .split(path.sep)
    .join("/")
    .replace(`${ROOT.split(path.sep).join("/")}/`, "");

/** @type {any[]} */ const violations = [];
/** @type {any[]} */ const exempted = [];
/** @type {any[]} */ const ghosts = [];
/** @type {any[]} */ const composed = [];
/** @type {any[]} */ const equalityClaims = [];
/** @type {any[]} */ const bareVarClasses = [];
/** @type {any[]} */ const decorativeFallbacks = [];
for (const rawEntry of [...EXEMPT_TABLES, ...EXEMPT_FIXED_DARK]) {
  const entry = typeof rawEntry === "string" ? { file: rawEntry } : rawEntry;
  const list = EXEMPT_INDEX.get(entry.file) ?? [];
  list.push(entry);
  EXEMPT_INDEX.set(entry.file, list);
  const reason = "reason" in entry && typeof entry.reason === "string" ? entry.reason : "";
  if (EQUALITY_CLAIM_RES.some((re) => re.test(reason))) {
    equalityClaims.push({
      file: "scripts/gates/check-theme-colors.cjs（豁免理由）",
      line: 0,
      text: `${entry.file} —— ${reason}`,
    });
  }
}

/**
 * 全仓 CSS 里**真实声明过**的 `--color-*`（`@theme` 与 `.dark` 覆盖都算）。
 * 先去注释再取：被注释掉的那行声明不算定义 —— 幽灵 token 的形态恰恰是
 * 「引用还在、定义没了」。
 */
const declaredColorVars = new Set();
for (const abs of walk(path.join(ROOT, SCAN_DIR))) {
  if (!abs.endsWith(".css")) {
    continue;
  }
  const css = stripComments(fs.readFileSync(abs, "utf8"));
  for (const m of css.matchAll(CSS_VAR_DECL_RE)) {
    declaredColorVars.add(m.groups?.["token"] ?? "");
  }
}

for (const abs of walk(path.join(ROOT, SCAN_DIR))) {
  const r = rel(abs);
  if (!SOURCE_EXT.test(r) || isTestFile(r)) {
    continue;
  }
  const text = fs.readFileSync(abs, "utf8");
  if (!colorHitsInLine(text).length && !/[^\u0000-\u007F]/.test(text)) {
    /* 没有色值就没得报；中文只用于豁免清单命中时的说明，跳过纯 ASCII 快路。 */
  }
  const lines = text.split("\n");
  /** 去注释后的行（保留行号），色值只在代码里判 —— 注释里的色值与 ISSUE 号都不是代码。 */
  const codeLines = stripComments(text).split("\n");
  const cl = classifyFile(r);
  /* 只有要判「这一行归哪个顶层声明」时才解析作用域（`cl` 为空的文件根本不看它）。
   * 结果要么是与 `lines` 等长的数组、要么整体是 `null`。 */
  const scopes = cl ? scopeResolver(text) : null;

  for (let i = 0; i < lines.length; i++) {
    const codeLine = codeLines[i] ?? "";
    const rawLine = lines[i] ?? "";
    const hits = colorHitsInLine(codeLine);
    if (!hits.length) {
      continue;
    }
    const lineNo = i + 1;
    /* `wholeFile` / `lines` 两档与作用域无关，只有第三档要 `scope`；把它留在自己那一档
     * 上判空，`cl` 在场时就不会再出现「另一半恒真」的写法。 */
    const scope = scopes === null ? null : (scopes[i] ?? null);
    const inScope = scope !== null && cl?.names.has(scope);
    if (cl !== null && (cl.wholeFile || cl.lines.has(lineNo) || inScope)) {
      exempted.push({
        file: r,
        line: lineNo,
        hits: hits.length,
        scope,
      });
      continue;
    }
    violations.push({
      file: r,
      line: lineNo,
      hits: hits.join(" "),
      text: rawLine.trim(),
    });
  }

  /* 幽灵 token：同一个文件循环里顺手扫，避免第二次遍历 src。
   * `m[2] === ","` 表示这行带兜底值 —— 渲染确定，但那是「装饰性 indirection」（④）。 */
  for (let i = 0; i < codeLines.length; i++) {
    const codeLine = codeLines[i] ?? "";
    const rawLine = lines[i] ?? "";
    for (const m of codeLine.matchAll(COLOR_VAR_REF_RE)) {
      if (declaredColorVars.has(m.groups?.["token"] ?? "")) {
        continue;
      }
      ghosts.push({
        file: r,
        line: i + 1,
        name: m.groups?.["token"] ?? "",
        fallback: m.groups?.["close"] === ",",
        text: rawLine.trim(),
      });
    }
    /* ③ 拼接 token 名：上面那条判据看不见引用，Tailwind 也看不见 → 会被 shake。
     * 只看代码行（`codeLines` 已去注释），所以 globals.css 那 103 处散文提及不会命中。 */
    if (COMPOSED_NAME_RES.some((re) => re.test(codeLine))) {
      composed.push({ file: r, line: i + 1, text: rawLine.trim() });
    }
    /* ⑥ 属性前缀 + 裸 CSS 变量：只看代码行 —— 组件文件里「讲这种写法」的说明注释
     * 不该被自己这条闸判红（同 ③ 的口径；CSS 侧的 @apply 不在这一条的面上，见上方注释）。 */
    if (BARE_VAR_CLASS_RES.some((re) => re.test(codeLine))) {
      bareVarClasses.push({ file: r, line: i + 1, text: rawLine.trim() });
    }
    /* ⑦ 已定义 token 上的装饰性兜底：与 ④ 互补 —— 没定义的那半在幽灵循环里已经报了。 */
    for (const m of codeLine.matchAll(FALLBACK_ON_DEFINED_RES)) {
      const token = m.groups?.["token"] ?? "";
      if (!declaredColorVars.has(token)) {
        continue;
      }
      decorativeFallbacks.push({ file: r, line: i + 1, name: m[1] ?? token, text: rawLine.trim() });
    }
    /* ⑤ 跨面相等主张：判据要读**注释**，所以这里用未去注释的原文行。 */
    if (EQUALITY_CLAIM_RES.some((re) => re.test(rawLine))) {
      equalityClaims.push({ file: r, line: i + 1, text: rawLine.trim() });
    }
  }
}

/* ⑤ 的另一半：本脚本自己的豁免登记理由已在上方建索引时一并扫描。 */

/* ── 报告 / 棘轮 ────────────────────────────────────────── */

const byFile = new Map();
for (const v of violations) {
  const list = byFile.get(v.file) ?? [];
  list.push(v);
  byFile.set(v.file, list);
}

/** 未豁免计数（按文件）：rel -> 处数。 */
const counted = Object.fromEntries([...byFile].map(([f, list]) => [f, list.length]));

const exemptByFile = new Map();
for (const e of exempted) {
  exemptByFile.set(e.file, (exemptByFile.get(e.file) ?? 0) + e.hits);
}
const totalExemptHits = exempted.reduce((n, e) => n + e.hits, 0);

/**
 * 「整份文件一处可豁免的色值都没有」的豁免项 = 负债，不是保险。
 *
 * 这种条目不会报错，只会把该文件**未来的**新增写死色值一并静默放行（整文件豁免的
 * 粒度尤其危险）。本轮实测清掉 4 条：三个文件的色值只剩在注释里（判据本来就不数
 * 注释），一个早已 token 化。
 *
 * 口径是**按文件**而不是按条目：同一份文件可以有多条豁免（整文件 + 按声明 + 按行），
 * 命中归到谁头上取决于数组顺序，按条目判会把「被前一条遮蔽」误报成死条目。
 * 真正危险的是整份文件都没东西可豁免 —— 那个判定与顺序无关。
 * 文件根本不在扫描面（临时夹具仓库、或路径写错）是另一件事，
 * 由 `tests/gate-hint-targets-exist.test.ts` 盯着。
 */
const filesWithExemptHits = new Set(exempted.map((e) => e.file));
const unusedExempts = [...EXEMPT_TABLES, ...EXEMPT_FIXED_DARK]
  .map((e) => (typeof e === "string" ? { file: String(e), reason: "" } : e))
  .filter((e) => fs.existsSync(path.join(ROOT, e.file)) && !filesWithExemptHits.has(e.file));
for (const e of unusedExempts) {
  console.warn(`[theme-colors] ⚠️ 豁免一处都没命中（负债，删掉它）：${e.file} —— ${e.reason}`);
}
if (unusedExempts.length > 0 && !REPORT_ONLY) {
  console.error(
    `[theme-colors] ${unusedExempts.length} 条豁免不再命中任何东西。` +
      "留着 = 那个文件今后写死色值会被静默放行。请把这几条从 EXEMPT_TABLES /\n" +
      "  EXEMPT_FIXED_DARK 删掉；色值确实回来了就按 §3.6.1 重新登记并写清新理由。",
  );
  process.exit(1);
}

/* ── 幽灵 token（硬闸，不进基线）──────────────────────────── */

function printGhosts() {
  if (!ghosts.length) {
    return;
  }
  console.log("[theme-colors] 引用了从未定义的 --color-*（字面 var() 查无此名）：");
  for (const g of ghosts) {
    console.log(
      `  ✗ ${g.file}:${g.line} — ${g.name}${g.fallback ? "（带兜底 = 装饰性 indirection：兜底永远生效，这行其实不随主题）" : "（无兜底 = 静默退成初值）"}｜${g.text}`,
    );
  }
}

function printComposed() {
  if (!composed.length) {
    return;
  }
  console.log("[theme-colors] token 名是拼出来的（幽灵判据看不见、Tailwind 会 shake 掉它）：");
  for (const c of composed) {
    console.log(`  ✗ ${c.file}:${c.line} ｜${c.text}`);
  }
}

/** 打印跨面相等主张（⑤）：注释与本脚本豁免理由里的「与品牌 token 同值」类句子。 */
function printEqualityClaims() {
  if (!equalityClaims.length) {
    return;
  }
  console.log(
    "[theme-colors] 用「与品牌 token 同值」这类主张给裸色值背书（改了 token 它不会红）：",
  );
  for (const c of equalityClaims) {
    console.log(`  ✗ ${c.file}${c.line ? `:${c.line}` : ""} ｜${c.text}`);
  }
}

/** 打印「属性前缀 + 裸 CSS 变量」（⑥）。 */
function printBareVarClasses() {
  if (!bareVarClasses.length) {
    return;
  }
  console.log("[theme-colors] Tailwind 里用属性前缀直接吃裸 CSS 变量（bg-(--color-…) 这一族）：");
  for (const c of bareVarClasses) {
    console.log(`  ✗ ${c.file}:${c.line} ｜${c.text}`);
  }
}

/** 打印「已定义 token 上的装饰性兜底」（⑦）—— ④ 看不见这一半。 */
function printDecorativeFallbacks() {
  if (!decorativeFallbacks.length) {
    return;
  }
  console.log("[theme-colors] var(--color-…) 带兜底、而那颗 token 其实有定义（兜底永远取不到）：");
  for (const c of decorativeFallbacks) {
    console.log(`  ✗ ${c.file}:${c.line} — ${c.name} ｜${c.text}`);
  }
}

/** 打印豁免清单（让人一眼看出「哪些是被有意放行的」）。 */
function printExemptions() {
  if (!exemptByFile.size) {
    return;
  }
  console.log("[theme-colors] 已显式豁免（规范 §3.6.1 例外，不再进入报告）：");
  for (const [f, n] of [...exemptByFile].sort((a, b) => b[1] - a[1])) {
    const entry = EXEMPT_INDEX.get(f)?.[0];
    console.log(`  · ${f} — ${n} 处 — ${entry?.reason ?? ""}`);
  }
}

/** 打印未豁免命中（按处数降序）。 */
function printViolations() {
  if (!byFile.size) {
    return;
  }
  console.log("[theme-colors] 未豁免命中（按规范 §3.6.1 须 token 化）：");
  for (const [f, list] of [...byFile].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ✗ ${f}（${list.length} 处）`);
    for (const v of list.slice(0, 5)) {
      console.log(`      L${v.line}: ${v.hits}  ${v.text.slice(0, 90)}`);
    }
    if (list.length > 5) {
      console.log(`      … 另 ${list.length - 5} 处`);
    }
  }
}

const totalCounted = Object.values(counted).reduce((a, b) => a + b, 0);

console.log(
  `[theme-colors] 扫描 ${SCAN_DIR}/**：未豁免写死色值 ${totalCounted} 处 / ${byFile.size} 文件；` +
    `显式豁免 ${totalExemptHits} 处 / ${exemptByFile.size} 文件`,
);

/* 幽灵 token 是「引用还在、定义没了」——与写死色值多少处无关，所以单独一条
 * 硬闸、不进基线；--update 也不许带着它重写基线。 */
if (ghosts.length > 0 && !REPORT_ONLY) {
  printGhosts();
  console.error(
    `[theme-colors] ${ghosts.length} 处幽灵 token：var(--color-…) 查无定义。` +
      "无兜底时 SVG 的 fill 退成黑色、stroke 退成 none（不报错，只是看不见）；\n" +
      "  带兜底时渲染结果确定，但那行其实不随主题 —— 是硬编码值冒充 token（§3.6.1 的反面）。\n" +
      "  二选一：在 src/app/globals.css 的 @theme 里补上定义（需要两态就补两档），\n" +
      "  或把这一行改回写死色值（后者要按 §3.6.1 登记豁免）。\n" +
      "  边界与不覆盖的形态见 §3.6.1.1「幽灵 token / 装饰性 indirection」一节。",
  );
  process.exit(1);
}

/* ③ 拼接 token 名：同幽灵 token，条数与写死色值无关，硬闸不进基线。 */
if (composed.length > 0 && !REPORT_ONLY) {
  printComposed();
  console.error(
    `[theme-colors] ${composed.length} 处把 --color-* 的名字拼了出来。` +
      "两条判据同时失效：幽灵 token 判据比对不到「引用了哪个名字」，\n" +
      "  而 Tailwind v4 靠源码里出现过的**字面名**决定保留哪颗 @theme 变量 ——\n" +
      "  拼出来的名字它也看不见，那颗 token 连编译产物都进不去（实测：无人引用的\n" +
      "  声明在产物里出现 0 次）。改法：把整名写全，JS 取色走\n" +
      '  useCssColorToken("--color-完整字面名", 兜底)。见 §3.6.1.1。',
  );
  process.exit(1);
}

/* ⑤ 跨面相等主张：也是一条独立的硬闸 —— 它判的是「说的话还成不成立」这一面，
 * 与写死色值几处、豁免命中几条都无关，所以不进基线、--update 也不许带着它重写。 */
if (equalityClaims.length > 0 && !REPORT_ONLY) {
  printEqualityClaims();
  console.error(
    `[theme-colors] ${equalityClaims.length} 处用「与品牌 token 同值」给裸色值背书。` +
      "这类句子是**第二份账**：token 一改它不会红（实测事故 —— 品牌紫从 #7C5CFC\n" +
      "  深化成 #8557de 之后，四处这样的主张同时过期，而本门禁全程绿）。\n" +
      "  改法二选一：① 该行确实归品牌管 → 直接写 var(--color-primary)/var(--color-accent)，\n" +
      "     跟着走是机制，不需要主张；② 它是独立的内容色（类型色表、装饰表）→\n" +
      "     把那句「与谁同值」删掉，改写成「语义来源是类型/装饰」，别再跟品牌比大小。",
  );
  process.exit(1);
}

/* ⑥ 属性前缀 + 裸 CSS 变量：编得出来、也不写死色值，只有这一条认得它。 */
if (bareVarClasses.length > 0 && !REPORT_ONLY) {
  printBareVarClasses();
  console.error(
    `[theme-colors] ${bareVarClasses.length} 处「属性前缀 + 裸 CSS 变量」。` +
      "它**编得出来**、hover 也生效，所以不报编译错 —— 代价是越过语义层：\n" +
      "  拿不到语义名、拿不到兄弟 token，而本门禁的写死色值与幽灵两条判据都不会响\n" +
      "  （那颗变量是定义过的）。\n" +
      "  改法：写成类名（bg-node-accent / text-ink-icon / border-primary/35）——\n" +
      "  判据一句话：**能不能写成类名？能，就必须是类名**。见规范 §3.1.1。",
  );
  process.exit(1);
}

/* ⑦ 装饰性兜底：token 有定义时兜底永远不生效，等于「谎称随主题」的第二份来源。 */
if (decorativeFallbacks.length > 0 && !REPORT_ONLY) {
  printDecorativeFallbacks();
  console.error(
    `[theme-colors] ${decorativeFallbacks.length} 处给**已定义**的 token 写了色值兜底。\n` +
      "  那行渲染时永远走 token（兜底根本取不到），它留下的唯一效果是：下一个人补上声明、\n" +
      "  或换主题时，这一行的外观**静默改变**。要两态就新增一颗 token 并两态赋值\n" +
      "  （--color-port-surface 就是这么来的），别挑一个「深色下大概能看」的兜底值。\n" +
      '  注意与规定的 JS 出口区分：useCssColorToken("--color-完整名", "#ffffff")\n' +
      "  是整名写全 + 真兜底，形态不同、本判据不抓它。见 §3.6.1.1。",
  );
  process.exit(1);
}

/* ── 模式一：只出报告（盘点） ── */
if (REPORT_ONLY) {
  printExemptions();
  printViolations();
  printGhosts();
  printComposed();
  printEqualityClaims();
  printBareVarClasses();
  printDecorativeFallbacks();
  console.log("[theme-colors] --report 模式：只出清单，不判失败 ✓");
  process.exit(0);
}

/* ── 模式二：检查（未豁免须为 0，其余四条硬闸已在上方短路） ── */
printExemptions();

if (totalCounted > 0) {
  console.error("[theme-colors] 存在未豁免的写死色值：");
  for (const [f, list] of byFile) {
    console.error(`  ✗ ${f}：${list.length} 处`);
    for (const v of list) {
      console.error(`      L${v.line}: ${v.hits}  ${v.text.slice(0, 90)}`);
    }
  }
  console.error(
    "\n[theme-colors] 失败：出现了未经豁免的写死色值。\n" +
      "  判据（规范 03 §3.6.1）：能写成类名的必须是类名 —— 表面/文字语义的 #hex /\n" +
      "  rgba(...) 一律改语义 token。仅「类型色例外」（成组集中的端口类型色 / 节点\n" +
      "  类别色 / 参数分组色常量表）与「固定暗色清单」（画布极小面积叠层）可豁免；\n" +
      "  新增豁免须在 scripts/gates/check-theme-colors.cjs 的 EXEMPT_TABLES / EXEMPT_FIXED_DARK\n" +
      "  里逐条写明理由，并与 globals.css 清单、规范 §3.6.1 同步。\n" +
      "  本判据是硬闸（无基线、无 --update）：存量已清零，新增一处即阻断。",
  );
  process.exit(1);
}

printViolations();
console.log(`[theme-colors] 通过 ✓（未豁免 0 处；豁免 ${totalExemptHits} 处不参与判定）`);
