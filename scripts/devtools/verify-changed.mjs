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
 *                 增量缓存命中时数秒级）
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
 * 每档都带自己的墙钟预算（默认 180s，`COMFY_VERIFY_BUDGET_MS` 可调）：到点按
 * 「没跑起来」收，不把超时读成通过（规范 §13.5.25.1）。
 *
 * 用法：
 *   pnpm verify:changed                       按相对基线的改动面（含工作区）跑各档
 *   pnpm verify:changed --changed a.ts b.ts  显式点名改动面（改名旧侧自己给；format 档按点名面判）
 *   pnpm verify:changed --no-tests           只跑 format / docs / doc-lines / lint / typecheck
 *   pnpm verify:changed --workers 4          本地并发（缺省 1）
 *   pnpm verify:changed --json               机器可读（逐步读数 + 退码）
 *   pnpm verify:changed --help
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { gateFail, gatePass, gateSkip } from "../ci/ci-log.mjs";
import { isMainModule, parseCliArgs, scriptArgs } from "../lib/cli.mjs";
import { resolveChangedFiles } from "../lib/changed-scope.mjs";
import { gateResult } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import { resolveBinEntryByName } from "../lib/package-bin-entry.mjs";
import { runGateStep, runPnpmSync } from "../lib/proc.mjs";
import {
  DOC_FACE,
  DOC_LINES_FACE,
  READING_TABLE_FACE,
  docFaceHits,
  docLinesFaceHits,
  faceHits,
} from "../docs/doc-check-face.mjs";
import { lintArgvOf } from "../gates/recompute-lint.mjs";

export { DOC_FACE, DOC_LINES_FACE, READING_TABLE_FACE, docFaceHits, docLinesFaceHits, faceHits };

const ROOT = repoRoot(import.meta.dirname);
const TAG = "[verify:changed]";

/** 可交给 oxlint 的源码扩展名（与 `affected-tests` 的增量面同一族）。 */
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/** 每档的墙钟预算（毫秒）：本地单条命令 180s 上限，超时按「没跑起来」收。 */
const STEP_BUDGET_MS = 180_000;

/** lint 里「自带值」的旗标（下一项是值而不是目标）。 */
const FLAGS_WITH_VALUE = new Set(["--config", "--tsconfig", "--ignore-path", "-c"]);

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
 * 改动面清单里可交给 oxlint 的源码文件（扩展名命中且在盘上）。
 *
 * @param {string[]} files 仓库相对路径
 * @param {(rel: string) => boolean} [exists]
 * @returns {string[]}
 */
export function sourceTargetsOf(files, exists = (rel) => fs.existsSync(path.join(ROOT, rel))) {
  return files.filter((rel) => SOURCE_EXTENSIONS.has(path.extname(rel)) && exists(rel));
}

/**
 * 从一条 lint 命令的 argv 里剥出**旗标**（丢掉扫描目标），供把目标换成改动面文件时复用。
 *
 * 这样「旗标 ⇄ 判据」只有 `package.json` 的 `lint:oxlint` 一个出处：换目标不换旗标，
 * 判决配置 / `--type-aware` / `--deny-warnings` 一个字都不抄第二份。
 *
 * @param {string[]} argv 含首项可执行名
 * @returns {{command: string, flags: string[]}}
 */
export function lintFlagsOf(argv) {
  const [command = "oxlint", ...rest] = argv;
  /** @type {string[]} */
  const flags = [];
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i] ?? "";
    if (!a.startsWith("-")) {
      continue;
    }
    flags.push(a);
    if (FLAGS_WITH_VALUE.has(a)) {
      const next = rest[i + 1] ?? "";
      if (next !== "") {
        flags.push(next);
        i += 1;
      }
    }
  }
  return { command, flags };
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

/**
 * 子进程读数 → 三态退出码（超时 / 起不来按「没跑起来」收）。
 *
 * @param {{status?: number | null, timedOut?: boolean, error?: unknown}} r
 * @returns {number}
 */
function codeOf(r) {
  if (r.error !== undefined && r.error !== null && r.error !== false) {
    return 2;
  }
  if (r.timedOut === true || typeof r.status !== "number") {
    return 2;
  }
  return r.status;
}

/** @param {string} text @returns {string} */
function tailOf(text) {
  return String(text)
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .slice(-6)
    .join("\n");
}

/**
 * 输出的第一行非空文本（用来把「按面未触及跳过」这类读数带上去）。
 *
 * @param {string} text @returns {string}
 */
function headOf(text) {
  return (
    String(text)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l !== "") ?? ""
  );
}

/**
 * 跑 format 档：没给名单走 `--changed`（面按基线算），给了名单换发 `--files <名单…>`
 * —— 两档是同一份判据的同一套判决实现，差别只在「面从哪来」；显式名单档**不**跳过
 * 这一档（静默跳过会被读成「format 过了」）。
 *
 * @param {string[]} [named] 显式点名的改动面；不给 = 按基线算
 * @param {string} [root] 仓库根（用例在一次性克隆里跑它）
 * @param {NodeJS.ProcessEnv} [env] 子进程环境（缺省继承）
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runFormat(named, root = ROOT, env) {
  const args = named === undefined ? ["--changed"] : ["--files", ...named];
  const r = runGateStep(process.execPath, ["scripts/gates/check-format.cjs", ...args], {
    cwd: root,
    timeoutMs: STEP_BUDGET_MS,
    echo: false,
    ...(env === undefined ? {} : { env }),
  });
  const out = `${r.stdout}\n${r.stderr}`;
  return {
    code: codeOf(r),
    detail: headOf(out) || `check-format.cjs ${args.slice(0, 1).join(" ")}`,
    tail: tailOf(out),
  };
}

/**
 * 跑 docs 档（`check-doc-references.cjs` = `pnpm doc:check`）。
 *
 * 改动面没碰文档面也没碰权威源面时按面跳过（两面都没动时它判的结论逐字相同）；
 * 碰了就一定跑 —— 它在平台侧与 D0 里都会跑，本地漏掉这一档的结果正是
 * 「四档全绿、提交时被拦」（面与「为什么是两面」见 `scripts/docs/doc-check-face.mjs`）。
 *
 * @param {string[]} files
 * @param {string} [root] 仓库根（判据按它算自己的根；用例在一次性克隆里跑它）
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runDocReferences(files, root = ROOT) {
  if (!docFaceHits(files)) {
    return { code: 0, detail: "改动面没碰文档面与权威源面 —— 按面未触及跳过", tail: "" };
  }
  const r = runGateStep(process.execPath, ["scripts/gates/check-doc-references.cjs"], {
    cwd: root,
    timeoutMs: STEP_BUDGET_MS,
    echo: false,
  });
  const out = `${r.stdout}\n${r.stderr}`;
  return {
    code: codeOf(r),
    detail: headOf(out) || "check-doc-references.cjs（= pnpm doc:check）",
    tail: tailOf(out),
  };
}

/**
 * 跑 doc-table 档（`doc-reading-table.mjs --check`）：AGENTS.md 那张「强制先读规范文档的
 * 改动范围」表与它的数据源逐格一致。
 *
 * 面比 docs 档窄（只有这三份），按面跳过；`--check` 退 1 = 表与数据不一致、退 2 = 没跑成
 * （围栏缺失），两态都不冒充绿。
 *
 * @param {string[]} files
 * @param {string} [root] 仓库根
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runDocReadingTable(files, root = ROOT) {
  if (!faceHits(files, READING_TABLE_FACE)) {
    return { code: 0, detail: "改动面没碰改动范围表及其数据源 —— 按面未触及跳过", tail: "" };
  }
  const r = runGateStep(process.execPath, ["scripts/docs/doc-reading-table.mjs", "--check"], {
    cwd: root,
    timeoutMs: STEP_BUDGET_MS,
    echo: false,
  });
  const out = `${r.stdout}\n${r.stderr}`;
  return {
    code: codeOf(r),
    detail: headOf(out) || "doc-reading-table.mjs --check",
    tail: tailOf(out),
  };
}

/**
 * 跑 doc-lines 档（`doc-lines.mjs --check`）：规范正文的体量软预算执行者。
 *
 * 改动面没碰 `docs/standards/**` 时按面跳过；`--check` 退 1 = 存量过线文档增长 /
 * 新增或未过线文档超过 1000 行，退 2 = 读不到改动面或基线（没跑成），两态都不冒充绿。
 *
 * @param {string[]} files
 * @param {string} [root] 仓库根
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runDocLines(files, root = ROOT) {
  if (!docLinesFaceHits(files)) {
    return {
      code: 0,
      detail: "改动面没碰规范正文（docs/standards/**）—— 按面未触及跳过",
      tail: "",
    };
  }
  const r = runGateStep(process.execPath, ["scripts/docs/doc-lines.mjs", "--check"], {
    cwd: root,
    timeoutMs: STEP_BUDGET_MS,
    echo: false,
  });
  const out = `${r.stdout}\n${r.stderr}`;
  return {
    code: codeOf(r),
    detail: headOf(out) || "doc-lines.mjs --check",
    tail: tailOf(out),
  };
}

/**
 * 跑 lint 档（oxlint，目标 = 改动面里的源码）。
 *
 * @param {string[]} targets
 * @returns {{code: number, detail: string, tail: string}}
 */
function runLint(targets) {
  if (targets.length === 0) {
    return { code: 0, detail: "改动面里没有可 lint 的源码 —— 按面未触及跳过", tail: "" };
  }
  const argv = lintArgvOf("lint:oxlint");
  if (!argv.ok) {
    return { code: 2, detail: argv.reason, tail: "" };
  }
  const { flags } = lintFlagsOf(argv.argv);
  const entry = resolveBinEntryByName("oxlint", { root: ROOT });
  if (entry === null) {
    return { code: 2, detail: "解析不到本地 oxlint 入口（先 pnpm install）", tail: "" };
  }
  const r = runGateStep(process.execPath, [entry, ...flags, ...targets], {
    cwd: ROOT,
    timeoutMs: STEP_BUDGET_MS,
    echo: false,
  });
  return {
    code: codeOf(r),
    detail: `${flags.join(" ")}（${targets.length} 份源码）`,
    tail: tailOf(`${r.stdout}\n${r.stderr}`),
  };
}

/**
 * 跑 typecheck 档（`pnpm run typecheck`，增量缓存命中时数秒级）。
 *
 * @returns {{code: number, detail: string, tail: string}}
 */
function runTypecheck() {
  const r = runPnpmSync(["run", "typecheck"], {
    cwd: ROOT,
    timeoutMs: STEP_BUDGET_MS,
    stdio: "pipe",
  });
  return {
    code: codeOf(r),
    detail: "pnpm run typecheck（next-types-clean + next typegen + tsc --noEmit）",
    tail: tailOf(`${r.stdout}\n${r.stderr}`),
  };
}

/**
 * 跑受影响用例档（同一份判决链，改动面走 stdin，并发受控）。
 *
 * @param {string[]} files
 * @param {number} workers
 * @returns {{code: number, detail: string, tail: string}}
 */
function runAffected(files, workers) {
  const r = runGateStep(
    process.execPath,
    ["scripts/affected-tests/run-affected-tests.mjs", "--changed-stdin"],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        COMFY_AFFECTED_SEGMENT: "affected",
        COMFY_PRECOMMIT_MAX_WORKERS: String(workers),
      },
      input: `${files.join("\n")}\n`,
      timeoutMs: STEP_BUDGET_MS,
      echo: false,
    },
  );
  const out = `${r.stdout}\n${r.stderr}`;
  return {
    code: codeOf(r),
    detail: headOf(out) || `run-affected-tests --changed-stdin（--maxWorkers=${workers}）`,
    tail: tailOf(out),
  };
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
    process.stdout.write(
      "用法：pnpm verify:changed [--changed <路径…>] [--no-tests] [--workers <n>] [--json]\n" +
        "  按改动面串跑 format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例（每档都调既有执行者）。\n" +
        "  --changed <路径…> 显式点名：各档照跑，format 档按点名面判（--files），不再跳过。\n" +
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

  push("format", runFormat(args.changed ?? undefined));
  push("docs", runDocReferences(files));
  push("doc-lines", runDocLines(files));
  push("doc-table", runDocReadingTable(files));
  push("lint", runLint(sourceTargetsOf(files)));
  push("typecheck", runTypecheck());
  if (args.noTests) {
    push("tests", { code: 0, detail: "--no-tests：受影响用例这一档跳过", tail: "" });
  } else {
    push("tests", runAffected(files, workers));
  }

  const code = mergeCodes(steps.map((s) => s.code));
  if (args.json) {
    const problems = steps
      .filter((step) => step.code !== 0)
      .map((step) => `${step.name}: ${step.detail}`);
    const gate = gateResult({
      code,
      problems,
      details: { via, files: files.length, workers, steps },
    });
    process.stdout.write(
      `${JSON.stringify({ ...gate, via, files: files.length, workers, steps }, null, 2)}\n`,
    );
  } else {
    process.stdout.write(
      `${TAG} 改动面 ${files.length} 个文件（${via}）· 各档合计退码 ${code}` +
        `${code === 0 ? "（绿）" : code === 1 ? "（有档红）" : "（没跑起来，不是绿）"}\n`,
    );
  }
  return code;
}

if (isMainModule(import.meta.url)) {
  process.exit(main(scriptArgs()));
}
