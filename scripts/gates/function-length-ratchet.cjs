/**
 * function-length-ratchet.cjs —— 函数目标值与存量增长棘轮的纯判据 + git 读数
 * （供 check-function-length.cjs 调用，自己不判成败）。
 *
 * 口径：新写的函数 ≤ 目标值（由调用方传入，当前 200 行）；合并基线里已经超过目标值的函数，
 * 被本次改动碰到时不得比基线更长。函数按「文件 + 名字 + 首次出现序号」对位，对不上的按新函数判。
 */
const { spawnSync } = require("node:child_process");

/**
 * @typedef {{ line: number, name: string, lines: number, start: number, end: number, named: boolean }} FunctionInfo
 * @typedef {{ rel: string, name: string, line: number, kind: "new" | "growth", base: number, now: number }} FunctionViolation
 */

/**
 * 按「名字 + 首次出现序号」给函数排序位：同名函数按声明顺序编号。
 * @param {FunctionInfo[]} functions
 * @returns {Map<string, FunctionInfo>}
 */
function keyedFunctions(functions) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  /** @type {Map<string, FunctionInfo>} */
  const out = new Map();
  for (const fn of functions) {
    const n = (counts.get(fn.name) ?? 0) + 1;
    counts.set(fn.name, n);
    out.set(`${fn.name}#${n}`, fn);
  }
  return out;
}

/**
 * 函数是否被本次新增行碰到（新增行落在函数的声明行..尾行之间）。
 * addedLines 为 null 时（git diff 取不到但文件在改动面里）按碰到处理。
 * @param {FunctionInfo} fn
 * @param {Set<number> | null} addedLines
 * @returns {boolean}
 */
function touchedBy(fn, addedLines) {
  if (addedLines === null) {
    return true;
  }
  const endLine = fn.end + 1;
  for (const line of addedLines) {
    if (line >= fn.line && line <= endLine) {
      return true;
    }
  }
  return false;
}

/**
 * 判一个文件的函数目标值 / 增长棘轮。
 * @param {{ rel: string, currentFns: FunctionInfo[], baseFns: FunctionInfo[], addedLines: Set<number> | null, targetLines: number }} input
 * @returns {FunctionViolation[]}
 */
function judgeFunctionTargets({ rel, currentFns, baseFns, addedLines, targetLines }) {
  const baseByKey = keyedFunctions(baseFns);
  const currentKeys = keyedFunctions(currentFns);
  /** @type {FunctionViolation[]} */
  const out = [];
  for (const [key, fn] of currentKeys) {
    const base = baseByKey.get(key);
    if (!base) {
      if (fn.lines > targetLines) {
        out.push({ rel, name: fn.name, line: fn.line, kind: "new", base: 0, now: fn.lines });
      }
      continue;
    }
    if (base.lines > targetLines && touchedBy(fn, addedLines) && fn.lines > base.lines) {
      out.push({
        rel,
        name: fn.name,
        line: fn.line,
        kind: "growth",
        base: base.lines,
        now: fn.lines,
      });
    }
  }
  out.sort((a, b) => a.line - b.line || a.name.localeCompare(b.name));
  return out;
}

/**
 * 从 `git diff --unified=0` 的输出里取新侧新增行号（1 起始）。
 * @param {string} diffText
 * @returns {Set<number>}
 */
function parseAddedLines(diffText) {
  /** @type {Set<number>} */
  const added = new Set();
  for (const line of String(diffText).split(/\r?\n/)) {
    const m = /^@@ -\d+(?:,\d+)? \+(?<start>\d+)(?:,(?<count>\d+))? @@/.exec(line);
    if (!m?.groups) {
      continue;
    }
    const start = Number(m.groups["start"]);
    const count = m.groups["count"] === undefined ? 1 : Number(m.groups["count"]);
    for (let i = 0; i < count; i++) {
      added.add(start + i);
    }
  }
  return added;
}

/**
 * 合并基线里该文件的内容；文件在基线不存在（新文件）或 git 读不到时返回 null。
 * @param {string} baseRef
 * @param {string} rel
 * @param {string} [root]
 * @returns {string | null}
 */
function readBaseContent(baseRef, rel, root = process.cwd()) {
  const res = spawnSync("git", ["show", `${baseRef}:${rel}`], {
    cwd: root,
    encoding: "utf8",
    timeout: 15_000,
  });
  if (res.status !== 0) {
    return null;
  }
  return String(res.stdout);
}

/**
 * 相对合并基线，该文件的新增行号集合（1 起始）；取不到返回 null。
 * @param {string} baseRef
 * @param {string} rel
 * @param {string} [root]
 * @returns {Set<number> | null}
 */
function addedLineNumbers(baseRef, rel, root = process.cwd()) {
  const res = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "diff", "--unified=0", "--no-color", baseRef, "--", rel],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  if (res.status !== 0) {
    return null;
  }
  return parseAddedLines(String(res.stdout));
}

module.exports = { addedLineNumbers, judgeFunctionTargets, parseAddedLines, readBaseContent };
