#!/usr/bin/env node
/**
 * doc-reading-table.mjs —— 把 `scripts/docs/doc-reading-map.mjs` 渲染成 `AGENTS.md` 里那张
 * 「强制先读规范文档的改动范围」表（**单一出处 = 数据文件**，表是它的产物）。
 *
 * 为什么这样：那张表与 `doc-reading-map.mjs` 曾是**同一份事实的两份手抄**，靠一条双向对账用例
 * 逼人两边一起改 —— 每次改映射都要手敲十几行 Markdown 表。现在人读面由本模块渲染：
 *   · `--check`（默认）：表与渲染结果**逐格一致**才退 0；不一致退 1；
 *   · `--write`：就地刷新那段并交给 oxfmt 对齐（对齐是格式器的事，本模块只产内容）。
 *
 * ⚠️ 比较按**单元格**归一（去掉每个单元格两端的空白与对齐填充）而不是整段逐字——列宽由
 * `oxfmt` 排，写死宽度就要求两边用同一套宽度算法（中文按双宽算），那等于把格式器的实现
 * 复制一份。判的是**内容**：行序、每行的三格文字都必须一致。
 *
 * 定位口是围栏标记 `<!-- BEGIN:doc-reading-table -->` / `<!-- END:doc-reading-table -->`；
 * 缺任一侧 ⇒ 退 2（没跑成，不静默当成「一致」）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { DOC_READING_MAP } from "./doc-reading-map.mjs";
import { runGateStep } from "../lib/proc.mjs";
import { scriptArgs } from "../lib/cli.mjs";

export const TABLE_BEGIN = "<!-- BEGIN:doc-reading-table -->";
export const TABLE_END = "<!-- END:doc-reading-table -->";
const AGENTS_REL = "AGENTS.md";

/** 单元格里的 `|` 会拆列 ⇒ 转义；换行压成空格。 */
/** @param {string} text */
function cell(text) {
  return String(text)
    .replaceAll("|", String.raw`\|`)
    .replaceAll(/\s+/g, " ")
    .trim();
}

/** 一行字符串 → 单元格数组（去掉首尾的 `|`）。
 * @param {string} line
 * @returns {Array<string>}
 */
function cellsOf(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((/** @type {string} */ c) => c.trim());
}

/**
 * 渲染那张表（含首尾围栏标记；围栏与表之间留一空行，因为 `oxfmt` 会补它）。
 *
 * @param {typeof DOC_READING_MAP} [entries]
 * @returns {string}
 */
export function renderDocReadingTable(entries = DOC_READING_MAP) {
  const lines = [
    TABLE_BEGIN,
    "",
    "| 范围 | 路径 / 触发条件 | 规范章节 |",
    "| ---- | ---- | ---- |",
  ];
  for (const entry of entries) {
    const where =
      entry.paths.length > 0
        ? entry.paths.map((p) => `\`${p}\``).join("、")
        : `（按动作）${entry.when ?? ""}`;
    lines.push(`| ${cell(entry.scope)} | ${cell(where)} | \`${entry.doc}\` ${cell(entry.spec)} |`);
  }
  lines.push("", TABLE_END);
  return lines.join("\n");
}

/**
 * 从 AGENTS.md 全文里抠出表格那一段（围栏之间）的行。
 * @param {string} text
 * @returns {{ ok: true, rows: Array<Array<string>> } | { ok: false, reason: string }}
 */
function tableRows(text) {
  const begin = text.indexOf(TABLE_BEGIN);
  const end = text.indexOf(TABLE_END, begin + 1);
  if (begin === -1 || end === -1) {
    return { ok: false, reason: "AGENTS.md 缺表格围栏标记（BEGIN / END 不成对）" };
  }
  const rows = text
    .slice(begin, end)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|"))
    .map(cellsOf)
    /* 分隔行（`| ---- |`）不进比对：它只是 Markdown 语法，宽度随手一改就变。 */
    .filter((cells) => !cells.every((/** @type {string} */ c) => /^:?-+:?$/.test(c)));
  return { ok: true, rows };
}

/**
 * 判 AGENTS.md 里那段与渲染结果是否**逐格一致**。
 *
 * @param {string} text
 * @param {typeof DOC_READING_MAP} [entries]
 * @returns {{ ok: boolean, reason?: string }}
 */
export function judgeDocReadingTable(text, entries = DOC_READING_MAP) {
  const got = tableRows(text);
  if (!got.ok) {
    return got;
  }
  const wantParsed = tableRows(renderDocReadingTable(entries));
  if (!wantParsed.ok) {
    return { ok: false, reason: "渲染结果里取不到表格行 —— 渲染器自己坏了" };
  }
  if (got.rows.length !== wantParsed.rows.length) {
    return {
      ok: false,
      reason: `AGENTS.md 的表有 ${got.rows.length} 行、数据有 ${wantParsed.rows.length} 行 —— 跑一次 \`pnpm doc:reading-table\` 刷新它（别手改那张表）`,
    };
  }
  for (let i = 0; i < got.rows.length; i += 1) {
    const a = (got.rows[i] ?? []).join(" | ");
    const b = (wantParsed.rows[i] ?? []).join(" | ");
    if (a !== b) {
      return {
        ok: false,
        reason: `AGENTS.md 的表第 ${i + 1} 行与数据不一致：\n  文档：${a}\n  数据：${b}\n  跑一次 \`pnpm doc:reading-table\` 刷新它（别手改那张表）`,
      };
    }
  }
  return { ok: true };
}

/**
 * 把 AGENTS.md 里那段表换成本模块渲染的结果。
 *
 * @param {string} text
 * @param {typeof DOC_READING_MAP} [entries]
 * @returns {string}
 */
export function replaceDocReadingTable(text, entries = DOC_READING_MAP) {
  const begin = text.indexOf(TABLE_BEGIN);
  const end = text.indexOf(TABLE_END, begin + 1);
  if (begin === -1 || end === -1) {
    throw new Error(`AGENTS.md 缺表格围栏标记（BEGIN ${begin} / END ${end}）`);
  }
  return `${text.slice(0, begin)}${renderDocReadingTable(entries)}${text.slice(end + TABLE_END.length)}`;
}

/** 写完交给格式器对齐列宽（对齐归 oxfmt，不在这里实现一套宽度算法）。 */
function reformat() {
  try {
    const res = runGateStep(process.execPath, ["node_modules/oxfmt/bin/oxfmt", AGENTS_REL], {
      stdio: ["ignore", "ignore", "inherit"],
      timeoutMs: 60_000,
      echo: false,
    });
    if (!res.ok) {
      throw new Error(res.error?.message ?? `oxfmt 退出码 ${res.status ?? "?"}`);
    }
  } catch (error) {
    console.error(
      `[doc-reading-table] 表已写入，但交给 oxfmt 对齐失败（${
        error instanceof Error ? error.message : String(error)
      }）—— 自己跑一次 \`pnpm exec oxfmt ${AGENTS_REL}\``,
    );
  }
}

/** @param {Array<string>} argv */
function main(argv) {
  const write = argv.includes("--write");
  if (!write && !argv.includes("--check") && argv.length > 0) {
    console.error("[doc-reading-table] 不认识：只收 --check（默认）与 --write");
    return 2;
  }
  const text = readFileSync(AGENTS_REL, "utf8");
  if (write) {
    writeFileSync(AGENTS_REL, replaceDocReadingTable(text), "utf8");
    reformat();
    console.log("[doc-reading-table] 已按 doc-reading-map.mjs 刷新 AGENTS.md 的改动范围表");
    return 0;
  }
  try {
    const verdict = judgeDocReadingTable(text);
    if (verdict.ok) {
      console.log("[doc-reading-table] ✓ AGENTS.md 的改动范围表与 doc-reading-map.mjs 一致");
      return 0;
    }
    console.error(`[doc-reading-table] ${verdict.reason ?? "不一致"}`);
    return 1;
  } catch (error) {
    console.error(
      `[doc-reading-table] 没跑成：${error instanceof Error ? error.message : String(error)}`,
    );
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exitCode = main(scriptArgs());
}
