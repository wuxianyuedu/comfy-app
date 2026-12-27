/**
 * lint-exemptions.mjs —— 「已清规则」的豁免读数（行内禁用指令 + 文件级关闭）共享件。
 * 供 `check-oxlint-zero-rules.mjs` 调用；自己不判成败。
 */
import { readdirSync } from "node:fs";
import path from "node:path";

import {
  fullRulesetScopeOverrides,
  fullRulesetStockOverrides,
} from "../lib/oxlint-full-ruleset-stock.mjs";
import { readForScan, walkForScan } from "./gate-scan-read.cjs";

const DIRECTIVE_SOURCE_RE = /\.(?:ts|tsx|mjs|cjs|js|jsx)$/;

/**
 * 运行期兜底读取 `runGateStep` 的 error（类型收窄把该分支排除了，但失败路径仍要判）。
 * @param {{ error?: unknown }} result
 * @returns {Error | null}
 */
export function stepErrorOf(result) {
  return result.error instanceof Error ? result.error : null;
}

/**
 * 规范化规则名：`eslint/` 前缀去掉（oxlint 诊断码与禁用指令的拼法可能差一层前缀）。
 * @param {string} rule
 * @returns {string}
 */
export function canonicalRule(rule) {
  return rule.startsWith("eslint/") ? rule.slice("eslint/".length) : rule;
}

/**
 * 列出仓内可写禁用指令的源码文件（仓库相对 POSIX 路径，按字典序）。
 * 读取走共享 `gate-scan-read.cjs` 的目录遍历（条目消失降级、口径一致）。
 * @param {string} root
 * @returns {string[]}
 */
export function walkZeroRuleSourceFiles(root) {
  /** @type {Set<string>} */
  const out = new Set();
  for (const dir of ["src", "tests", "scripts", "e2e", "tools", ".storybook"]) {
    for (const abs of walkForScan(path.join(root, dir), DIRECTIVE_SOURCE_RE)) {
      out.add(path.relative(root, abs).split(path.sep).join("/"));
    }
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && DIRECTIVE_SOURCE_RE.test(entry.name)) {
      out.add(entry.name);
    }
  }
  return [...out].sort();
}

/**
 * 全仓禁用指令按规则计数（逐行 / 逐块都计；同一指令列多条规则各计一条）。
 * @param {string[]} files
 * @param {string} root
 * @returns {Map<string, number>}
 */
export function countDirectiveExemptions(files, root) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  /** @param {string} raw */
  const addRules = (raw) => {
    const [rulesPartRaw = ""] = raw.split("--");
    const rulesPart = rulesPartRaw.trim();
    if (rulesPart === "") {
      return;
    }
    for (const token of rulesPart.split(/[,\s]+/)) {
      if (token === "" || token === "--") {
        continue;
      }
      const key = canonicalRule(token);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  };
  for (const rel of files) {
    const text = readForScan(path.join(root, rel));
    if (text === null) {
      continue;
    }
    const lineRe = /^\s*\/\/\s*oxlint-disable(?:-next-line|-line)?\s+(?<rest>.+)$/gm;
    for (const m of text.matchAll(lineRe)) {
      addRules(m.groups?.["rest"] ?? "");
    }
    const blockRe = /\/\*\s*oxlint-disable(?:-next-line|-line)?\s+(?<rest>[\s\S]*?)\*\//g;
    for (const m of text.matchAll(blockRe)) {
      addRules(m.groups?.["rest"] ?? "");
    }
  }
  return counts;
}

/**
 * glob 模式 → 正则（覆盖本仓 override 用到的几种：目录内通配、`**` 前缀与 `*.ext`）。
 * @param {string} glob
 * @returns {RegExp}
 */
function globToRegExp(glob) {
  let re = "^";
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i] ?? "";
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 3;
          continue;
        }
        re += ".*";
        i += 2;
        continue;
      }
      re += "[^/]*";
      i += 1;
      continue;
    }
    if (ch === "?") {
      re += "[^/]";
      i += 1;
      continue;
    }
    re += ch.replaceAll(/[.+^${}()|[\]\\]/g, String.raw`\$&`);
    i += 1;
  }
  return new RegExp(`${re}$`);
}

/**
 * 文件级关闭（override）按规则计数：(规则, 文件) 对数（同规则同一文件只算一对）。
 * @param {string[]} files
 * @returns {Map<string, number>}
 */
export function countFileLevelExemptions(files) {
  /** @type {Map<string, Set<string>>} */
  const pairs = new Map();
  /** @type {Array<{ files: string[], rules: Record<string, string> }>} */
  const overrides = [...fullRulesetScopeOverrides, ...fullRulesetStockOverrides];
  for (const override of overrides) {
    const matchers = override.files.map(globToRegExp);
    for (const rule of Object.keys(override.rules)) {
      const key = canonicalRule(rule);
      let matched = pairs.get(key);
      if (!matched) {
        matched = new Set();
        pairs.set(key, matched);
      }
      for (const file of files) {
        if (matchers.some((re) => re.test(file))) {
          matched.add(file);
        }
      }
    }
  }
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const [rule, set] of pairs) {
    counts.set(rule, set.size);
  }
  return counts;
}

/**
 * 每条已清规则的「报错数 / 豁免数」汇总（豁免 = 行内禁用 + 文件级关闭）。
 * @param {Array<{ rule: string }>} rules
 * @param {Map<string, number>} directiveCounts
 * @param {Map<string, number>} fileLevelCounts
 * @param {Map<string, number>} errorCounts
 * @returns {Array<{ rule: string, errors: number, directives: number, fileLevel: number, exemptions: number, status: string }>}
 */
export function buildExemptionSummary(rules, directiveCounts, fileLevelCounts, errorCounts) {
  return rules.map(({ rule }) => {
    const key = canonicalRule(rule);
    const directives = directiveCounts.get(key) ?? 0;
    const fileLevel = fileLevelCounts.get(key) ?? 0;
    const exemptions = directives + fileLevel;
    const errors = errorCounts.get(key) ?? 0;
    const status = errors > 0 ? "回潮" : exemptions > 0 ? "未清" : "已清";
    return { rule, errors, directives, fileLevel, exemptions, status };
  });
}

/**
 * 一次生成「每条已清规则 报错数 / 豁免数」读数：行内禁用 + 文件级关闭 + 报错数。
 * @param {{ rules: Array<{ rule: string }>, hits: Array<{ code?: unknown }>, ruleForCode: Map<string, string>, root: string }} input
 * @returns {{ lines: string[], note: string, redNote: string }}
 */
export function exemptionReport({ rules, hits, ruleForCode, root }) {
  const files = walkZeroRuleSourceFiles(root);
  const directiveCounts = countDirectiveExemptions(files, root);
  const fileLevelCounts = countFileLevelExemptions(files);
  /** @type {Map<string, number>} */
  const errorCounts = new Map();
  for (const d of hits) {
    const code = typeof d.code === "string" ? d.code : "";
    if (code === "") {
      continue;
    }
    const rule = ruleForCode.get(code);
    if (rule === undefined) {
      continue;
    }
    errorCounts.set(rule, (errorCounts.get(rule) ?? 0) + 1);
  }
  const summary = buildExemptionSummary(rules, directiveCounts, fileLevelCounts, errorCounts);
  const lines = summary.map(
    (s) =>
      `  ${s.rule}: 报错 ${s.errors} / 豁免 ${s.exemptions} 条（行内 ${s.directives} + 文件级 ${s.fileLevel} 对）${
        s.status === "未清" ? ` —— 未清：豁免 ${s.exemptions} 条` : ` —— ${s.status}`
      }`,
  );
  const uncleared = summary.filter((s) => s.errors === 0 && s.exemptions > 0);
  const total = uncleared.reduce((sum, s) => sum + s.exemptions, 0);
  return {
    lines,
    note:
      uncleared.length > 0
        ? `；未清：豁免 ${total} 条（${uncleared.length} 条规则报错 0 但存在豁免）`
        : "",
    redNote: uncleared.length > 0 ? `当前未清：豁免 ${total} 条。` : "",
  };
}
