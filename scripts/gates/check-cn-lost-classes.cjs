#!/usr/bin/env node
// @ts-nocheck -- 提交门槛脚本：自写类串被 cn() 吃掉（供 .githooks/pre-commit 的 D0 调用）
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * `cn()` 静默丢类 —— 规范见 docs/standards/16-shadcn-ui与表单校验.md §16.2.3.3。
 *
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
const { execFileSync } = require("node:child_process");
const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(process.argv.slice(2));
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
  return mod && typeof mod.stripComments === "function" ? mod.stripComments : null;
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
function readCvaStrings(text) {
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
function readVariantNames(text) {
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
  const sizeText = sizeDefault?.groups?.size ?? "";
  const map = new Map();
  for (const variant of variants) {
    const seg = variantSegment(text, variant);
    map.set(variant, [baseString, seg ?? "", sizeText].join(" ").trim());
  }
  return map;
}

/**
 * 抠某个变体的类串（`variant: { name: "…" }` 里那一串）。
 *
 * 变体值可能是常量引用（`destructive: DANGER_SOFT`）—— 那种情况回退到「这个标识符
 * 在文件里的那条 `const` 定义」。抠不到就给空串：那条变体的对照面就只剩基串 + 尺寸，
 * 判定会比真相**宽松**（少报），不会把没冲突的算成冲突。
 *
 * @param {string} text `button.tsx` 全文
 * @param {string} variant 变体名
 * @returns {string | null}
 */
function variantSegment(text, variant) {
  const re = new RegExp(
    String.raw`(?:^|\s)["']?${variant.replaceAll("-", String.raw`\-`)}["']?\s*:\s*(?:\n\s*)*`,
    "m",
  );
  const m = re.exec(text);
  if (!m) {
    return null;
  }
  const start = m.index + m[0].length;
  const ch = text[start];
  if (ch === '"' || ch === "'" || ch === "`") {
    const end = text.indexOf(ch, start + 1);
    return end === -1 ? null : text.slice(start + 1, end);
  }
  const id = /^[A-Za-z_$][\w$]*/.exec(text.slice(start, start + 40));
  if (!id) {
    return null;
  }
  const decl = new RegExp(`const\\s+${id[0]}\\s*=\\s*\\n?\\s*["']([^"']+)["']`).exec(text);
  return decl ? decl[1] : null;
}

/* ── 采集：视图里的类串片段 ─────────────────────────────────────────── */

/** 从 `from` 处的引号起吃掉一整串（模板串要吃平衡的 `${…}`），返回结束下标。 */
function skipString(src, from) {
  const quote = src[from];
  let i = from + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && src[i + 1] === "{") {
      i += 2;
      let depth = 1;
      while (i < src.length && depth > 0) {
        const c = src[i];
        if (c === '"' || c === "'" || c === "`") {
          i = skipString(src, i);
          continue;
        }
        if (c === "{") {
          depth += 1;
        } else if (c === "}") {
          depth -= 1;
        }
        i += 1;
      }
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return i;
}

/** 从 `start`（`{` 起点）吃下一对平衡花括号，返回 `}` 之后的下标。 */
function skipBraces(src, start) {
  let i = start;
  let depth = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(src, i);
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return i + 1;
      }
    }
    i += 1;
  }
  return i;
}

/** 扫到开标签的收尾 `>`（跳过字符串与 `{…}`），返回下标或 -1。 */
function tagEnd(src, from) {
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
function snippetsOfValue(src, start, end) {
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

/** 跳过空白 / 换行 / 制表符。 */
function skipBlankSpace(src, i) {
  let k = i;
  while (src[k] === " " || src[k] === "\n" || src[k] === "\t") {
    k += 1;
  }
  return k;
}

/** 解析 `=` 之后的值区间（引号串或花括号表达式；其余形态返回 null）。 */
function readClassNameAssignment(src, k) {
  const ch2 = src[k];
  if (ch2 === '"' || ch2 === "'" || ch2 === "`") {
    return { start: k, end: skipString(src, k) };
  }
  if (ch2 === "{") {
    return { start: k, end: skipBraces(src, k) };
  }
  return null;
}

/** 找**本开标签自己的** `className=` 值区间（跳过 `{…}` 里的子表达式）。 */
function classNameRange(src, from, to) {
  let i = from;
  while (i < to) {
    const ch = src[i];
    if (ch === "{") {
      i = skipBraces(src, i);
      continue;
    }
    if (src.startsWith("className", i)) {
      const after = i + "className".length;
      if (!/[\w$.(]/.test(src[after] ?? "")) {
        const k = skipBlankSpace(src, after);
        if (src[k] === "=") {
          return readClassNameAssignment(src, skipBlankSpace(src, k + 1));
        }
      }
    }
    i += 1;
  }
  return null;
}

/** 类串压成一行给人读（输出用，不参与判定）。 */
function compact(text) {
  return text.replaceAll(/\s+/g, " ").trim().slice(0, 120);
}

/** 行号（1 基）。 */
function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i += 1) {
    if (src[i] === "\n") {
      line += 1;
    }
  }
  return line;
}

/* ── 判定 ────────────────────────────────────────────────────────────── */

/**
 * `ButtonGroup` 注入的档：只在 `data-slot="button-group"` 下生效，调用处同维度是正常的。
 *
 * 出处是 `button.tsx` 的尺寸档与 `button-group.tsx` 的 `*:data-slot:…`。这里按**形态**
 * 判（token 里带 `in-data-[slot=button-group]` 或 `data-[slot=button-group]`），
 * 不抄一份类名清单 —— 抄一份就会与那两个文件漂开。
 */
const GROUPED = /(?:^|:)(?:in-)?data-\[slot=button-group\]/;

/** 类 token 是不是「拼不出来 / 有意覆盖」的那一类（放行）。 */
function isExemptToken(token) {
  return token.includes("${") || token.includes("!") || GROUPED.test(token);
}

/** `a` 与 `b` 两个 token 落不落在同一个冲突组（问合并器：换序结果不同即同组）。 */
function sameGroup(cn, a, b) {
  if (a === b) {
    return true;
  }
  const ab = cn(a, b).split(/\s+/).filter(Boolean);
  const ba = cn(b, a).split(/\s+/).filter(Boolean);
  return ab.length === 1 || ba.length === 1;
}

/** 片段自己内部（同一遍合并里）就吃掉某个 token 的那些 —— 与基类无关。 */
function intraSnippets(cn, snippet) {
  const tokens = snippet.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) {
    return [];
  }
  const kept = new Set(cn(snippet).split(/\s+/).filter(Boolean));
  return tokens.filter((t) => !isExemptToken(t) && !kept.has(t));
}

/**
 * 调用处的一个类 ⇄ 基元的一条对照面：**渲染结果里它还在不在**。
 *
 * ## 顺序是本判据的依据，先说清楚
 *
 * `Button` 的实现是 `cn(buttonVariants({ variant, size, className }))` —— `className`
 * 作为 `cva()` 的**最后一个实参**进去，所以在合并序列里它排在基串 / 变体 / 尺寸
 * **之后**，同组时赢的是**调用处**（实测 `cn("text-sm","text-xs")` → `text-xs`）。
 * 也就是说本判据问的是：**调用处写的这个类，在它该赢的位置上还赢不赢得了**。
 *
 * 会被吞的两种成因，都在 `cn()` 的合并语义里：
 *   ① 调用处自己那条类串里就有两个同组 token（`"px-2 … px-4"`）—— 后者赢，前者消失；
 *   ② 片的某个 token 被**同组、且排在它后面**的另一个 token 顶掉（含基元那几条）。
 *
 * 判据不去分辨「被谁吞」，只答「这个 token 还在不在结果里」—— 因为「被谁」在
 * 单条类串自冲突时没有意义（那是同一个引号串里写的两个值）。
 *
 * ## 为什么对照面是「基串 + 该变体 + `size: "default"`」而不是全量
 *
 * 全量（把 `cva` 的每一档都拼进来）实测报出 2193 条全假：尺寸档里 8 个
 * `h-*` / `size-*` 互相同组，判据比的是「这个类跟**别的档**冲不冲突」，
 * 而实际渲染只选一档。对照面必须等于**会渲染的那一条**。
 *
 * @param {(…inputs: unknown[]) => string} cn
 * @param {string} base 基串 + 该 variant + `size: "default"` 的类串
 * @param {string} snippet 调用处的一段静态类串
 * @returns {{lost: string[], winners: Record<string, string[]>} | null} 没被吞 ⇒ null
 */
function lostVsBase(cn, base, snippet) {
  const tokens = snippet.split(/\s+/).filter(Boolean);
  const usable = tokens.filter((t) => !isExemptToken(t));
  if (usable.length < 2) {
    /* 单 token 的片段不可能被自己吞，也不会被基元吞（基元排在它前面 —— 见上）。
     * 它只可能与**同一开标签上的另一段类串**冲突，那一路由 `lostWithin` 判。 */
    return null;
  }
  const merged = new Set(cn(base, snippet).split(/\s+/).filter(Boolean));
  const lost = usable.filter((t) => !merged.has(t));
  if (lost.length === 0) {
    return null;
  }
  const winners = {};
  for (const l of lost) {
    const survived = new Set(
      cn(base, tokens.filter((t) => t !== l).join(" "))
        .split(/\s+/)
        .filter(Boolean),
    );
    winners[l] = tokens.filter((t) => t !== l && survived.has(t) && sameGroup(cn, t, l));
  }
  return { lost, winners };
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
 * @param {(…inputs: unknown[]) => string} cn
 * @param {{text: string}[]} pieces 同一开标签上的静态类串片段（按出现顺序）
 * @returns {Map<number, string[]>} 片段下标 → 这个片段里丢掉的 token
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
      out.set(index, lost);
    }
  }
  return out;
}

/**
 * 这个开标签上写死的 `variant`（`variant="ghost"` / `variant={"ghost"}`）。
 *
 * 返回 `null` 表示「没写 / 拼不出来」—— 那时按**全部变体**各问一遍（严的那一侧：
 * 调用处没表态，就不假定它一定选中那条不冲突的）。
 *
 * @param {string} src 全文（已剥注释）
 * @param {number} from 开标签起点
 * @param {number} to 开标签收尾
 * @returns {string[] | null}
 */
function declaredVariant(src, from, to) {
  const m = /\bvariant\s*=\s*(?:"(?<a>[^"]*)"|'(?<b>[^']*)'|\{\s*"(?<c>[^"]*)"\s*\})/.exec(
    src.slice(from, to),
  );
  const name = m?.groups?.a ?? m?.groups?.b ?? m?.groups?.c;
  return name ? [name] : null;
}

/* ── 主流程 ─────────────────────────────────────────────────────────── */

function walk(dir, out = []) {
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
  let list;
  try {
    list = execFileSync("git", ["-c", "core.quotePath=false", "diff", "--cached", "--name-only"], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean);
  } catch {
    /* 读不到暂存清单 = 判据没跑成，**不**放行（与 gate-scan-read 的 fail-closed 同口径）。 */
    console.error(
      "[cn-lost-classes] 读不到暂存清单（git diff --cached 失败）—— 按 fail-closed 退 2",
    );
    process.exit(2);
  }
  if (list.some((f) => SCAN_DIRS.some((root) => f.startsWith(`${root}/`)))) {
    return false;
  }
  console.log("[cn-lost-classes] ✓ 本次提交未触及视图层（src/components / src/app），跳过。");
  return true;
}

/** 对一个 className 片段收集三类命中（自冲突 / 被后段吞 / 被基元吞）。 */
function collectPieceFindings({ cn, bases, text, tag, matchIndex, end, pieces, across, push }) {
  for (const [index, piece] of pieces.entries()) {
    const snippet = compact(piece.text);
    /* ① 片段自己写矛盾了（同一引号串里两个同组 token）。 */
    const selfLost = new Set(intraSnippets(cn, piece.text));
    for (const token of selfLost) {
      push({ at: piece.at, tag, lost: token, by: "自冲突", winners: [], snippet });
    }
    /* ② 被同一开标签上更靠后的那一/几段吞掉。 */
    for (const token of across.get(index) ?? []) {
      push({ at: piece.at, tag, lost: token, by: "同处后写的类串", winners: [], snippet });
    }
    /* ③ 被基元那一条同组类顶掉 —— 只在**调用处站赢了的位置**上问：
     * `Button` 把 `className` 排在 `buttonVariants` 之后（见 button.tsx 文件头），
     * 所以这一段里丢掉的 token 只可能是自己吞自己（①）或被同处后段吞掉（②）。
     * 这一条留作「基元顺序被改回去」时的反向证据：那时它会立刻亮。 */
    const declared = declaredVariant(text, matchIndex, end);
    const candidates = declared ?? [...bases.keys()];
    for (const variant of candidates) {
      const base = bases.get(variant);
      if (!base) {
        continue;
      }
      const hit = lostVsBase(cn, base, piece.text);
      if (!hit) {
        continue;
      }
      for (const token of hit.lost) {
        /* 自冲突已经报过一遍的那一个不再重复报（同一件事算两条账会把账读糊）。 */
        if (selfLost.has(token)) {
          continue;
        }
        push({
          at: piece.at,
          tag,
          variant,
          lost: token,
          by: `基元 ${variant}`,
          winners: hit.winners[token] ?? [],
          snippet,
        });
      }
      break;
    }
  }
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
  if (!sharedStripComments) {
    console.error(
      "[cn-lost-classes] 判不了：取不到 `tests/helpers/strip-comments.ts` 的 `stripComments`。\n" +
        "  剥注释是这条判据的前置（注释里也有 `cva(` 与类串），取不到就没有对照面 —— 不是「没有违规」。",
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

  const findings = [];
  for (const rel of SCAN_DIRS.flatMap((d) => walk(d))) {
    const text = sharedStripComments(fs.readFileSync(path.join(ROOT, rel), "utf8"));
    /** 记一条命中：`at` 是这一段类串在文件里的起点，行号按它算。 */
    const push = (row) =>
      findings.push({
        file: rel,
        line: lineOf(text, row.at),
        tag: row.tag,
        variant: row.variant ?? null,
        ...row,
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
