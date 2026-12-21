#!/usr/bin/env node
/**
 * check-function-complexity.cjs —— 函数复杂度判据：**圈复杂度 / 嵌套深度 / 参数个数**（规范 §19.2 第 2 条）。
 *
 * ## 它判什么
 *
 * 对 `src/**`（非测试）里每个**带块体的函数**算三件事：
 *   · **圈复杂度** = 1 + 下列各 +1：`if` / `for` / `for-in` / `for-of` / `while` / `do` /
 *     `case`（每个非 `default` 的 case）/ `catch` / `?:` / `&&` / `||` / `??`。
 *     嵌套函数各自算（不进外层）—— 与 ESLint `complexity` 的同一条边界。
 *   · **嵌套深度** = 控制流语句（if / 循环 / switch / catch）的最大嵌套层数；
 *     `else if` 是 `else` 里的 if，按**同层**算（不因写法是 else 链而虚增）。
 *   · **参数个数** = 形参个数（解构算一个）。
 * 阈值：`MAX_COMPLEXITY` = 15、`MAX_NESTING_DEPTH` = 4、`MAX_PARAMS` = 5（违规判「**大于**」，
 * 等于阈值不红）。三个常量与 `scripts/gates/.gate-thresholds.json` 同批登记。
 *
 * ## 判决面：只判**改动到的**函数，全量档只出读数
 *
 * 全仓 `src/**` 实测（读数由 `--report` 现算）：16172 个函数里圈复杂度 > 15 的约 300 个 ——
 * 存量不为零的判据不能做成「全量即红」（那样永远红）。所以：
 *   · `--staged`（钩子档）：函数**行区间与本次暂存的新增行有交集**才判——新写的函数整个区间都在
 *     新增行里，改过的函数至少有一行在；没动到的存量函数不判（不产生噪音）。
 *   · 全量档（不带旗标；聚合档在平台剥掉 `--staged` 后跑的就是它）：**只出分布读数、恒退 0**。
 *     分布读数用来定阈值与排存量（P50 / P90 / P95 / P99）。
 *   · `--report`：同全量档的读数（单条脚本的盘点动作）。
 *
 * ## 用法
 *
 *   node scripts/gates/check-function-complexity.cjs --staged   # 钩子档（聚合档 D0 里以 --staged 调）
 *   node scripts/gates/check-function-complexity.cjs --report   # 分布读数
 *   node scripts/gates/check-function-complexity.cjs            # 全量档 = 读数（不判红）
 * 退出码：0 通过 / 读数；1 改动到的函数超过阈值；2 输入面取不到（不构成结论）。
 */
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");

/** 圈复杂度上限（> 即违规）。 */
const MAX_COMPLEXITY = 15;
/** 控制流嵌套深度上限（> 即违规）。 */
const MAX_NESTING_DEPTH = 4;
/** 形参个数上限（> 即违规；与 oxlint `eslint/max-params` 的 5 同值）。 */
const MAX_PARAMS = 5;

/** @returns {typeof import("typescript")} */
function tsLib() {
  return require("typescript");
}

/**
 * 算一个函数节点的三项指标。**不进入嵌套函数**（它是另一个函数，各自算）。
 *
 * @param {{ body?: import("typescript").Node, parameters: { length: number } }} fnNode 带 `body` 的函数式节点
 * @returns {{complexity: number, depth: number, params: number}}
 */
function measureFunction(fnNode) {
  const ts = tsLib();
  const decisionOps = new Set([
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken,
  ]);
  let complexity = 1;
  let depth = 0;
  /** @param {number} d */
  const bump = (d) => {
    if (d > depth) {
      depth = d;
    }
  };
  const self = /** @type {unknown} */ (fnNode);
  /** @param {import("typescript").Node} n @param {number} d */
  const walk = (n, d) => {
    if (ts.isFunctionLike(n) && /** @type {unknown} */ (n) !== self) {
      return;
    }
    if (ts.isIfStatement(n)) {
      complexity += 1;
      bump(d + 1);
      walk(n.expression, d);
      walk(n.thenStatement, d + 1);
      if (n.elseStatement) {
        if (ts.isIfStatement(n.elseStatement)) {
          walk(n.elseStatement, d);
        } else {
          walk(n.elseStatement, d + 1);
        }
      }
      return;
    }
    if (
      ts.isForStatement(n) ||
      ts.isForInStatement(n) ||
      ts.isForOfStatement(n) ||
      ts.isWhileStatement(n) ||
      ts.isDoStatement(n)
    ) {
      complexity += 1;
      bump(d + 1);
      ts.forEachChild(n, (c) => {
        walk(c, d + 1);
      });
      return;
    }
    if (ts.isSwitchStatement(n)) {
      bump(d + 1);
      for (const clause of n.caseBlock.clauses) {
        if (ts.isCaseClause(clause)) {
          complexity += 1;
        }
        ts.forEachChild(clause, (c) => {
          walk(c, d + 1);
        });
      }
      walk(n.expression, d);
      return;
    }
    if (ts.isCatchClause(n)) {
      complexity += 1;
      bump(d + 1);
      ts.forEachChild(n, (c) => {
        walk(c, d + 1);
      });
      return;
    }
    if (ts.isConditionalExpression(n)) {
      complexity += 1;
      ts.forEachChild(n, (c) => {
        walk(c, d);
      });
      return;
    }
    if (ts.isBinaryExpression(n) && decisionOps.has(n.operatorToken.kind)) {
      complexity += 1;
      ts.forEachChild(n, (c) => {
        walk(c, d);
      });
      return;
    }
    ts.forEachChild(n, (c) => {
      walk(c, d);
    });
  };
  const params = fnNode.parameters.length;
  if (!fnNode.body) {
    return { complexity: 1, depth: 0, params };
  }
  walk(fnNode.body, 0);
  return { complexity, depth, params };
}
/**
 * 给函数起一个可读名字（声明 / 赋值给变量 / 属性 / 方法）；取不到给 `(anonymous)`。
 *
 * @param {{ name?: import("typescript").Node, parent?: import("typescript").Node }} node
 * @returns {string}
 */
function functionName(node) {
  const ts = tsLib();
  if (node.name) {
    try {
      return node.name.getText();
    } catch {
      return "(anonymous)";
    }
  }
  const p = node.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) {
    return p.name.text;
  }
  if (p && ts.isPropertyAssignment(p)) {
    try {
      return p.name.getText();
    } catch {
      return "(anonymous)";
    }
  }
  return "(anonymous)";
}

/**
 * 带块体的函数节点联合类型（`ts.isFunctionLike` 窄化到的是 `SignatureDeclaration`，它没有 `body`）。
 * @typedef {import("typescript").FunctionDeclaration | import("typescript").FunctionExpression | import("typescript").ArrowFunction | import("typescript").MethodDeclaration | import("typescript").ConstructorDeclaration | import("typescript").GetAccessorDeclaration | import("typescript").SetAccessorDeclaration} FnWithBody
 */

/**
 * @param {import("typescript").Node} n
 * @returns {n is FnWithBody}
 */
function isFnWithBody(n) {
  const ts = tsLib();
  return (
    ts.isFunctionDeclaration(n) ||
    ts.isFunctionExpression(n) ||
    ts.isArrowFunction(n) ||
    ts.isMethodDeclaration(n) ||
    ts.isConstructorDeclaration(n) ||
    ts.isGetAccessorDeclaration(n) ||
    ts.isSetAccessorDeclaration(n)
  );
}

/**
 * 一份 `SourceFile` 里所有带块体的函数（按出现顺序），各带行区间与三项指标。
 *
 * @param {import("typescript").SourceFile} sourceFile
 * @returns {Array<{name: string, startLine: number, endLine: number, complexity: number, depth: number, params: number}>}
 */
function functionsIn(sourceFile) {
  const ts = tsLib();
  /** @type {Array<{name: string, startLine: number, endLine: number, complexity: number, depth: number, params: number}>} */
  const out = [];
  /** @param {import("typescript").Node} n */
  const visit = (n) => {
    if (isFnWithBody(n) && n.body) {
      const startLine = sourceFile.getLineAndCharacterOfPosition(n.getStart(sourceFile)).line + 1;
      const endLine = sourceFile.getLineAndCharacterOfPosition(n.getEnd()).line + 1;
      out.push({ name: functionName(n), startLine, endLine, ...measureFunction(n) });
      ts.forEachChild(n, visit);
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(sourceFile);
  return out;
}

/**
 * 判一份文件里**被改动到的**函数：行区间与 `addedLines` 有交集才判；没交集的原样放过。
 *
 * @param {string} rel 仓库相对路径（给报错用）
 * @param {import("typescript").SourceFile} sourceFile
 * @param {Set<number>} addedLines 本次暂存新增行的行号（1 起）
 * @returns {Array<{rel: string, name: string, line: number, bad: string[]}>}
 */
function violationsFor(rel, sourceFile, addedLines) {
  /** @type {Array<{rel: string, name: string, line: number, bad: string[]}>} */
  const hits = [];
  for (const f of functionsIn(sourceFile)) {
    let touched = false;
    for (const l of addedLines) {
      if (l >= f.startLine && l <= f.endLine) {
        touched = true;
        break;
      }
    }
    if (!touched) {
      continue;
    }
    /** @type {string[]} */
    const bad = [];
    if (f.complexity > MAX_COMPLEXITY) {
      bad.push(`圈复杂度 ${f.complexity} > ${MAX_COMPLEXITY}`);
    }
    if (f.depth > MAX_NESTING_DEPTH) {
      bad.push(`嵌套深度 ${f.depth} > ${MAX_NESTING_DEPTH}`);
    }
    if (f.params > MAX_PARAMS) {
      bad.push(`参数 ${f.params} > ${MAX_PARAMS}`);
    }
    if (bad.length > 0) {
      hits.push({ rel, name: f.name, line: f.startLine, bad });
    }
  }
  return hits;
}

/**
 * `git diff --cached -U0` 的新增行（文件 → 行号集合）。取不到返回 `null`（由调用方退 2）。
 *
 * @returns {Map<string, Set<number>> | null}
 */
function stagedAddedLines() {
  let out;
  try {
    out = execFileSync("git", ["diff", "--cached", "-U0", "--no-color", "--diff-filter=ACMR"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
  /** @type {Map<string, Set<number>>} */
  const byFile = new Map();
  let file = "";
  let line = 0;
  for (const raw of out.split("\n")) {
    if (raw.startsWith("+++ ")) {
      const p = raw.slice(4).trim();
      file = p.startsWith("b/") ? p.slice(2) : p;
      line = 0;
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(?<start>\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      line = Number(hunk.groups?.start) - 1;
      continue;
    }
    if (!file) {
      continue;
    }
    if (raw.startsWith("+")) {
      line += 1;
      if (!byFile.has(file)) {
        byFile.set(file, new Set());
      }
      byFile.get(file)?.add(line);
    } else if (!raw.startsWith("-")) {
      line += 1;
    }
  }
  return byFile;
}

/**
 * 百分位（最近秩）。空数组回 0。
 * @param {number[]} arr @param {number} p
 * @returns {number}
 */
function pct(arr, p) {
  if (arr.length === 0) {
    return 0;
  }
  const s = [...arr].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[i] ?? 0;
}

/**
 * 取扫描面的 `SourceFile` 列表：聚合档注入的 `parsed` 可直接用（只取非绝对路径的键，
 * 免得 rel 与 abs 双键重复计数）；单跑时按 `gate-ast-read.cjs` 扫 `src`。
 *
 * @param {Map<string, import("typescript").SourceFile> | undefined} parsed
 * @returns {Array<{rel: string, sourceFile: import("typescript").SourceFile}>}
 */
function collectSources(parsed) {
  /** @type {Array<{rel: string, sourceFile: import("typescript").SourceFile}>} */
  const files = [];
  if (parsed && typeof parsed.get === "function") {
    for (const [k, sf] of parsed) {
      if (typeof k === "string" && !path.isAbsolute(k)) {
        files.push({ rel: k, sourceFile: sf });
      }
    }
    return files;
  }
  const { parseSources } = require("./gate-ast-read.cjs");
  parseSources({
    roots: ["src"],
    root: ROOT,
    perSource: ({ rel, sourceFile }) => files.push({ rel, sourceFile }),
  });
  return files;
}

/**
 * 全量档 / `--report`：只出分布读数，恒退 0。
 * @param {Array<{rel: string, sourceFile: import("typescript").SourceFile}>} files
 * @returns {number}
 */
function report(files) {
  /** @type {number[]} */
  const cc = [];
  /** @type {number[]} */
  const dp = [];
  /** @type {number[]} */
  const pa = [];
  for (const { sourceFile } of files) {
    for (const f of functionsIn(sourceFile)) {
      cc.push(f.complexity);
      dp.push(f.depth);
      pa.push(f.params);
    }
  }
  /** @param {string} label @param {number[]} arr @param {number} max @returns {string} */
  const line = (label, arr, max) => {
    const over = arr.filter((v) => v > max).length;
    return (
      `[fn-complexity] ${label} P50 ${pct(arr, 50)} / P90 ${pct(arr, 90)} / P95 ${pct(arr, 95)} / ` +
      `P99 ${pct(arr, 99)} / 最大 ${arr.length > 0 ? Math.max(...arr) : 0} · >${max} 的 ${over} 个`
    );
  };
  console.log(
    `[fn-complexity] 全量读数（只读不判红——判决面是改动面）：${cc.length} 个函数 / ${files.length} 份文件`,
  );
  console.log(line("圈复杂度", cc, MAX_COMPLEXITY));
  console.log(line("嵌套深度", dp, MAX_NESTING_DEPTH));
  console.log(line("参数个数", pa, MAX_PARAMS));
  return 0;
}

/**
 * 单跑 `--staged`（不经聚合档）：只解析这一份文件。
 * @param {string} rel 仓库相对路径
 * @returns {import("typescript").SourceFile}
 */
function parseOne(rel) {
  const ts = tsLib();
  const text = require("node:fs").readFileSync(path.join(ROOT, rel), "utf8");
  return ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

/**
 * 函数行区间与新增行是否有交集。
 * @param {{ startLine: number, endLine: number }} f
 * @param {Set<number>} lines
 * @returns {boolean}
 */
function touchedBy(f, lines) {
  for (const l of lines) {
    if (l >= f.startLine && l <= f.endLine) {
      return true;
    }
  }
  return false;
}

/**
 * `--staged` 的逐文件判定：只看 `src/` 非测试 ts/tsx，取到 SourceFile（聚合档注入优先，否则单份解析）。
 * @param {Map<string, Set<number>>} added
 * @param {Map<string, import("typescript").SourceFile> | undefined} parsed
 * @returns {{ hits: Array<{rel: string, name: string, line: number, bad: string[]}>, judged: number }}
 */
function collectStaged(added, parsed) {
  /** @type {Array<{rel: string, name: string, line: number, bad: string[]}>} */
  const hits = [];
  let judged = 0;
  for (const [rel, lines] of added) {
    if (!rel.startsWith("src/") || !/\.(?:ts|tsx)$/.test(rel) || /\.test\./.test(rel)) {
      continue;
    }
    let sf = parsed?.get(rel);
    if (!sf) {
      try {
        sf = parseOne(rel);
      } catch {
        continue;
      }
    }
    for (const f of functionsIn(sf)) {
      if (touchedBy(f, lines)) {
        judged += 1;
      }
    }
    hits.push(...violationsFor(rel, sf, lines));
  }
  return { hits, judged };
}

/**
 * @param {Map<string, import("typescript").SourceFile>} [parsed] 聚合档注入的共享解析结果
 * @returns {number} 0 / 1 / 2
 */
function main(parsed) {
  const argv = process.argv.slice(2);
  const staged = argv.includes("--staged");
  if (staged) {
    const added = stagedAddedLines();
    if (added === null) {
      console.error(
        "[fn-complexity] `git diff --cached` 取不到输入面 ⇒ 不构成结论（不是「都合规」）。",
      );
      return 2;
    }
    const { hits, judged } = collectStaged(added, parsed);
    if (hits.length === 0) {
      console.log(
        `[fn-complexity] ✓ 改动到的函数（${judged} 个）都在阈值内（圈复杂度 ≤ ${MAX_COMPLEXITY}、嵌套 ≤ ${MAX_NESTING_DEPTH}、参数 ≤ ${MAX_PARAMS}）。`,
      );
      return 0;
    }
    console.error(
      `[fn-complexity] ✗ 改动到的函数超过复杂度阈值（${hits.length} 处；阈值 圈复杂度 ≤ ${MAX_COMPLEXITY} / 嵌套 ≤ ${MAX_NESTING_DEPTH} / 参数 ≤ ${MAX_PARAMS}）：`,
    );
    for (const h of hits) {
      console.error(`  · ${h.rel}:${h.line} ${h.name} —— ${h.bad.join("；")}`);
    }
    console.error(
      "  修法：按职责拆函数（把分支收进表 / 早返回 / 抽小函数）；不要加禁用、不要抬阈值 —— 阈值与 .gate-thresholds.json 同批。",
    );
    return 1;
  }
  return report(collectSources(parsed));
}

module.exports = {
  main,
  measureFunction,
  functionsIn,
  violationsFor,
  MAX_COMPLEXITY,
  MAX_NESTING_DEPTH,
  MAX_PARAMS,
};

if (require.main === module) {
  process.exit(main());
}
