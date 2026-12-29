/**
 * function-length-scan.cjs —— 函数长度扫描器的解析部分（供 check-function-length.cjs 调用，
 * 自己不判成败）。
 *
 * 识别形态：`function f(...) {`、`export async function f(...) {`、`const f = (...) => {`、
 * `const f = async (...) => {` 与匿名块体（IIFE / 回调 / 闭包）；用括号配对定位函数尾，
 * 字符串 / 模板 / 注释里的括号不参与配对，TSX 里不配平的 `<` `>` 同样不参与。
 */

/**
 * @typedef {{ decl: number, body: number, name: string | null }} FunctionHead
 * @typedef {{ line: number, name: string, lines: number, start: number, end: number, named: boolean }} FunctionInfo
 */

/** 具名函数头的开头：签名可能跨行，函数体 `{` 由 findBodyBrace 向后配平 `()` 找。 */
const NAMED_HEAD_RE =
  /(?:^|[\s;{}()])(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(?<name>[A-Za-z_$][\w$]*)\s*[(<]/;
/** `const f = (` / `const f = async (` / `const f: T = function (` 三种赋值形态。 */
const ASSIGN_HEAD_RE =
  /(?:^|[\s;{}()])(?:export\s+)?const\s+(?<name>[A-Za-z_$][\w$]*)\s*(?::[^=\n]*?)?=\s*(?:async\s*)?(?:\(\s*\)|\([^()\n]*\)\s*(?::[^=\n]*?)?=>|function\b)/;

/**
 * 每行结束时的括号深度（从文件起始累计），只配 `()` `{}` `[]`，跳过字符串 / 模板 / 注释。
 * @param {string[]} lines
 * @returns {number[]}
 */
function bracketDepths(lines) {
  /** @type {number[]} */
  const depthAtLine = Array.from({ length: lines.length }, () => 0);
  let depth = 0;
  let inBlock = false;
  let inTemplate = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    /** @type {string | null} */
    let inStr = null;
    for (let j = 0; j < line.length; j++) {
      const ch = line[j] ?? "";
      const nx = line[j + 1] ?? "";
      if (inBlock) {
        if (ch === "*" && nx === "/") {
          inBlock = false;
          j++;
        }
        continue;
      }
      if (inTemplate > 0) {
        if (ch === "\\") {
          j++;
          continue;
        }
        if (ch === "`") {
          inTemplate--;
        }
        continue;
      }
      if (inStr) {
        if (ch === "\\") {
          j++;
          continue;
        }
        if (ch === inStr) {
          inStr = null;
        }
        continue;
      }
      if (ch === "/" && nx === "/") {
        break;
      }
      if (ch === "/" && nx === "*") {
        inBlock = true;
        j++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inStr = ch;
        continue;
      }
      if (ch === "`") {
        inTemplate++;
        continue;
      }
      if (ch === "{" || ch === "(" || ch === "[") {
        depth++;
      } else if (ch === "}" || ch === ")" || ch === "]") {
        depth--;
      }
    }
    depthAtLine[i] = depth;
  }
  return depthAtLine;
}

/**
 * 中文、字符串、模板与注释里的 `=>` / `function` / `const x = (` 会误报：
 * 采集前把它们按字符换成空格，保留长度与列号，行号不受影响。
 * @param {string[]} lines
 * @returns {string[]}
 */
function stripNonCode(lines) {
  /** @type {string[]} */
  const out = [];
  let inBlock = false;
  let inTemplate = 0;
  for (const line of lines) {
    let res = "";
    /** @type {string | null} */
    let inStr = null;
    for (let j = 0; j < line.length; j++) {
      const ch = line[j] ?? "";
      const nx = line[j + 1] ?? "";
      if (inBlock) {
        if (ch === "*" && nx === "/") {
          inBlock = false;
          j++;
        }
        res += "  ";
        continue;
      }
      if (inTemplate > 0) {
        if (ch === "\\") {
          j++;
          res += "  ";
          continue;
        }
        if (ch === "`") {
          inTemplate--;
        }
        res += " ";
        continue;
      }
      if (inStr) {
        if (ch === "\\") {
          j++;
          res += "  ";
          continue;
        }
        if (ch === inStr) {
          inStr = null;
        }
        res += " ";
        continue;
      }
      if (ch === "/" && nx === "/") {
        res += " ".repeat(line.length - j);
        break;
      }
      if (ch === "/" && nx === "*") {
        inBlock = true;
        j++;
        res += "  ";
        continue;
      }
      if (ch === '"' || ch === "'") {
        inStr = ch;
        res += " ";
        continue;
      }
      if (ch === "`") {
        inTemplate++;
        res += " ";
        continue;
      }
      res += ch;
    }
    out.push(res);
  }
  return out;
}

/**
 * 从 (line, col) 处的 `(` 起配平，返回紧跟其后的函数体 `{` 坐标；找不到返回 null。
 * @param {string[]} codeLines
 * @param {number} line
 * @param {number} col
 * @returns {{ line: number, col: number } | null}
 */
function findBodyBrace(codeLines, line, col) {
  let depth = 0;
  let seenClose = false;
  for (let i = line; i < codeLines.length; i++) {
    const text = codeLines[i] ?? "";
    for (let j = i === line ? col : 0; j < text.length; j++) {
      const ch = text[j] ?? "";
      if (ch === "(" || ch === "[") {
        depth++;
      } else if (ch === ")" || ch === "]") {
        depth--;
        if (ch === ")") {
          seenClose = true;
        }
      } else if (depth <= 0 && ch === "{") {
        return seenClose ? { line: i, col: j } : null;
      } else if (depth < 0) {
        return null;
      }
    }
  }
  return null;
}

/**
 * 找出一行里所有匿名块体：`=> {` 与无名字的 `function (…) {`。
 * @param {string[]} codeLines
 * @param {number} i
 * @returns {FunctionHead[]}
 */
function findAnonHeads(codeLines, i) {
  const text = codeLines[i] ?? "";
  /** @type {FunctionHead[]} */
  const heads = [];
  const arrow = /=>\s*\{/g;
  while (arrow.exec(text) !== null) {
    heads.push({ decl: i, body: i, name: null });
  }
  const fnAnon = /(?:^|[\s(=,:;[{])(?:async\s+)?function\s*\(/g;
  for (let m = fnAnon.exec(text); m !== null; m = fnAnon.exec(text)) {
    const brace = findBodyBrace(codeLines, i, m.index + m[0].length - 1);
    if (brace) {
      heads.push({ decl: i, body: brace.line, name: null });
    }
  }
  return heads;
}

/**
 * 扫描一个文件里的全部函数头。具名头的签名区间不再参与匿名识别。
 * @param {string[]} codeLines
 * @returns {FunctionHead[]}
 */
function collectHeads(codeLines) {
  /** @type {Map<number, FunctionHead>} */
  const byPos = new Map();
  /**
   * @param {FunctionHead} h
   */
  const push = (h) => {
    const key = h.body;
    const prev = byPos.get(key);
    if (!prev) {
      byPos.set(key, h);
      return;
    }
    if (prev.name && !h.name) {
      return;
    }
    byPos.set(key, {
      decl: Math.min(prev.decl, h.decl),
      body: h.body,
      name: h.name ?? prev.name,
    });
  };
  for (let i = 0; i < codeLines.length; i++) {
    const line = codeLines[i] ?? "";
    let namedEnd = -1;
    for (const re of [NAMED_HEAD_RE, ASSIGN_HEAD_RE]) {
      const m = re.exec(line);
      if (!m) {
        continue;
      }
      const parenAt = line.indexOf("(", m.index + m[0].length - 1);
      const brace = findBodyBrace(codeLines, i, parenAt === -1 ? 0 : parenAt);
      if (!brace) {
        continue;
      }
      push({ decl: i, body: brace.line, name: m.groups?.["name"] ?? null });
      namedEnd = brace.line;
      break;
    }
    for (const h of findAnonHeads(codeLines, i)) {
      if (namedEnd >= i && h.body <= namedEnd) {
        continue;
      }
      push(h);
    }
  }
  return [...byPos.values()].sort((a, b) => a.decl - b.decl || a.body - b.body);
}

/**
 * 扫描一个文件里的全部函数（含匿名块体），按声明顺序返回；嵌套两层各报一条。
 * @param {string} source
 * @returns {FunctionInfo[]}
 */
function scanFunctions(source) {
  const lines = source.split("\n");
  const codeLines = stripNonCode(lines);
  const depthAtLine = bracketDepths(lines);
  /** @type {FunctionInfo[]} */
  const rows = [];

  for (const head of collectHeads(codeLines)) {
    const bodyDepth = depthAtLine[head.body];
    if (bodyDepth === undefined) {
      continue;
    }
    let end = -1;
    for (let j = head.body; j < lines.length; j++) {
      const d = depthAtLine[j];
      if (d !== undefined && d < bodyDepth) {
        end = j;
        break;
      }
    }
    if (end < 0) {
      continue;
    }
    rows.push({
      line: head.decl + 1,
      name: head.name ?? "(匿名块体)",
      lines: end - head.decl + 1,
      start: head.decl,
      end,
      named: head.name !== null,
    });
  }

  rows.sort((a, b) => a.start - b.start || b.lines - a.lines);
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {FunctionInfo[]} */
  const kept = [];
  for (const f of rows) {
    const key = `${f.start}:${f.end}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    kept.push(f);
  }
  return kept;
}

module.exports = { scanFunctions };
