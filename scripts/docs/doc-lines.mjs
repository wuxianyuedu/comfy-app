#!/usr/bin/env node
/**
 * doc-lines.mjs — 规范文档体量的读数 + 软预算判定（`pnpm doc:lines [--json] [--top N]`）
 *
 * 治的是哪一格：`docs/standards/README.md` 给规范正文定了**软预算**（单篇 800–1000 行，
 * 超限按主题拆），而这条预算此前没有任何读数 —— 一篇文档从 800 行长到 1800 行，
 * 只有人偶然翻到才发现。本入口把「每篇多少行、离预算多远」变成一条随时能敲的命令，
 * 复盘 / 评审 / 写单时贴得出来。
 *
 * 默认档仍不是门禁：软预算按定义是**评审提示**，不是硬闸。默认读数恒退 0（读到了就算成），
 * 只有「读不到输入面」才退 2（认不出文档目录 / 指定文档不在盘上）。
 *
 * 判定档（`--check`）是这条软预算的**执行者**（8047）：只看这次改动面里的规范正文，
 * 判「已有过提醒线（>800 行）的文档不得继续增长；新增文档或未过线的文档不得超过 1000 行」。
 * 三态：0 = 改动面干净或没碰规范正文；1 = 有文档越线；2 = 读不到改动面 / 基线（没判 ≠ 绿）。
 * `--staged` 取暂存面（提交钩子用）；不带时按相对基线的改动面 + 工作区判（verify:changed 用）。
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
 *   pnpm doc:lines --check     # 判定档：规范正文改动面不得越线（退 0/1/2）
 *   pnpm doc:lines --check --staged  # 只判暂存面（pre-commit 用）
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

import { isMainModule, scriptArgs } from "../lib/cli.mjs";

const require = createRequire(import.meta.url);
const { ROOT: FACT_ROOT, SCOPED_DOCS } = require("./doc-facts.cjs");

/** 夹具注入（用例）：只换「读哪棵树」，认文档仍用同一份 `SCOPED_DOCS`。 */
const ROOT = process.env["DOC_LINES_ROOT"] || FACT_ROOT;
const GIT_PATH = ["-c", "core.quotePath=false"];

/**
 * 读一次 git（同步、不回显、超时按失败收）。本脚本刻意不 import `scripts/lib/git.mjs` /
 * `changed-scope.mjs`：那两条会把 `launcher-core/shell.mjs`（以及它 import 的 `src` 下
 * `.ts` 文件）一起拉进模块图，而文档判据的稀疏探针树里没有那些 `src` 文件；本入口只读 git 文本。
 * @param {string[]} args
 * @param {string} root
 * @returns {{ok: boolean, out: string}}
 */
function gitText(args, root) {
  const r = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (r.error || r.status !== 0) {
    return { ok: false, out: "" };
  }
  return { ok: true, out: String(r.stdout) };
}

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
 * 一段文本的行数：`\n` 切分后去掉末尾那个空串（`wc -l` 同口径）。
 * @param {string} text
 * @returns {number}
 */
export function linesFromText(text) {
  const parts = text.split("\n");
  if (parts.length > 0 && parts.at(-1) === "") {
    parts.pop();
  }
  return parts.length;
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
  return linesFromText(text);
}

/**
 * 判一篇规范文档在改动前后是否越过软预算。
 *
 * 规则（8047）：
 *   · 新增文档（before = null）：不得超过 `limit`（1000 行）；
 *   · 存量文档：基线已过提醒线（`before > remind`）⇒ 不得增长（上限 = before）；
 *     未过线的存量文档 ⇒ 仍以 `limit` 为上限。
 * 删除（after = null）永远不算违规。
 *
 * @param {string} rel
 * @param {number | null} before 基线行数（新增 = null）
 * @param {number | null} after 当前行数（删除 = null）
 * @returns {{rel: string, before: number | null, after: number | null, ok: true, reason: ""} | {rel: string, before: number | null, after: number | null, ok: false, reason: string}}
 */
export function judgeBudget(rel, before, after) {
  if (after === null) {
    return { rel, before, after, ok: true, reason: "" };
  }
  const ceiling =
    before === null ? SOFT_BUDGET.limit : before > SOFT_BUDGET.remind ? before : SOFT_BUDGET.limit;
  if (after <= ceiling) {
    return { rel, before, after, ok: true, reason: "" };
  }
  if (before === null) {
    return {
      rel,
      before,
      after,
      ok: false,
      reason: `新增文档 ${after} 行 > 上限 ${SOFT_BUDGET.limit} 行`,
    };
  }
  if (before > SOFT_BUDGET.remind) {
    return {
      rel,
      before,
      after,
      ok: false,
      reason: `${before} 行已过提醒线 ${SOFT_BUDGET.remind}，不得增长（现 ${after} 行）`,
    };
  }
  return {
    rel,
    before,
    after,
    ok: false,
    reason: `${before} → ${after} 行，超过上限 ${SOFT_BUDGET.limit} 行`,
  };
}

/**
 * 暂存面里被新增 / 修改的规范正文（相对路径）。
 * @param {string} root
 * @returns {{ok: true, files: string[]} | {ok: false, reason: string}}
 */
function stagedChangedDocs(root) {
  const r = gitText(
    [
      ...GIT_PATH,
      "diff",
      "--cached",
      "--name-only",
      "--no-renames",
      "--diff-filter=AM",
      "--",
      "docs/standards",
    ],
    root,
  );
  if (!r.ok) {
    return { ok: false, reason: "读不到暂存改动面（git diff --cached 失败）" };
  }
  return {
    ok: true,
    files: r.out
      .split(/\r?\n/)
      .filter((rel) => rel !== "" && rel.endsWith(".md") && inBudgetScope(rel)),
  };
}

/**
 * 读一条 git 基线里的文档行数；基线里没有这份文档 ⇒ null（新增）。
 * @param {string} ref
 * @param {string} rel
 * @param {string} root
 * @returns {{ok: true, lines: number | null} | {ok: false, reason: string}}
 */
function baselineLines(ref, rel, root) {
  const exists = gitText(["cat-file", "-e", `${ref}:${rel}`], root);
  if (!exists.ok) {
    return { ok: true, lines: null };
  }
  const shown = gitText(["show", `${ref}:${rel}`], root);
  if (!shown.ok) {
    return { ok: false, reason: `读不到基线版本 ${ref}:${rel}` };
  }
  return { ok: true, lines: linesFromText(shown.out) };
}

/**
 * 判「这次改动面」里的规范正文是否越过软预算。
 *
 * @param {{root?: string, staged?: boolean, baseRef?: string | null}} [options]
 * @returns {{ok: true, via: string, files: string[], violations: Array<ReturnType<typeof judgeBudget>>} | {ok: false, reason: string}}
 */
export function checkBudget(options = {}) {
  const root = options.root ?? ROOT;
  const staged = options.staged === true;
  if (staged) {
    const changed = stagedChangedDocs(root);
    if (!changed.ok) {
      return changed;
    }
    /** @type {Array<ReturnType<typeof judgeBudget>>} */
    const violations = [];
    for (const rel of changed.files) {
      const head = gitText(["cat-file", "-e", `HEAD:${rel}`], root);
      const before = head.ok
        ? baselineLines("HEAD", rel, root)
        : /** @type {{ok: true, lines: number | null}} */ ({ ok: true, lines: null });
      if (!before.ok) {
        return before;
      }
      const current = gitText(["show", `:${rel}`], root);
      if (!current.ok) {
        return { ok: false, reason: `读不到暂存内容 :${rel}` };
      }
      const judged = judgeBudget(rel, before.lines, linesFromText(current.out));
      if (!judged.ok) {
        violations.push(judged);
      }
    }
    return { ok: true, via: "暂存面（--staged）", files: changed.files, violations };
  }
  let ref;
  let via;
  if (typeof options.baseRef === "string" && options.baseRef !== "") {
    ref = options.baseRef;
    via = `显式基线 ${ref}`;
  } else {
    const target = String(process.env["CNB_PULL_REQUEST_TARGET_SHA"] ?? "").trim();
    const candidate =
      target === ""
        ? ["origin/master", "master"].find(
            (name) => gitText(["rev-parse", "--verify", "--quiet", name], root).ok,
          )
        : target;
    if (candidate === undefined) {
      return {
        ok: false,
        reason:
          "取不到 PR 目标 sha，也取不到要并进去的那条（origin/master / master）—— 先 fetch 再跑",
      };
    }
    const mb = gitText(["merge-base", candidate, "HEAD"], root);
    if (!mb.ok || mb.out.trim() === "") {
      return { ok: false, reason: `算不出 ${candidate} 与 HEAD 的分叉点（浅克隆 / 历史不全）` };
    }
    ref = mb.out.trim();
    via = `${candidate} 的分叉点`;
  }
  const diff = gitText(
    [...GIT_PATH, "diff", "--name-only", "--no-renames", ref, "--", "docs/standards"],
    root,
  );
  if (!diff.ok) {
    return { ok: false, reason: `读不到相对 ${ref} 的改动面（git diff 失败）` };
  }
  const untracked = gitText(
    [...GIT_PATH, "ls-files", "--others", "--exclude-standard", "--", "docs/standards"],
    root,
  );
  if (!untracked.ok) {
    return { ok: false, reason: "读不到未跟踪文件清单（git ls-files 失败）" };
  }
  const files = [
    ...new Set(
      [...diff.out.split(/\r?\n/), ...untracked.out.split(/\r?\n/)].filter(
        (rel) => rel !== "" && rel.endsWith(".md") && inBudgetScope(rel),
      ),
    ),
  ];
  /** @type {Array<ReturnType<typeof judgeBudget>>} */
  const violations = [];
  for (const rel of files) {
    const before = baselineLines(ref, rel, root);
    if (!before.ok) {
      return before;
    }
    let after = null;
    try {
      after = linesFromText(fs.readFileSync(path.join(root, rel), "utf8"));
    } catch {
      /* 改动面里被删除的文档：after = null，不算违规 */
    }
    const judged = judgeBudget(rel, before.lines, after);
    if (!judged.ok) {
      violations.push(judged);
    }
  }
  return { ok: true, via: `${via} + 工作区`, files, violations };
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
  const boolFlags = new Set(["--json", "--all", "--check", "--staged"]);
  const valueFlags = new Set(["--top", "--base"]);
  const unknown = argv.filter(
    (a, i) =>
      a.startsWith("--") &&
      !boolFlags.has(a) &&
      !valueFlags.has(a) &&
      !(i > 0 && valueFlags.has(argv[i - 1] ?? "")),
  );
  if (unknown.length > 0) {
    process.stderr.write(
      `[doc:lines] 不认识的参数：${unknown.join(" / ")} —— 本入口认 --json / --all / --top <N> / ` +
        "--check / --staged / --base <ref>，以及 `<文档名…>`（退 2 = 没读成）\n",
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
  const baseAt = argv.indexOf("--base");
  const rawBase = baseAt === -1 ? "" : String(argv[baseAt + 1] ?? "");
  if (baseAt !== -1 && (rawBase === "" || rawBase.startsWith("--"))) {
    process.stderr.write("[doc:lines] --base 要一个 git ref / sha（例：--base origin/master）\n");
    return 2;
  }
  const names = argv.filter(
    (a, i) => !a.startsWith("--") && !(i > 0 && valueFlags.has(argv[i - 1] ?? "")),
  );
  const check = argv.includes("--check");
  const staged = argv.includes("--staged");
  if (staged && !check) {
    process.stderr.write("[doc:lines] --staged 只与 --check 同用\n");
    return 2;
  }
  if (baseAt !== -1 && !check) {
    process.stderr.write("[doc:lines] --base 只与 --check 同用\n");
    return 2;
  }
  if (check) {
    if (argv.includes("--all") || top !== null || names.length > 0) {
      process.stderr.write(
        "[doc:lines] --check 只判规范正文（docs/standards/**）的改动面，不接 --all / --top / 点名\n",
      );
      return 2;
    }
    const result = checkBudget({ root: ROOT, staged, baseRef: baseAt === -1 ? null : rawBase });
    if (!result.ok) {
      process.stderr.write(`[doc:lines] --check 没跑成：${result.reason}（退 2 = 没判，不是绿）\n`);
      return 2;
    }
    if (argv.includes("--json")) {
      console.log(
        JSON.stringify(
          {
            budget: SOFT_BUDGET,
            via: result.via,
            checked: result.files,
            violations: result.violations,
          },
          null,
          2,
        ),
      );
      return result.violations.length > 0 ? 1 : 0;
    }
    if (result.files.length === 0) {
      console.log(`[doc:lines] --check：改动面没碰规范正文（docs/standards/**）—— 未触及，跳过`);
      return 0;
    }
    if (result.violations.length === 0) {
      console.log(
        `[doc:lines] --check 通过：规范正文改动面 ${result.files.length} 篇（${result.via}），` +
          `未越过软预算 ${SOFT_BUDGET.remind}–${SOFT_BUDGET.limit} 行`,
      );
      return 0;
    }
    console.log(
      `[doc:lines] --check 越线：规范正文改动面 ${result.files.length} 篇（${result.via}）` +
        `，${result.violations.length} 篇违规`,
    );
    for (const v of result.violations) {
      console.log(`  ✗ ${v.rel}：${v.reason}`);
    }
    console.log(
      `[doc:lines] 出口：按主题拆分或回退到基线（软预算口径见 docs/standards/README.md「超大章拆分分篇」）`,
    );
    return 1;
  }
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
    console.log(JSON.stringify({ budget: SOFT_BUDGET, rows, overBudget: over, remind }, null, 2));
    return 0;
  }
  const allNote = argv.includes("--all") ? "（--all：含产品规格与指南）" : "";
  console.log(
    `[doc:lines] 规范正文体量（软预算 ${SOFT_BUDGET.remind}–${SOFT_BUDGET.limit} 行，口径见 docs/standards/README.md「超大章拆分分篇」）· 读数 ${rows.length} 篇${allNote}`,
  );
  for (const r of rows) {
    const mark = r.state === "over" ? "✗ 超预算" : r.state === "remind" ? "· 提醒线" : "  ok";
    const name = path.basename(r.rel, ".md");
    console.log(`${String(r.lines).padStart(6)}  ${mark}  ${name}`);
  }
  console.log(
    `[doc:lines] 超预算 ${over.length} 篇、过提醒线 ${remind.length} 篇` +
      "（只读读数，恒退 0；超限的按主题拆并保留主章导航）",
  );
  return 0;
}

/* 只在被直接执行时跑 main（被 import 时只暴露纯函数给用例）。 */
if (isMainModule(import.meta.url)) {
  process.exit(main(scriptArgs()));
}
