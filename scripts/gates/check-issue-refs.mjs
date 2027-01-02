#!/usr/bin/env node
/**
 * `check-issue-refs.mjs` —— 仓库内容里不许出现 tracker 引用（编号）
 *
 * ## 为什么是这条判据
 *
 * 本仓定了一条政策口径（见 `docs/standards/13-提交与-code-review.md` 的「仓库内容不留 tracker 号」一节，
 * 硬规则也收在 `AGENTS.md`）：**结论、取舍、修法一律写进文档或就地写清；单只作临时存放。**
 *
 * 动因不是文风。现场是这样的：一句话把出处挂成一个号，而那个号其实是同号的另一种对象
 * （本仓 issue 与 PR **共用一条编号序列**），于是读者按号去翻什么也翻不到 —— 那句话在仓库里
 * 变成一句**无法复核**的断言。更坏的一形是**判据把自己的修法寄存出去**：判红的消息里只有一句
 * 「修法见 ISSUE …」，而规范正文通篇没有那个词，站在终端前的人拿不到任何可执行信息。
 *
 * ## 判什么（只判新增的行；MCP 目录例外，整文件扫）
 *
 * 本次改动**新增的行**里出现 `#` 紧跟数字（裸号、`ISSUE` 前缀、`PR` 前缀同形）⇒ 红。
 * `src/server/mcp/**` 例外：那里的工具名 / 描述会原样外发给 AI 客户端，
 * 改动任一文件即整文件判（`FULL_SCAN_PREFIXES`），存量旧号也不放过。
 *
 * 只看新增行有两个理由，缺一不可：
 *
 *   ① **指代明确**：存量约 2.7 万处（分布在约 5,500 份文件）是既成事实，把它们一起判红
 *      等于让每一次提交都替历史背账；政策要管的是「从现在起别再往里加」。
 *   ② **代价可控**：纯文本判定，零网络、零子进程，全仓扫一遍也是秒级。
 *
 * 存量按「谁碰到谁改」烧：改到那一行就得把它顺手去掉。
 *
 * ## 为什么不查平台（这一版删掉了整条取数路径）
 *
 * 上一版会拿每个号去问平台「这是单还是 PR」，据此判「拿 PR 号当单引」。实测否掉了它：
 *
 *   · 它**抓不到最初那个病灶** —— 现场那句是裸写号，而裸号在仓库约定里两种对象都合法，
 *     一律判单会在一次真实改动里造出十几处误报；
 *   · 全仓取数是 1,788 个号 × 每号两次同步 CLI 调用（冷启动），量级到二十分钟，
 *     而它在流水线里的预算是读数格的五分钟 —— 判据跑不完，就等于没有判据；
 *   · 而在新政策下**「号对不对」已经不是问题**，问题是「这里不该有号」。
 *
 * ⇒ 取数、三态折码、取数上限、`--report` 旗标一并删除。要审计存量时跑 `--all`（纯文本读数，不判红）。
 *
 * ## 三条退码，每条都说得出自己是什么
 *
 *   `0` = 新增行里没有引用（或走 `--all` 读数档）；
 *   `1` = 新增行里出现了引用；
 *   `2` = **改动面取不到**（非 git 检出 / `git diff` 失败）⇒ 判据没跑成，不冒充「都干净」
 *         （与 `gate-scan-read.cjs` 的 fail-closed 口径同一条，见规范 §13.6.2）。
 *
 * ## 历史面豁免
 *
 * `changelog.d/**` 与 `CHANGELOG-archive.md` 是一份份「当时说了什么」的记录，
 * 抹掉其中的号等于伪造历史 ⇒ 不受本判据约束（新写的碎片也照此：文件名用日期前缀，正文不写号）。
 */
import path from "node:path";

import repoContext from "../lib/repo-context.cjs";
import { readStagedPaths, readForScan } from "./gate-scan-read.cjs";
import { hasFlag, isMainModule, scriptArgs } from "../lib/cli.mjs";
import { repoRoot } from "../lib/git.mjs";
import { resolveGitDir } from "../lib/git-dir.mjs";
import { resolveBaseRef } from "../lib/changed-scope.mjs";
import { makeRunner } from "../ship/ship-exec.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = repoRoot(import.meta.dirname);
const TAG = "[issue-refs]";

/**
 * 默认执行器只给 git diff 抬输出上限，其余命令保持原样。
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ maxBuffer?: number, [key: string]: unknown }} [opts]
 */
export function diffRunOpts(cmd, args, opts = {}) {
  return cmd === "git" && args[0] === "diff" ? { ...opts, maxBuffer: 64 * 1024 * 1024 } : opts;
}

/**
 * tracker 引用的形态：`#` 紧跟数字，且数字后面**不接 `-` 或字母数字**。
 *
 * 那条负向预查是必需的，不是讲究：文档里大量存在
 * `[13.10.5](#13105-碎片化落地改-changelogd不改-changelogmd)` 这种**锚点 slug**，
 * 它也是「`#` + 数字」开头，但不是 tracker 引用。不排掉它，本判据会在每一次动文档时
 * 报出一片假红 —— 误报淹掉真违规，与本闸上一版「把裸号一律判红、首扫就报出十几处正常写法」
 * 是同一种错（那次实测记在规范 §13.13 的「为什么这一版不查平台」）。
 *
 * 下界三位（且首位非 0）：`#12` 一类多是列表编号 / 颜色 / 锚点，不是 tracker 引用。
 */
const REF_RE = /#[1-9]\d{2,}(?![-\w])/g;

/**
 * 始终整文件扫描的目录前缀：这些路径里的字符串会原样外发给 AI 客户端
 * （MCP 工具名 / 描述 / instructions），存量旧引用也不许留 —— 不能只看新增行。
 * 改动面命中这里的文件时按整文件判（与 `--all` 同口径），其余仍只判新增行。
 */
export const FULL_SCAN_PREFIXES = ["src/server/mcp/"];

/** 不进扫描面的落点（机器生成 / 锁文件 / 非文本）。 */
const SKIP_NAMES = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock"]);
/**
 * 进扫描面的扩展名：凡是团队会写注释 / 正文的源文件都要在册。
 *
 * Rust 壳的 `.rs` 没有例外 —— 扩展名名单漏掉一种，那种落点就整类静默放行：
 * 同一句引用写在别处当场判红、写在壳里却没人管，口径就不一致了。名单是判据的一部分，
 * 不是「顺手列几种」；新增源文件类型时先加这里，再谈豁免。
 */
const SCAN_EXT_RE = /\.(?:mjs|cjs|js|jsx|ts|tsx|md|json|yml|yaml|ps1|sh|txt|rs)$/;

/**
 * 历史面：一份份「当时说了什么」的记录，不受本判据约束。
 *
 * @param {string} rel 仓库相对路径
 * @returns {boolean} true ⇒ 这一份只列读数、不判红
 */
export function isHistorySurface(rel) {
  const p = rel.replaceAll("\\", "/");
  return p.startsWith("changelog.d/") || p === "CHANGELOG-archive.md";
}

/**
 * 取一行里的引用命中（同一行可有多处）。
 *
 * 豁免标记 `issue-refs:allow` 逐行生效 —— 本判据自己的用例与规范正文都要能**引用反例**
 * 才测得动、讲得清；显式标记 + 理由，比整文件豁免窄（同 `oxlint-disable-next-line` 的路子）。
 *
 * @param {string} line 一行文本
 * @returns {Array<string>} 命中的原文片段（按出现顺序）
 */
export function refsInLine(line) {
  if (line.includes("issue-refs:allow")) {
    return [];
  }
  REF_RE.lastIndex = 0;
  const hits = [];
  let m = REF_RE.exec(line);
  while (m !== null) {
    hits.push(m[0]);
    m = REF_RE.exec(line);
  }
  return hits;
}

/**
 * 合并态（`MERGE_HEAD` 在场）把判决面对到 `MERGE_HEAD`：`--cached` 对 `HEAD`（我方头）
 * 会把**被并入一侧的全部改动**算成本次新增行 —— 对方存量里的号全记到本次合并头上（假红），
 * 且 diff 涨到数 MB 让执行者整个读不到（退 2 把「合并提交」这条路直接焊死）。
 * 口径同 `check-function-complexity.cjs` 的钩子与格式闸的合并收窄：
 * 本次合并要判的只有**解冲突改写 / 本侧新增**的行。非合并态逐字保持 `["--cached"]`。
 *
 * @param {(cmd: string, args: string[]) => any} run 与判据同源的执行者（cwd 已绑）
 * @returns {Array<string>}
 */
export function stagedDiffArgs(run, cwd = process.cwd()) {
  const shared = repoContext.getMergeHead(cwd);
  if (typeof shared === "string") {
    return ["--cached", shared];
  }
  if (shared === null) {
    return ["--cached"];
  }
  const r = run("git", ["rev-parse", "--verify", "MERGE_HEAD"]);
  const sha = r?.status === 0 && typeof r.stdout === "string" ? r.stdout.trim() : "";
  return sha === "" ? ["--cached"] : ["--cached", sha];
}

/**
 * 只取**本次新增的行**（`git diff -U0` 的 `+` 行）。
 *
 * 为什么按行不按文件：判据的对象是「这次带进来的引用」。整文件扫会把存量算到本次提交头上
 * （约 2.7 万处，天天红），也让人修不动 —— 我没碰那一行，就不该被这次提交判红。
 *
 * @param {(cmd: string, args: string[]) => any} run
 * @param {Array<string>} diffArgs `["--cached"]` 或 `["<base>..."]`
 * @returns {Map<string, Array<{line: number, text: string}>> | null} 落点 → 新增行；取不到时 `null`
 */
export function addedLinesFromDiff(run, diffArgs) {
  const r = run("git", ["diff", ...diffArgs, "-U0", "--no-color"]);
  // `r?.status !== 0` 一并吃掉「执行者整个缺席」与「git 非零」两形（不是检出 ⇒ 调用方退 2）。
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
      cur = Number(hunk.groups?.["a"] ?? 1);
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
 * 同一笔 diff 里被删掉的行（内容集合）—— 用来认「整段搬移 / 拆篇」里的原样搬运行。
 *
 * 拆篇 / 挪文件时，`git diff` 看不到「从旧位置搬过来」，只看到「新文件里全是 `+` 行」：
 * 于是旧文档里本就存在的历史引用会被算成这一笔新写的，误报一片（规格拆篇一次就是 400 多处）。
 * 判据的口径是「政策要管的是从现在起别再往里加」—— 一行若与本次 diff 里被删掉的某行
 * **逐字相同**，它是搬运而非新写，归历史面只数不判；真正新写的带号行仍当场判红。
 * 集合按行文本比对（去首尾空白），与 `addedLinesFromDiff` 读同一次 git diff，不多起子进程。
 *
 * @param {(cmd: string, args: Array<string>) => any} run
 * @param {Array<string>} diffArgs
 * @returns {Set<string>} 被删掉的行文本集合（空集合 = 没有可认的搬运行）
 */
export function removedLinesFromDiff(run, diffArgs) {
  const r = run("git", ["diff", ...diffArgs, "-U0", "--no-color"]);
  if (r?.status !== 0 || typeof r.stdout !== "string") {
    return new Set();
  }
  /** @type {Set<string>} */
  const removed = new Set();
  for (const raw of r.stdout.split(/\r?\n/)) {
    /* `--- a/…` 是文件头，不是被删的内容。 */
    if (raw.startsWith("--- ") || !raw.startsWith("-")) {
      continue;
    }
    const text = raw.slice(1).trim();
    if (text !== "") {
      removed.add(text);
    }
  }
  return removed;
}

/**
 * 主流程。
 *
 * @param {{argv?: Array<string>, run?: ((cmd: string, args: string[], opts?: { maxBuffer?: number }) => any) | null, cwd?: string, log?: (line: string) => void, env?: Record<string, string | undefined>, files?: Array<string>, rows?: Map<string, Array<{line: number, text: string}>>, moved?: Set<string>}} [io]
 * @returns {{code: number, problems: Array<string>, hits: number, legacy: number, files: number}}
 */
export function main(io = {}) {
  const argv = io.argv ?? scriptArgs();
  const cwd = io.cwd ?? ROOT;
  const log = io.log ?? ((line) => writeStdout(`${line}\n`));
  const env = io.env ?? process.env;
  /** @type {((cmd: string, args: string[], opts?: { maxBuffer?: number }) => any) | null} */
  const baseRun = io.run ?? makeRunner(cwd);
  /* 大 PR 的整段 diff 会超过 spawnSync 文本档 1MB 默认上限（超限是 status=null，
   * 会被读成「读不到行级差异」退 2）—— 这里只给 git diff 抬输出上限。 */
  const run =
    io.run ?? ((cmd, args, opts = {}) => baseRun(cmd, args, diffRunOpts(cmd, args, opts)));
  const report = hasFlag(argv, "--all");

  /**
   * 两种面：
   *  · `rows` = 本次新增的行（改动面档，判红）；
   *  · `files` = 整文件（`--all` 读数档与用例面）。
   * @type {{mode: "rows" | "files", rows?: Map<string, Array<{line: number, text: string}>>, files?: Array<string>, reason?: string, moved?: Set<string> | undefined}}
   */
  let scope;
  if (io.rows instanceof Map) {
    // 用例面：直接给「新增行」，绕开真实 git（行级判读本身要能被单独测，见下面两条用例）。
    scope = { mode: "rows", rows: io.rows, moved: io.moved ?? undefined };
  } else if (Array.isArray(io.files)) {
    scope = { mode: "files", files: io.files };
  } else if (report) {
    scope = { mode: "files", files: allTrackedTextFiles(cwd, run) };
  } else if (hasFlag(argv, "--staged")) {
    // 暂存清单读不到 ⇒ 输入缺失，不是「没有暂存改动」（两者在退码上必须分开）。
    if (readStagedPaths(cwd) === null) {
      scope = { mode: "files", files: [], reason: "读不到暂存清单（git diff --cached 失败）" };
    } else {
      const diffArgs = stagedDiffArgs(run, cwd);
      const rows = addedLinesFromDiff(run, diffArgs);
      scope =
        rows === null
          ? { mode: "files", files: [], reason: "读不到暂存改动的行级差异" }
          : { mode: "rows", rows, moved: removedLinesFromDiff(run, diffArgs) };
    }
  } else {
    const base = resolveBaseRef({ cwd, env });
    if (base.ok) {
      const diffArgs = [`${base.ref}${base.dots === ".." ? "" : "..."}`];
      const rows = addedLinesFromDiff(run, diffArgs);
      scope =
        rows === null
          ? { mode: "files", files: [], reason: "读不到与基线的行级差异" }
          : { mode: "rows", rows, moved: removedLinesFromDiff(run, diffArgs) };
    } else {
      scope = { mode: "files", files: [], reason: `基线取不到（${base.reason}）` };
    }
  }
  if (scope.reason !== undefined) {
    log(`${TAG} 改动面取不到（${scope.reason}）⇒ 判据没跑成，退 2（不读成「都干净」）`);
    return { code: 2, problems: [], hits: 0, legacy: 0, files: 0 };
  }

  /** @type {Array<string>} */
  const problems = [];
  /** 历史面与 `--all` 档的存量命中：只数不判。 */
  let legacy = 0;
  let scanned = 0;
  let vanished = 0;

  /**
   * 一行文本 → 该行的引用命中。
   *
   * @param {string} rel 仓库相对路径
   * @param {string} text 行文本
   * @param {number} lineNo 行号（行级档来自 diff，整文件档来自序号）
   * @param {boolean} judge false ⇒ 只计入存量读数（历史面 / `--all` 档）
   */
  const scanText = (rel, text, lineNo, judge) => {
    const hits = refsInLine(text);
    if (hits.length === 0) {
      return;
    }
    if (!judge) {
      legacy += hits.length;
      return;
    }
    for (const hit of hits) {
      problems.push(`${rel}:${lineNo} — 出现了 tracker 引用 ${hit}`);
    }
  };

  if (scope.mode === "rows") {
    for (const [rel, rows] of scope.rows ?? new Map()) {
      if (SKIP_NAMES.has(path.basename(rel)) || !SCAN_EXT_RE.test(rel)) {
        continue;
      }
      scanned += 1;
      const judge = !isHistorySurface(rel);
      if (FULL_SCAN_PREFIXES.some((prefix) => rel.startsWith(prefix))) {
        const text = readForScan(path.join(cwd, rel));
        if (text === null) {
          vanished += 1;
          continue;
        }
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          scanText(rel, lines[i] ?? "", i + 1, judge);
        }
        continue;
      }
      const moved = scope.moved;
      for (const row of rows) {
        /* 与本次 diff 里被删行逐字相同的行 = 整段搬运 / 拆篇带来的历史内容，
         * 不是新写的 tracker 引用：归历史面只数不判（见 removedLinesFromDiff）。 */
        const isMoved = moved !== undefined && moved.has(row.text.trim());
        scanText(rel, row.text, row.line, judge && !isMoved);
      }
    }
  } else {
    for (const rel of scope.files ?? []) {
      if (SKIP_NAMES.has(path.basename(rel)) || !SCAN_EXT_RE.test(rel)) {
        continue;
      }
      scanned += 1;
      const text = readForScan(path.join(cwd, rel));
      if (text === null) {
        vanished += 1;
        continue;
      }
      // 全仓档一律只数不判：存量是审计，不是这一次的账（理由见文件头）。
      const judge = !report && !isHistorySurface(rel);
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        scanText(rel, lines[i] ?? "", i + 1, judge);
      }
    }
  }

  for (const p of problems.slice(0, 40)) {
    log(`${TAG} ${p}`);
  }
  if (problems.length > 40) {
    log(`${TAG} …另有 ${problems.length - 40} 处同类（一次列 40 条够定位）`);
  }
  if (vanished > 0) {
    log(`${TAG} ${vanished} 个文件在列举后消失（并发清理，不是本次改动）`);
  }
  if (legacy > 0) {
    log(
      `${TAG} 另有 ${legacy} 处引用落在**不判红的面上**` +
        `（历史面豁免，或 --all 存量读数）⇒ 那是审计，谁碰到那行谁顺手改掉`,
    );
  }
  // 恒打结论行：静默通过与「一条都没扫」在日志里必须分得开（规范 §13.6.4 的读数口径）。
  log(
    `${TAG} ${problems.length === 0 ? "✓" : "✕"} 扫了 ${scanned} 份落点，` +
      `${scope.mode === "rows" ? "新增行" : "整文件"}里${problems.length === 0 ? "没有" : "出现"} tracker 引用` +
      `（判红 ${problems.length} 处 · 不判红 ${legacy} 处）`,
  );
  if (report && problems.length > 0) {
    // 理论上到不了这里（全仓档 judge 恒假）；留着是为了「改了判据却静默不判」不会被读成绿。
    log(`${TAG} —— --all 读数档：列出不判红`);
    return { code: 0, problems, hits: problems.length + legacy, legacy, files: scanned };
  }
  return {
    code: problems.length > 0 ? 1 : 0,
    problems,
    hits: problems.length + legacy,
    legacy,
    files: scanned,
  };
}

/**
 * 全仓档的落点：只收 git 在册、且像文本的落点。
 *
 * 不 `walkForScan` 整棵树 —— 未跟踪的临时目录会先把这一档拖去扫几百份不相干的落点。
 *
 * @param {string} cwd @param {(cmd: string, args: string[]) => any} run @returns {Array<string>}
 */
function allTrackedTextFiles(cwd, run) {
  const shared = repoContext.getTrackedFiles(cwd);
  if (shared) {
    return shared.filter((file) => SCAN_EXT_RE.test(file) && !SKIP_NAMES.has(path.basename(file)));
  }
  // 检出子目录的路径判法只走 `scripts/lib/git-dir.mjs` 那一处出口（本仓有硬闸判字面拼接）：
  // 工作树的 `.git` 可能是指向别处的文件、`GIT_DIR` 也可能被改，拼路径会假报「不在检出里」。
  if (resolveGitDir(cwd) === null) {
    return [];
  }
  /* 读的是**路径**：中文 / emoji 文件名默认被 git 转义成八进制字节串，比对会假报「不在检出里」
   * （ISSUE #2272 同一口径：读路径的 git 调用必须带 `-c core.quotePath=false` 或 `-z`）。 */
  const r = run("git", ["-c", "core.quotePath=false", "ls-files"]);
  /** @type {string} */
  const out = typeof r?.stdout === "string" ? String(r.stdout) : "";
  return out
    .split(/\r?\n/)
    .filter((f) => f !== "" && SCAN_EXT_RE.test(f) && !SKIP_NAMES.has(path.basename(f)));
}

// 只有被直接调起才跑（被用例 import 时不碰 git、不碰 process.exit）——写法与
// `check-commit-claims.mjs` 尾部同一条：真值判 + 与 `import.meta.filename` 直接比。
if (isMainModule(import.meta.url)) {
  const result = main();
  if (result.code === 1) {
    writeStdout(
      `${TAG} 判红了：仓库内容不留 tracker 引用 —— 把结论写进文档或就地写清（规范 §13.13）\n`,
    );
  }
  process.exit(result.code);
}
