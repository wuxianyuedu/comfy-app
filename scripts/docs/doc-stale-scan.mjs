#!/usr/bin/env node
/**
 * doc-stale-scan.mjs —— CLI 入口（实现见 doc-stale-scan-core.mjs）。
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { buildIndex, DEFAULT_MAX, summarize, VERDICT_LABEL } from "./doc-stale-scan-core.mjs";
import { scanDocRows, walkMarkdown } from "./doc-stale-scan-rows.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

export {
  buildIndex,
  candidatesOf,
  classifyPath,
  DEFAULT_MAX,
  ignoredRoots,
  pathTokenOf,
  PNPM_BUILTINS,
  resolvesWithExtension,
  resolvesSuffix,
  summarize,
  VERDICT_LABEL,
} from "./doc-stale-scan-core.mjs";
export { isHistoricalDoc, scanDocRows, walkMarkdown } from "./doc-stale-scan-rows.mjs";

const ROOT = process.cwd();

/**
 * 取某个取值型旗标的实参（`--kind` / `--max` 各一次）。
 *
 * @param {string[]} argv
 * @param {string} flag
 * @returns {string | null}
 */
function flagValue(argv, flag) {
  const at = argv.indexOf(flag);
  if (at === -1) {
    return null;
  }
  const value = argv.slice(at + 1).at(0);
  if (value === undefined || value.startsWith("--")) {
    return null;
  }
  return value;
}

/** @param {string[]} argv */
function main(argv) {
  const json = argv.includes("--json");
  const kinds = ["path", "symbol", "command", "anchor", "count"];
  const kind = flagValue(argv, "--kind") ?? "path";
  if (!kinds.includes(kind)) {
    process.stderr.write("[doc-stale-scan] --kind 只认 path|symbol|command|anchor|count。\n");
    return 2;
  }
  const maxRaw = flagValue(argv, "--max");
  const max = maxRaw === null ? DEFAULT_MAX : Number(maxRaw);
  if (!Number.isInteger(max) || max < 1) {
    process.stderr.write("[doc-stale-scan] --max 只认正整数（列出的候选条数上限）。\n");
    return 2;
  }
  /** @type {string[]} */
  const targets = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (a === "--kind" || a === "--max") {
      i += 1;
      continue;
    }
    if (!a.startsWith("--")) {
      targets.push(a);
    }
  }
  const roots = targets.length > 0 ? targets : ["docs"];
  const scripts = new Set(
    Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts ?? {}),
  );
  const index = kind === "path" ? buildIndex(ROOT) : null;
  /** @type {Array<{rel:string, text:string}>} */
  const docs = [];
  for (const target of roots) {
    const full = path.resolve(ROOT, target);
    if (!fs.existsSync(full)) {
      process.stderr.write(`[doc:stale-scan] ${target} 不存在 ⇒ 输入面取不到（退 2）。\n`);
      return 2;
    }
    const files = fs.statSync(full).isDirectory() ? walkMarkdown(full) : [full];
    for (const file of files) {
      docs.push({
        rel: path.relative(ROOT, file).split(path.sep).join("/"),
        text: fs.readFileSync(file, "utf8"),
      });
    }
  }
  const rows = scanDocRows(docs, { kind, scripts, index }).map((r) => ({
    ...r,
    verified: r.verdict === null ? null : r.verdict === "ok",
  }));
  const { counts, stale, pending, left } = summarize(
    rows.map((r) => ({
      file: r.file,
      line: r.line,
      token: r.token,
      verdict: r.verdict ?? "pending",
    })),
    { max },
  );
  if (json) {
    writeStdout(`${JSON.stringify({ kind, counts, rows }, null, 2)}\n`);
  } else {
    writeStdout(
      `[doc:stale-scan] ${kind}：${rows.length} 条候选（在树 ${counts.ok} · 待人工判断 ${counts.pending} · 确定过期候选 ${counts.stale} · 免判 ${counts.skip}）` +
        "\n[doc:stale-scan] 只读探针：不自动改；免判 = 非仓库路径 / 运行期生成物 / 第三方依赖 / 历史语境；逐条明细与行号用 --json。" +
        "\n[doc:stale-scan] `--kind path` 的确定过期档已接进 `pnpm doc:check` 的硬门槛（遍历面 SCOPED_DOCS，存量清零 ⇒ 命中即红）；其余 kind 仍只出候选。\n",
    );
    if (stale.length > 0) {
      writeStdout(`▼ ${VERDICT_LABEL.stale}（按文件聚合，同类合并）\n`);
      for (const g of stale) {
        writeStdout(`  ${g.file}\n`);
        for (const t of g.tokens) {
          const shown = t.lines.slice(0, 3).join(",");
          const more = t.lines.length > 3 ? `+${t.lines.length - 3}` : "";
          writeStdout(`    ${t.token} ×${t.count} · L${shown}${more}\n`);
        }
      }
      if (left.stale > 0) {
        writeStdout(`  ……另有 ${left.stale} 条未列出（--max 调大上限，或 --json 取全）。\n`);
      }
    }
    if (pending.length > 0) {
      writeStdout(`▼ ${VERDICT_LABEL.pending}（只到文件级计数，逐条用 --json）\n`);
      for (const p of pending) {
        writeStdout(`  ${p.file} · ${p.count} 条 / ${p.tokens} 个不同 token\n`);
      }
      if (left.pending > 0) {
        writeStdout(`  ……另有 ${left.pending} 份文件未列出（--max 调大上限）。\n`);
      }
    }
    if (counts.stale === 0 && counts.pending === 0) {
      writeStdout("  ✓ 没有被判为过期或待判断的候选。\n");
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(scriptArgs());
}
