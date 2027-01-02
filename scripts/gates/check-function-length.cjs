#!/usr/bin/env node
/**
 * 函数长度扫描 —— 规范见 docs/standards/12-代码组织与文件结构.md §12.13 与第 19 章 §19.2。
 *
 * 自研只留 **函数体行数**（oxlint 无 `max-lines-per-function`）；文件行数上限由 oxlint
 * `max-lines`（全规则档）与 R5（`check-file-structure.cjs`，900 行硬闸）各自负责。
 *
 * 两把尺：
 *   · **硬闸**：函数体超过 `HINT_LINES`(300) 行即阻断（全量档；增量档只扫本次改动的文件）。
 *   · **新代码目标值**：新写的函数超过 `NEW_FUNCTION_LINES`(200) 行阻断；合并基线里已超过
 *     目标值的函数，被本次改动碰到时不得比基线更长（函数级增长棘轮）。基线用同一套扫描器在
 *     `git show <base>:<file>` 上现算，函数按「文件 + 名字 + 首次出现序号」对位，对不上的按
 *     新函数判。没被碰到的存量函数不判（不会让一批老函数一起亮）。
 *
 * 判定的是函数体行数（声明行到配对右括号），匿名块体（IIFE / 回调 / 闭包）同受约束：
 *   · 认 `function f(...) {`、`export async function f(...) {`、`const f = (...) => {` 等形态；
 *   · 括号配对定位函数尾，字符串 / 模板 / 注释里的括号与 TSX 里不配平的尖括号不参与；
 *   · 测试文件不扫（用例之间雷同、个别用例长是正常的）。
 *
 * 用法：
 *   node scripts/gates/check-function-length.cjs           # 检查（硬闸 + 改动面目标值 / 棘轮）
 *   node scripts/gates/check-function-length.cjs --report  # 只出清单不判失败（盘点用）
 *   node scripts/gates/check-function-length.cjs --staged  # 钩子用：只扫本次暂存改动落在 src/** 的源文件
 */
const fs = require("node:fs");
const path = require("node:path");
const { readStagedPaths, skipUnlessStagedTouches } = require("./gate-scan-read.cjs");
const { gateFail, gatePass, indentItems } = require("../ci/ci-log.mjs");
const { addedFiles, changedModifiedFiles, resolveBaseRef } = require("./file-size-ratchet.cjs");
const { scanFunctions } = require("./function-length-scan.cjs");
const { scriptArgs } = require("../lib/cli.mjs");
const { runCommand } = require("../lib/proc.mjs");
const {
  addedLineNumbers,
  judgeFunctionTargets,
  readBaseContent,
} = require("./function-length-ratchet.cjs");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(scriptArgs());
const REPORT_ONLY = ARGS.has("--report");
const STAGED = ARGS.has("--staged");

/** 扫描范围：应用源码。 */
const SCAN_DIR = "src";

const SOURCE_EXT = /\.(?:ts|tsx)$/;
/** @param {string} rel */
const isTestFile = (rel) =>
  /\.test\.[cm]?[jt]sx?$/.test(rel) || rel.endsWith(".snap") || rel.includes("/__tests__/");

if (STAGED && !REPORT_ONLY) {
  /* 暂存面没碰 src/** 就跳过（共享短路器）。 */
  skipUnlessStagedTouches({ roots: [SCAN_DIR], tag: "[function-length]" });
}

/**
 * 增量档要扫的文件：本次暂存改动里落在扫描面（`src/**`）的源文件（不含测试）。
 * 读不到暂存清单 = 判据没跑成（fail-closed，退 2）。
 */
/** @param {string} src */
const stripImportsForFace = (src) => {
  const out = [];
  let inBlock = false;
  for (const line of src.split(/\r?\n/)) {
    if (inBlock) {
      if (/["'];?\s*$/.test(line)) {
        inBlock = false;
      }
      continue;
    }
    if (/^\s*import\b/.test(line)) {
      if (!/["'];?\s*$/.test(line)) {
        inBlock = true;
      }
      continue;
    }
    if (/^\s*export\b.*\bfrom\s+["']/.test(line)) {
      if (!/["'];?\s*$/.test(line)) {
        inBlock = true;
      }
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
};

/** 仅 import / 路径改名变化的文件不算「改动了函数」：目录搬迁不回头判存量长函数。 */
/** @param {string} rel */
function hasSubstantiveBodyChange(rel) {
  const status = runCommand(
    "git",
    ["-c", "core.quotePath=false", "diff", "--cached", "--name-status", "-M", "-z"],
    { cwd: ROOT, timeoutMs: 15_000, maxBuffer: 64 * 1024 * 1024, echo: false },
  );
  let oldRel = rel;
  if (status.status === 0) {
    const tokens = String(status.stdout).split("\0");
    for (let i = 0; i < tokens.length;) {
      const code = tokens[i] ?? "";
      if (code === "") {
        i += 1;
        continue;
      }
      if (code.startsWith("R")) {
        if ((tokens[i + 2] ?? "") === rel) {
          oldRel = tokens[i + 1] ?? rel;
        }
        i += 3;
      } else {
        i += 2;
      }
    }
  }
  const old = runCommand("git", ["show", `HEAD:${oldRel}`], {
    cwd: ROOT,
    timeoutMs: 15_000,
    maxBuffer: 64 * 1024 * 1024,
    echo: false,
  });
  if (old.status !== 0) {
    return true;
  }
  const curPath = path.join(ROOT, rel);
  if (!fs.existsSync(curPath)) {
    return true;
  }
  return (
    stripImportsForFace(fs.readFileSync(curPath, "utf8")) !==
    stripImportsForFace(String(old.stdout))
  );
}

function changedSourceFiles() {
  const staged = readStagedPaths(ROOT);
  if (staged === null) {
    console.error(
      "[function-length] --staged 模式读不到暂存清单（git diff --cached 失败）——\n" +
        "[function-length]   按 fail-closed 判定为「判据没跑成」，以 exit 2 结束" +
        "（不冒充「没有改动」）。",
    );
    process.exit(2);
  }
  const out = [];
  for (const rel of staged) {
    if (!rel.startsWith(`${SCAN_DIR}/`)) {
      continue;
    }
    if (!SOURCE_EXT.test(rel) || rel.endsWith(".d.ts") || isTestFile(rel)) {
      continue;
    }
    if (!fs.existsSync(path.join(ROOT, rel))) {
      continue;
    }
    if (!hasSubstantiveBodyChange(rel)) {
      continue;
    }
    out.push(rel);
  }
  return out;
}

/** 硬闸阈值：函数体超过（含等于）此值即阻断。 */
const HINT_LINES = 300;
/** 新代码目标值：新写的函数 / 被改动到的超线存量函数按此判。 */
const NEW_FUNCTION_LINES = 200;

/** 全量档要判目标值 / 棘轮的改动面：相对合并基线的修改 + 新增 src 源文件（不含测试与 .d.ts）。 */
/** @param {string | null} baseRef */
function changedTargets(baseRef) {
  if (!baseRef) {
    return [];
  }
  const modified = changedModifiedFiles(baseRef, [SCAN_DIR]) ?? [];
  const added = addedFiles(baseRef, [SCAN_DIR]) ?? [];
  return [...new Set([...modified, ...added])].filter(
    (rel) =>
      SOURCE_EXT.test(rel) &&
      !rel.endsWith(".d.ts") &&
      !isTestFile(rel) &&
      fs.existsSync(path.join(ROOT, rel)),
  );
}

/**
 * 判一个改动文件的函数目标值 / 增长棘轮，违规文案写进 out。
 * @param {string} rel
 * @param {string} baseRef
 * @param {Array<{ line: number, name: string, lines: number, start: number, end: number, named: boolean }>} fns
 * @param {string[]} out
 */
function judgeTargetViolations(rel, baseRef, fns, out) {
  const baseText = readBaseContent(baseRef, rel, ROOT);
  const baseFns = baseText === null ? [] : scanFunctions(baseText);
  const added = addedLineNumbers(baseRef, rel, ROOT);
  const violations = judgeFunctionTargets({
    rel,
    currentFns: fns,
    baseFns,
    addedLines: added,
    targetLines: NEW_FUNCTION_LINES,
  });
  for (const v of violations) {
    if (v.kind === "new") {
      out.push(
        `新函数超目标值(${rel}:${v.line} ${v.name})：${v.now} 行 > ${NEW_FUNCTION_LINES} 行（新写的函数须 ≤ ${NEW_FUNCTION_LINES} 行，按职责拆子函数）`,
      );
    } else {
      out.push(
        `函数增长棘轮(${rel}:${v.line} ${v.name})：基线 ${v.base} 行 > ${NEW_FUNCTION_LINES}，被改动后不得增长（当前 ${v.now} 行）`,
      );
    }
  }
}

/**
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
function walk(dir, out = []) {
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

/** @param {string} p */
const relOf = (p) =>
  p
    .split(path.sep)
    .join("/")
    .replace(`${ROOT.split(path.sep).join("/")}/`, "");

/** @type {{rel:string,line:number,name:string,lines:number}[]} */
const longFunctions = [];
/** @type {string[]} */
const targetItems = [];
/* 扫描面：全量档 = src/** 全树；增量档（--staged）= 本次暂存改动里的那几份源文件；
   --report 恒走全量（人的盘点动作，要整张清单）。 */
let scannedSubject = `${SCAN_DIR}/**`;
let sourceFiles;
if (STAGED && !REPORT_ONLY) {
  sourceFiles = changedSourceFiles();
  if (sourceFiles.length === 0) {
    console.log(`[function-length] ✓ 本次提交未触及 ${SCAN_DIR}/** 的源文件（增量档），跳过。`);
    process.exit(0);
  }
  scannedSubject = `本次改动的 ${sourceFiles.length} 个文件`;
} else {
  sourceFiles = walk(path.join(ROOT, SCAN_DIR)).map(relOf);
}

const baseRef = REPORT_ONLY ? null : resolveBaseRef();
const targets =
  baseRef === null ? new Set() : new Set(STAGED ? sourceFiles : changedTargets(baseRef));

for (const rel of sourceFiles) {
  if (!SOURCE_EXT.test(rel) || rel.endsWith(".d.ts") || isTestFile(rel)) {
    continue;
  }
  const source = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const fns = scanFunctions(source);
  for (const f of fns) {
    if (f.lines >= HINT_LINES) {
      longFunctions.push({ rel, line: f.line, name: f.name, lines: f.lines });
    }
  }
  if (baseRef !== null && targets.has(rel)) {
    judgeTargetViolations(rel, baseRef, fns, targetItems);
  }
}

longFunctions.sort((a, b) => b.lines - a.lines || a.rel.localeCompare(b.rel));

/** @param {{rel:string,line:number,name:string,lines:number}} f */
const fmt = (f) => `${f.lines} 行  ${f.rel}:${f.line}  ${f.name}`;

/* ── 报告 / 判定 ────────────────────────────────────────── */

if (REPORT_ONLY) {
  if (longFunctions.length) {
    gatePass("函数长度", `超过 ${HINT_LINES} 行的函数 ${longFunctions.length} 个（只出清单）`, {
      subject: scannedSubject,
      out: (line) => {
        console.log(line);
      },
    });
    for (const line of indentItems(longFunctions.map(fmt))) {
      console.log(line);
    }
  } else {
    gatePass("函数长度", `超过 ${HINT_LINES} 行的函数 0 个`, {
      subject: scannedSubject,
    });
  }
  process.exit(0);
}

if (longFunctions.length || targetItems.length) {
  const items = [...longFunctions.map(fmt), ...targetItems];
  const parts = [];
  if (longFunctions.length) {
    parts.push(`超过 ${HINT_LINES} 行的函数 ${longFunctions.length} 个`);
  }
  if (targetItems.length) {
    parts.push(`目标值 / 增长棘轮违规 ${targetItems.length} 条`);
  }
  gateFail("函数长度", items, {
    subject: scannedSubject,
    detail: parts.join("；"),
    hint:
      `判据：函数体超过 ${HINT_LINES} 行即应拆分；新写的函数超过 ${NEW_FUNCTION_LINES} 行即阻断；\n` +
      `合并基线里已超过 ${NEW_FUNCTION_LINES} 行的函数被改动时不得再长（函数增长棘轮）。\n` +
      `按职责切子函数 / 子组件 / 子 hook，不是靠「在一个函数里加注释分段」（规范 §12.13 / 第 19 章 §19.2）。\n` +
      `本判据是硬闸（无基线、无 --update）：巨型函数存量已清零，新增即阻断。`,
  });
  process.exit(1);
}

gatePass("函数长度", `超过 ${HINT_LINES} 行的函数 0 个`, {
  subject: scannedSubject,
});
