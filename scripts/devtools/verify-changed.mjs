#!/usr/bin/env node
/**
 * verify-changed.mjs —— 本地**可信增量校验**的唯一入口（`pnpm verify:changed`）。
 *
 * ## 它补的那一格
 *
 * 本地默认档只跑形态档 D0，`tsc` / `oxlint` / 受影响用例都在平台（规范 §13.5.25）；
 * 于是改完代码只能 `push → 等 CI → 看失败 → 再改`，一次类型 / lint / 用例问题
 * 要几十分钟才知道。本入口把「**这次改动面**」上的几档判据按成本从低到高串成一条，
 * 每一档都**调既有执行者**（这里不新造任何判据，也不改任何判据的参数）：
 *
 *   ① format    → `scripts/gates/check-format.cjs`（`--changed`；显式名单档 `--files`）
 *   ② docs      → `scripts/gates/check-doc-references.cjs`（= `pnpm doc:check`）；改动面
 *                 命中文档面或**权威源面**（`scripts/docs/doc-check-face.mjs`：它从源码 /
 *                 配置现读的那几份）才跑，碰 `AGENTS.md` 那张改动范围表或它的数据源时
 *                 按需加跑 `scripts/docs/doc-reading-table.mjs --check`
 *   ②b doc-lines → `scripts/docs/doc-lines.mjs --check`（软预算执行者 8047）；改动面
 *                 命中规范正文（`docs/standards/**`）才跑，判存量过线不得增长、新增不得
 *                 超过 1000 行
 *   ③ lint      → oxlint，旗标取自 `package.json` 的 `lint:oxlint`（同一份判决配置、
 *                 `--type-aware`、`--deny-warnings`），目标换成改动面里的源码文件
 *   ④ typecheck → `pnpm run typecheck`（`next-types-clean` + `next typegen` + `tsc --noEmit`，
 *                 增量缓存命中时数秒级；注入 `SKIP_ENV_VALIDATION=1`，无 `.env` 不误判红）
 *   ⑤ tests     → `scripts/affected-tests/run-affected-tests.mjs --changed-stdin`
 *                 （`COMFY_AFFECTED_SEGMENT=affected`：只跑受影响面，固定结构清单归 CI 那格）
 *
 * ## 并发：本地默认单 worker（受控）
 *
 * 共享机 / Windows 上多 worker 的失效形态不是用例红，而是 vitest 池的
 * `Failed to start forks worker` / `Timeout waiting for worker to respond`（判据链据此
 * 整批落「未校验」）。本入口把 `COMFY_PRECOMMIT_MAX_WORKERS` 压成 1（既有的
 * 「只调并发、不碰任何判据」的出口，`run-affected-tests` 读它），要更快时显式给
 * `--workers <n>` 或 `COMFY_VERIFY_WORKERS=<n>`。
 *
 * ## 三态与边界
 *
 * 退出码 `0` = 各档全绿；`1` = 有档红；`2` = **没跑起来或改动面为空**（不冒充绿）。
 * 每档都带自己的墙钟预算（默认 180s，`COMFY_VERIFY_BUDGET_MS=<正整数毫秒>` 可调）：
 * 到点按「没跑起来」收，不把超时读成通过（规范 §13.5.25.1）。预算在入口解析一次、
 * 逐档传给 `timeoutMs`；**非法值当场退 2 并点名**，不静默按缺省办（那样「以为抬了」
 * 与「真抬了」在屏幕上长得一样）。
 *
 * 逐档执行器与预算解析住在 `scripts/devtools/verify-changed-steps.mjs`（本文件只剩
 * 编排：算改动面、按面决定跑不跑、汇总三态退码）—— 本文件已在 R5 推荐规模线上，按
 * `check-infra-file-size.cjs` 的棘轮不得再增长。
 *
 * 用法：
 *   pnpm verify:changed                       按相对基线的改动面（含工作区）跑各档
 *   pnpm verify:changed --changed a.ts b.ts  显式点名改动面（改名旧侧自己给；format 档按点名面判）
 *   pnpm verify:changed --no-tests           只跑 format / docs / doc-lines / lint / typecheck
 *   pnpm verify:changed --workers 4          本地并发（缺省 1）
 *   COMFY_VERIFY_BUDGET_MS=600000 pnpm verify:changed   每档墙钟预算（缺省 180000）
 *   pnpm verify:changed --json               机器可读（逐步读数 + 退码）
 *   pnpm verify:changed --help
 */
import process from "node:process";

import { gateFail, gatePass, gateSkip } from "../ci/ci-log.mjs";
import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { resolveChangedFiles } from "../lib/changed-scope.mjs";
import { gateResult, writeStdout } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import {
  DOC_FACE,
  DOC_LINES_FACE,
  READING_TABLE_FACE,
  docFaceHits,
  docLinesFaceHits,
  faceHits,
} from "../docs/doc-check-face.mjs";
import {
  BUDGET_ENV,
  STEP_BUDGET_DEFAULT_MS,
  lintFlagsOf,
  resolveStepBudgetMs,
  runAffected,
  runDocLines,
  runDocReadingTable,
  runDocReferences,
  runFormat,
  runLint,
  runTypecheck,
  sourceTargetsOf,
} from "./verify-changed-steps.mjs";

export { DOC_FACE, DOC_LINES_FACE, READING_TABLE_FACE, docFaceHits, docLinesFaceHits, faceHits };
export {
  STEP_BUDGET_DEFAULT_MS,
  lintFlagsOf,
  resolveStepBudgetMs,
  runAffected,
  runDocLines,
  runDocReadingTable,
  runDocReferences,
  runFormat,
  runLint,
  runTypecheck,
  sourceTargetsOf,
};

const ROOT = repoRoot(import.meta.dirname);
const TAG = "[verify:changed]";

/**
 * 解析命令行。
 *
 * @param {string[]} argv
 * @returns {{help: boolean, json: boolean, noTests: boolean, changed: string[] | null, workers: number | null, unknown: string[]}}
 */
export function parseArgs(argv) {
  const parsed = parseCliArgs(argv, {
    boolean: ["--help", "-h", "--json", "--no-tests"],
    value: ["--workers"],
    multi: ["--changed"],
  });
  let workers = null;
  const rawWorkers = parsed.values["--workers"];
  if (rawWorkers !== undefined) {
    const n = Number(rawWorkers);
    if (rawWorkers === "" || !Number.isInteger(n) || n < 1) {
      parsed.unknown.push("--workers");
    } else {
      workers = n;
    }
  }
  return {
    help: parsed.flags.has("--help") || parsed.flags.has("-h"),
    json: parsed.flags.has("--json"),
    noTests: parsed.flags.has("--no-tests"),
    changed: parsed.lists["--changed"] ?? null,
    workers,
    unknown: parsed.unknown,
  };
}

/**
 * 多个退出码合成一个（`2` 压 `1` 压 `0`）：没跑起来比红更要紧，红比绿更要紧。
 *
 * @param {number[]} codes
 * @returns {number}
 */
export function mergeCodes(codes) {
  if (codes.includes(2)) {
    return 2;
  }
  if (codes.includes(1)) {
    return 1;
  }
  return 0;
}

/** 判定这一档是否只是「按面未触及 / 跳过」——那种绿不是「判过且干净」。 */
const SKIP_SHAPED = /未触及|跳过|映射到 0 份用例/;

/** @param {string} name @param {{code: number, detail: string, tail: string}} r */
function reportStep(name, r) {
  if (r.code === 0) {
    if (SKIP_SHAPED.test(r.detail)) {
      gateSkip(`verify:changed · ${name}`, r.detail);
    } else {
      gatePass(`verify:changed · ${name}`, r.detail);
    }
  } else if (r.code === 1) {
    gateFail(`verify:changed · ${name}`, [r.tail || r.detail], {
      detail: r.detail,
      hint: "修完这一档再重跑 `pnpm verify:changed`（单跑：见各档执行者）",
    });
  } else {
    gateSkip(`verify:changed · ${name}`, `没跑起来（退出码 ${r.code}）：${r.detail}`);
    if (r.tail !== "") {
      process.stderr.write(`${r.tail}\n`);
    }
  }
}

/** @param {string[]} argv */
function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    writeStdout(
      "用法：pnpm verify:changed [--changed <路径…>] [--no-tests] [--workers <n>] [--json]\n" +
        "  按改动面串跑 format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例（每档都调既有执行者）。\n" +
        "  --changed <路径…> 显式点名：各档照跑，format 档按点名面判（--files），不再跳过。\n" +
        `  每档墙钟预算：${BUDGET_ENV}=<正整数毫秒>（缺省 ${STEP_BUDGET_DEFAULT_MS}），非法值退 2。\n` +
        "  退出码：0 全绿 / 1 有档红 / 2 没跑起来或改动面为空（不冒充绿）。\n",
    );
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(
      `${TAG} 不认识的参数：${args.unknown.join(" / ")} —— 退 2，不猜（拼错的旗标不会生效）\n`,
    );
    return 2;
  }
  const envWorkers = process.env["COMFY_VERIFY_WORKERS"];
  const parsedEnv = Number(envWorkers);
  const workers = args.workers ?? (Number.isInteger(parsedEnv) && parsedEnv >= 1 ? parsedEnv : 1);
  const rawBudget = process.env[BUDGET_ENV];
  const budgetMs = resolveStepBudgetMs(rawBudget);
  if (budgetMs === null) {
    process.stderr.write(
      `${TAG} ${BUDGET_ENV} 必须是正整数毫秒（收到 ${JSON.stringify(rawBudget)}）` +
        ` —— 退 2，不按缺省 ${STEP_BUDGET_DEFAULT_MS}ms 悄悄办（「以为抬了」与「真抬了」分不开）\n`,
    );
    return 2;
  }

  /** @type {string[]} */
  let files;
  let via;
  if (args.changed === null) {
    const got = resolveChangedFiles({ includeWorkingTree: true });
    if (!got.ok) {
      process.stderr.write(`${TAG} 改动面没算出来：${got.reason} —— 退 2（没判 ≠ 绿）\n`);
      return 2;
    }
    files = got.files;
    via = got.via;
  } else {
    files = args.changed;
    via = "--changed（显式名单）";
  }
  if (files.length === 0) {
    process.stderr.write(`${TAG} 改动面为空（${via}）—— 退 2，不跑成全量\n`);
    return 2;
  }

  /** @type {Array<{name: string, code: number, detail: string, tail: string}>} */
  const steps = [];
  const push = (
    /** @type {string} */ name,
    /** @type {{code: number, detail: string, tail: string}} */ r,
  ) => {
    steps.push({ name, ...r });
    reportStep(name, r);
  };

  push("format", runFormat(args.changed ?? undefined, ROOT, undefined, budgetMs));
  push("docs", runDocReferences(files, ROOT, budgetMs));
  push("doc-lines", runDocLines(files, ROOT, budgetMs));
  push("doc-table", runDocReadingTable(files, ROOT, budgetMs));
  push("lint", runLint(sourceTargetsOf(files), budgetMs));
  push("typecheck", runTypecheck(budgetMs));
  if (args.noTests) {
    push("tests", { code: 0, detail: "--no-tests：受影响用例这一档跳过", tail: "" });
  } else {
    push("tests", runAffected(files, workers, budgetMs));
  }

  const code = mergeCodes(steps.map((s) => s.code));
  if (args.json) {
    const problems = steps
      .filter((step) => step.code !== 0)
      .map((step) => `${step.name}: ${step.detail}`);
    const gate = gateResult({
      code,
      problems,
      details: { via, files: files.length, workers, budgetMs, steps },
    });
    writeStdout(
      `${JSON.stringify({ ...gate, via, files: files.length, workers, budgetMs, steps }, null, 2)}\n`,
    );
  } else {
    writeStdout(
      `${TAG} 改动面 ${files.length} 个文件（${via}）· 各档合计退码 ${code}` +
        `${code === 0 ? "（绿）" : code === 1 ? "（有档红）" : "（没跑起来，不是绿）"}\n`,
    );
  }
  return code;
}

if (isMainModule(import.meta.url)) {
  process.exit(main(scriptArgs()));
}
