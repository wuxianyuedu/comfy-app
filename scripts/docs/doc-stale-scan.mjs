#!/usr/bin/env node
/**
 * doc-stale-scan.mjs —— CLI 入口（实现见 doc-stale-scan-core.mjs）。
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  buildIndex,
  candidatesOf,
  classifyPath,
  DEFAULT_MAX,
  PNPM_BUILTINS,
  summarize,
  VERDICT_LABEL,
} from "./doc-stale-scan-core.mjs";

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

const ROOT = process.cwd();
const SKIP = new Set(["node_modules", ".git", ".next", "dist", "coverage", "log", "temp"]);

/** @param {string} file */
export function isHistoricalDoc(file) {
  return file.startsWith("docs/superpowers/specs/") || file.startsWith("docs/superpowers/plans/");
}

/**
 * 递归收 md 文件。
 * @param {string} dir
 * @param {string[]} [out]
 */
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP.has(name)) {
      continue;
    }
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      walk(full, out);
    } else if (name.endsWith(".md")) {
      out.push(full);
    }
  }
  return out;
}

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
  /** @type {any[]} */
  const rows = [];
  for (const target of roots) {
    const full = path.resolve(ROOT, target);
    if (!fs.existsSync(full)) {
      process.stderr.write(`[doc:stale-scan] ${target} 不存在 ⇒ 输入面取不到（退 2）。\n`);
      return 2;
    }
    const files = fs.statSync(full).isDirectory() ? walk(full) : [full];
    for (const file of files) {
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      let heading = "";
      lines.forEach((line, i) => {
        const headingMatch = /^(?<marks>#{1,6})\s+(?<title>.+)$/.exec(line.trim());
        if (headingMatch?.groups) {
          heading = headingMatch.groups["title"] ?? "";
        }
        const lookahead = [];
        for (let j = i + 1; j < Math.min(lines.length, i + 6); j += 1) {
          const next = lines[j] ?? "";
          if (next.trim() === "") {
            break;
          }
          lookahead.push(next);
        }
        const sectionContext = `${heading}\n${line}\n${lookahead.join("\n")}`;
        for (const token of candidatesOf({ text: line, kind })) {
          /** @type {"ok" | "skip" | "pending" | "stale" | null} */
          let verdict = null;
          if (kind === "path" && index !== null) {
            verdict = classifyPath(token, index, sectionContext);
            if (
              verdict === "stale" &&
              isHistoricalDoc(path.relative(ROOT, file).replaceAll("\\", "/"))
            ) {
              verdict = "skip";
            }
          } else if (kind === "command") {
            const known = scripts.has(token) || PNPM_BUILTINS.includes(token);
            verdict = known ? "ok" : "stale";
          }
          rows.push({
            file: path.relative(ROOT, file),
            line: i + 1,
            kind,
            token,
            verified: verdict === null ? null : verdict === "ok",
            verdict,
            context: line.trim().slice(0, 160),
          });
        }
      });
    }
  }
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
    process.stdout.write(`${JSON.stringify({ kind, counts, rows }, null, 2)}\n`);
  } else {
    process.stdout.write(
      `[doc:stale-scan] ${kind}：${rows.length} 条候选（在树 ${counts.ok} · 待人工判断 ${counts.pending} · 确定过期候选 ${counts.stale} · 免判 ${counts.skip}）` +
        "\n[doc:stale-scan] 只读探针：不自动改、不判缺陷；免判 = 非仓库路径 / 运行期生成物 / 第三方依赖 / 历史语境；逐条明细与行号用 --json。\n",
    );
    if (stale.length > 0) {
      process.stdout.write(`▼ ${VERDICT_LABEL.stale}（按文件聚合，同类合并）\n`);
      for (const g of stale) {
        process.stdout.write(`  ${g.file}\n`);
        for (const t of g.tokens) {
          const shown = t.lines.slice(0, 3).join(",");
          const more = t.lines.length > 3 ? `+${t.lines.length - 3}` : "";
          process.stdout.write(`    ${t.token} ×${t.count} · L${shown}${more}\n`);
        }
      }
      if (left.stale > 0) {
        process.stdout.write(
          `  ……另有 ${left.stale} 条未列出（--max 调大上限，或 --json 取全）。\n`,
        );
      }
    }
    if (pending.length > 0) {
      process.stdout.write(`▼ ${VERDICT_LABEL.pending}（只到文件级计数，逐条用 --json）\n`);
      for (const p of pending) {
        process.stdout.write(`  ${p.file} · ${p.count} 条 / ${p.tokens} 个不同 token\n`);
      }
      if (left.pending > 0) {
        process.stdout.write(`  ……另有 ${left.pending} 份文件未列出（--max 调大上限）。\n`);
      }
    }
    if (counts.stale === 0 && counts.pending === 0) {
      process.stdout.write("  ✓ 没有被判为过期或待判断的候选。\n");
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
