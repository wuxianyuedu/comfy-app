/**
 * doc-stale-scan-rows.mjs —— 「候选行扫描」那一半：收 md、逐行抽候选、给分档。
 *
 * 从 `doc-stale-scan-core.mjs` 拆出来只为一件事：`max-lines` 400 行的硬口径
 * （分档规则 + 索引构建 + 聚合摘要已经在 core 里，扫描循环再加进去就撞线）。
 *
 * 这份实现被两处调用，**只此一份**（§12.12）：
 *   · `pnpm doc:stale-scan` 的只读巡检（`doc-stale-scan.mjs`）；
 *   · `pnpm doc:check` 的「文档代码落点是否还在树上」硬门槛
 *     （`scripts/gates/check-doc-stale-paths.cjs`）。
 * 两处各写一遍扫描循环，早晚在「同一份文档给出两种分档」上分叉。
 */
import fs from "node:fs";
import path from "node:path";

import { PNPM_BUILTINS, candidatesOf, classifyPath } from "./doc-stale-scan-core.mjs";

/** 目录形态的跳过项（收 md 时整棵不进的目录）。 */
const WALK_SKIP = new Set(["node_modules", ".git", ".next", "dist", "coverage", "log", "temp"]);

/** @param {string} file */
export function isHistoricalDoc(file) {
  return file.startsWith("docs/superpowers/specs/") || file.startsWith("docs/superpowers/plans/");
}

/**
 * 递归收 md 文件。
 * @param {string} dir
 * @param {string[]} [out]
 */
export function walkMarkdown(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (WALK_SKIP.has(name)) {
      continue;
    }
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      walkMarkdown(full, out);
    } else if (name.endsWith(".md")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * 扫一批文档，逐候选给分档。`file` 集合的收法（目录递归 / 点名文件）留在调用方。
 *
 * 小节语境 = 「最近一个标题 + 本行 + 后五行的非空段落」：`classifyPath` 靠它认「已删除 /
 * 生成物」这类语境免判，所以两处（巡检 CLI 与硬门槛）必须算同一份上下文。
 *
 * @param {Array<{rel:string, text:string}>} docs 逐份文档（`rel` 用正斜杠仓库相对路径）
 * @param {{kind?: string, scripts?: Set<string> | null, index?: any}} [opts]
 * @returns {Array<{file:string, line:number, kind:string, token:string, verdict:"ok"|"skip"|"pending"|"stale"|null, context:string}>}
 */
export function scanDocRows(docs, { kind = "path", scripts = null, index = null } = {}) {
  /** @type {Array<{file:string, line:number, kind:string, token:string, verdict:"ok"|"skip"|"pending"|"stale"|null, context:string}>} */
  const rows = [];
  for (const doc of docs) {
    const lines = doc.text.split(/\r?\n/);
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
          if (verdict === "stale" && isHistoricalDoc(doc.rel)) {
            verdict = "skip";
          }
        } else if (kind === "command") {
          const known = (scripts ?? new Set()).has(token) || PNPM_BUILTINS.includes(token);
          verdict = known ? "ok" : "stale";
        }
        rows.push({
          file: doc.rel,
          line: i + 1,
          kind,
          token,
          verdict,
          context: line.trim().slice(0, 160),
        });
      }
    });
  }
  return rows;
}
