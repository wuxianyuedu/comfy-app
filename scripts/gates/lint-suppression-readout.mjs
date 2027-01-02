import path from "node:path";

import { loadOxlintConfig } from "./check-a11y-rules.cjs";
import { countDirectiveExemptions } from "./lint-exemptions.mjs";
import { readForScan, walkForScan } from "./gate-scan-read.cjs";
import { hasFlag, isMainModule, scriptArgs } from "../lib/cli.mjs";
import { repoRoot } from "../lib/git.mjs";

const ROOT = repoRoot(import.meta.dirname);
const SRC_ROOT = path.join(ROOT, "src");
const DIRECTIVE_LINE_RE = /(?:oxlint|eslint)-disable/;
const DIRECTIVE_SOURCE_RE = /\.(?:ts|tsx|mjs|cjs|js|jsx)$/;

/** @param {string} root */
function walkSrcSourceFiles(root) {
  /** @type {string[]} */
  const out = [];
  for (const abs of walkForScan(root, DIRECTIVE_SOURCE_RE)) {
    out.push(path.relative(ROOT, abs).split(path.sep).join("/"));
  }
  return out.sort();
}

/** @param {string[]} files */
function countSrcDirectiveLines(files) {
  let total = 0;
  let filesWith = 0;
  /** @type {Map<string, number>} */
  let byKind = new Map();
  for (const rel of files) {
    const text = readForScan(path.join(ROOT, rel));
    if (text === null) {
      continue;
    }
    let n = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!DIRECTIVE_LINE_RE.test(line)) {
        continue;
      }
      n += 1;
      const kind = line.includes("oxlint-disable") ? "oxlint-disable" : "eslint-disable";
      byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    }
    if (n > 0) {
      filesWith += 1;
      total += n;
    }
  }
  return { total, filesWith, byKind };
}

/** @param {string[]} srcFiles */
function countSrcRuleMentions(srcFiles) {
  const counts = countDirectiveExemptions(srcFiles, ROOT);
  /** @type {Array<[string, number]>} */
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { counts, sorted };
}

/**
 * @param {unknown} cfg
 * @returns {{ distinctRules: number, offEntries: number, overrides: number, sorted: Array<[string, number]> }}
 */
function countConfigOffs(cfg) {
  const cfgObj = cfg && typeof cfg === "object" ? /** @type {Record<string, unknown>} */ (cfg) : {};
  const rawOverrides = cfgObj["overrides"];
  const overrides = Array.isArray(rawOverrides) ? rawOverrides : [];
  let offEntries = 0;
  /** @type {Map<string, number>} */
  const byRule = new Map();
  for (const o of overrides) {
    const rules =
      o && typeof o === "object" && "rules" in o && o.rules && typeof o.rules === "object"
        ? /** @type {Record<string, unknown>} */ (o.rules)
        : {};
    for (const [k, v] of Object.entries(rules)) {
      const vv = Array.isArray(v) ? v[0] : v;
      if (vv === "off" || vv === 0) {
        offEntries += 1;
        byRule.set(k, (byRule.get(k) ?? 0) + 1);
      }
    }
  }
  const sorted = [...byRule.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { overrides: overrides.length, offEntries, distinctRules: byRule.size, sorted };
}

async function main() {
  const argv = scriptArgs();
  const json = hasFlag(argv, "--json");
  const srcFiles = walkSrcSourceFiles(SRC_ROOT);
  const lines = countSrcDirectiveLines(srcFiles);
  const mentions = countSrcRuleMentions(srcFiles);
  const cfg = await loadOxlintConfig();
  const offs = countConfigOffs(cfg);

  const report = {
    src: {
      scannedFiles: srcFiles.length,
      directiveLines: lines.total,
      filesWithDirective: lines.filesWith,
      byKind: Object.fromEntries([...lines.byKind.entries()].sort()),
      ruleMentions: [...mentions.sorted].map(([rule, count]) => ({ rule, count })),
    },
    config: {
      overrides: offs.overrides,
      offEntries: offs.offEntries,
      distinctRules: offs.distinctRules,
      byRule: offs.sorted.map(([rule, count]) => ({ rule, count })),
    },
  };

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }

  console.log("[lint-suppression-readout] src 禁用指令（只读）");
  console.log(`  扫描文件：${report.src.scannedFiles}`);
  console.log(`  指令行：${report.src.directiveLines}（含 oxlint/eslint-disable 的行）`);
  console.log(`  涉及文件：${report.src.filesWithDirective}`);
  console.log(
    `  按种类：${
      Object.entries(report.src.byKind)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ") || "(无)"
    }`,
  );
  console.log("  按规则分解（行内指令提到的规则，按次数降序）：");
  for (const { rule, count } of report.src.ruleMentions.slice(0, 40)) {
    console.log(`    - ${rule}: ${count}`);
  }
  if (report.src.ruleMentions.length > 40) {
    console.log(
      `    ... 其余 ${report.src.ruleMentions.length - 40} 条规则省略（用 --json 看全量）`,
    );
  }
  console.log("[lint-suppression-readout] oxlint 配置文件级 off（只读）");
  console.log(`  overrides：${report.config.overrides}`);
  console.log(`  off 条目：${report.config.offEntries}`);
  console.log(`  不同规则：${report.config.distinctRules}`);
  console.log("  按规则分解（同一规则在多个 override 块里 off 各计 1 条）：");
  for (const { rule, count } of report.config.byRule) {
    console.log(`    - ${rule}: ${count}`);
  }
  console.log(
    "[lint-suppression-readout] 结论：读数档（退出码 0）；“已清”= 报错 0 且豁免 0（见 19.3 第 134 行）。",
  );
  return 0;
}

if (isMainModule(import.meta.url)) {
  let code;
  try {
    code = await main();
  } catch (error) {
    console.error(
      `[lint-suppression-readout] 运行失败：${error instanceof Error ? error.message : String(error)}`,
    );
    code = 2;
  }
  // oxlint-disable-next-line unicorn/no-process-exit -- CLI 入口：读数脚本以退出码表达成功/失败
  process.exit(code);
}
