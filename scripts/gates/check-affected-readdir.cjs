#!/usr/bin/env node
/**
 * check-affected-readdir.cjs —— 「readdir 真的在遍历仓库子树 ⇒ 必须写 @affected-source」（ISSUE 7181）。
 *
 * 受影响用例层的图只看静态 import + 用例文件头的 `// @affected-source <路径>` 显式声明
 * （`scripts/affected-tests/affected-tests.mjs` ⑥）。一批门禁型用例在运行期用 `readdirSync`
 * 遍历仓库源码目录（src / scripts / docs / tests …）再对全树断言 —— 静态 import 图看不见
 * 这种消费：改了被扫目录里的文件，这份用例不会被拉进「受影响用例」那一格，漂移要等全量档
 * 才暴露（立案现场即台账 E1：88+ 份 readdir 用例只有个位数写了声明）。
 *
 * 判形（解析的是「readdir 的目标」，不是「文件里出现过目录字面量」—— 后者会把
 * 「readdir 只走沙盒、单读两个仓库文件」的用例也卷进来）：
 *   ① 逐个 `readdirSync(expr)` / `readdir(expr)` 调用点解析 expr 的归属：
 *      · expr 的根标识符由 `process.cwd()` / `resolve(<dirname>, "..")` / `fileURLToPath(URL(".."))`
 *        / 名为 `REPO_ROOT` 的定义来 ⇒ 仓库根锚；由 `mkdtemp`/`tmpdir` 来 ⇒ 沙盒（放行）；
 *      · 锚后面跟的第一段目录字面量是仓库真实顶层目录 ⇒ 该目录被遍历；
 *      · 根锚直接 readdir（`readdirSync(process.cwd())`、`.`）⇒「数根目录清单」，不判（见下）。
 *   ② 遍历辅助函数（`function walk(dir){ readdirSync(dir) }`）跟一层调用点解析参数。
 *   ③ 命中的每个目录必须被文件里某条 `// @affected-source <目录>/`（或整仓 `.`）覆盖。
 *
 * 刻意不判（写清的边界，宁漏不误报）：
 *   · 「数仓库根清单」型（判根目录里有没有杂物文件）—— 触发器是根布局，没有对应子树声明可写；
 *   · 变量多跳传递 / 运行时拼目录名 —— 静态认不出即放行（漏的是个别，误报的判据活不过一次评审）；
 *   · 单文件 readFileSync 的依赖 —— 那是图里 ④「整串字面量」一档的事，不归本判据。
 *   · 带 `affected-readdir:ignore` 标记的文件整份豁免 —— 判据自己的用例把
 *     `readdirSync(join(ROOT, "src"))` 当夹具字符串（是被测样本，不是真遍历），
 *     需显式豁免（同 `issue-refs:allow`：谁碰谁定性，留痕在文件里）。
 *
 * 三态退码：0 通过；1 命中（列文件 + 缺的目录）；2 fail-closed（tests 目录读不到 —— 不冒充绿）。
 * `--staged` 只判本次暂存触及的 tests/**（钩子档）；全档逐份判。
 */
const fs = require("node:fs");
const path = require("node:path");

const { skipUnlessStagedTouches } = require("./gate-scan-read.cjs");
const { scriptArgs } = require("../lib/cli.mjs");

const ROOT = path.resolve(__dirname, "..", "..");
const TAG = "[affected-readdir]";

/** 候选顶层目录：与仓库实际存在的顶层目录求交（防把 `src/app` 的 `app` 当成顶层）。 */
const TOP_CANDIDATES = [
  ".githooks",
  ".storybook",
  "docs",
  "e2e",
  "public",
  "scripts",
  "src",
  "tests",
  "tools",
];

function liveTops() {
  return TOP_CANDIDATES.filter((t) => fs.existsSync(path.join(ROOT, t)));
}

/**
 * 解析一份用例文本里 readdir 遍历到的仓库顶层目录。
 *
 * @param {string} text 用例源码
 * @param {Set<string>} tops 允许判定的顶层目录名单（真实在仓的）
 * @returns {{ scanned: Set<string>, wholeRoot: boolean, declared: Array<string> }}
 */
function scanReaddirTargets(text, tops) {
  const lines = text.split("\n");
  const repoVars = new Set();
  const sandboxVars = new Set();
  /** 变量 → 它对应的顶层目录（`const SRC = join(ROOT, "src")`）。 */
  const varTop = new Map();
  for (const line of lines) {
    const m = /(?:const|let)\s+(?<name>[A-Za-z_$][\w$]*)\s*=\s*(?<rhs>[^\n]+)/.exec(line);
    if (!m) {
      continue;
    }
    const name = m.groups?.["name"] ?? "";
    const rhs = m.groups?.["rhs"] ?? "";
    if (sandboxVars.has(name)) {
      /* 同名变量先被沙盒占用过（`let root = mkdtemp…`）：不翻案成仓库锚。 */
      continue;
    }
    if (/mkdtemp|tmpdir/.test(rhs)) {
      sandboxVars.add(name);
      continue;
    }
    /** @param {string} expr @returns {string} */
    const firstSegOf = (expr) => {
      for (const sm of expr.matchAll(/["'](?<seg>[\w.-]+)["']/g)) {
        const seg = sm.groups?.["seg"] ?? "";
        if (TOP_CANDIDATES.includes(seg)) {
          return seg;
        }
      }
      return "";
    };
    if (
      /process\.cwd\(\)/.test(rhs) ||
      (/resolve\(|fileURLToPath\(/.test(rhs) && /__dirname|import\.meta|["']\.\.["']/.test(rhs)) ||
      /^(?:REPO_ROOT|repoRoot)$/.test(name)
    ) {
      repoVars.add(name);
      const seg = firstSegOf(rhs);
      if (tops.has(seg)) {
        varTop.set(name, seg);
      }
      continue;
    }
    const dm = /(?:path\.|fs\.)?(?:join|resolve)\(\s*(?<base>process\.cwd\(\)|[\w$.]+)/.exec(rhs);
    const rawBase = dm?.groups?.["base"] ?? "";
    const base = rawBase === "process.cwd()" ? "__CWD__" : rawBase;
    if (base === "__CWD__") {
      repoVars.add(base);
    }
    if (repoVars.has(base) || varTop.has(base)) {
      repoVars.add(name);
      const seg = firstSegOf(rhs);
      varTop.set(name, varTop.has(base) ? String(varTop.get(base)) : seg);
    }
  }

  /** 顶层目录名字面量数组（`const SCAN_ROOTS = ["src","tests"]`）：以它为循环根的遍历算命中。
   *
   * 量词形态刻意**互斥**（CodeQL js/redos 告警 26 的现场）：旧形 `(?:"[\w.-]+"\s*,?\s*)+`
   * 里 `,"` 可拆可吞的空白让同一输入存在指数多种切分（长 `\t"-"` 串不闭合时回溯爆开）；
   * 现在每个重复单元必须以逗号收尾、结尾单独一个无逗号项 —— 相邻迭代消费字符互斥，无歧义切分。 */
  const arrayRoots = new Map();
  for (const am of text.matchAll(
    /(?:const|let)[ \t]+(?<n>\w+)[ \t]*=[ \t]*\[[ \t]*(?<items>(?:"[\w.-]+"[ \t]*,[ \t]*)*"[\w.-]+"[ \t]*)\]/g,
  )) {
    const items = [...(am.groups?.["items"] ?? "").matchAll(/"(?<w>[\w.-]+)"/g)].map(
      (x) => x.groups?.["w"] ?? "",
    );
    const dirTops = items.filter((s) => tops.has(s));
    if (dirTops.length > 0 && dirTops.length === items.length) {
      arrayRoots.set(am.groups?.["n"] ?? "", dirTops);
    }
  }
  const loopVars = new Map();
  for (const lm of text.matchAll(
    /for\s*\(\s*(?:const|let)\s+(?<v>\w+)\s+(?:of|in)\s+(?<a>[\w$.[\]]+)\s*\)/g,
  )) {
    const arrName = (lm.groups?.["a"] ?? "").replace(/\[.*$/, "").trim();
    if (arrayRoots.has(arrName)) {
      loopVars.set(lm.groups?.["v"] ?? "", arrName);
    }
  }

  /** 解析一个路径表达式：返回顶层目录名、"ROOT"（整仓根清单）、"*数组名" 或 ""（不认识）。 */
  /** @param {string} raw @returns {string} */
  const resolveTop = (raw) => {
    const e = raw.trim();
    if (e === "") {
      return "";
    }
    if (/^["']\.["']$/.test(e)) {
      return "ROOT";
    }
    /* join/resolve 外壳：拆第一段与其余。 */
    const jm = /^(?:path\.|fs\.)?(?:join|resolve)\(\s*(?<rest>.*)$/s.exec(e);
    const body = jm ? (jm.groups?.["rest"] ?? "") : e;
    const commaAt = (() => {
      if (!jm) {
        return -1;
      }
      let d = 0;
      for (let k = 0; k < body.length; k += 1) {
        const ch = body[k];
        if (ch === "(") {
          d += 1;
        } else if (ch === ")") {
          if (d === 0) {
            return k;
          }
          d -= 1;
        } else if (ch === "," && d === 0) {
          return k;
        }
      }
      return -1;
    })();
    const head = jm ? (commaAt === -1 ? body : body.slice(0, commaAt)).trim() : body;
    const tail = jm
      ? commaAt === -1 || body.length <= commaAt + 1
        ? ""
        : body.slice(commaAt + 1)
      : "";
    const idm = /^(?:path\.)?(?<v>[A-Za-z_$][\w$]*)/.exec(head);
    const v = idm?.groups?.["v"] ?? "";
    const scope = tail === "" ? head : tail;
    const lit = /["'](?<seg>[\w.-]+)["']/.exec(scope)?.groups?.["seg"] ?? "";
    const bareIdent =
      /(?<id>[A-Za-z_$][\w$]*)/.exec(scope.replaceAll(/"[^"]*"/g, ""))?.groups?.["id"] ?? "";
    /** @param {string} name @returns {string} */
    const classify = (name) => {
      if (name === "" || sandboxVars.has(name)) {
        return "";
      }
      if (varTop.has(name)) {
        const t = varTop.get(name);
        return typeof t === "string" && tops.has(t) ? t : "ROOT";
      }
      if (repoVars.has(name) || name === "process.cwd") {
        return "ANCHOR";
      }
      return "";
    };
    const isCwdHead = head.startsWith("process.cwd()");
    const kind = isCwdHead ? "ANCHOR" : classify(v);
    if (kind === "") {
      /* 纯字面量：readdirSync("src")。 */
      const litOnly = /["'](?<seg>[\w.-]+)["']/.exec(head)?.groups?.["seg"] ?? "";
      return litOnly !== "" && tops.has(litOnly) ? litOnly : "";
    }
    if (kind !== "ANCHOR") {
      return kind;
    }
    if (lit !== "" && tops.has(lit)) {
      return lit;
    }
    const loopArr = loopVars.get(bareIdent);
    if (loopArr !== undefined) {
      return `*${loopArr}`;
    }
    return "ROOT";
  };

  const scanned = new Set();
  let wholeRoot = false;
  /** 取 `fn(` 之后第一个实参（带括号深度跟踪，兼容 `join(process.cwd(), "src")` 这类嵌套）。 */
  /** @param {string} fnName @returns {Array<string>} */
  const firstCallArgs = (fnName) => {
    const out = [];
    const needle = `${fnName}(`;
    let at = text.indexOf(needle);
    while (at !== -1) {
      let i = at + needle.length;
      let depth = 1;
      let arg = "";
      while (i < text.length && depth > 0) {
        const ch = text[i];
        if (ch === "(") {
          depth += 1;
        } else if (ch === ")") {
          depth -= 1;
          if (depth === 0) {
            break;
          }
        } else if (ch === "," && depth === 1) {
          break;
        }
        arg += ch;
        i += 1;
      }
      out.push(arg);
      at = text.indexOf(needle, at + needle.length);
    }
    return out;
  };
  /** @param {string} expr */
  const note = (expr) => {
    const t = resolveTop(expr);
    if (t === "ROOT") {
      wholeRoot = true;
    } else if (t.startsWith("*")) {
      for (const top of arrayRoots.get(t.slice(1)) ?? []) {
        scanned.add(top);
      }
    } else if (t !== "") {
      scanned.add(t);
    }
  };
  /** 深度感知地抽出所有 `readdir(`/`readdirSync(` 的首个实参（兼容 `readdirSync(process.cwd())` 里嵌套的括号）。 */
  /** @param {string} src @returns {Array<string>} */
  const readdirFirstArgs = (src) => {
    const out = [];
    for (const hit of src.matchAll(/readdir(?:Sync)?\s*\(/g)) {
      let i = hit.index + hit[0].length;
      let depth = 1;
      let arg = "";
      while (i < src.length && depth > 0) {
        const ch = src[i];
        if (ch === "(") {
          depth += 1;
        } else if (ch === ")") {
          depth -= 1;
          if (depth === 0) {
            break;
          }
        } else if (ch === "," && depth === 1) {
          break;
        }
        arg += ch;
        i += 1;
      }
      out.push(arg);
    }
    return out;
  };
  for (const argExpr of readdirFirstArgs(text)) {
    note(argExpr);
  }
  /* 遍历辅助函数（`function walk(dir){readdirSync(dir)}` 或 `const walk=(dir)=>{...}`，
   *  含「readdir(join(dir,…)) 递归下钻」一形）：跟一层调用点解析参数。 */
  const helperRe =
    /(?:function\s+(?<fn>[A-Za-z_$][\w$]*)\s*\(\s*(?<ps>[A-Za-z_$][\w$]*[^)]*)\)|const\s+(?<fn2>[A-Za-z_$][\w$]*)\s*=\s*\(\s*(?<ps2>[A-Za-z_$][\w$]*[^)]*)\)\s*(?::[^=]{0,120}?)?=>)\s*(?::[^{]{0,160})?\{(?<body>[\s\S]{0,900}?)\n\s*\}/g;
  for (const fm of text.matchAll(helperRe)) {
    const fn = fm.groups?.["fn"] ?? fm.groups?.["fn2"] ?? "";
    const psRaw = fm.groups?.["ps"] ?? fm.groups?.["ps2"] ?? "";
    const p = /^\s*(?<first>[A-Za-z_$][\w$]*)/.exec(psRaw)?.groups?.["first"] ?? "";
    const body = fm.groups?.["body"] ?? "";
    if (fn === "" || p === "") {
      continue;
    }
    if (
      !new RegExp(
        String.raw`readdir(?:Sync)?\(\s*(?:path\.|fs\.)?(?:join|resolve\()?(?:path\.)?${p.replaceAll("$", "$$")}\b`,
      ).test(body)
    ) {
      continue;
    }
    for (const argExpr of firstCallArgs(fn)) {
      note(argExpr);
    }
  }
  const declared = [...text.matchAll(/^\s*\/\/\s*@affected-source\s+(?<p>[^\s]+)\s*$/gm)].map(
    (x) => x.groups?.["p"] ?? "",
  );
  return { scanned, wholeRoot, declared };
}

/**
 * 判一份用例：返回问题列表（空 = 通过）。
 * 文件含 `affected-readdir:ignore` 标记即整份跳过 —— 判据自己的用例里带着
 * `readdirSync(join(ROOT, "src"))` 这类**夹具字符串**（是被测样本，不是真遍历），
 * 需要显式豁免（口径同 `issue-refs:allow`：谁碰谁定性，留痕在文件里）。
 * @param {string} rel 仓库相对路径 @param {string} text @param {Set<string>} tops
 */
function judgeFileText(rel, text, tops = new Set(liveTops())) {
  if (text.includes("affected-readdir:ignore")) {
    return [];
  }
  const { scanned, declared } = scanReaddirTargets(text, tops);
  if (scanned.size === 0) {
    return [];
  }
  /** @param {string} top @returns {boolean} */
  const covered = (top) =>
    declared.some((p) => /^\.[/\\]?$/.test(p) || p.replace(/[\\/]+$/, "") === top);
  const missing = [...scanned].filter((top) => !covered(top)).sort();
  if (missing.length === 0) {
    return [];
  }
  return [
    `${rel} 用 readdir 遍历仓库目录 ${[...scanned].sort().join(", ")}，但声明没覆盖：${missing.map((t) => `缺 \`// @affected-source ${t}/\``).join("；")}（静态 import 图看不见运行期遍历 —— 不声明，改了被扫目录这份用例不会进「受影响用例」那一格）`,
  ];
}

/** 全档。@returns {{ problems: Array<string>, unreadable: boolean }} */
function judgeAll() {
  const dir = path.join(ROOT, "tests");
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return { problems: [], unreadable: true };
  }
  const tops = new Set(liveTops());
  const problems = [];
  for (const name of names) {
    if (!/\.test\.tsx?$/.test(name)) {
      continue;
    }
    const rel = `tests/${name}`;
    let text;
    try {
      text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    } catch {
      problems.push(`${rel} 读不到 —— fail-closed，不当作通过`);
      continue;
    }
    problems.push(...judgeFileText(rel, text, tops));
  }
  return { problems, unreadable: false };
}

function main() {
  const staged = scriptArgs().includes("--staged");
  if (staged) {
    /* 未触及 tests/** ⇒ 内部 exit 0；fail-closed 读不到暂存清单 ⇒ 内部 exit 2；
     * 返回 false = 触及了，继续判（同 check-non-null-assertions 的调用形）。 */
    skipUnlessStagedTouches({ roots: ["tests"], tag: TAG });
  }
  const { problems, unreadable } = judgeAll();
  if (unreadable) {
    console.error(`${TAG} ✗ 读不到 tests/ —— 这一格没跑，不冒充绿。`);
    return 2;
  }
  if (problems.length > 0) {
    for (const p of problems) {
      console.error(`${TAG} ✗ ${p}`);
    }
    console.error(
      `${TAG} 合计 ${problems.length} 份。修法：在文件头按真实被遍历的目录补 \`// @affected-source <顶层目录>/\`；` +
        "只走沙盒（mkdtemp/tmpdir）的不用写；「数仓库根清单」那一形刻意不判。",
    );
    return 1;
  }
  console.log(`${TAG} ✓ 没有「readdir 遍历仓库子树却未声明」的用例`);
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = { judgeAll, judgeFileText, scanReaddirTargets };
