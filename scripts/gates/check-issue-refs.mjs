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
import { resolveBaseRef } from "../lib/changed-scope.mjs";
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
 * 「把知识寄存在 tracker 里」那一族的载体词（ISSUE #6680）。
 *
 * 只收**要求读者去别处取内容**的形态，不收溯源锚点：`（ISSUE #2231 的现场）`、
 * `见 §13.5.5.1`、`实测见 #2551` 都不在这里 —— 本仓有上万处历史锚点，把锚点一起判红
 * 就等于制造噪音（同 #6661 里「裸号判红被实测否掉」那条教训）。
 */
const CARRIER_NOUNS =
  "修法|改法|修复方法|处理办法|处置办法|方案|做法|结论|详情|细节|全文|说明|记录|验收|依据";
/** 载体词与「见」之间容 0~10 字（中文行文里常有「记录」「的验收」一类插入）。 */
const CARRIER_RE = new RegExp(
  `(?:${CARRIER_NOUNS})[^。\\n]{0,10}?见\\s*(?:ISSUE\\s*)?#\\d{3,6}`,
  "g",
);

/**
 * 历史面：一份份「当时说了什么」的记录，不承载现行修法 ⇒ 不受载体判据约束。
 *
 * @param {string} rel 仓库相对路径
 * @returns {boolean} true ⇒ 这一份只判引用类型，不判「修法见 #N」
 */
export function isHistorySurface(rel) {
  const p = rel.replaceAll("\\", "/");
  return p.startsWith("changelog.d/") || p === "CHANGELOG-archive.md";
}

/**
 * 取一行里的「载体形态」命中：修法 / 结论 / 详情被写成「见 ISSUE #N」。
 *
 * @param {string} line 一行文本
 * @returns {Array<string>} 命中的原文片段（已去重）
 */
export function carriersInLine(line) {
  if (line.includes("issue-refs:allow")) {
    return [];
  }
  CARRIER_RE.lastIndex = 0;
  const hits = new Set();
  let m = CARRIER_RE.exec(line);
  while (m !== null) {
    hits.add(m[0]);
    m = CARRIER_RE.exec(line);
  }
  return [...hits];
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
 * 取数上限（**这一枚是代价闸，不是正确性闸**）。
 *
 * 立案过程（本单第一次拿真实暂存改动扫）：改动面含 `docs/**` 时，整文件扫描会凑出几百个
 * 独立号，每个号要两次同步 `cnb` 调用（CLI 冷启动），本机实测**超过 25 分钟没跑完** ——
 * 而每日档那一格给的预算是 10 分钟。判据再正确，跑不完就是没有判据。
 * 所以：① 改动面档只看**本次新增的行**（下面的 `addedLinesFromDiff`），一屏改动通常只有几个号；
 * ② `--all` 档保留整文件扫描，但取数到此封顶，并把「未查完」如实念出来 ——
 *    绝不悄悄截断后报「都对」（§13.6.4：取不到 ≠ 够得着，同理「没查完」≠「没有」）。
 */
const MAX_LOOKUPS = 300;

/**
 * 只取**本次新增的行**（`git diff -U0` 的 `+` 行）。
 *
 * 为什么按行不按文件：判据的对象是「这次带进来的引用」，不是被碰到那份文件里的全部历史引用
 * —— 后者既慢（见 `MAX_LOOKUPS`）又把账算错人（我没改那行，却被我的提交判红）。
 *
 * @param {(cmd: string, args: string[]) => any} run
 * @param {Array<string>} diffArgs `["--cached"]` 或 `[`${ref}...`]`
 * @returns {Map<string, Array<{line: number, text: string}>> | null} 落点 → 新增行；git 失败时 `null`
 */
export function addedLinesFromDiff(run, diffArgs) {
  const r = run("git", ["diff", ...diffArgs, "-U0", "--no-color"]);
  // `r?.status !== 0` 一并吃掉「执行者整个缺席」与「git 非零」两形（不是 repo ⇒ null，调用方退 2）。
  if (r?.status !== 0 || typeof r.stdout !== "string") {
    return null;
  }
  /** @type {Map<string, Array<{line: number, text: string}>>} */
  const map = new Map();
  let rel = null;
  let cur = 0;
  for (const raw of r.stdout.split(/\r?\n/)) {
    if (raw.startsWith("+++ b/")) {
      rel = raw.slice(6);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(?<a>\d+)/.exec(raw);
    if (hunk !== null) {
      cur = Number(hunk.groups?.a ?? 1);
      continue;
    }
    if (rel === null || !raw.startsWith("+")) {
      continue;
    }
    const bucket = map.get(rel);
    if (bucket === undefined) {
      map.set(rel, [{ line: cur, text: raw.slice(1) }]);
    } else {
      bucket.push({ line: cur, text: raw.slice(1) });
    }
    cur += 1;
  }
  return map;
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

  /**
   * 扫描面有两种形状，代价差一个量级：
   *  · `rows` = 按**新增行**（改动面档：`--staged` / 默认 `--base`）；
   *  · `files` = 按**整文件**（`--all` 档与用例面）。
   * @type {{mode: "rows" | "files", rows?: Map<string, Array<{line: number, text: string}>>, files?: Array<string>, reason?: string}}
   */
  let scope;
  if (Array.isArray(io.files)) {
    // 用例面：直接给落点清单，省掉一次 git（真实档从不走这一支）。
    scope = { mode: "files", files: io.files };
  } else if (argv.includes("--all")) {
    scope = { mode: "files", files: allTrackedTextFiles(cwd) };
  } else {
    /** @type {Array<string>} */
    let diffArgs;
    if (argv.includes("--staged")) {
      // 暂存档仍先读一次清单：读不到要 fail-closed 退 2，而不是悄悄扫了个空面。
      if (readStagedPaths(cwd) === null) {
        scope = { mode: "files", files: [], reason: "读不到暂存清单（git diff --cached 失败）" };
      } else {
        diffArgs = ["--cached"];
        const rows = addedLinesFromDiff(run, diffArgs);
        scope =
          rows === null
            ? { mode: "files", files: [], reason: "读不到暂存改动的行级差异" }
            : { mode: "rows", rows };
      }
    } else {
      const base = resolveBaseRef({ cwd, env });
      if (base.ok) {
        const rows = addedLinesFromDiff(run, [`${base.ref}${base.dots === ".." ? "" : "..."}`]);
        scope =
          rows === null
            ? { mode: "files", files: [], reason: "读不到与基线的行级差异" }
            : { mode: "rows", rows };
      } else {
        scope = { mode: "files", files: [], reason: `基线取不到（${base.reason}）` };
      }
    }
  }
  if (scope.reason !== undefined) {
    // 与 `gate-scan-read.cjs` 的 `skipUnlessStagedTouches()` 同一条口径：**读不到输入不是「没违规」**，
    // 而是「这一条判据没跑成」⇒ 退 2 fail-closed，不冒充绿（也不静默，见 §13.5.12 那一族）。
    log(`${TAG} 改动面取不到（${scope.reason}）⇒ 判据没跑成，退 2（不读成「引用都对」）`);
    return { code: 2, problems: [], unknown: 0, checked: 0, sites: 0, barePullOnly: 0 };
  }

  /** @type {Array<{kind: string, num: string, line: number, rel: string}>} */
  const sites = [];
  /** 载体形态命中（ISSUE #6680）：`文件:行 — 片段`，不需要问平台，本地文本即判。 */
  /** @type {Array<string>} */
  const carriers = [];

  /**
   * 一行文本 → 该行的站点与载体命中（两种面共用同一份判读，差别只在行号从哪来）。
   *
   * @param {string} rel 仓库相对路径
   * @param {string} text 行文本
   * @param {number} [lineNo] 行号（行级档来自 diff，整文件档来自序号）
   */
  const scanText = (rel, text, lineNo) => {
    for (const s of collectSites(rel, text)) {
      sites.push({ ...s, line: lineNo ?? s.line });
    }
    // **历史面不受载体判据约束**（`changelog.d/**` 与 `CHANGELOG-archive.md`）：那是一份份
    // 「当时说了什么」的记录，改它等于伪造历史（同 #6661 拒绝改那 3 份碎片里的 `#3446`）。
    // 承载现行修法的只有两处 —— 代码注释与文档，判据就只管它们。
    if (isHistorySurface(rel)) {
      return;
    }
    for (const hit of carriersInLine(text)) {
      carriers.push(`${rel}:${lineNo ?? 0} — 把${hit}（要记录就写进文档 / 本文件，单号只作溯源）`);
    }
  };

  let vanished = 0;
  if (scope.mode === "rows") {
    // 改动面档：只看新增行 ⇒ 一次改动通常只带进几个号（代价见 MAX_LOOKUPS 那段现场）。
    for (const [rel, rows] of scope.rows ?? new Map()) {
      if (SKIP_NAMES.has(path.basename(rel)) || !SCAN_EXT_RE.test(rel)) {
        continue;
      }
      for (const row of rows) {
        scanText(rel, row.text, row.line);
      }
    }
  } else {
    for (const rel of scope.files ?? []) {
      if (SKIP_NAMES.has(path.basename(rel)) || !SCAN_EXT_RE.test(rel)) {
        continue;
      }
      const text = readForScan(path.join(cwd, rel));
      if (text === null) {
        vanished += 1;
        continue;
      }
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        scanText(rel, lines[i] ?? "", i + 1);
      }
    }
  }

  /** @type {Map<string, Lookup>} */
  const cache = new Map();
  let nums = [...new Set(sites.map((s) => s.num))];
  let capped = 0;
  if (nums.length > MAX_LOOKUPS) {
    // 截断必须说出来：不说的「查完了」是一句假话（§13.6.4 同源口径）。
    capped = nums.length - MAX_LOOKUPS;
    nums = nums.slice(0, MAX_LOOKUPS);
  }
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

  // 载体形态与语境/类型两类问题一起交出去：前者不依赖平台读数，改一个字就消掉一类病灶。
  const all = [...problems, ...carriers];
  if (capped > 0) {
    log(
      `${TAG} 独立号超过取数上限 ${MAX_LOOKUPS} 个 ⇒ 还有 ${capped} 个**没查**（这是代价闸，` +
        `不是「剩下的都对」；理由见文件头 MAX_LOOKUPS 那段现场）`,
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
  for (const p of all) {
    log(`${TAG} ${p}`);
  }
  // 恒打一条结论：静默通过与「一条都没查到」在日志里必须分得开（§13.6.4 的读数口径）。
  log(
    `${TAG} ${all.length === 0 ? "✓" : "✕"} 核了 ${sites.length} 处引用 / ${nums.length} 个号` +
      `（对不上 ${problems.length} 处 · 载体形态 ${carriers.length} 处 · 没问到 ${unknown} 个）`,
  );
  if (argv.includes("--report") && all.length > 0) {
    // **读数档**：列出来但不判红。全仓档必须走这一形 —— 抽样实测历史违规率约 5%
    // （1,788 个独立号里约 90 处），判红等于让每日档天天红，而那些账不是这一次的改动带来的。
    log(`${TAG} —— 以上走的是 --report：读数列出不判红（历史账按 §11.25 逐笔烧，别整体抬基线）`);
    return {
      code: 0,
      problems: all,
      unknown,
      checked: nums.length,
      sites: sites.length,
      barePullOnly,
    };
  }
  return {
    code: all.length > 0 ? 1 : 0,
    problems: all,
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
