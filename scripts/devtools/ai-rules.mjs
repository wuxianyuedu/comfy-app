#!/usr/bin/env node
/**
 * ai-rules.mjs —— AI 硬规则的机器可读注册表（`pnpm ai:rules`）。
 *
 * 每条规则固定带 `id / title / 触发 glob / 执行者 / 文档锚点 / 用例`，
 * `ai:brief` 按任务改动面注入命中的子集；`--check` 核对规则、执行者、文档与用例是否漂移。
 *
 * 用法：
 *   pnpm ai:rules [--changed <路径…>] [--json]
 *   pnpm ai:rules --check [--json]
 *   pnpm ai:rules --help
 *
 * 退出码：0 = 正常；1 = 一致性校验失败；2 = 参数不成立。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";

import { RULES } from "./ai-rules-data.mjs";

export { RULES };

const TAG = "[ai:rules]";
const ROOT = repoRoot(import.meta.dirname);

/** @param {string} text */
function escapeRegExp(text) {
  return text.replaceAll(/[.+^${}()|[\]\\]/g, String.raw`\$&`);
}

/**
 * 把路径 glob 转成正则：双星加斜杠可匹配零层目录，`*` 不跨目录。
 *
 * @param {string} pattern
 * @returns {RegExp}
 */
export function globToRegExp(pattern) {
  const p = pattern.replaceAll("\\", "/");
  let out = "^";
  let i = 0;
  while (i < p.length) {
    if (p.startsWith("**/", i)) {
      out += "(?:.*/)?";
      i += 3;
    } else if (p.startsWith("**", i)) {
      out += ".*";
      i += 2;
    } else if (p[i] === "*") {
      out += "[^/]*";
      i += 1;
    } else if (p[i] === "?") {
      out += "[^/]";
      i += 1;
    } else {
      out += escapeRegExp(p[i] ?? "");
      i += 1;
    }
  }
  return new RegExp(`${out}$`);
}

/**
 * 判断一个文件路径是否命中规则的任一触发 glob。
 *
 * @param {{triggers: string[]}} rule
 * @param {string} file
 * @returns {boolean}
 */
export function ruleMatchesFile(rule, file) {
  const normalized = file.replaceAll("\\", "/");
  return rule.triggers.some((pattern) => globToRegExp(pattern).test(normalized));
}

/**
 * 按改动面选出命中的规则（按注册表顺序去重）。
 *
 * @param {string[]} files
 * @returns {Array<{id: string, title: string, triggers: string[],
 *   executor: {kind: string, path: string}, doc: {path: string, anchor: string},
 *   test: string}>}
 */
export function selectRules(files) {
  const normalized = files.map((file) => file.replaceAll("\\", "/")).filter(Boolean);
  return RULES.filter((rule) => normalized.some((file) => ruleMatchesFile(rule, file)));
}

/**
 * 校验规则注册表与磁盘上的执行者、文档锚点、用例是否存在且不重复。
 *
 * @param {string} root
 * @returns {{ok: boolean, problems: string[], checked: number}}
 */
export function validateRules(root) {
  const problems = [];
  const seen = new Set();
  for (const rule of RULES) {
    if (seen.has(rule.id)) {
      problems.push(`规则 id 重复：${rule.id}`);
    }
    seen.add(rule.id);
    if (!Array.isArray(rule.triggers) || rule.triggers.length === 0) {
      problems.push(`${rule.id} 缺少触发 glob`);
    }
    const executorPath = path.join(root, rule.executor.path);
    if (!fs.existsSync(executorPath)) {
      problems.push(`${rule.id} 的执行者不存在：${rule.executor.path}`);
    }
    const docPath = path.join(root, rule.doc.path);
    if (!fs.existsSync(docPath)) {
      problems.push(`${rule.id} 的文档不存在：${rule.doc.path}`);
    } else {
      const docText = fs.readFileSync(docPath, "utf8");
      if (!docText.includes(rule.doc.anchor)) {
        problems.push(`${rule.id} 的文档锚点在 ${rule.doc.path} 中找不到：${rule.doc.anchor}`);
      }
    }
    const testPath = path.join(root, rule.test);
    if (!fs.existsSync(testPath)) {
      problems.push(`${rule.id} 的用例不存在：${rule.test}`);
    }
  }
  return { ok: problems.length === 0, problems, checked: RULES.length };
}

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const parsed = parseCliArgs(argv, {
    boolean: ["--help", "-h", "--json", "--check"],
    multi: ["--changed"],
  });
  return {
    help: parsed.flags.has("--help") || parsed.flags.has("-h"),
    json: parsed.flags.has("--json"),
    check: parsed.flags.has("--check"),
    changed: parsed.lists["--changed"] ?? [],
    unknown: parsed.unknown,
  };
}

const USAGE =
  "用法：\n" +
  "  pnpm ai:rules [--changed <路径…>] [--json]\n" +
  "  pnpm ai:rules --check [--json]\n" +
  "  查看机器可读规则注册表，或按改动面筛选；--check 校验执行者/文档锚点/用例一致性。\n" +
  "退出码：0 = 正常；1 = 一致性校验失败；2 = 参数不成立\n";

/**
 * @param {string[]} argv
 * @param {{root?: string}} [deps]
 * @returns {number}
 */
export function main(argv = scriptArgs(), deps = {}) {
  const root = deps.root ?? ROOT;
  const args = parseArgs(argv);
  if (args.help) {
    writeStdout(USAGE);
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(`${TAG} 不认识的参数：${args.unknown.join(" / ")}（退 2）\n`);
    return 2;
  }
  if (args.check) {
    const checked = validateRules(root);
    const result = {
      ok: checked.ok,
      code: checked.ok ? 0 : 1,
      stage: "ai:rules",
      checked: checked.checked,
      problems: checked.problems,
    };
    if (args.json) {
      writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    } else if (checked.ok) {
      writeStdout(`${TAG} ✓ 规则注册表一致（${checked.checked} 条）\n`);
    } else {
      process.stderr.write(`${TAG} 规则注册表不一致：\n${checked.problems.join("\n")}\n`);
    }
    return result.code;
  }
  const matched = args.changed.length > 0 ? selectRules(args.changed) : RULES;
  const result = {
    ok: true,
    code: 0,
    stage: "ai:rules",
    total: RULES.length,
    matched: matched.length,
    rules: matched,
    problems: [],
  };
  if (args.json) {
    writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  const lines = [`${TAG} 命中规则 ${matched.length}/${RULES.length} 条`];
  for (const rule of matched) {
    lines.push(
      `  · ${rule.id}：${rule.title}（执行者 ${rule.executor.path}）；文档 ${rule.doc.path} ${rule.doc.anchor}；用例 ${rule.test}`,
    );
  }
  writeStdout(`${lines.join("\n")}\n`);
  return 0;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
