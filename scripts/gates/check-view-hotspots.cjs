#!/usr/bin/env node
/**
 * check-view-hotspots.cjs —— 视图热点增量判据（改一处牵一片的机器信号）。
 *
 * 自研只留 oxlint 未实现的维度：函数体行数（无 max-lines-per-function）、组件 props 解构数、
 * import 条数。文件行数上限由 oxlint `max-lines` / R5 负责，不在本脚本重复。
 *
 * 只在 `--staged`（钩子档）对本次触及的 src/components/** 与 src/** /use*.ts(x) 文件判三件事：
 *   · import 声明条数 ≤ 25
 *   · 自定义 hook / 组件函数（声明或赋值）本体 ≤ 200 行
 *   · 组件函数首参对象解构的属性个数 ≤ 12
 *
 * 全量档 / --report 只出读数，恒退 0（存量不动不判）。退出码：0 通过/读数；1 触及文件超限；2 输入面取不到。
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { readStagedPaths, isUnderAny } = require("./gate-scan-read.cjs");

/* 合并态两个读取手与 gate-scan-read 同理**保留裸 spawnSync、不引仓内模块**
 * （沙箱拷贝自测只带判据本体，见 gate-repo-boilerplate 那条的口径）。 */

const ROOT = path.resolve(__dirname, "..", "..");
const MAX_IMPORTS = 25;
const MAX_FN_LINES = 200;
const MAX_PROPS = 12;
const SCAN_ROOTS = ["src/components", "src/hooks", "src/features"];
const SCAN_EXT = /\.(?:tsx?|mts|cts)$/;
const TEST_RE = /\.(?:test|spec)\.[^.]+$/;

function tsLib() {
  return require("typescript");
}

/** @param {string} file */
function isTestFile(file) {
  const base = path.basename(file);
  return (
    TEST_RE.test(base) ||
    file.includes(`${path.sep}__tests__${path.sep}`) ||
    file.includes("/__tests__/")
  );
}

/** @param {string} rel */
function inScanScope(rel) {
  const norm = rel.replaceAll("\\", "/");
  if (!isUnderAny(norm, SCAN_ROOTS) && !/^src\/.*\/hooks\/[^/]+\.(?:tsx?|mts|cts)$/.test(norm)) {
    return false;
  }
  return SCAN_EXT.test(norm) && !isTestFile(norm);
}

/**
 * @param {import("typescript").SourceFile} sf
 * @param {import("typescript").Node} node
 */
function lineCount(sf, node) {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line;
  return end - start + 1;
}

/** @param {any} node */
function fnName(node) {
  const ts = tsLib();
  if (node.name && ts.isIdentifier(node.name)) {
    return node.name.text;
  }
  const p = node.parent;
  if (!p) {
    return "";
  }
  if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) {
    return p.name.text;
  }
  if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
    return p.name.text;
  }
  if (ts.isPropertyDeclaration(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
    return p.name.text;
  }
  return "";
}

/** @param {string} name */
function isHookName(name) {
  return /^use[A-Z0-9]/.test(name);
}
/** @param {string} name */
function isComponentName(name) {
  return /^[A-Z]/.test(name);
}

/** @param {string} name */
function isTargetFn(name) {
  if (isHookName(name) || isComponentName(name)) {
    return true;
  }
  return false;
}

/** @param {any} fnNode */
function countDestructuredProps(fnNode) {
  const ts = tsLib();
  const first = fnNode.parameters?.[0];
  if (!first) {
    return 0;
  }
  if (ts.isObjectBindingPattern(first.name)) {
    // 只数具名属性槽位；rest 不额外计为“可见 prop 名”，但它代表透传面——按元素数计入。
    return first.name.elements.length;
  }
  return 0;
}

/** @param {import("typescript").SourceFile} sf */
function collectImports(sf) {
  const ts = tsLib();
  let n = 0;
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt)) {
      n += 1;
    }
  }
  return n;
}

/**
 * @param {import("typescript").SourceFile} sf
 * @param {string} rel
 */
function scanFile(sf, rel) {
  const ts = tsLib();
  const issues = [];
  const imports = collectImports(sf);
  if (imports > MAX_IMPORTS) {
    issues.push({
      kind: "imports",
      rel,
      name: path.basename(rel),
      value: imports,
      max: MAX_IMPORTS,
      line: 1,
    });
  }
  /** @param {import("typescript").Node} node */
  const visit = (node) => {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)
    ) {
      const name = fnName(node);
      if (name && isTargetFn(name) && node.body && ts.isBlock(node.body)) {
        const lines = lineCount(sf, node);
        if (lines > MAX_FN_LINES) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          issues.push({
            kind: "fn-lines",
            rel,
            name,
            value: lines,
            max: MAX_FN_LINES,
            line: line + 1,
          });
        }
        if (isComponentName(name)) {
          const props = countDestructuredProps(node);
          if (props > MAX_PROPS) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            issues.push({ kind: "props", rel, name, value: props, max: MAX_PROPS, line: line + 1 });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return issues;
}

/** @returns {string[] | null} */
function collectStagedFiles() {
  const files = readStagedPaths(process.cwd());
  if (files === null) {
    return null;
  }
  const scoped = files.filter(inScanScope).map((f) => f.replaceAll("\\", "/"));
  /* 合并态（MERGE_HEAD 在场）：`--cached` 对第一父是**整份对方分支**的触及面 ⇒ 对方
   * 存量视图热点（如 ScriptGenerator 的长组件）会被算成本次提交超限而焊死解冲突。
   * 收窄到「与 MERGE_HEAD 不同」的落点 —— 口径同格式闸（先例立案与收口见其文件头注释）与
   * issue-refs：对方带来的、对方 CI 已判过的内容不随本次合并重新背书；本侧改动与
   * 解冲突改写 / 新建的文件照判。读数取不到 ⇒ null（fail-closed，不冒充未触及）。 */
  if (!mergeInProgress()) {
    return scoped;
  }
  const differing = stagedDifferingFromMergeHead();
  if (differing === null) {
    return null;
  }
  const face = scoped.filter((f) => differing.has(f));
  console.log(
    `[view-hotspots] 合并态（MERGE_HEAD 在场）：触及面 ${scoped.length} 份 → 收窄到 ${face.length} 份` +
      "（剔掉与对方分支逐字相同的存量落点，对方的 CI 已判过；收窄口径同格式闸与 issue-refs）",
  );
  return face;
}

/**
 * 纯 import / 改名变化不构成「改动了视图热点」：目录搬迁与 import 路径更新会让整份
 * 既有热点文件进入 touched 面，但函数体没变，不该拿存量超限来拦一次纯搬迁。
 * 判据：当前内容与 HEAD 旧内容在去掉 import / export-from 语句后逐字相同 ⇒ 跳过。
 *
 * @param {string[]} files 暂存触及文件
 * @returns {string[]} 需要判热点（函数体 / props / imports 有实质变化）的文件
 */
function substantiveFiles(files) {
  const status = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "diff", "--cached", "--name-status", "-M", "-z"],
    { cwd: ROOT, encoding: "utf8", timeout: 15_000, maxBuffer: 64 * 1024 * 1024 },
  );
  /** @type {Map<string, string>} */
  const renamedFrom = new Map();
  if (status.status === 0) {
    const tokens = String(status.stdout).split("\0");
    for (let i = 0; i < tokens.length;) {
      const code = tokens[i] ?? "";
      if (code === "") {
        i += 1;
        continue;
      }
      if (code.startsWith("R")) {
        renamedFrom.set(tokens[i + 2] ?? "", tokens[i + 1] ?? "");
        i += 3;
      } else {
        i += 2;
      }
    }
  }
  /** @param {string} src */
  const stripImports = (src) => {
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
  return files.filter((rel) => {
    const oldRel = renamedFrom.get(rel) ?? rel;
    const old = spawnSync("git", ["show", `HEAD:${oldRel}`], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 15_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (old.status !== 0) {
      return true;
    }
    const curPath = path.join(ROOT, rel);
    if (!fs.existsSync(curPath)) {
      return true;
    }
    return stripImports(fs.readFileSync(curPath, "utf8")) !== stripImports(String(old.stdout));
  });
}

/** @param {{kind:string, rel:string, name:string, value:number, max:number, line:number}} i */
function printIssue(i) {
  if (i.kind === "imports") {
    return `${i.rel}:${i.line}  import ${i.value} 条（上限 ${i.max}）`;
  }
  if (i.kind === "fn-lines") {
    return `${i.rel}:${i.line}  ${i.name}() ${i.value} 行（上限 ${i.max}）`;
  }
  return `${i.rel}:${i.line}  ${i.name}() 解构 props ${i.value} 个（上限 ${i.max}）`;
}

/**
 * @param {Map<string, import("typescript").SourceFile>} [parsed]
 * @param {{staged?: boolean}} [opts]
 */
function main(parsed, opts = {}) {
  const argv = process.argv.slice(2);
  const staged = argv.includes("--staged") || opts.staged === true;

  /** @type {string[]} */
  let files = [];
  if (staged) {
    const stagedFiles = collectStagedFiles();
    if (stagedFiles === null) {
      console.error("[view-hotspots] ✗ 读不到暂存清单（git 失败）—— 这一格没判，不构成证据。");
      return 2;
    }
    files = substantiveFiles(stagedFiles);
    if (files.length !== stagedFiles.length) {
      console.log(
        `[view-hotspots] 仅改 import / 路径搬迁的 ${stagedFiles.length - files.length} 份文件不判热点（函数体未变）`,
      );
    }
    if (files.length === 0) {
      console.log(
        "[view-hotspots] ✓ 本次提交未触及视图热点扫描面（src/components|src/hooks|src/features），跳过。",
      );
      return 0;
    }
  } else {
    // 全量读数：扫描固定范围。
    const roots = [
      path.join(ROOT, "src", "components"),
      path.join(ROOT, "src", "hooks"),
      path.join(ROOT, "src", "features"),
    ];
    /** @type {Set<string>} */
    const seen = new Set();
    /** @param {string} dir */
    const walk = (dir) => {
      /** @type {import("node:fs").Dirent[]} */
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walk(abs);
          continue;
        }
        if (!ent.isFile()) {
          continue;
        }
        const rel = path.relative(ROOT, abs).replaceAll("\\", "/");
        if (!inScanScope(rel) || seen.has(rel)) {
          continue;
        }
        seen.add(rel);
        files.push(rel);
      }
    };
    for (const root of roots) {
      walk(root);
    }
  }

  /** @type {Array<{kind:string, rel:string, name:string, value:number, max:number, line:number}>} */
  const issues = [];
  for (const rel of files) {
    const abs = path.join(ROOT, rel);
    let sourceFile = parsed?.get(abs) ?? parsed?.get(rel);
    if (!sourceFile) {
      const ts = tsLib();
      /** @type {string} */
      let text;
      try {
        text = fs.readFileSync(abs, "utf8");
      } catch {
        continue;
      }
      const kind = rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      sourceFile = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, kind);
    }
    issues.push(...scanFile(sourceFile, rel));
  }

  if (staged) {
    if (issues.length === 0) {
      console.log(
        `[view-hotspots] ✓ 触及 ${files.length} 个文件，未见热点超限（imports≤${MAX_IMPORTS} / fn≤${MAX_FN_LINES}行 / props≤${MAX_PROPS}）。`,
      );
      return 0;
    }
    console.error(
      `[view-hotspots] ✗ 触及文件中发现 ${issues.length} 处热点超限（存量文件未被触及不在本次判决内）：`,
    );
    for (const i of issues) {
      console.error(`  - ${printIssue(i)}`);
    }
    console.error(
      "[view-hotspots] 处置：拆控制器 hook / 分组 props / 拆文件；存量未触及文件不在本次判决内。",
    );
    return 1;
  }

  // report/full: 读数，不阻断
  const byKind = { imports: 0, "fn-lines": 0, props: 0 };
  for (const i of issues) {
    if (i.kind === "imports") {
      byKind.imports += 1;
    } else if (i.kind === "fn-lines") {
      byKind["fn-lines"] += 1;
    } else if (i.kind === "props") {
      byKind.props += 1;
    }
  }
  console.log(
    `[view-hotspots] 读数（不阻断）：扫描 ${files.length} 个文件，超限 ${issues.length} 处（imports ${byKind.imports} / fn-lines ${byKind["fn-lines"]} / props ${byKind.props}）。`,
  );
  for (const i of issues.slice(0, 40)) {
    console.log(`  - ${printIssue(i)}`);
  }
  if (issues.length > 40) {
    console.log(`  ... 其余 ${issues.length - 40} 处省略`);
  }
  return 0;
}

module.exports = { main, scanFile, inScanScope };
if (require.main === module) {
  process.exit(main());
}

function mergeInProgress() {
  const r = spawnSync("git", ["rev-parse", "--verify", "MERGE_HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 15_000,
  });
  return r.status === 0 && typeof r.stdout === "string" && r.stdout.trim() !== "";
}

/** @returns {Set<string> | null} 与 MERGE_HEAD 逐字不同的暂存路径；读不到 ⇒ null */
function stagedDifferingFromMergeHead() {
  const r = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "diff", "--cached", "MERGE_HEAD", "--name-only"],
    {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  if (r.status !== 0) {
    return null;
  }
  return new Set(
    (r.stdout || "")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((f) => f.replaceAll("\\", "/")),
  );
}
