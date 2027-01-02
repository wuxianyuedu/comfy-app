#!/usr/bin/env node
/**
 * check-failure-path-exit.cjs —— 「失败路径必须有日志与用户可见出口」判据
 *（规范 §19.3 第 6 条 / AGENTS 硬规则 4）。
 *
 * 对 `src/server/**` 与 `src/lib/**`（非测试）的 `CatchClause`，块内满足任一即通过：
 *   · 含 `throw`（重新抛出）；
 *   · 含对日志 / 上报出口的调用（名单只在 `LOG_SINK_PATTERNS` 一处定义）；
 *   · 含 `catch-ignore: <理由>` 标记注释（理由去掉首尾空白后 ≥ `MIN_REASON_CHARS` 个字符）；
 *   · 含「可读错误 / 用户可见出口」的返回：return 的表达式不是静默空值（见 `isSilentReturnArg`）。
 *
 * 只判改动面（`--staged`）时，命中不合规即红；全量档 / `--report` 只出读数，恒退 0。
 *
 * 判决面：
 *   · `--staged`（钩子档）：只判与本次暂存新增行有交集的 catch 块；
 *   · 全量档 / `--report`：存量出读数（不合规总数 + 静默返回处数），恒退 0。
 */
const fs = require("node:fs");
const path = require("node:path");
const { stagedAddedLinesByFile } = require("./gate-scan-read.cjs");
const { scriptArgs } = require("../lib/cli.mjs");

const ROOT = path.resolve(__dirname, "..", "..");
const SCAN_ROOTS = ["src/server", "src/lib"];

/** 标记理由的最短字符数（< 即视为没写清）。 */
const MIN_REASON_CHARS = 12;

/** 标记形状：`catch-ignore: <理由>`。 */
const MARKER_RE = /catch-ignore\s*:\s*(?<reason>[^\n]*)/g;

/** 日志 / 上报出口名单（只在这里定义一处）。 */
const LOG_SINK_PATTERNS = [
  /^(?:console|logger|log|appRuntimeLog|appLog|telemetry|monitor|pino)(?:\.\w+)*\.(?:error|warn|info|debug|log|fatal)$/i,
  /^(?:postAppRuntimeLog|report\w*Error|record\w*Error|notify\w*Error|pushLog|appendLog|writeLog|logError|logWarn|warn\w*)$/,
];

/** @returns {typeof import("typescript")} */
function tsLib() {
  return require("typescript");
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isModuleNotFound(error) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "MODULE_NOT_FOUND"
  );
}

/**
 * @param {import("typescript").SourceFile} sf
 * @param {import("typescript").Node} node
 * @returns {string}
 */
function nodeText(sf, node) {
  return sf.text.slice(node.getStart(sf), node.getEnd());
}

/**
 * @param {import("typescript").SourceFile} sf
 * @param {import("typescript").CallExpression} call
 * @returns {string}
 */
function calleeName(sf, call) {
  const ts = tsLib();
  const e = call.expression;
  if (ts.isIdentifier(e)) {
    return e.text;
  }
  return nodeText(sf, e).replaceAll("?.", ".").replaceAll(/\s+/g, "");
}

/** @param {string} callee @returns {boolean} */
function isLogSink(callee) {
  return LOG_SINK_PATTERNS.some((re) => re.test(callee));
}

/** @param {import("typescript").Block} block @returns {boolean} */
function hasThrow(block) {
  const ts = tsLib();
  let found = false;
  /** @param {import("typescript").Node} n */
  const visit = (n) => {
    if (found) {
      return;
    }
    if (ts.isThrowStatement(n)) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(block, visit);
  return found;
}

/** @param {import("typescript").SourceFile} sf @param {import("typescript").Block} block @returns {boolean} */
function hasLogSinkCall(sf, block) {
  const ts = tsLib();
  let found = false;
  /** @param {import("typescript").Node} n */
  const visit = (n) => {
    if (found) {
      return;
    }
    if (ts.isCallExpression(n) && isLogSink(calleeName(sf, n))) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(block, visit);
  return found;
}

/** @param {string} blockText @returns {string[]} */
function markerReasons(blockText) {
  const ts = tsLib();
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    blockText,
  );
  const reasons = [];
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (
      token !== ts.SyntaxKind.SingleLineCommentTrivia &&
      token !== ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      continue;
    }
    const comment = scanner.getTokenText();
    MARKER_RE.lastIndex = 0;
    let m;
    while ((m = MARKER_RE.exec(comment)) !== null) {
      const raw = m.groups?.["reason"] ?? "";
      reasons.push(raw.replace(/\*+\/\s*$/, "").trim());
    }
  }
  return reasons;
}

/** @param {import("typescript").Node} expr @returns {boolean} */
function isSilentReturnArg(expr) {
  const ts = tsLib();
  if (ts.isParenthesizedExpression(expr)) {
    return isSilentReturnArg(expr.expression);
  }
  if (
    ts.isAsExpression(expr) ||
    ts.isTypeAssertionExpression(expr) ||
    ts.isSatisfiesExpression(expr)
  ) {
    return isSilentReturnArg(expr.expression);
  }
  if (expr.kind === ts.SyntaxKind.NullKeyword) {
    return true;
  }
  if (expr.kind === ts.SyntaxKind.FalseKeyword || expr.kind === ts.SyntaxKind.TrueKeyword) {
    return true;
  }
  if (ts.isIdentifier(expr)) {
    return expr.text === "undefined";
  }
  if (ts.isVoidExpression(expr)) {
    return true;
  }
  if (ts.isNumericLiteral(expr)) {
    return expr.text === "0";
  }
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text === "";
  }
  if (ts.isArrayLiteralExpression(expr)) {
    return expr.elements.length === 0;
  }
  if (ts.isObjectLiteralExpression(expr)) {
    return expr.properties.length === 0;
  }
  return false;
}

/** null=无 return；true=有可读出口；false=全是静默 return。 @param {import("typescript").Block} block @returns {null | boolean} */
function returnExitQuality(block) {
  const ts = tsLib();
  /** @type {boolean[]} */
  const returns = [];
  /** @param {import("typescript").Node} n */
  const visit = (n) => {
    if (ts.isReturnStatement(n)) {
      if (n.expression) {
        returns.push(!isSilentReturnArg(n.expression));
      } else {
        returns.push(false);
      }
      return;
    }
    // 不跨函数边界
    if (ts.isFunctionLike(n)) {
      return;
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(block, visit);
  if (returns.length === 0) {
    return null;
  }
  return returns.some(Boolean);
}

/** @param {import("typescript").SourceFile} sf @param {import("typescript").CatchClause} node */
function analyzeCatch(sf, node) {
  if (hasThrow(node.block)) {
    return { ok: true };
  }
  if (hasLogSinkCall(sf, node.block)) {
    return { ok: true };
  }
  const blockText = nodeText(sf, node.block);
  const reasons = markerReasons(blockText);
  if (reasons.length > 0) {
    if (reasons.some((r) => r.length < MIN_REASON_CHARS)) {
      return {
        ok: false,
        kind: "bad-marker",
        reason: reasons.find((r) => r.length < MIN_REASON_CHARS),
      };
    }
    return { ok: true };
  }
  const q = returnExitQuality(node.block);
  if (q === true) {
    return { ok: true };
  }
  if (q === false) {
    return { ok: false, kind: "silent-return" };
  }
  return { ok: false, kind: "no-exit" };
}

/** @param {import("typescript").SourceFile} sf @returns {import("typescript").CatchClause[]} */
function catchNodes(sf) {
  const ts = tsLib();
  /** @type {import("typescript").CatchClause[]} */
  const out = [];
  /** @param {import("typescript").Node} n */
  const visit = (n) => {
    if (ts.isCatchClause(n)) {
      out.push(n);
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(sf, visit);
  return out;
}

/** @param {string} rel @returns {boolean} */
function inScope(rel) {
  return SCAN_ROOTS.some((root) => rel === root || rel.startsWith(`${root}/`));
}

/** @param {string} rel @returns {boolean} */
function isTestFile(rel) {
  return (
    /\.test\.[cm]?[jt]sx?$/.test(rel) || rel.includes("/__tests__/") || rel.startsWith("tests/")
  );
}

/**
 * @param {import("typescript").SourceFile} sf
 * @param {string} rel
 * @param {Set<number>} lines
 * @returns {{ judged: number, hits: Array<{ rel: string, line: number, kind: string, reason?: string }> }}
 */
function judgeStagedFile(sf, rel, lines) {
  const ts = tsLib();
  let judged = 0;
  /** @type {Array<{ rel: string, line: number, kind: string, reason?: string }>} */
  const hits = [];
  for (const node of catchNodes(sf)) {
    const start = ts.getLineAndCharacterOfPosition(sf, node.getStart(sf)).line + 1;
    const end = ts.getLineAndCharacterOfPosition(sf, node.getEnd()).line + 1;
    let touched = false;
    for (let ln = start; ln <= end; ln += 1) {
      if (lines.has(ln)) {
        touched = true;
        break;
      }
    }
    if (!touched) {
      continue;
    }
    judged += 1;
    const v = analyzeCatch(sf, node);
    if (v.ok) {
      continue;
    }
    const kind = v.kind ?? "no-exit";
    hits.push(v.reason ? { rel, line: start, kind, reason: v.reason } : { rel, line: start, kind });
  }
  return { judged, hits };
}

/**
 * @param {Map<string, Set<number>>} added
 * @param {Map<string, import("typescript").SourceFile> | undefined} parsed
 */
function collectStaged(added, parsed) {
  const ts = tsLib();
  let judged = 0;
  /** @type {Array<{ rel: string, line: number, kind: string, reason?: string }>} */
  const hits = [];
  for (const [rel, lines] of added) {
    if (!inScope(rel) || isTestFile(rel)) {
      continue;
    }
    if (!/\.[cm]?[jt]sx?$/.test(rel)) {
      continue;
    }
    const abs = path.join(ROOT, rel);
    /** @type {import("typescript").SourceFile | undefined} */
    let sf;
    if (parsed && typeof parsed.get === "function") {
      sf = parsed.get(rel);
    }
    if (!sf) {
      let content;
      try {
        content = fs.readFileSync(abs, "utf8");
      } catch {
        continue;
      }
      try {
        sf = ts.createSourceFile(rel, content, ts.ScriptTarget.Latest, true);
      } catch (error) {
        if (isModuleNotFound(error)) {
          throw error;
        }
        continue;
      }
    }
    const one = judgeStagedFile(sf, rel, lines);
    judged += one.judged;
    hits.push(...one.hits);
  }
  return { judged, hits };
}

/**
 * @param {Map<string, import("typescript").SourceFile> | undefined} parsed
 * @returns {Array<{ rel: string, sourceFile: import("typescript").SourceFile }>}
 */
function collectSources(parsed) {
  /** @type {Array<{ rel: string, sourceFile: import("typescript").SourceFile }>} */
  const files = [];
  if (parsed && typeof parsed.get === "function") {
    for (const [k, sf] of parsed) {
      if (typeof k === "string" && !path.isAbsolute(k) && inScope(k) && !isTestFile(k)) {
        files.push({ rel: k, sourceFile: sf });
      }
    }
    return files;
  }
  const { parseSources } = require("./gate-ast-read.cjs");
  parseSources({
    roots: SCAN_ROOTS,
    root: ROOT,
    perSource: ({ rel, sourceFile }) => {
      if (!isTestFile(rel)) {
        files.push({ rel, sourceFile });
      }
    },
  });
  return files;
}

/** @param {Array<{ rel: string, sourceFile: import("typescript").SourceFile }>} files */
function report(files) {
  let totalCatches = 0;
  let bad = 0;
  let silent = 0;
  let noExit = 0;
  for (const { sourceFile } of files) {
    const nodes = catchNodes(sourceFile);
    totalCatches += nodes.length;
    for (const node of nodes) {
      const v = analyzeCatch(sourceFile, node);
      if (v.ok) {
        continue;
      }
      bad += 1;
      if (v.kind === "silent-return") {
        silent += 1;
      }
      if (v.kind === "no-exit") {
        noExit += 1;
      }
    }
  }
  console.log(
    `[failure-path-exit] 全量读数（只读不判红——判决面是改动面）：${totalCatches} 个 catch / ${files.length} 份文件；不合规 ${bad}（静默返回 ${silent}，无出口 ${noExit}）`,
  );
  return 0;
}

/**
 * @param {Map<string, import("typescript").SourceFile>} [parsed]
 * @returns {number}
 */
function main(parsed) {
  const argv = scriptArgs();
  const staged = argv.includes("--staged");
  if (staged) {
    const added = stagedAddedLinesByFile(ROOT);
    if (added === null) {
      console.error(
        "[failure-path-exit] `git diff --cached` 取不到输入面 ⇒ 不构成结论（不是「都合规」）。",
      );
      return 2;
    }
    const { judged, hits } = collectStaged(added, parsed);
    if (hits.length === 0) {
      console.log(
        `[failure-path-exit] ✓ 改动到的 catch（${judged} 处）都有日志或可见出口（throw / 日志 / catch-ignore / 可读返回）。`,
      );
      return 0;
    }
    console.error(
      `[failure-path-exit] ✗ 改动到的 catch 缺少日志或用户可见出口（${hits.length} 处）：`,
    );
    for (const hit of hits) {
      const hint =
        hit.kind === "silent-return"
          ? "只返回了静默空值（null/undefined/[]/{}/false/0/空串）；请记录日志，或返回带 reason/message/error 的可读错误"
          : hit.kind === "bad-marker"
            ? `catch-ignore 标记理由太短（≥ ${MIN_REASON_CHARS} 字）`
            : "没有日志、没有 throw、也没有可读返回；请记录日志并给出用户可见出口，或显式标注 catch-ignore: <理由>";
      console.error(`  - ${hit.rel}:${hit.line} ${hint}`);
    }
    console.error(
      "  修法：打日志（logger/console）+ 返回/抛出可读错误；确实可忽略时写 `catch-ignore: <≥12字理由>`。",
    );
    return 1;
  }
  return report(collectSources(parsed));
}

module.exports = {
  main,
  analyzeCatch,
  isSilentReturnArg,
  returnExitQuality,
  markerReasons,
  inScope,
  SCAN_ROOTS,
};

if (require.main === module) {
  let code;
  try {
    code = main();
  } catch (error) {
    if (isModuleNotFound(error)) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`[failure-path-exit] 运行失败：${msg}`);
      code = 2;
    } else {
      throw error;
    }
  }
  process.exit(code);
}
