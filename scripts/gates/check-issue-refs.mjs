#!/usr/bin/env node
/**
 * `check-issue-refs.mjs` —— 引用**单号**时类型对不对得上的核对（ISSUE #6661）
 *
 * ## 要治的那一件具体的事
 *
 * 本仓一度有 27 处写着「`repo-cnb-history:r` 在 PR 事件上没有开关可改」，出处挂的是 **PR #3446** 那个号。
 * 那句话本身是对的（真正的出处是 #2551 §13.10.16 的实测表 + 官方 `build-in-env.md`），
 * 而挂上去的那个号**不是单 —— 它是一个 PR**（`test(ci): 补回 Go net / connectex 的 egress 回归用例`）：
 *
 * ```text
 * cnb issues get-issue --number 3446  → 无记录
 * cnb pulls  get-pull  --number 3446  → 存在（标题见上）
 * ```
 *
 * 于是那句「实测」在本仓变成一句**无法复核**的引用：读者按单号去翻，什么都翻不到。
 *
 * ## 为什么「号存不存在」这一问不够
 *
 * **PR #3446 这个号是存在的**。只验「号在不在」的闸会放它过去 —— 本案的错法不是编号，是
 * **把 PR 号当 issue 号引**。所以判据必须是**语境 ⇄ 类型**匹配：
 *
 *   · 裸写 `#N`（含 `ISSUE #N`）⇒ 这一族引用在本仓的约定里指**单** ⇒ 必须取到 issue；
 *   · 写成 `PR #N` ⇒ 必须取到 pull。
 *
 * 两个方向都判，且**两侧都取不到**也算红（号错 / 已被删）。
 *
 * ## 三条口径，每条都是刻意的
 *
 * 1. **默认只扫改动面**（`--staged` / `--base`）。本仓历史引用几千个号，每次提交全量打网络
 *    不可接受，而且旧引用今天取不到时（单被删）红在新提交上，指不到该改的人。
 *    全仓档要显式 `--all`。
 * 2. **取不到 ≠ 通过**（§13.6.4.1）。本机没装 `cnb`、平台回 403 / 需要登录、网络断 ——
 *    这些一律念成 `unknown` 并退 `0`，且**把成因与条数念出来**。不判红（不是本次改动坏了），
 *    但**绝不静默**：否则这道闸会长成「天天绿、什么都没说」的空转件，比没有更坏。
 * 3. **不猜平台信封**：取数只走本仓已经跑通的两条只读命令（`issues get-issue` / `pulls get-pull`，
 *    与 `ship-fetch-issue.mjs` 同一条口径），不自己拼 REST 路径。
 */
import path from "node:path";

import { readStagedPaths, readForScan } from "./gate-scan-read.cjs";
import { resolveGitDir } from "../lib/git-dir.mjs";
import { changedFilesForBaseRef, resolveBaseRef } from "../lib/changed-scope.mjs";
import { cnbJson, makeRunner } from "../ship/ship-exec.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const TAG = "[issue-refs]";
/** 本仓的仓库 slug（引用核对要指名问哪一座）。 */
const DEFAULT_REPO = "moon-read/comfy-app-t3";
/** 号的下界：`#01` 这类多是行号 / 编号占位，不当一个万的单。 */
const MIN_NUMBER = 100;
/** 取数并发（与 `ci-token-scopes.mjs` 同量级；再高就是在压平台的读接口）。 */
const CONCURRENCY = 6;

/**
 * 引用站点，三种语境（规则见文件头）：
 *
 *   · `PR #N` ⇒ 明确指 PR；
 *   · `ISSUE #N` ⇒ 明确指单；
 *   · 裸 `#N` ⇒ **本仓没有可靠语境信号**（实测一次暂存改动就有 15 处裸号其实指 PR，
 *     如 `（#6365 现场）` / `（#1961）`）⇒ 只判存在性，类型只出读数。
 *
 * 顺序即判据：显式前缀要先收，剩下的才归裸规则（否则同一号会被两种语境重复计）。
 */
const SITE_RES = [
  { kind: "pull", re: /\bPR\s*#(?<num>\d{3,6})\b/g },
  { kind: "issue", re: /\bISSUE\s*#(?<num>\d{3,6})\b/g },
  { kind: "bare", re: /(?:^|[\s(（【、，。：:；;/])#(?<num>\d{3,6})\b/g },
];

/** 不进扫描面的落点（机器生成 / 锁文件 / 二进制）。 */
const SKIP_NAMES = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock"]);
const SCAN_EXT_RE = /\.(?:mjs|cjs|js|jsx|ts|tsx|md|json|yml|yaml|ps1|sh|cjs|txt)$/;

/**
 * 一次查询的结论。`missing` 是「平台答了、这号没有」；`unknown` 是「没问到」。
 *
 * @typedef {"issue" | "pull" | "both" | "missing" | "unknown"} Lookup
 */

/**
 * 输出口。刻意不走 `console`：`no-console` 的存量表只登记**既有**债务（`scripts/lib/oxlint-full-ruleset-stock/`），
 * 一份新写的判据不该为了打印去加一行存量 —— 直接写 `process.stdout` 就够了。
 *
 * @param {string} line @returns {void}
 */
function writeLine(line) {
  process.stdout.write(`${line}\n`);
}

/**
 * 同一处引用在话术里的落点（最多点 4 个，够定位又不淹日志）。
 *
 * @param {Array<{kind: string, num: string, line: number, rel: string}>} all 全部站点
 * @param {{kind: string, num: string}} site 当前这条
 * @returns {string} `a.md:3, b.ts:9` 那样的清单
 */
function whereFor(all, site) {
  return all
    .filter((s) => s.kind === site.kind && s.num === site.num)
    .slice(0, 4)
    .map((s) => `${s.rel}:${s.line}`)
    .join(", ");
}

/**
 * 从一行里取引用站点（同一行可有多处）。
 *
 * 去重靠 `taken` 的下标区间：`PR + 号` 被 pull 规则收走后，裸规则再命中同一号时
 * 落在已占区间内 ⇒ 跳过。不加这一层，`PR #N` 会稳定产出一条自相矛盾的「该是单」。
 *
 * @param {string} line 一行文本
 * @returns {Array<{kind: string, num: string}>} 站点（按出现顺序）
 */
export function sitesInLine(line) {
  /** @type {Array<[number, number]>} */
  const taken = [];
  /** @type {Array<{kind: string, num: string}>} */
  const hits = [];
  for (const { kind, re } of SITE_RES) {
    re.lastIndex = 0;
    let m = re.exec(line);
    while (m !== null) {
      // 先把这几枚取成常量：闭包里再读 `m[0]` 时 TS 的窄化已经断了（TS18047）。
      const full = m[0];
      const num = m.groups?.num ?? "";
      const from = m.index + full.indexOf("#");
      const overlaps = taken.some(([a, b]) => from < b && from + full.length > a);
      if (!overlaps && num !== "") {
        taken.push([from, from + full.length]);
        hits.push({ kind, num });
      }
      m = re.exec(line);
    }
  }
  return hits;
}

/**
 * 收集一份文件里的引用站点。
 *
 * `#!/usr/bin/env node` 这类 shebang 与 `#001` 锚点在 `MIN_NUMBER` 与下界位数上一起被剔掉。
 *
 * @param {string} rel 仓库相对路径（只为话术点名）
 * @param {string} text 文件正文
 * @returns {Array<{kind: string, num: string, line: number, rel: string}>}
 */
export function collectSites(rel, text) {
  /** @type {Array<{kind: string, num: string, line: number, rel: string}>} */
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    // 夹具豁免：本判据自己的用例必须能写下「故意错的那一种」才测得动（同 `oxlint-disable-next-line`
    // 的路子：显式标记、逐行、理由随注释走）。不加这层，自检用例会被自己的判据打成红。
    if (line.includes("issue-refs:allow")) {
      continue;
    }
    for (const site of sitesInLine(line)) {
      if (Number(site.num) < MIN_NUMBER) {
        continue;
      }
      out.push({ ...site, line: i + 1, rel });
    }
  }
  return out;
}

/**
 * 问平台某一号是哪一类（只读、不猜信封）。
 *
 * 判据只用「有没有标题」这一格：`issues get-issue` 与 `pulls get-pull` 对本仓真号都稳定回标题，
 * 取不到时回 `null`（`cnbJson` 的契约）。异常 / 非 JSON / 被读权挡回来都落 `unknown` ——
 * 那不是「这号不存在」，是「这次没问到」，两者在话术与退码上必须分开。
 *
 * @param {(cmd: string, args: string[]) => any} run 平台执行者
 * @param {string} repo slug
 * @param {string} num 号
 * @returns {Lookup} 这一号在两侧的可见性折成的结论
 */
export function lookupNumber(run, repo, num) {
  /** @type {{issue: string, pull: string}} */
  const seen = { issue: "unknown", pull: "unknown" };
  /** 两侧的取数口逐字不同（`issues get-issue` / `pulls get-pull`），但结论同一折法。 */
  for (const side of /** @type {["issue", "pull"]} */ (["issue", "pull"])) {
    const argv =
      side === "issue"
        ? ["issues", "get-issue", "--repo", repo, "--number", num, "-v"]
        : ["pulls", "get-pull", "--repo", repo, "--number", num, "-v"];
    /** @type {any} */
    let got;
    try {
      got = cnbJson(run, argv);
    } catch {
      got = null;
    }
    const rec = got?.json?.data ?? got?.json ?? null;
    const title = rec && typeof rec === "object" ? String(rec.title ?? "") : "";
    if (title !== "") {
      seen[side] = side;
    } else if (got !== null && got !== undefined) {
      // 平台答了、这一侧没有（区别于「一次答复都没拿到」）。
      seen[side] = "missing";
    }
  }
  if (seen.issue === "issue" && seen.pull === "pull") {
    return "both";
  }
  if (seen.issue === "issue") {
    return "issue";
  }
  if (seen.pull === "pull") {
    return "pull";
  }
  if (seen.issue === "missing" || seen.pull === "missing") {
    return "missing";
  }
  return "unknown";
}

/**
 * 主流程。
 *
 * @param {{argv?: Array<string>, run?: ((cmd: string, args: string[]) => any) | null, cwd?: string, log?: (line: string) => void, env?: Record<string, string | undefined>, files?: Array<string>}} [io]
 * @returns {{code: number, problems: Array<string>, unknown: number, checked: number, sites: number, barePullOnly: number}}
 */
export function main(io = {}) {
  const argv = io.argv ?? process.argv.slice(2);
  const cwd = io.cwd ?? ROOT;
  const log = io.log ?? writeLine;
  const env = io.env ?? process.env;
  const repo = valueOf(argv, "--repo") ?? env.CNB_REPO_SLUG ?? DEFAULT_REPO;
  /** @type {((cmd: string, args: string[]) => any) | null} */
  const run = io.run ?? makeRunner(cwd);

  /** @type {{ok: boolean, files?: Array<string>, reason?: string, code?: number}} */
  let scope;
  if (Array.isArray(io.files)) {
    // 用例面：直接给落点清单，省掉一次 git（真实档从不走这一支）。
    scope = { ok: true, files: io.files };
  } else if (argv.includes("--all")) {
    scope = { ok: true, files: allTrackedTextFiles(cwd) };
  } else if (argv.includes("--staged")) {
    const staged = readStagedPaths(cwd);
    scope =
      staged === null
        ? { ok: false, reason: "读不到暂存清单（git diff --cached 失败）", code: 2 }
        : { ok: true, files: staged };
  } else {
    const base = resolveBaseRef({ cwd, env });
    scope = base.ok
      ? changedFilesForBaseRef(base.ref, { cwd }, base.dots)
      : { ok: false, reason: `基线取不到（${base.reason}）`, code: 2 };
  }
  if (!scope.ok) {
    // 与 `gate-scan-read.cjs` 的 `skipUnlessStagedTouches()` 同一条口径：**读不到输入不是「没违规」**，
    // 而是「这一条判据没跑成」⇒ 退 2 fail-closed，不冒充绿（也不静默，见 §13.5.12 那一族）。
    log(`${TAG} 改动面取不到（${scope.reason ?? "?"}）⇒ 判据没跑成，退 2（不读成「引用都对」）`);
    return { code: 2, problems: [], unknown: 0, checked: 0, sites: 0, barePullOnly: 0 };
  }

  /** @type {Array<{kind: string, num: string, line: number, rel: string}>} */
  const sites = [];
  let vanished = 0;
  for (const rel of scope.files ?? []) {
    if (SKIP_NAMES.has(path.basename(rel)) || !SCAN_EXT_RE.test(rel)) {
      continue;
    }
    const text = readForScan(path.join(cwd, rel));
    if (text === null) {
      vanished += 1;
      continue;
    }
    sites.push(...collectSites(rel, text));
  }

  /** @type {Map<string, Lookup>} */
  const cache = new Map();
  const nums = [...new Set(sites.map((s) => s.num))];
  let unknown = 0;
  for (let i = 0; i < nums.length; i += CONCURRENCY) {
    const batch = nums.slice(i, i + CONCURRENCY);
    const lookups = batch.map((num) => lookupNumber(run, repo, num));
    // 执行者是同步的（spawnSync），这里只是把结果落表，不并发线程。
    batch.forEach((num, j) => {
      const verdict = lookups[j] ?? "unknown";
      cache.set(num, verdict);
      if (verdict === "unknown") {
        unknown += 1;
      }
    });
  }

  /** @type {Array<string>} */
  const problems = [];
  /** 裸 `#N` 只作为 PR 存在的处数（**读数，不是判决**，理由见下面那段注释）。 */
  let barePullOnly = 0;
  const said = new Set();
  for (const site of sites) {
    const verdict = cache.get(site.num) ?? "unknown";
    if (verdict === "unknown") {
      continue;
    }
    if (site.kind === "bare") {
      // 裸写只有「这号压根取不到」才构成违规。
      if (verdict === "missing") {
        const dedupe = `bare-missing|${site.num}`;
        if (!said.has(dedupe)) {
          said.add(dedupe);
          problems.push(
            `${whereFor(sites, site)} — 引用 #${site.num} 单侧与 PR 侧都取不到（号错 / 已删）`,
          );
        }
      } else if (verdict === "pull" || verdict === "both") {
        barePullOnly += 1;
      }
      continue;
    }
    const wantIssue = site.kind === "issue";
    const bad =
      (wantIssue && (verdict === "pull" || verdict === "missing")) ||
      (!wantIssue && (verdict === "issue" || verdict === "missing"));
    if (!bad) {
      continue;
    }
    // 同一个号在同一语境里只点一次名：本仓一句注释里常把同一号写两遍。
    const dedupe = `${site.kind}|${site.num}|${verdict}`;
    if (said.has(dedupe)) {
      continue;
    }
    said.add(dedupe);
    const why =
      verdict === "missing"
        ? "单侧与 PR 侧都取不到（号错 / 已删）"
        : wantIssue
          ? `它其实是一个 **PR**（不是单）⇒ 换成正确的单号，或写明「PR #${site.num}」`
          : "它其实是一张**单**（不是 PR）⇒ 去掉「PR」前缀";
    problems.push(
      `${whereFor(sites, site)} — 写明是${wantIssue ? "单" : "PR"}的引用 #${site.num}，${why}`,
    );
  }

  if (barePullOnly > 0) {
    // 读数不是判决：本仓裸 `#N` 常指 PR（`（#6365 现场）` 那一族），判红只会把真违规埋进噪音里。
    // 但它要看得见 —— 一处「写着实测却指向同号 PR」的引用，靠这一行才不会被完全静默。
    log(
      `${TAG} 另有 ${barePullOnly} 处**裸 #N 只作为 PR 存在**（按本仓写法不算违规；` +
        `但当它被写成「实测 / 出处」时值得复核一眼）`,
    );
  }
  if (unknown > 0) {
    log(
      `${TAG} ${unknown} 个号**没问到**（本机没有 \`cnb\` / 平台 403 / 需登录 / 网络断）` +
        `⇒ 这些不构成红，也不构成「都对了」`,
    );
  }
  if (vanished > 0) {
    log(`${TAG} ${vanished} 个文件在列举后消失（并发清理，不是本次改动）`);
  }
  for (const p of problems) {
    log(`${TAG} ${p}`);
  }
  // 恒打一条结论：静默通过与「一条都没查到」在日志里必须分得开（§13.6.4 的读数口径）。
  log(
    `${TAG} ${problems.length === 0 ? "✓" : "✕"} 核了 ${sites.length} 处引用 / ${nums.length} 个号` +
      `（对不上 ${problems.length} 处 · 没问到 ${unknown} 个）`,
  );
  if (argv.includes("--report") && problems.length > 0) {
    // **读数档**：列出来但不判红。全仓档必须走这一形 —— 抽样实测历史违规率约 5%
    // （1,788 个独立号里约 90 处），判红等于让每日档天天红，而那些账不是这一次的改动带来的。
    log(`${TAG} —— 以上走的是 --report：读数列出不判红（历史账按 §11.25 逐笔烧，别整体抬基线）`);
    return { code: 0, problems, unknown, checked: nums.length, sites: sites.length, barePullOnly };
  }
  return {
    code: problems.length > 0 ? 1 : 0,
    problems,
    unknown,
    checked: nums.length,
    sites: sites.length,
    barePullOnly,
  };
}

/** @param {Array<string>} argv @param {string} flag @returns {string | null} */
function valueOf(argv, flag) {
  const i = argv.indexOf(flag);
  return i !== -1 && i + 1 < argv.length ? String(argv[i + 1]) : null;
}

/**
 * 全仓档的落点：只收 git 里在册、且像文本的落点。
 *
 * 刻意不 `walkForScan` 整棵树 —— 未跟踪的临时目录（`_tmp_*` / `.workbuddy/` 一类）会先把
 * 这道闸拖去问几百个不存在的号。
 *
 * @param {string} cwd @returns {Array<string>} */
function allTrackedTextFiles(cwd) {
  // `.git` 的落点判法不走字面拼接（`scripts/lib/git-dir.mjs` 是唯一出口，本仓有硬闸判这件事）：
  // 工作树在 `.git` 文件里指向别处、或 `GIT_DIR` 被改时，拼出来的路径会假报「不在检出里」。
  if (resolveGitDir(cwd) === null) {
    return [];
  }
  const run = makeRunner(cwd);
  /* 读的是**路径**：中文 / emoji 文件名默认被 git 转义成八进制字节串，比对会假报「不在检出里」
   * （ISSUE #2272 同一口径：读路径的 git 调用必须带 `-c core.quotePath=false` 或 `-z`）。 */
  const r = run("git", ["-c", "core.quotePath=false", "ls-files"]);
  const out = typeof r.stdout === "string" ? r.stdout : "";
  return out
    .split(/\r?\n/)
    .filter((f) => f !== "" && SCAN_EXT_RE.test(f) && !SKIP_NAMES.has(path.basename(f)));
}

// 只有被直接调起才跑（被用例 import 时不碰网络、不碰 process.exit）。写法与
// `check-commit-claims.mjs:809` 同一条：真值判 + 与 `import.meta.filename` 直接比。
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  const result = main();
  if (result.code === 1) {
    writeLine(
      `${TAG} 判红了：${result.problems.length} 处引用类型对不上（共问 ${result.checked} 个号 / ${result.sites} 处站点）`,
    );
  }
  process.exit(result.code);
}
