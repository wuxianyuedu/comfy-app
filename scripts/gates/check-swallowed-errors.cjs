#!/usr/bin/env node
/**
 * check-swallowed-errors.cjs —— 「吞异常」判据（规范 §19.2 第 6 条 / AGENTS 硬规则 4）。
 *
 * 对 `src/**`（非测试）里的每个 `CatchClause`，块内满足任一即通过：
 *   · 含 `throw`（重新抛出）；
 *   · 含对日志 / 上报出口的调用（名单只在 `LOG_SINK_PATTERNS` 一处定义）；
 *   · 含 `catch-ignore: <理由>` 标记注释（理由去掉首尾空白后 ≥ `MIN_REASON_CHARS` 个字符）；
 *   · 块内有语句且含 `return`（把错误值交给调用方）。
 * 三种都不满足即红。
 *
 * 判决面：
 *   · `--staged`（钩子档）：只判与本次暂存新增行有交集的 catch 块；
 *   · 全量档 / `--report`：存量出读数（不合规总数 + 只有注释的处数），恒退 0；
 *   · `--with-tests`（单条脚本的人工作业）：把测试文件一起盘点，读数单列。
 */
const fs = require("node:fs");
const path = require("node:path");
const { stagedAddedLinesByFile } = require("./gate-scan-read.cjs");
const { scriptArgs } = require("../lib/cli.mjs");

const ROOT = path.resolve(__dirname, "..", "..");
const SCAN_DIR = "src";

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
 * 调用的可读名（`logger.error` / `console.warn` / `postAppRuntimeLog`）。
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

/**
 * @param {string} callee
 * @returns {boolean}
 */
function isLogSink(callee) {
  return LOG_SINK_PATTERNS.some((re) => re.test(callee));
}

/**
 * @param {import("typescript").Block} block
 * @returns {boolean}
 */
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

/**
 * @param {import("typescript").Block} block
 * @returns {boolean}
 */
function hasReturn(block) {
  const ts = tsLib();
  let found = false;
  /** @param {import("typescript").Node} n */
  const visit = (n) => {
    if (found) {
      return;
    }
    if (ts.isReturnStatement(n)) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(block, visit);
  return found;
}

/**
 * @param {import("typescript").SourceFile} sf
 * @param {import("typescript").Block} block
 * @returns {boolean}
 */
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

/**
 * 块文本里的 `catch-ignore:` 理由清单（去掉首尾空白与块注释收尾）。
 * @param {string} blockText
 * @returns {string[]}
 */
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
    for (const mm of scanner.getTokenText().matchAll(MARKER_RE)) {
      const reason = (mm.groups?.["reason"] ?? "")
        .replace(/\*\/\s*$/, "")
        .replace(/\s*\*+\s*$/, "")
        .trim();
      reasons.push(reason);
    }
  }
  return reasons;
}

/**
 * 判一个 `CatchClause` 是否合规。
 * @param {import("typescript").SourceFile} sf
 * @param {import("typescript").CatchClause} catchNode
 * @returns {{ line: number, ok: boolean, why: string, commentOnly: boolean }}
 */
function analyzeCatch(sf, catchNode) {
  const block = catchNode.block;
  const blockText = nodeText(sf, block);
  const reasons = markerReasons(blockText);
  const validMarker = reasons.some((r) => [...r].length >= MIN_REASON_CHARS);
  const hasStatements = block.statements.length > 0;
  const ok =
    hasThrow(block) ||
    hasLogSinkCall(sf, block) ||
    validMarker ||
    (hasStatements && hasReturn(block));
  const line = sf.getLineAndCharacterOfPosition(catchNode.getStart(sf)).line + 1;
  let why = "";
  if (!ok) {
    if (reasons.length > 0) {
      why = `catch-ignore 理由不足 ${MIN_REASON_CHARS} 字`;
    } else if (hasStatements) {
      why = "catch 没有 throw / 日志或上报调用 / 合规 catch-ignore 标记";
    } else {
      why = `只有注释的 catch 缺少合规标记（catch-ignore: <理由 ≥ ${MIN_REASON_CHARS} 字>）`;
    }
  }
  return { line, ok, why, commentOnly: !hasStatements };
}

/**
 * @param {import("typescript").SourceFile} sf
 * @returns {import("typescript").CatchClause[]}
 */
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
  visit(sf);
  return out;
}

/**
 * @param {import("typescript").SourceFile} sf
 * @param {string} rel
 * @param {Set<number>} addedLines
 * @returns {{ judged: number, hits: Array<{ rel: string, line: number, why: string }> }}
 */
function judgeStagedFile(sf, rel, addedLines) {
  let judged = 0;
  /** @type {Array<{ rel: string, line: number, why: string }>} */
  const hits = [];
  for (const node of catchNodes(sf)) {
    const startLine = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    const endLine = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
    let touched = false;
    for (const l of addedLines) {
      if (l >= startLine && l <= endLine) {
        touched = true;
        break;
      }
    }
    if (!touched) {
      continue;
    }
    judged += 1;
    const v = analyzeCatch(sf, node);
    if (!v.ok) {
      hits.push({ rel, line: v.line, why: v.why });
    }
  }
  return { judged, hits };
}

/**
 * @param {string} rel
 * @returns {import("typescript").SourceFile}
 */
function parseOne(rel) {
  const ts = tsLib();
  const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
  return ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

/**
 * @param {Map<string, Set<number>>} added
 * @param {Map<string, import("typescript").SourceFile> | undefined} parsed
 * @returns {{ judged: number, hits: Array<{ rel: string, line: number, why: string }> }}
 */
function collectStaged(added, parsed) {
  let judged = 0;
  /** @type {Array<{ rel: string, line: number, why: string }>} */
  const hits = [];
  for (const [rel, lines] of added) {
    if (!rel.startsWith(`${SCAN_DIR}/`) || !/\.(?:ts|tsx)$/.test(rel) || /\.test\./.test(rel)) {
      continue;
    }
    let sf = parsed?.get(rel);
    if (!sf) {
      try {
        sf = parseOne(rel);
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
 * @param {boolean} withTests
 * @returns {Array<{ rel: string, sourceFile: import("typescript").SourceFile }>}
 */
function collectSources(parsed, withTests) {
  /** @type {Array<{ rel: string, sourceFile: import("typescript").SourceFile }>} */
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
    roots: withTests ? [SCAN_DIR, "tests"] : [SCAN_DIR],
    root: ROOT,
    skipFileRe: withTests ? null : undefined,
    perSource: ({ rel, sourceFile }) => {
      files.push({ rel, sourceFile });
    },
  });
  return files;
}

/**
 * 全量档 / `--report`：只出读数，恒退 0。
 * @param {Array<{ rel: string, sourceFile: import("typescript").SourceFile }>} files
 * @param {boolean} withTests
 * @returns {number}
 */
function report(files, withTests) {
  let mainFiles = 0;
  let mainCatches = 0;
  let mainBad = 0;
  let mainCommentOnlyBad = 0;
  let testFiles = 0;
  let testCatches = 0;
  let testBad = 0;
  let testCommentOnlyBad = 0;
  for (const { rel, sourceFile } of files) {
    const isTest =
      /\.test\.[cm]?[jt]sx?$/.test(rel) || rel.includes("/__tests__/") || rel.startsWith("tests/");
    const nodes = catchNodes(sourceFile);
    let bad = 0;
    let commentOnlyBad = 0;
    for (const node of nodes) {
      const v = analyzeCatch(sourceFile, node);
      if (v.ok) {
        continue;
      }
      bad += 1;
      if (v.commentOnly) {
        commentOnlyBad += 1;
      }
    }
    if (isTest) {
      testFiles += 1;
      testCatches += nodes.length;
      testBad += bad;
      testCommentOnlyBad += commentOnlyBad;
    } else {
      mainFiles += 1;
      mainCatches += nodes.length;
      mainBad += bad;
      mainCommentOnlyBad += commentOnlyBad;
    }
  }
  console.log(
    `[swallowed-errors] 全量读数（只读不判红——判决面是改动面）：${mainCatches} 个 catch / ${mainFiles} 份文件；不合规 ${mainBad}（其中只有注释的 ${mainCommentOnlyBad}）`,
  );
  if (withTests) {
    console.log(
      `[swallowed-errors] 测试文件单列：${testCatches} 个 catch / ${testFiles} 份文件；不合规 ${testBad}（其中只有注释的 ${testCommentOnlyBad}）`,
    );
  }
  return 0;
}

/**
 * @param {Map<string, import("typescript").SourceFile>} [parsed] 聚合档注入的共享解析结果
 * @returns {number} 0 / 1 / 2
 */
function main(parsed) {
  const argv = scriptArgs();
  const staged = argv.includes("--staged");
  const withTests = argv.includes("--with-tests");
  if (staged) {
    const added = stagedAddedLinesByFile(ROOT);
    if (added === null) {
      console.error(
        "[swallowed-errors] `git diff --cached` 取不到输入面 ⇒ 不构成结论（不是「都合规」）。",
      );
      return 2;
    }
    const { judged, hits } = collectStaged(added, parsed);
    if (hits.length === 0) {
      console.log(
        `[swallowed-errors] ✓ 改动到的 catch（${judged} 处）都合规（throw / 日志上报 / catch-ignore 标记 / 返回错误值）。`,
      );
      return 0;
    }
    console.error(`[swallowed-errors] ✗ 改动到的 catch 不合规（${hits.length} 处）：`);
    for (const h of hits) {
      console.error(`  · ${h.rel}:${h.line} —— ${h.why}`);
    }
    console.error(
      `  修法：补日志（带错误原因，不许整包序列化）、重新抛出、或写 /* catch-ignore: <理由 ≥ ${MIN_REASON_CHARS} 字> */。`,
    );
    return 1;
  }
  return report(collectSources(parsed, withTests), withTests);
}

module.exports = {
  LOG_SINK_PATTERNS,
  MIN_REASON_CHARS,
  analyzeCatch,
  judgeStagedFile,
  main,
  markerReasons,
};

if (require.main === module) {
  process.exit(main());
}
