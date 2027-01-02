/**
 * verify-changed-steps.mjs —— `pnpm verify:changed` 的**逐档执行器**与墙钟预算旋钮。
 *
 * ## 为什么单独一份
 *
 * 它们本来住在 `verify-changed.mjs` 里。那一份已经超过 R5 推荐规模（500 行）——按
 * `scripts/gates/check-infra-file-size.cjs` 的棘轮「基线超过推荐线的文件被改大即拦」，
 * 再往它里面塞预算解析就是红。搬出来的是「一档怎么跑」（起哪条命令、预算多少、读数
 * 怎么收）这一层，留下的是编排（算改动面、按面决定跑不跑、汇总三态退码）。
 *
 * ## 墙钟预算旋钮 `COMFY_VERIFY_BUDGET_MS`
 *
 * 文件头承诺「每档都带自己的墙钟预算（默认 180s，`COMFY_VERIFY_BUDGET_MS` 可调）」，
 * 而实现此前从未读过这个变量、把 180s 硬编码进每一处 `timeoutMs` —— 大改动面按注释
 * 设了 600s 也无效，仍会在 180s 到点按「没跑起来」退 2。
 *
 * 现在：预算在入口解析一次（`resolveStepBudgetMs`），逐档传进 `timeoutMs`。**非法值
 * （非整数 / <1 / 读不成数）返回 `null` 让入口退 2 并点名**，不静默按缺省办 ——
 * 静默回落正是「以为抬了、其实没抬」那一形（与 `COMFY_PREMERGE_TIMEOUT_MS` 同一档口径）。
 *
 * ## 只搬位置，判定一字不改
 *
 * 每一档仍然调**既有执行者**（`check-format.cjs` / `check-doc-references.cjs` /
 * `doc-reading-table.mjs` / `doc-lines.mjs` / `oxlint` / `pnpm run typecheck` /
 * `run-affected-tests.mjs`），这里不新造任何判据；`code` 的三态口径（超时 / 起不来按
 * 「没跑起来」落 2）逐字照搬。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { repoRoot } from "../lib/git.mjs";
import { resolveBinEntryByName } from "../lib/package-bin-entry.mjs";
import { runGateStep, runPnpmSync } from "../lib/proc.mjs";
import {
  READING_TABLE_FACE,
  docFaceHits,
  docLinesFaceHits,
  faceHits,
} from "../docs/doc-check-face.mjs";
import { lintArgvOf } from "../gates/recompute-lint.mjs";

const ROOT = repoRoot(import.meta.dirname);

/** 可交给 oxlint 的源码扩展名（与 `affected-tests` 的增量面同一族）。 */
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/** lint 里「自带值」的旗标（下一项是值而不是目标）。 */
const FLAGS_WITH_VALUE = new Set(["--config", "--tsconfig", "--ignore-path", "-c"]);

/** 每档墙钟预算的**缺省值**（毫秒）：本地单条命令 180s 上限，超时按「没跑起来」收。 */
export const STEP_BUDGET_DEFAULT_MS = 180_000;

/** 预算旋钮的环境变量名（文件头承诺的那个口子，唯一出处）。 */
export const BUDGET_ENV = "COMFY_VERIFY_BUDGET_MS";

/**
 * 把 `COMFY_VERIFY_BUDGET_MS` 的原值收成一份墙钟预算（毫秒）。
 *
 * 未设 / 空串回缺省 180s；**非法值（非整数 / <1 / 读不成数）回 `null`**，由入口退 2 并
 * 点名（这里不悄悄退回缺省 —— 静默回落正是「按注释设了却仍按 180s 到点」那一形）。
 *
 * @param {string | undefined} raw 环境变量的原值
 * @returns {number | null} 毫秒；非法值为 `null`
 */
export function resolveStepBudgetMs(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") {
    return STEP_BUDGET_DEFAULT_MS;
  }
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) {
    return null;
  }
  return value;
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
 * @param {number} [budgetMs] 这一档的墙钟预算（`COMFY_VERIFY_BUDGET_MS` 解析后的值）
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runFormat(named, root = ROOT, env, budgetMs = STEP_BUDGET_DEFAULT_MS) {
  const args = named === undefined ? ["--changed"] : ["--files", ...named];
  const r = runGateStep(process.execPath, ["scripts/gates/check-format.cjs", ...args], {
    cwd: root,
    timeoutMs: budgetMs,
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
 * @param {number} [budgetMs] 这一档的墙钟预算
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runDocReferences(files, root = ROOT, budgetMs = STEP_BUDGET_DEFAULT_MS) {
  if (!docFaceHits(files)) {
    return { code: 0, detail: "改动面没碰文档面与权威源面 —— 按面未触及跳过", tail: "" };
  }
  const r = runGateStep(process.execPath, ["scripts/gates/check-doc-references.cjs"], {
    cwd: root,
    timeoutMs: budgetMs,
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
 * @param {number} [budgetMs] 这一档的墙钟预算
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runDocReadingTable(files, root = ROOT, budgetMs = STEP_BUDGET_DEFAULT_MS) {
  if (!faceHits(files, READING_TABLE_FACE)) {
    return { code: 0, detail: "改动面没碰改动范围表及其数据源 —— 按面未触及跳过", tail: "" };
  }
  const r = runGateStep(process.execPath, ["scripts/docs/doc-reading-table.mjs", "--check"], {
    cwd: root,
    timeoutMs: budgetMs,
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
 * 改动面没碰预算适用面（`docs/standards/**` + `docs/product/**`）时按面跳过；
 * `--check` 退 1 = 行数 / 字节 / 单行宽度越线（存量挂账只降不升），退 2 = 读不到改动面或基线。
 *
 * @param {string[]} files
 * @param {string} [root] 仓库根
 * @param {number} [budgetMs] 这一档的墙钟预算
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runDocLines(files, root = ROOT, budgetMs = STEP_BUDGET_DEFAULT_MS) {
  if (!docLinesFaceHits(files)) {
    return {
      code: 0,
      detail: "改动面没碰预算适用面（docs/standards/** + docs/product/**）—— 按面未触及跳过",
      tail: "",
    };
  }
  const r = runGateStep(process.execPath, ["scripts/docs/doc-lines.mjs", "--check"], {
    cwd: root,
    timeoutMs: budgetMs,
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
 * @param {number} [budgetMs] 这一档的墙钟预算
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runLint(targets, budgetMs = STEP_BUDGET_DEFAULT_MS) {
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
    timeoutMs: budgetMs,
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
 * 与 `runAffected` 同口径注入 `SKIP_ENV_VALIDATION=1`：typecheck 不读 `.env` 的取值，
 * 只被 `src/env.js` 的「缺 .env」前置挡住；没有 `.env` 的干净检出 / 沙箱应得到类型结论，
 * 而不是把环境前置报成「你的类型有错」。
 *
 * @param {number} [budgetMs] 这一档的墙钟预算
 * @param {string} [root] 仓库根（用例在一次性夹具里跑它）
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runTypecheck(budgetMs = STEP_BUDGET_DEFAULT_MS, root = ROOT) {
  const r = runPnpmSync(["run", "typecheck"], {
    cwd: root,
    env: { ...process.env, SKIP_ENV_VALIDATION: "1" },
    timeoutMs: budgetMs,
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
 * @param {number} [budgetMs] 这一档的墙钟预算
 * @returns {{code: number, detail: string, tail: string}}
 */
export function runAffected(files, workers, budgetMs = STEP_BUDGET_DEFAULT_MS) {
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
      timeoutMs: budgetMs,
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
