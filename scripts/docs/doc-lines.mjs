#!/usr/bin/env node
/**
 * doc-lines.mjs — 规范文档体量的只读读数（`pnpm doc:lines [--json] [--top N]`）
 *
 * 治的是哪一格：`docs/standards/README.md` 给规范正文定了**软预算**（单篇 800–1000 行，
 * 超限按主题拆），而这条预算此前没有任何读数 —— 一篇文档从 800 行长到 1800 行，
 * 只有人偶然翻到才发现。本入口把「每篇多少行、离预算多远」变成一条随时能敲的命令，
 * 复盘 / 评审 / 写单时贴得出来。
 *
 * 它不是门禁：软预算按定义是**评审提示**，不是硬闸。本入口恒退 0（读到了就算成），
 * 只有「读不到输入面」才退 2（认不出文档目录 / 指定文档不在盘上）—— 与
 * `docs/standards/README.md` 的口径一致：判据会把噪音变成噪音，读数不会。
 *
 * 口径（两条都在这一处定义，别另抄）：
 *   · **软预算线** 800 行 → 提醒「该考虑了」；1000 行 → 超上限（`SOFT_BUDGET`）；
 *   · **行数** = 文件按 `\n` 切出的行数（与 `wc -l` 同源，末尾换行不计）。
 *
 * 遍历面 = `SCOPED_DOCS`（与 `doc:check` / `doc:render` / `doc:toc` 同一份清单，
 * 从 `scripts/docs/doc-facts.cjs` 取）—— **不另立名单**：新增一章时漏改一处，
 * 这里就会对着一份没人维护的副本报数。
 *
 * 用法：
 *   pnpm doc:lines             # 规范正文（`docs/standards/**`），超线的排前面
 *   pnpm doc:lines --top 10    # 只看最长的 N 篇
 *   pnpm doc:lines --json      # 机器读（含 rows 与 overBudget）
 *   pnpm doc:lines --all       # 连产品规格与指南一起读（预算不适用于它们，只出读数）
 *   pnpm doc:lines 07 12       # 只看点名的几篇（认前缀 / basename，与 doc:toc 同口径）
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ROOT: FACT_ROOT, SCOPED_DOCS } = require("./doc-facts.cjs");

/** 夹具注入（用例）：只换「读哪棵树」，认文档仍用同一份 `SCOPED_DOCS`。 */
const ROOT = process.env["DOC_LINES_ROOT"] || FACT_ROOT;

/** 软预算线（行）—— 与 `docs/standards/README.md`「超大章拆分分篇」那条口径同一处。 */
export const SOFT_BUDGET = { remind: 800, limit: 1000 };

/**
 * 预算的适用范围：**规范正文**（`docs/standards/**`）。
 * 产品规格（`docs/product/**`）与长期台账（`docs/guides/**`）不在这条预算里 ——
 * 它们的体量由各自的内容边界决定（需求一条条列、缺陷逐条登记），拆开只会把
 * 「一份台账」变成「十几份台账」。要读数看它们，走 `--all`。 */
/**
 * @param {string} rel 仓库相对路径
 * @returns {boolean} true ⇒ 这条预算适用于它
 */
export function inBudgetScope(rel) {
  return rel.startsWith("docs/standards/");
}

/**
 * 一条读数：文档路径 + 行数 + 相对软预算的判定。
 * @param {string} rel 仓库相对路径
 * @param {number} lines 行数
 * @returns {{rel: string, lines: number, state: "ok"|"remind"|"over"}}
 */
export function classify(rel, lines) {
  const state = lines > SOFT_BUDGET.limit ? "over" : lines > SOFT_BUDGET.remind ? "remind" : "ok";
  return { rel, lines, state };
}

/**
 * 读一份文档的行数：`\n` 切分后去掉末尾那个空串（`wc -l` 同口径）。
 * @param {string} rel
 * @returns {number | null} 读不到 ⇒ null（不折成 0）
 */
export function linesOf(rel, root = ROOT) {
  const full = path.join(root, rel);
  let text;
  try {
    text = fs.readFileSync(full, "utf8");
  } catch {
    return null;
  }
  const parts = text.split("\n");
  if (parts.length > 0 && parts.at(-1) === "") {
    parts.pop();
  }
  return parts.length;
}

/**
 * 全量读数（按行数降序）。
 * @param {Array<string>} docs 默认 = 预算适用面（规范正文，见 `inBudgetScope`）
 * @param {string} root 读哪棵树（用例注入一次性目录）
 * @returns {{rows: Array<{rel: string, lines: number, state: string}>, missing: Array<string>}}
 */
export function collect(docs = SCOPED_DOCS.filter(inBudgetScope), root = ROOT) {
  /** @type {Array<{rel: string, lines: number, state: string}>} */
  const rows = [];
  /** @type {Array<string>} */
  const missing = [];
  for (const rel of docs) {
    const n = linesOf(rel, root);
    if (n === null) {
      missing.push(rel);
      continue;
    }
    rows.push(classify(rel, n));
  }
  rows.sort((a, b) => b.lines - a.lines || a.rel.localeCompare(b.rel));
  return { rows, missing };
}

/**
 * 把名字解析成 `SCOPED_DOCS` 里的一条（前缀 / basename，与 `doc:toc` 同口径）。
 * @param {string} name
 * @returns {{ok: true, rel: string} | {ok: false, reason: string, candidates?: Array<string>}}
 */
export function resolveDoc(name) {
  const raw = String(name).trim().replace(/\.md$/i, "");
  if (raw === "") {
    return { ok: false, reason: "缺少文档名" };
  }
  const docs = SCOPED_DOCS.map((src) => ({ src, key: path.basename(src, ".md") }));
  const exact = docs.find((d) => d.src.replace(/\.md$/i, "") === raw || d.key === raw);
  if (exact) {
    return { ok: true, rel: exact.src };
  }
  const prefixed = docs.filter((d) => d.key.startsWith(raw));
  if (prefixed.length === 1 && prefixed[0]) {
    return { ok: true, rel: prefixed[0].src };
  }
  if (prefixed.length > 1) {
    return {
      ok: false,
      reason: `「${name}」命中 ${prefixed.length} 份文档，不替你挑一份`,
      candidates: prefixed.map((d) => d.key),
    };
  }
  return { ok: false, reason: `「${name}」不在 SCOPED_DOCS 里（本入口只认登记过的文档）` };
}

/**
 * @param {Array<string>} argv
 * @returns {number} 退出码
 */
function main(argv) {
  const flags = new Set(["--json", "--all"]);
  const unknown = argv.filter(
    (a, i) => a.startsWith("--") && !flags.has(a) && !(a === "--top" || argv[i - 1] === "--top"),
  );
  if (unknown.length > 0) {
    process.stderr.write(
      `[doc:lines] 不认识的参数：${unknown.join(" / ")} —— 本入口认 --json / --all / --top <N>，` +
        "以及 `<文档名…>`（退 2 = 没读成）\n",
    );
    return 2;
  }
  const topAt = argv.indexOf("--top");
  const rawTop = topAt === -1 ? "" : String(argv[topAt + 1] ?? "");
  const top = rawTop === "" ? null : Number(rawTop);
  if (top !== null && (!Number.isInteger(top) || top <= 0)) {
    process.stderr.write("[doc:lines] --top 要一个正整数（例：--top 10）\n");
    return 2;
  }
  const names = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--top");
  const scope = argv.includes("--all") ? SCOPED_DOCS : SCOPED_DOCS.filter(inBudgetScope);
  /** @type {Array<{rel: string, lines: number, state: string}>} */
  let rows;
  if (names.length > 0) {
    const picked = [];
    for (const name of names) {
      const resolved = resolveDoc(name);
      if (!resolved.ok) {
        process.stderr.write(`[doc:lines] ${resolved.reason}\n`);
        for (const c of resolved.candidates ?? []) {
          process.stderr.write(`[doc:lines]   · ${c}\n`);
        }
        return 2;
      }
      picked.push(resolved.rel);
    }
    const got = collect(picked);
    if (got.missing.length > 0) {
      process.stderr.write(`[doc:lines] 读不到：${got.missing.join(" / ")}\n`);
      return 2;
    }
    rows = got.rows;
  } else {
    rows = collect(scope).rows;
  }
  if (top !== null) {
    rows = rows.slice(0, top);
  }
  const over = rows.filter((r) => r.state === "over");
  const remind = rows.filter((r) => r.state === "remind");
  if (argv.includes("--json")) {
    process.stdout.write(
      `${JSON.stringify({ budget: SOFT_BUDGET, rows, overBudget: over, remind }, null, 2)}\n`,
    );
    return 0;
  }
  process.stdout.write(
    `[doc:lines] 规范正文体量（软预算 ${SOFT_BUDGET.remind}–${SOFT_BUDGET.limit} 行，` +
      `口径见 docs/standards/README.md「超大章拆分分篇」）· 读数 ${rows.length} 篇` +
      `${argv.includes("--all") ? "（--all：含产品规格与指南）" : ""}\n`,
  );
  for (const r of rows) {
    const mark = r.state === "over" ? "✗ 超预算" : r.state === "remind" ? "· 提醒线" : "  ok";
    const name = path.basename(r.rel, ".md");
    process.stdout.write(`${String(r.lines).padStart(6)}  ${mark}  ${name}\n`);
  }
  process.stdout.write(
    `[doc:lines] 超预算 ${over.length} 篇、过提醒线 ${remind.length} 篇` +
      "（只读读数，恒退 0；超限的按主题拆并保留主章导航）\n",
  );
  return 0;
}

/* 只在被直接执行时跑 main（被 import 时只暴露纯函数给用例）。 */
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exit(main(process.argv.slice(2)));
}
