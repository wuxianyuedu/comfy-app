#!/usr/bin/env node
/**
 * doc-lines.mjs — 规范文档体量的读数 + 软预算判定（`pnpm doc:lines [--json] [--top N]`）
 *
 * 治的是哪一格：`docs/standards/README.md` 给规范正文与产品规格定了**体量预算**，而这条
 * 预算此前只有行数读数 —— 一篇 394 KB / 651 行、单行 600+ 字的文档完全绕开行数尺子。
 * 本入口把「每篇多少行 / 多少字节 / 最长一行多少字符」变成一条随时能敲的命令。
 *
 * 口径（单一出处：`scripts/docs/doc-volume.mjs`，别另抄）：
 *   · **行数**：800 行提醒 / 1000 行上限（`SOFT_BUDGET`，`wc -l` 同源）；
 *   · **字节**：单篇 ≤ 200 KB（204800 字节，`VOLUME_BUDGET.bytes`）；
 *   · **行宽**：单行 ≤ 300 字符（`VOLUME_BUDGET.maxLine`）；
 *   · **存量挂账**：改动前实测已超限的维度按基线值挂账、只降不升（`judgeVolume`）；
 *     未超限的维度仍以阈值为上限；删除不算违规。挂账即基线，没有可手改的 JSON 账本。
 * 判定与登记见 `docs/standards/19-代码质量最严规范.md` §19.3。
 *
 * 默认档仍不是门禁：软预算按定义是**评审提示**，不是硬闸。默认读数恒退 0（读到了就算成），
 * 只有「读不到输入面」才退 2（认不出文档目录 / 指定文档不在盘上）。
 * 判定档（`--check`）是这条预算的**执行者**（8047）：只看这次改动面里的规范正文 + 产品规格，
 * 判「已过提醒线（>800 行）的不许增长；新增 / 未过线文档 ≤1000 行；字节 / 行宽超限的存量
 * 不得增长」。三态：0 = 改动面干净或没碰预算适用面；1 = 越线；2 = 读不到改动面 / 基线。
 * `--staged` 取暂存面（提交钩子用）；不带时按相对基线的改动面 + 工作区判（verify:changed 用）。
 *
 * 遍历面 = `SCOPED_DOCS`（与 `doc:check` / `doc:render` / `doc:toc` 同一份清单，
 * 从 `scripts/docs/doc-facts.cjs` 取）—— **不另立名单**。
 *
 * 用法：
 *   pnpm doc:lines             # 预算适用面（规范正文 + 产品规格），超线的排前面
 *   pnpm doc:lines --top 10    # 只看最长的 N 篇
 *   pnpm doc:lines --json      # 机器读（含 rows 与 overBudget / overVolume）
 *   pnpm doc:lines `--all`     # 连指南等其余清单一起读（指南不受预算约束，只出读数）
 *   pnpm doc:lines 07 12       # 只看点名的几篇（认前缀 / basename，与 doc:toc 同口径）
 *   pnpm doc:lines --check     # 判定档：预算适用面改动不得越线（退 0/1/2）
 *   pnpm doc:lines --check --staged  # 只判暂存面（pre-commit 用）
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { isMainModule, scriptArgs } from "../lib/cli.mjs";
import { runCommand } from "../lib/proc.mjs";
import {
  BUDGET_SCOPE_DIRS,
  ROOT,
  SCOPED_DOCS,
  SOFT_BUDGET,
  VOLUME_BUDGET,
  collect,
  inBudgetScope,
  judgeBudget,
  judgeVolume,
  metricsFromText,
  resolveDoc,
} from "./doc-volume.mjs";

export * from "./doc-volume.mjs";

/**
 * 读一次 git（同步、不回显、超时按失败收）。
 * @param {string[]} args @param {string} root
 * @returns {{ok: boolean, out: string}}
 */
function gitText(args, root) {
  const r = runCommand("git", ["-C", root, ...args], {
    cwd: root,
    timeoutMs: 30_000,
    maxBuffer: 1 << 26,
    echo: false,
    stdio: ["ignore", "pipe", "ignore"],
  });
  return r.error || r.status !== 0 ? { ok: false, out: "" } : { ok: true, out: r.stdout };
}

/**
 * 暂存面里被新增 / 修改的规范正文（相对路径）。
 * @param {string} root
 * @returns {{ok: true, files: string[]} | {ok: false, reason: string}}
 */
function stagedChangedDocs(root) {
  const r = gitText(
    [
      "-c",
      "core.quotePath=false",
      "diff",
      "--cached",
      "--name-only",
      "--no-renames",
      "--diff-filter=AM",
      "--",
      ...BUDGET_SCOPE_DIRS,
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
 * 读一条 git 基线里的文档体量；基线里没有这份文档 ⇒ null（新增）。
 * @param {string} ref @param {string} rel @param {string} root
 * @returns {{ok: true, metrics: {lines: number, bytes: number, maxLine: number} | null} | {ok: false, reason: string}}
 */
function baselineMetrics(ref, rel, root) {
  const exists = gitText(["cat-file", "-e", `${ref}:${rel}`], root);
  if (!exists.ok) {
    return { ok: true, metrics: null };
  }
  const shown = gitText(["show", `${ref}:${rel}`], root);
  return shown.ok
    ? { ok: true, metrics: metricsFromText(shown.out) }
    : { ok: false, reason: `读不到基线版本 ${ref}:${rel}` };
}

/**
 * 把一篇文档的行数 / 字节 / 行宽违规收进同一个列表（两类判定各自独立）。
 * @param {Array<{rel: string, ok: boolean, reason: string}>} out
 * @param {string} rel
 * @param {{lines: number, bytes: number, maxLine: number} | null} before 基线体量（空 = 新增）
 * @param {{lines: number, bytes: number, maxLine: number} | null} after 当前体量（空 = 删除）
 */
function pushViolations(out, rel, before, after) {
  const lines = judgeBudget(rel, before?.lines ?? null, after?.lines ?? null);
  if (!lines.ok) {
    out.push(lines);
  }
  const volume = judgeVolume(rel, before, after);
  if (!volume.ok) {
    out.push(volume);
  }
}

/**
 * 判「这次改动面」里的规范正文是否越过软预算（行数 + 字节 + 行宽）。
 *
 * @param {{root?: string, staged?: boolean, baseRef?: string | null}} [options]
 * @returns {{ok: true, via: string, files: string[], violations: Array<{rel: string, ok: boolean, reason: string}>} | {ok: false, reason: string}}
 */
export function checkBudget(options = {}) {
  const root = options.root ?? ROOT;
  const staged = options.staged === true;
  if (staged) {
    const changed = stagedChangedDocs(root);
    if (!changed.ok) {
      return changed;
    }
    const mergeHead = gitText(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], root);
    /** @type {Array<{rel: string, ok: boolean, reason: string}>} */
    const violations = [];
    for (const rel of changed.files) {
      /* 合并进行中（MERGE_HEAD 在场）时基线取两侧的较大值：被并入的一侧若已超限，
       * 解冲突时不许借「基线只取 HEAD」把挂账洗小（行数 / 字节 / 行宽三档同口径）。 */
      let before = /** @type {{lines: number, bytes: number, maxLine: number} | null} */ (null);
      for (const ref of mergeHead.ok ? ["HEAD", mergeHead.out.trim()] : ["HEAD"]) {
        const side = baselineMetrics(ref, rel, root);
        if (!side.ok) {
          return side;
        }
        if (side.metrics === null) {
          continue;
        }
        before =
          before === null
            ? side.metrics
            : {
                lines: Math.max(before.lines, side.metrics.lines),
                bytes: Math.max(before.bytes, side.metrics.bytes),
                maxLine: Math.max(before.maxLine, side.metrics.maxLine),
              };
      }
      const current = gitText(["show", `:${rel}`], root);
      if (!current.ok) {
        return { ok: false, reason: `读不到暂存内容 :${rel}` };
      }
      pushViolations(violations, rel, before, metricsFromText(current.out));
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
      return { ok: false, reason: "取不到 PR 目标 sha / origin/master（先 fetch 再跑）" };
    }
    const mb = gitText(["merge-base", candidate, "HEAD"], root);
    if (!mb.ok || mb.out.trim() === "") {
      return { ok: false, reason: `算不出 ${candidate} 与 HEAD 的分叉点（浅克隆 / 历史不全）` };
    }
    ref = mb.out.trim();
    via = `${candidate} 的分叉点`;
  }
  const diff = gitText(
    [
      "-c",
      "core.quotePath=false",
      "diff",
      "--name-only",
      "--no-renames",
      ref,
      "--",
      ...BUDGET_SCOPE_DIRS,
    ],
    root,
  );
  if (!diff.ok) {
    return { ok: false, reason: `读不到相对 ${ref} 的改动面（git diff 失败）` };
  }
  const untracked = gitText(
    [
      "-c",
      "core.quotePath=false",
      "ls-files",
      "--others",
      "--exclude-standard",
      "--",
      ...BUDGET_SCOPE_DIRS,
    ],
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
  /** @type {Array<{rel: string, ok: boolean, reason: string}>} */
  const violations = [];
  for (const rel of files) {
    const before = baselineMetrics(ref, rel, root);
    if (!before.ok) {
      return before;
    }
    let after = null;
    try {
      after = metricsFromText(fs.readFileSync(path.join(root, rel), "utf8"));
    } catch {
      /* 改动面里被删除的文档：after = null，不算违规 */
    }
    pushViolations(violations, rel, before.metrics, after);
  }
  return { ok: true, via: `${via} + 工作区`, files, violations };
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
        "[doc:lines] --check 只判预算适用面（规范正文 + 产品规格）的改动面，不接 --all / --top / 点名\n",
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
            volumeBudget: VOLUME_BUDGET,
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
      console.log(`[doc:lines] --check：改动面没碰预算适用面（规范 + 产品）—— 未触及，跳过`);
      return 0;
    }
    if (result.violations.length === 0) {
      console.log(
        `[doc:lines] --check 通过：预算适用面改动 ${result.files.length} 篇（${result.via}），` +
          `未越过软预算 ${SOFT_BUDGET.remind}–${SOFT_BUDGET.limit} 行 / ${VOLUME_BUDGET.bytes} 字节 / 单行 ${VOLUME_BUDGET.maxLine} 字符`,
      );
      return 0;
    }
    console.log(
      `[doc:lines] --check 越线：预算适用面改动 ${result.files.length} 篇（${result.via}）` +
        `，${result.violations.length} 篇违规`,
    );
    for (const v of result.violations) {
      console.log(`  ✗ ${v.rel}：${v.reason}`);
    }
    console.log(
      "[doc:lines] 出口：按主题拆分 / 拆段 / 回退到基线（口径见 docs/standards/README.md「超大章拆分分篇」与 19 章 §19.3）",
    );
    return 1;
  }
  const scope = argv.includes("--all") ? SCOPED_DOCS : SCOPED_DOCS.filter(inBudgetScope);
  /** @type {Array<{rel: string, lines: number, state: string, bytes: number, maxLine: number, volumeState: string}>} */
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
  const overVolume = rows.filter((r) => r.volumeState === "over");
  if (argv.includes("--json")) {
    console.log(
      JSON.stringify(
        {
          budget: SOFT_BUDGET,
          volumeBudget: VOLUME_BUDGET,
          rows,
          overBudget: over,
          remind,
          overVolume,
        },
        null,
        2,
      ),
    );
    return 0;
  }
  const allNote = argv.includes("--all") ? "（--all：含指南等其余文档）" : "";
  console.log(
    `[doc:lines] 文档体量（规范正文 + 产品规格；行数 ${SOFT_BUDGET.remind}–${SOFT_BUDGET.limit} / ` +
      `字节 ≤${VOLUME_BUDGET.bytes} / 单行 ≤${VOLUME_BUDGET.maxLine} 字符，口径见 docs/standards/README.md「超大章拆分分篇」）· 读数 ${rows.length} 篇${allNote}`,
  );
  for (const r of rows) {
    const mark = r.state === "over" ? "✗ 超预算" : r.state === "remind" ? "· 提醒线" : "  ok";
    const name = path.basename(r.rel, ".md");
    const volume =
      r.bytes > VOLUME_BUDGET.bytes || r.maxLine > VOLUME_BUDGET.maxLine ? "体量超" : "       ";
    console.log(
      `${String(r.lines).padStart(6)}行 ${String(r.bytes).padStart(8)}B ${String(r.maxLine).padStart(5)}字/行  ${mark} ${volume} ${name}`,
    );
  }
  console.log(
    `[doc:lines] 超预算 ${over.length} 篇、过提醒线 ${remind.length} 篇` +
      "（只读读数，恒退 0；超限的按主题拆并保留主章导航）",
  );
  console.log(
    `[doc:lines] 体量：超单篇上限 ${rows.filter((r) => r.bytes > VOLUME_BUDGET.bytes).length} 篇、` +
      `超单行上限 ${rows.filter((r) => r.maxLine > VOLUME_BUDGET.maxLine).length} 篇（存量按文件挂账、` +
      `--check 判改动不得增长；阈值 ${VOLUME_BUDGET.bytes} 字节 / ${VOLUME_BUDGET.maxLine} 字符）`,
  );
  return 0;
}

/* 只在被直接执行时跑 main（被 import 时只暴露纯函数给用例）。 */
if (isMainModule(import.meta.url)) {
  process.exit(main(scriptArgs()));
}
