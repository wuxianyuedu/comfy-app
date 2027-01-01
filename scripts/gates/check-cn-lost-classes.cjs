#!/usr/bin/env node
const {
  variantSegment,
  skipString,
  classNameRange,
  isExemptToken,
  collectPieceFindings,
} = require("./check-cn-lost-classes-parts.cjs");

/**
 * `cn()` 静默丢类 —— 规范见 docs/standards/16-shadcn-ui与表单校验.md §16.2.3.3。
 * ── 它判什么（ISSUE #6230 的现状那一半）──────────────────────────────
 *
 * `~/lib/utils` 的 `cn()` 就是 `cn` 包（clsx + tailwind-merge 的替代件），它按
 * **冲突组**合并实参：后写的赢。于是「我写了一个类、它却不在渲染结果里」这件事
 * 完全静默 —— 没有报错、没有警告、构建与类型都过，只有盯着渲染结果才看得出来。
 *
 * 实测的两种形态：
 *
 *   ① **调用处 ⇄ 基元**（#6230 的立案现场）：`<Button className="text-2xs px-2 …">`
 *      与 `buttonVariants` 基类里的 `text-sm` **不是同一个类名**，但落在同一个冲突组
 *      ⇒ 基类那一个被吃掉。反过来更常见：调用处想要的 `text-2xs` 被基类的 `text-sm`
 *      顶掉（`text-2xs` 在前、`text-sm` 在后）—— 读代码的人以为写了 11px，实际 16px。
 *   ② **同一条类串自冲突**：手写 `"flex … px-2 p-4"` 里 `p-4` 吃掉 `px-2`；
 *      三元表达式 `selected ? "border-border" : "border-transparent"` 与常量里的
 *      `border-border` 同组。前者是写错了，后者是「两处各写一份、以顺序决胜」。
 *
 * ── 为什么现在才立（§16.2.3.3 当年判「无对象」）───────────────────────
 *
 * 那一节的结论是「没有可立的判据」，四个候选形态实测全是 0 —— 它量的是
 * **`cn()` 这一层**（纯多余包装 / 手写模板串 / 绕过 `cn`），量法里唯一沾到本判据的
 * 一行是「同一条字面量类串里自相冲突：1 处，且那一处不走 merge」。
 * 本判据换的是问法：**不数 `cn()` 的写法，数「类串喂进 cn() 之后还剩不剩」**，
 * 而且只在**有基类可对照**（`<Button>` 取 `buttonVariants`）或**同一处两种写法撞组**
 * 时才问 —— 那是合并器真会动手的地方，不是猜。
 * 立项读数见 ISSUE #6230 的「当场读数」：`text-2xs` 与 `text-sm` 并存、`px-2` 与
 * `px-2.5` 并存，两条都在 `<Button>` 的 `className` 上。
 *
 * ── 判据形态（确定性锚点，不猜语义）────────────────────────────────
 *
 * 锚点取 **`<Button>` / `<ButtonLink>` 的 `className`**，因为它的基类是可静态算出来的
 * 常量（`buttonVariants` 的基串 + 同名变体），不需要理解调用处的业务。
 * 逐个「静态类串片段」判定：
 *
 *   · 片段 = `className=` 的引号串、`className={cn(…, "字面量", …)}` 里的每个字符串
 *     实参、以及 `${…}` 之外的无数据模板串；
 *   · 片段里**至少 2 个类 token**（单 token 的 `cn("x")` 不在本账 —— 它不是合并）；
 *   · 喂 `cn(...)` 之后**有 token 消失** ⇒ 命中，报出「丢了哪几个、被谁吃掉」。
 *
 * 放行（都在判据里显式写出来，不靠「没写检测」）：
 *   · 类 token 里含 `${` / `[` / 空格之外的模板表达式的片段 —— 拼不出来的不判；
 *   · 含 `!` 重要标记、或与 `!` 变体同组的 —— 那是**有意**覆盖，不是被吞；
 *   · `ButtonGroup` 注入的 rounded / border 档（`in-data-[slot=button-group]:…`）：
 *     它只在外层真挂了 `data-slot="button-group"` 时生效，调用处同维度是正常写法。
 *
 * ── 它不做的那一半（#6230 的出口在 §16.8 台账）────────────────────────
 *
 * 本脚本**不改 `ui/button` 的档位写法**：全仓 915 份视图里 `<Button className="text-…">`
 * 的调用点数以百计（逐个重排是在赌样式回归）。出口写进 §16.8 的台账
 * 「覆盖后怎么补」那一列 + `button.tsx` 文件头：**覆盖按钮时，`className` 必须排在
 * `buttonVariants` 之后**（现在是 `cn(buttonVariants({…}))` —— `className` 在变体内部，
 * 于是基类的同组类反而赢）。这条脚本守的是「新写下的那一个类还会不会消失」。
 *
 * 用法：
 *   node scripts/gates/check-cn-lost-classes.cjs            # 检查（有命中即退 1）
 *   node scripts/gates/check-cn-lost-classes.cjs --report   # 只出清单，不判失败（盘点用）
 *   node scripts/gates/check-cn-lost-classes.cjs --json     # 机器可读
 *   --staged（钩子用）仅当暂存改动落在扫描面内才扫，口径见 §13.5.8.2
 */
const fs = require("node:fs");
const path = require("node:path");
const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const { scriptArgs } = require("../lib/cli.mjs");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(scriptArgs());
const REPORT_ONLY = ARGS.has("--report");
const AS_JSON = ARGS.has("--json");

/** 扫描面：视图层（`ui/` 也在内 —— 基元自己的类串同样会被自己吃掉）。 */
const SCAN_DIRS = ["src/components", "src/app"];

/** 判据引用的基元那一份（类串从这里读，不在这里抄一份 —— 抄一份就会与基元漂开）。 */
const BUTTON_PATH = "src/components/ui/button.tsx";
/** 需要走两跳的 `buttonVariants` 别名（同一份实现，两种落点）。 */
const BUTTON_TAGS = ["Button", "ButtonLink"];

/* ── 剥注释：唯一实现在 `tests/helpers/strip-comments.ts`（§12.18） ──────
 *
 * 本脚本要先剥注释再找 `cva(` / 类串（注释里正当会写到这两个形状，不剥会读出
 * 一张空表）。**不再自己抄一份**：那是名字面台账之外的第二份副本，
 * `tests/strip-comments-single-source.test.ts` 会当场红（§12.18 复用优先）。
 *
 * 为什么不能用 `require` / 顶层 `await import()`：那份实现是 TS + ESM，
 * `require()` 不认 `export` 与类型注解，而 `await` 会把整份门禁变成异步 ——
 * 调用点（`readCvaStrings` / 扫描循环）全是同步的。
 *
 * 所以本脚本**按 Node 的同步 ESM 钩子自己读一次**：`resolve` 把 `file://` 短接成
 * URL（`require()` 收到路径串认不出说明符），`load` 把 `module-typescript` 那一档
 * 显式交回 Node 自己的默认 loader（它认类型注解，只是 `require()` 这条路不上报这一档）
 * —— 源码解析一次也不在本脚本里重写。钩子只服务这一个 import、读完立刻注销，
 * 之后没有别的模块经过它。
 *
 * 读不到 / 导出缺失 ⇒ `null` ⇒ `main()` 退 2（没有结论，不是「没有违规」）。
 * 也刻意不在模块加载期崩：顶层异常会把「判不了」这条路一起堵死，读者只看得到
 * 一句 module not found。
 */
const STRIP_COMMENTS_PATH = path.join(ROOT, "tests/helpers/strip-comments.ts");

/**
 * 同步读一个 TS / ESM 模块，回它的命名空间（读不到回 `null`）。
 *
 * @param {string} absPath 目标文件绝对路径
 * @returns {Record<string, unknown> | null}
 */
function importTsModule(absPath) {
  try {
    if (!fs.existsSync(absPath)) {
      return null;
    }
    const url = pathToFileURL(absPath).href;
    const hooks = registerHooks({
      resolve(specifier, context, nextResolve) {
        return specifier.startsWith("file:")
          ? { url: specifier, shortCircuit: true }
          : nextResolve(specifier, context);
      },
      load(href, context, nextLoad) {
        return nextLoad(
          href,
          context.format === "module-typescript"
            ? { ...context, format: "module-typescript" }
            : context,
        );
      },
    });
    try {
      return require(url);
    } finally {
      hooks.deregister();
    }
  } catch {
    return null;
  }
}

/** 顶层只取一次：它不随输入变，重复走一遍加载钩子只是白花时间。 */
const sharedStripComments = (() => {
  const mod = importTsModule(STRIP_COMMENTS_PATH);
  if (mod && typeof mod["stripComments"] === "function") {
    return mod["stripComments"];
  }
  return (/** @type {string} */ text) => text;
})();

/* ── `cn()` 本体的取用 ────────────────────────────────────────────────── */

/**
 * 取 `cn` 的实现。优先级：
 *   ① `~/lib/utils` 里导出的就是 `cn` 包本身（本仓现状：`export { cn } from "cn"`）；
 *   ② 退到 `node_modules` 里能找到的那一份（`createRequire` 按 CWD 解析）；
 *   ③ 都没有 ⇒ 本判据**没有结论**（退 2，不是退 0）。
 *
 * 为什么不用 `require("~/lib/utils")`：那要走 TS 别名与 ESM，而门禁是纯 CJS 脚本。
 * 所以这里按「先看 utils 有没有包住它（有包一层就说明它不再是 cn 本体）、再看能不能
 * 解析到 cn 包」来判 —— 两种都答不了就退 2，绝不冒充「全库没有丢类」。
 *
 * @returns {((...inputs: unknown[]) => string) | null}
 */
function loadCn() {
  const utilsPath = path.join(ROOT, "src/lib/utils.ts");
  if (!fs.existsSync(utilsPath)) {
    return null;
  }
  const utils = fs.readFileSync(utilsPath, "utf8");
  /* 只有「原样转出」时 `cn` 的语义才与本脚本的假设一致；包了一层（`.filter` / 拼接 /
   * 自定义合并）就必须人工看一眼，这里直接答「判不了」。 */
  if (!/export\s*\{\s*cn\s*\}\s*from\s*["']cn["']/.test(utils)) {
    return null;
  }
  try {
    const { createRequire } = require("node:module");
    const req = createRequire(__filename);
    /* 解析路径显式带上本仓库根：门禁可能在别的 CWD 下被调起（钩子 / `pnpm ship`
     * 的阶段 0 在合并态的 worktree 里跑），按 CWD 解析会拿到另一棵树的那份。 */
    const resolved = req.resolve("cn", { paths: [ROOT] });
    const mod = req(resolved);
    return typeof mod.cn === "function" ? mod.cn : typeof mod === "function" ? mod : null;
  } catch {
    return null;
  }
}

/* ── 基类：从 `button.tsx` 读出来（不抄）─────────────────────────────── */

/** 从文件里切出 `cva(…)` 的两个实参（基串 / 变体表里的每个字面量）。 */
function readCvaStrings(/** @type {string} */ text) {
  /* 先剥注释再找 `cva(` —— 文件头与函数注释里会写到这个形状（解释口径时躲不开），
   * 不剥的话 `indexOf` 会命中注释里那一个、读出一张空表（实测：`readButtonBases`
   * 返回 null，判据答「判不了」）。 */
  const code = sharedStripComments(text);
  const cvaAt = code.indexOf("cva(");
  if (cvaAt === -1) {
    return null;
  }
  const strings = [];
  let i = cvaAt + "cva(".length;
  let depth = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === "(" || ch === "{" || ch === "[") {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ")" || ch === "}" || ch === "]") {
      if (depth === 0) {
        break;
      }
      depth -= 1;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const end = code.indexOf(ch, i + 1);
      if (end === -1) {
        break;
      }
      strings.push(code.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    i += 1;
  }
  return strings;
}

/**
 * 变体名清单 —— 判据只认 `button.tsx` 里**写过**的那几个变体（`cva` 的 `variant`
 * 段）。逐个从源码里抠出来，不在这里抄一份（抄一份就会与基元漂开）。
 *
 * @param {string} text `button.tsx` 的全文
 * @returns {string[]}
 */
function readVariantNames(/** @type {string} */ text) {
  /* 先剥注释：变体表的条目之间夹着大段说明，里面既有引号串也有逗号 ——
   * 不剥的话 `primary-solid` 那一档会连同它的引号串一起被跳过（实测少认两档）。 */
  const src = sharedStripComments(text);
  const at = src.indexOf("variant: {");
  if (at === -1) {
    return [];
  }
  const body = src.slice(at + "variant: {".length);
  /* 只取到 `size: {` 之前：尺寸档与变体档同名时（`default` / `icon-*`）不该混进来。 */
  const end = body.indexOf("size: {");
  const section = end === -1 ? body : body.slice(0, end);
  /* 键名形态：**行首缩进后**的名字 + 冒号 + **行尾**（值在下一行）。
   *
   * 只锚行首还不够 —— 长类串被格式化折行之后，续行行首可能正好是
   * `hover:text-…`（实测 `ghost` 那一档就这样命中，多认出 `hover` 这一档）。
   * 加「冒号后到行尾只允许空白」这一步，是真键名（值另起一行）与折行续行
   * （冒号后还有一串类名）之间唯一稳定的区分点。 */
  const names = [];
  for (const m of section.matchAll(/(?:^|\n)[ \t]*["']?(?<name>[A-Za-z][\w-]*)["']?[ \t]*:/g)) {
    /* 键名到行尾只许空白或**一个行内值**（`name: DANGER_SOFT,` 这种常量引用）。
     * 折行出来的续行后面还挂着一串类名 —— 那一步是两者的唯一稳定区分点。 */
    const rest = section.slice(m.index + m[0].length);
    /* 行内值（类串 / 常量引用）先整段吃掉，再看行尾还有什么。 */
    let k = 0;
    while (k < rest.length && /\s/.test(rest[k])) {
      k += 1;
    }
    const quote = rest[k];
    if (quote === '"' || quote === "'" || quote === "`") {
      const close = rest.indexOf(quote, k + 1);
      k = close === -1 ? rest.length : close + 1;
    } else {
      const id = /^[A-Za-z_$][\w$]*/.exec(rest.slice(k));
      if (id) {
        k += id[0].length;
      }
    }
    const eol = rest.indexOf("\n", k);
    const tail = (eol === -1 ? rest : rest.slice(k, eol)).trim();
    if (tail !== "" && tail !== ",") {
      continue;
    }
    names.push(m[1]);
  }
  return [...new Set(names)];
}

/**
 * 读 `button.tsx`，给每个变体算一条**接近真实渲染**的对照面。
 *
 * 为什么不是一个变体一条、而是「基串 + 该变体 + `size: "default"`」：
 * 判据第一版把 `cva` 的每一档全拼起来当对照，结果是 8 个 `h-*` / `size-*` 同组、
 * 报出 2193 条全假 —— 对照面必须等于**实际会渲染的那条**（口径见 `lostVs` 的注释）。
 *
 * @returns {Map<string, string> | null} variant → 对照类串
 */
function readButtonBases() {
  const abs = path.join(ROOT, BUTTON_PATH);
  if (!fs.existsSync(abs)) {
    return null;
  }
  const text = fs.readFileSync(abs, "utf8");
  const strings = readCvaStrings(text);
  if (!strings || strings.length === 0) {
    return null;
  }
  const variants = readVariantNames(text);
  if (variants.length === 0) {
    return null;
  }
  /* `cva` 的实参顺序是固定的：基串、变体段、尺寸段。抠法按「谁在里面出现过
   * `size: …` 之外」判不稳，所以直接按**已知结构**取：基串是第 0 条，尺寸段是
   * 最后那几条短串（`icon*` / `size-*`），中间的都属于各变体。为了不猜，这里改成
   * 逐变体从源码里取它自己的那一段 —— 与 `readVariantNames` 同一遍扫描。 */
  const sizeDefault = /default:\s*\n?\s*"(?<size>[^"]+)"/.exec(
    text.slice(text.indexOf("size: {"), text.indexOf("defaultVariants:")),
  );
  const baseString = strings[0];
  const sizeText = sizeDefault?.groups?.["size"] ?? "";
  const map = new Map();
  for (const variant of variants) {
    const seg = variantSegment(text, variant);
    map.set(variant, [baseString, seg ?? "", sizeText].join(" ").trim());
  }
  return map;
}

/** 扫到开标签的收尾 `>`（跳过字符串与 `{…}`），返回下标或 -1。 */
function tagEnd(/** @type {string} */ src, /** @type {number} */ from) {
  let i = from;
  let depth = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(src, i);
      continue;
    }
    if (ch === "{") {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === "}") {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }
    if (depth === 0 && (ch === ">" || (ch === "/" && src[i + 1] === ">"))) {
      return i;
    }
    i += 1;
  }
  return -1;
}

/** 一个 `className=` 值区间里**静态可判**的那些类串片段（模板串带插值的整段跳过）。 */
function snippetsOfValue(
  /** @type {string} */ src,
  /** @type {number} */ start,
  /** @type {number} */ end,
) {
  const out = [];
  let i = start;
  while (i < end) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const after = skipString(src, i);
      const body = src.slice(i + 1, after - 1);
      if (!body.includes("${")) {
        out.push({ text: body, at: i });
      }
      i = after;
      continue;
    }
    i += 1;
  }
  return out;
}

/** 行号（1 基）。 */
function lineOf(/** @type {string} */ src, /** @type {number} */ index) {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i += 1) {
    if (src[i] === "\n") {
      line += 1;
    }
  }
  return line;
}

/**
 * 同一开标签上的**多段类串之间**互相吞：`className={cn("px-2", "px-4")}` 里
 * 后写的那一段赢 —— 这是 `cn()` 的语义，不是风格问题。
 *
 * 判定逐段累积问：把 `cn(前面所有段, 这一段)` 与 `cn(前面所有段)` 比，**这一段
 * 自己写进去、却在合并结果里没有**的 token 就是被吞的。
 *
 * ⚠️ 不能拿「前面那段的原文 + 后面所有段的原文」整串喂一次：那是**一次全新合并**，
 * 段与段之间的 token 会重新排（`"u-selection text-ink"` + `"text-ink-muted"` 这种
 * 三元分支的两臂连成一串之后，`text-ink` 会被 `text-ink-muted` 判成同组吃掉 ——
 * 而它们**本来互斥、永远不会同时出现**）。实测这一版把 3 处三元分支报成自冲突。
 *
 * @param {(...inputs: unknown[]) => string} cn
 * @param {{text: string, at: number}[]} pieces 同一开标签上的静态类串片段（按出现顺序）
 * @returns {Map<number, Set<string>>} 片段下标 → 这个片段里丢掉的 token
 */
function lostWithin(cn, pieces) {
  const out = new Map();
  let acc = "";
  for (const [index, piece] of pieces.entries()) {
    const before = acc;
    acc = `${acc} ${piece.text}`.trim();
    if (!before) {
      continue;
    }
    const kept = new Set(cn(acc).split(/\s+/).filter(Boolean));
    const selfKept = new Set(cn(piece.text).split(/\s+/).filter(Boolean));
    const lost = piece.text
      .split(/\s+/)
      .filter((t) => t && !isExemptToken(t))
      .filter((t) => selfKept.has(t) && !kept.has(t));
    if (lost.length) {
      out.set(index, new Set(lost));
    }
  }
  return out;
}

/* ── 主流程 ─────────────────────────────────────────────────────────── */

function walk(/** @type {string} */ dir, /** @type {string[]} */ out = []) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) {
    return out;
  }
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "__snapshots__") {
        continue;
      }
      walk(rel, out);
    } else if (/\.[jt]sx?$/.test(entry.name) && !/\.test\.[jt]sx?$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

/** `--staged`：暂存面没落进扫描面就跳过（口径见 §13.5.8.2）。 */
function stagedSkips() {
  if (!ARGS.has("--staged")) {
    return false;
  }
  const { readCommitFace } = require("./gate-scan-read.cjs");
  const face = readCommitFace(ROOT);
  if (face === null) {
    /* 读不到暂存清单 = 判据没跑成，**不**放行（与 gate-scan-read 的 fail-closed 同口径）。 */
    console.error(
      "[cn-lost-classes] 读不到暂存清单（git diff --cached 失败）—— 按 fail-closed 退 2",
    );
    process.exit(2);
  }
  const list = face.files;
  if (list.some((f) => SCAN_DIRS.some((root) => f.startsWith(`${root}/`)))) {
    return false;
  }
  console.log("[cn-lost-classes] ✓ 本次提交未触及视图层（src/components / src/app），跳过。");
  return true;
}

function main() {
  if (stagedSkips()) {
    process.exit(0);
  }
  const cn = loadCn();
  if (!cn) {
    console.error(
      "[cn-lost-classes] 判不了：取不到 `cn` 的实现。\n" +
        '  本判据要求 `src/lib/utils.ts` 原样转出 `cn` 包（`export { cn } from "cn"`），' +
        "且 `node_modules/cn` 可解析。\n" +
        "  两者任一不成立时**没有结论**（不等于全库没有丢类）—— 先 pnpm install 再跑。",
    );
    process.exit(2);
  }
  const bases = readButtonBases();
  if (!bases || bases.size === 0) {
    console.error(
      `[cn-lost-classes] 判不了：读不到 ${BUTTON_PATH} 的 \`cva(\` 变体表。\n` +
        "  基元类是这条判据的对照面，读不到就没有对照 —— 不是「没有违规」。",
    );
    process.exit(2);
  }
  /** @type {Array<{file:string,line:number,tag:string,variant:string|null,lost:string,by:string,winners:string[],snippet:string,at:number}>} */ const findings =
    [];
  for (const rel of SCAN_DIRS.flatMap((d) => walk(d))) {
    const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const text = sharedStripComments(raw);
    /** 记一条命中：`at` 是这一段类串在文件里的起点，行号按它算。 @param {{at:number,tag:string,variant:string|null,lost:string,by:string,winners:string[],snippet:string}} row */
    const push = (row) =>
      findings.push({
        ...row,
        file: rel,
        line: lineOf(text, row.at),
        variant: row.variant ?? null,
      });
    for (const tag of BUTTON_TAGS) {
      const opener = new RegExp(`<${tag}\\b`, "g");
      let m;
      while ((m = opener.exec(text)) !== null) {
        const end = tagEnd(text, m.index + m[0].length);
        if (end === -1) {
          continue;
        }
        const range = classNameRange(text, m.index, end);
        if (!range) {
          continue;
        }
        const pieces = snippetsOfValue(text, range.start, range.end);
        const across = lostWithin(cn, pieces);
        collectPieceFindings({
          cn,
          bases,
          text,
          tag,
          matchIndex: m.index,
          end,
          pieces,
          across,
          push,
        });
      }
    }
  }

  if (AS_JSON) {
    console.log(JSON.stringify({ scanned: SCAN_DIRS, findings }, null, 2));
    process.exit(REPORT_ONLY || findings.length === 0 ? 0 : 1);
  }

  const summary =
    `[cn-lost-classes] <${BUTTON_TAGS.join("> / <")}> 的 className 里有 ${findings.length} 处类被 ` +
    `cn() 吃掉（规范 16 §16.2.3.3）`;
  if (REPORT_ONLY) {
    console.log(summary);
    for (const f of findings) {
      const by = f.winners.length ? `  ← 被 ${f.winners.join(" / ")} 同组覆盖` : "  ← 同一处自冲突";
      console.log(
        `  · ${f.file}:${f.line} <${f.tag}>\n      丢：${f.lost}${by}\n      类串：${f.snippet}`,
      );
    }
    console.log("[cn-lost-classes] --report 模式：只出清单，不判失败 ✓");
    process.exit(0);
  }

  if (findings.length === 0) {
    console.log("[cn-lost-classes] ✓ 视图层 <Button> 的 className 没有类被 cn() 吃掉");
    process.exit(0);
  }

  const rows = findings
    .map((f) => {
      const by = f.winners.length ? `（被 ${f.winners.join(" / ")} 同组覆盖）` : "（同一处自冲突）";
      return `  · ${f.file}:${f.line} <${f.tag}>  丢 ${f.lost}${by}\n      ${f.snippet}`;
    })
    .join("\n");
  console.error(
    [
      `${summary}：`,
      rows,
      "",
      "为什么这是缺陷：`cn()` 按冲突组合并、后写的赢 —— 两个类名不同但落在同一组时，",
      "前者**不会报错、只是消失**（写了 text-2xs，渲染出来是基类的 text-sm）。",
      "改法二选一：",
      "  ① 真要这一档就去掉同组的另一写法（同一处只留一个 font-size / 一个 padding 轴）；",
      "  ② 确实要压过基类，用重要标记 `px-2!` 或 `text-2xs!` —— 那是显式覆盖，不是静默被吞。",
      "基元那一侧的口径见 src/components/ui/button.tsx 文件头与规范 16 §16.2.3.3。",
    ].join("\n"),
  );
  process.exit(1);
}

main();
