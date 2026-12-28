#!/usr/bin/env node
/**
 * `@ts-nocheck` 台账 ⇄ 源码事实 双向判据（规范 §13.5.14）。
 * 判四向：新增/陈旧/理由；src 零容忍；台账新增相对主干须签字；扫描根四根。
 * 份数现算不记台账；读不出或扫描面为空退 2。用法：--report / --update（须
 * --moved-from 与 --moved-issue）/ --staged（只收窄消息面）。
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { readStagedPaths } = require("./gate-scan-read.cjs");
/* 仓库根可以被 `--root` 指到另一棵树（ISSUE #5560：`pnpm ship` 的阶段 0 在合并态上
 * 复算这一条 —— #5548 的现场就是「本地这棵树绿、平台合并态红」）。解析只有一份实现。 */
const { resolveGateRoot } = require("./gate-root.cjs");
const { resolveRepoRoot } = require("../lib/git-dir.mjs");
const {
  judge,
  narrowToStaged,
  parseNocheck,
  reasonDefect,
  SIGN_ISSUE_RE,
} = require("./ts-nocheck-ledger-policy.cjs");

const TAG = "[ts-nocheck-ledger]";
const ROOT = resolveGateRoot(process.argv.slice(2), path.resolve(__dirname, "../..")).root;
const ARGS = new Set(process.argv.slice(2));
const REPORT_ONLY = ARGS.has("--report");
const UPDATE = ARGS.has("--update");
const STAGED = ARGS.has("--staged");
const LEDGER_REL = "scripts/gates/.ts-nocheck-baseline.json";
const LEDGER = path.join(ROOT, LEDGER_REL);

/** 扫描根：src 零容忍；scripts/tests/tools 可登记（台账 + 相对主干条数棘轮）。 */
const SCAN_ROOTS = ["src", "scripts", "tests", "tools"];

/** 判据自身与随夹具带入的同目录依赖不算「被豁免的业务脚本」。 */
const SELF_FILES = new Set([
  "scripts/gates/check-ts-nocheck-ledger.cjs",
  /* 同目录依赖随夹具带入，与被测对象一体。 */
  "scripts/gates/gate-scan-read.cjs",
  /* `--root` 解析同样随夹具带入。 */
  "scripts/gates/gate-root.cjs",
]);

/** 没结论（输入读不出 / 扫描面为空）统一收在这里，收尾退 2；不能用中途 return 跳过另一扫描根。 */
/** @type {string[]} */
const fatal = [];

/**
 * 递归列出扫描根下的 JS/TS 文件（跳过点目录与 node_modules）。
 * @param {string} absDir
 * @param {string[]} out
 */
/** @param {string} absDir @param {string[]} out */
function walk(absDir, out) {
  /* 根不在 = 这份检出不带那一侧（夹具常见）；总份数 0 由 main 统一判没结论。 */
  if (!fs.existsSync(absDir)) {
    return;
  }
  let entries;
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch (error) {
    fatal.push(`读不到目录 ${path.relative(ROOT, absDir)}：${String(error).split("\n")[0]}`);
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") {
        continue;
      }
      walk(abs, out);
      continue;
    }
    if (!/\.(?:cjs|mjs|js|ts|tsx)$/.test(entry.name)) {
      continue;
    }
    const rel = path.relative(ROOT, abs).replaceAll("\\", "/");
    if (SELF_FILES.has(rel)) {
      continue;
    }
    out.push(rel);
  }
}

/** 全景扫描：扫描根下每一份带 `@ts-nocheck` 的文件 → 它那一行的理由。 */
function scanSources() {
  /** @type {string[]} */
  const files = [];
  for (const root of SCAN_ROOTS) {
    walk(path.join(ROOT, root), files);
  }
  /** @type {Map<string, string>} */
  const found = new Map();
  for (const rel of files) {
    let text;
    try {
      text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    } catch (error) {
      fatal.push(`读不到 ${rel}：${String(error).split("\n")[0]}`);
      continue;
    }
    const { hit, reason } = parseNocheck(text);
    if (hit) {
      found.set(rel, reason);
    }
  }
  return { found, scanned: files.length };
}

/**
 * 读台账；解析失灵一律进 fatal。空数组仅表示清零态（是否真的清零由扫描面裁决）。
 * @returns {{entries: Map<string, {reason: string, kind?: string | undefined, movedFrom?: number, movedIssue?: string}>} | null}
 */
function readLedger() {
  if (!fs.existsSync(LEDGER)) {
    fatal.push(`台账不存在：${LEDGER_REL} —— 本判据的对象就是它（这一格此前一个执行者都没有）`);
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
  } catch (error) {
    fatal.push(`台账不是合法 JSON：${String(error).split("\n")[0]}`);
    return null;
  }
  const files = parsed?.files;
  if (!Array.isArray(files)) {
    fatal.push("台账里没有 files 字段（必须是数组；清零态用空数组 []）");
    return null;
  }
  /** @type {Map<string, {reason: string, kind?: string | undefined, movedFrom?: number, movedIssue?: string}>} */
  const entries = new Map();
  for (const [i, one] of files.entries()) {
    if (!one || typeof one.path !== "string" || one.path === "") {
      fatal.push(`台账第 ${i + 1} 条缺 path`);
      continue;
    }
    if (entries.has(one.path)) {
      fatal.push(`台账里 ${one.path} 出现了两次（一条豁免只该有一条记载）`);
      continue;
    }
    /** @type {{reason:string, kind:string|undefined, movedFrom?:number, movedIssue?:string}} */
    const entry = {
      reason: typeof one.reason === "string" ? one.reason : "",
      kind: typeof one.kind === "string" ? one.kind : undefined,
    };
    if (typeof one.movedFrom === "number") {
      entry.movedFrom = one.movedFrom;
    }
    if (typeof one.movedIssue === "string") {
      entry.movedIssue = one.movedIssue;
    }
    entries.set(one.path, entry);
  }
  return { entries };
}

/** 读主干同名的台账路径集；取不到返回 null（念「无从比较」，不算通过）。 */
function readBaselineLedger() {
  if (!isGitCheckout(ROOT)) {
    return null;
  }
  const r = spawnSync("git", ["show", `origin/master:${LEDGER_REL}`], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (r.error || r.status !== 0 || typeof r.stdout !== "string") {
    return null;
  }
  try {
    const parsed = JSON.parse(r.stdout);
    if (!Array.isArray(parsed?.files)) {
      return null;
    }
    const map = new Map();
    for (const one of parsed.files) {
      if (one && typeof one.path === "string") {
        map.set(one.path, true);
      }
    }
    return map;
  } catch {
    return null;
  }
}

/**
 * `--update` 只做加法：把有理由的新增收进台账（陈旧条目仍由人清）；有基线时须签字。
 * @param {Map<string, string>} found
 * @param {Map<string, {reason: string, kind?: string | undefined, movedFrom?: number, movedIssue?: string}>} ledger
 * @param {Map<string, true> | null} baseline
 * @returns {number}
 */
function update(found, ledger, baseline = null) {
  const argv = process.argv.slice(2);
  /** @param {string} name */
  const flag = (name) => {
    const at = argv.indexOf(name);
    if (at === -1) {
      return undefined;
    }
    return argv[at + 1];
  };
  const movedFromRaw = flag("--moved-from");
  const movedIssue = flag("--moved-issue");
  let grew = 0;
  /* 拒绝登记不许退 0：一份没进账的 --update 不是「额度已收到」。 */
  let refused = 0;
  for (const [p, reason] of found) {
    if (ledger.has(p)) {
      continue;
    }
    if (reasonDefect(reason)) {
      console.error(
        `${TAG} 拒绝登记 ${p}：${reasonDefect(reason)} —— 先把理由写在同一行再 --update。`,
      );
      refused += 1;
      continue;
    }
    let signoff = null;
    if (baseline) {
      const movedFrom = Number(movedFromRaw);
      const signed =
        Number.isInteger(movedFrom) &&
        movedFrom === baseline.size &&
        typeof movedIssue === "string" &&
        SIGN_ISSUE_RE.test(movedIssue);
      if (!signed) {
        console.error(
          `${TAG} 拒绝登记 ${p}：台账条数相对主干只减不增 —— 新增条目要签字：` +
            `--moved-from ${baseline.size} --moved-issue "#<单号>"。`,
        );
        refused += 1;
        continue;
      }
      signoff = { movedFrom, movedIssue };
    }
    ledger.set(p, { reason, kind: "未分类", ...signoff });
    grew += 1;
  }
  if (grew === 0 && refused === 0) {
    console.log(`${TAG} --update 没有可登记的新增（台账一个字节都没变）。`);
    return 0;
  }
  if (grew === 0) {
    console.error(`${TAG} ✗ ${refused} 份新增被拒绝登记（理由不合格），台账一个字节都没变。`);
    return 1;
  }
  const original = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
  const next = {
    ...original,
    files: [...ledger.entries()]
      .map(([p, e]) => {
        /** @type {{path:string, kind:string, reason:string, movedFrom?:number, movedIssue?:string}} */
        const row = { path: p, kind: e.kind ?? "未分类", reason: e.reason };
        if (typeof e.movedFrom === "number") {
          row.movedFrom = e.movedFrom;
        }
        if (typeof e.movedIssue === "string") {
          row.movedIssue = e.movedIssue;
        }
        return row;
      })
      .sort((a, b) => a.path.localeCompare(b.path)),
  };
  fs.writeFileSync(LEDGER, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  console.log(
    `${TAG} --update 登记了 ${grew} 份新增豁免（只做加法：陈旧条目仍要人清）` +
      `${refused > 0 ? `；另有 ${refused} 份因理由不合格被拒绝` : ""}。`,
  );
  return refused > 0 ? 1 : 0;
}

/**
 * 台账条目的源文件不在这一棵树上时不算陈旧（合并态快照 / 稀疏检出）：
 * 以 git 索引认不认该路径 + 磁盘是否仍在为准；夹具无 git 时回落老口径。
 * @param {string} rel
 * @returns {boolean}
 */
/** 这棵树是否自带版控身份（与 git-dir.mjs 同一实现，结果缓存一次）。 */
/** @type {boolean | null} */
let gitCheckoutCache = null;
/** @param {string} root @returns {boolean} */
function isGitCheckout(root) {
  if (gitCheckoutCache === null) {
    gitCheckoutCache = resolveRepoRoot(root) !== null;
  }
  return gitCheckoutCache;
}

/** @param {string} rel */
function absentInTree(rel) {
  /* 夹具 / 非 git 目录没有「另一棵树」，回落老口径（照判陈旧）。 */
  if (!isGitCheckout(ROOT)) {
    return false;
  }
  /* 先看这一轮的对象树上**认不认**这份路径（索引里有没有它）。 */
  const tracked = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "ls-files", "--error-unmatch", "--", rel],
    {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  /* `git` 起不来 / 不是仓库（128 之类）：没有「另一棵树」可问 ⇒ 回落老口径。 */
  if (tracked.error || (tracked.status !== 0 && tracked.status !== 1)) {
    return false;
  }
  if (tracked.status !== 0) {
    /* 索引里也没有它 ⇒ 这份路径在这棵树上压根不存在。 */
    return true;
  }
  /* 索引里有它但磁盘没有 = 真删了（陈旧），不是缺席；用 --cached 区分并集语义。 */
  const cached = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "ls-files", "--cached", "--error-unmatch", "--", rel],
    {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  if (cached.status !== 0) {
    return true;
  }
  /* 在索引里：路径存在于这棵树，不算缺席；磁盘有无都不改变这一点。 */
  return false;
}

/** 打印与退码。 */
/**
 * @param {{
 *   added:string[],
 *   stale:string[],
 *   reasonless:Array<{path:string,why:string}>,
 *   srcHits:string[],
 *   growth:Array<{path:string,why:string}>,
 *   total:number
 * }} verdict
 * @param {number} scanned
 * @param {number} ledgerCount
 * @param {number|null} baselineCount
 */
function report(verdict, scanned, ledgerCount, baselineCount) {
  /* 陈旧那一向先在「这一轮对象树上缺席」这一格上收窄（见 `absentInTree` 的注释）。 */
  const staleByAbsence = verdict.stale.filter((p) => absentInTree(p));
  const current = { ...verdict, stale: verdict.stale.filter((p) => !absentInTree(p)) };
  const absenceReading =
    staleByAbsence.length > 0
      ? ` · ${staleByAbsence.length} 条条目的源文件不在这棵树上（合并态快照 / 稀疏检出，不算陈旧）`
      : "";
  console.log(
    `${TAG} 扫描 ${SCAN_ROOTS.join(" + ")}：${scanned} 份文件 · 带 @ts-nocheck ${current.total} 份 · 台账 ${ledgerCount} 条${baselineCount === null ? "" : `（主干 ${baselineCount} 条）`}${absenceReading}`,
  );
  if (REPORT_ONLY) {
    console.log(`${TAG} （--report：只念读数，不参与退码）`);
    for (const p of current.added) {
      console.log(`${TAG}   + ${p}`);
    }
    for (const p of current.stale) {
      console.log(`${TAG}   - ${p}`);
    }
    for (const r of current.reasonless) {
      console.log(`${TAG}   ? ${r.path}：${r.why}`);
    }
    for (const p of current.srcHits) {
      console.log(`${TAG}   ! ${p}`);
    }
    for (const r of current.growth) {
      console.log(`${TAG}   ~ ${r.path}：${r.why}`);
    }
    return 0;
  }
  if (current.added.length > 0) {
    console.error(
      `${TAG} ✗ ${current.added.length} 份**清单外新增**的 @ts-nocheck：豁免不许「写一行就生效」。`,
    );
    for (const p of current.added) {
      console.error(`${TAG}   · ${p}`);
    }
    console.error(
      `${TAG} 出口两条：把这一份真的纳入类型面（删掉那行 / 补上类型），` +
        `或在 ${LEDGER_REL} 加一条并写清它凭什么还进不了 —— 后者要先答「它属于哪一类、退出条件是什么」。`,
    );
  }
  if (current.stale.length > 0) {
    console.error(`${TAG} ✗ ${current.stale.length} 条**陈旧豁免**：台账说有，源码里已经没有了。`);
    for (const p of current.stale) {
      console.error(`${TAG}   · ${p}`);
    }
    console.error(
      `${TAG} 出口：从 ${LEDGER_REL} 把上面这些删掉。收紧一份却把条目留着，` +
        `这张表就开始说假话 —— 而它此后不会再有任何一次机会被发现。`,
    );
  }
  if (current.reasonless.length > 0) {
    console.error(`${TAG} ✗ ${current.reasonless.length} 份豁免没有可读的理由：`);
    for (const r of current.reasonless) {
      console.error(`${TAG}   · ${r.path}：${r.why}`);
    }
    console.error(
      `${TAG} 出口：把理由写在**生效的那一行**上（\`// @ts-nocheck -- <原因>\`），` +
        `并同步 ${LEDGER_REL} 的 reason。「历史遗留」不是理由，它说的是这件事还没有答案。`,
    );
  }
  if (current.srcHits.length > 0) {
    console.error(
      `${TAG} ✗ ${current.srcHits.length} 份 src 下出现 @ts-nocheck：应用代码零容忍，不进台账。`,
    );
    for (const p of current.srcHits) {
      console.error(`${TAG}   · ${p}`);
    }
    console.error(`${TAG} 出口：删掉那行 / 补上类型；src/** 不许登记进豁免台账。`);
  }
  if (current.growth.length > 0) {
    console.error(`${TAG} ✗ ${current.growth.length} 条台账新增未签字（相对主干只减不增）：`);
    for (const r of current.growth) {
      console.error(`${TAG}   · ${r.path}：${r.why}`);
    }
    console.error(
      `${TAG} 出口：先在对应单子里说清为什么必须新增，再用 --update --moved-from <主干条数> --moved-issue "#<单号>" 登记。`,
    );
  }
  if (
    current.added.length +
      current.stale.length +
      current.reasonless.length +
      current.srcHits.length +
      current.growth.length ===
    0
  ) {
    const msg =
      current.total === 0
        ? "台账已清零（scripts/ 与 tests/ 均无 @ts-nocheck）。"
        : `台账与事实相符（${current.total} 份豁免都还在承重、都有理由）。`;
    console.log(`${TAG} ✓ ${msg}`);
    return 0;
  }
  return 1;
}

function main() {
  const ledger = readLedger();
  const { found, scanned } = scanSources();
  if (scanned === 0) {
    fatal.push(`扫描面 ${SCAN_ROOTS.join(" + ")} 一份文件都没扫到 —— 这一跑不构成判决`);
  }
  if (fatal.length > 0 || !ledger) {
    console.error(`${TAG} ✗ 没结论（这一跑不构成「台账是干净的」）：`);
    for (const line of fatal) {
      console.error(`${TAG}   · ${line}`);
    }
    return 2;
  }
  const baseline = readBaselineLedger();
  if (UPDATE) {
    /* 光秃条目不许进账本。 */
    return update(found, ledger.entries, baseline);
  }
  const verdict = judge({ found, ledger: ledger.entries, baseline });
  const staged = STAGED ? readStagedPaths(ROOT) : null;
  const narrowed = narrowToStaged(verdict, staged);
  return report(
    { ...narrowed, total: found.size },
    scanned,
    ledger.entries.size,
    baseline ? baseline.size : null,
  );
}

module.exports = {
  judge,
  narrowToStaged,
  parseNocheck,
  reasonDefect,
};

if (require.main === module) {
  process.exitCode = main();
}
