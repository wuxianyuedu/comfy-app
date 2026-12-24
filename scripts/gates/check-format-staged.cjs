#!/usr/bin/env node
/**
 * check-format 的 git 暂存/改动面解析（从 check-format.cjs 拆出）。
 */
const { runGateStep } = require("../launcher-core/shell.mjs");
const { toPosix } = require("./check-format-support.cjs");

const ROOT = process.cwd();

function mergeInProgress() {
  const { hasInProgressMerge } = require("../lib/git-dir.mjs");
  return hasInProgressMerge(ROOT);
}

/**
 * 改动面先算（这是 git 的事，与 oxfmt 装没装无关）：拿不到 ⇒ exit 2，
 * 「没判」不冒充「干净」—— 与 ci-affected-tests 同一口径（§13.6.2）。
 * 判据实现只有一份出处：`changed-scope.mjs`（基线选取 / 三点 diff / quotePath
 * / 改名两侧都收），这里不抄第二份（§12.18）。`require(esm)` 与
 * `check-doc-mirror-pairing.cjs` 同形，`copyGateDeps` 按这一形态补沙箱依赖。
 */
function changedFaceOrExit() {
  const { resolveChangedFiles } = require("../lib/changed-scope.mjs");
  /* `includeWorkingTree: true`：`--changed` 最常见的调用时机是
   * 提交之前（`pnpm format:check` / `pnpm check:all`），那时改动还在 index / 工作区；
   * 只读 `<基线>...HEAD` 会报「0 个改动文件」并跳过。平台侧工作区干净，这一档
   * 读到空集，判决面与从前逐字相同。 */
  const changed = resolveChangedFiles({ cwd: ROOT, includeWorkingTree: true });
  if (!changed.ok) {
    console.error(
      `[format] 改动面没算出来：${changed.reason}\n` +
        "[format] 按 fail-closed 判「没判」，以 exit 2 结束（不冒充「未触及扫描面」）。",
    );
    const gateError = Object.assign(new Error("FORMAT_FAIL_CLOSED"), { gateExit: 2 });
    throw gateError;
  }
  return changed;
}

/** 暂存改动清单(仓库根相对 POSIX 路径)。git 拿不到时返回 null —— 由调用方 fail-closed。 */
function stagedFiles() {
  /* `-c core.quotePath=false`:路径要原样。git 默认把含非 ASCII 字符的路径转义加引号,而本仓有 38 份文件名
   * 带非 ASCII 的文件(全在 docs/ 下)⇒ 转义过的路径认不出来,那些文件会**不进 oxfmt**。 */
  const res = runGateStep(
    "git",
    ["-c", "core.quotePath=false", "diff", "--cached", "--name-only"],
    { cwd: ROOT, timeoutMs: 30_000 },
  );
  if (res.status !== 0) {
    return null;
  }
  return (res.stdout || "").split(/\r?\n/).filter(Boolean).map(toPosix);
}

/**
 * 暂存面里「index ⇄ 工作区还不一致」的那批路径。
 *
 * `--staged` 把 `hits` 交给 `oxfmt --check <targets…>`，oxfmt 按路径读的是**工作区**
 * 文件，不是 index blob。于是判据自称判「暂存的那一批」，真判的却是「这批路径此刻
 * 在工作区长什么样」：暂存了脏内容、又把工作区改干净（AM）就能拿一个假绿，而
 * 提交进历史的是那份没过 oxfmt 的 blob；反过来（index 干净、工作区又改脏）会假红。
 *
 * 这一格只回答「判据此刻能不能替**要提交的字节**背书」。两边一致时判工作区等价于
 * 判 index blob，判绿才成立；不一致时按 §13.6.3 不给结论，交回人把两边对齐。
 *
 * 为什么用一次不带 `--` 的 `git diff --name-only` 再求交集：① 命令短，不受 Windows
 * 32K 命令行上限约束（一次提交可以带几百份）；② `git diff` 不列未跟踪文件，正好
 * 不碰「只判暂存的那一批」那条形；③ 交集只取 `hits`，面外任何没暂存的改动都不
 * 进这一格 —— 收窄面与合并态收窄都不受影响。
 *
 * 与 `stagedFiles()` 同一把尺子：`core.quotePath=false` + POSIX 路径。
 * 读不出来返回 null ⇒ 调用方 fail-closed（「判据没跑成」≠「判过了且没问题」）。
 *
 * @param {string[]} hits 本次暂存面 ∩ GLOBS 的路径
 * @returns {string[] | null} 不一致的路径（排序后），或 null = 没读到读数
 */
function unstagedOverlap(hits) {
  const res = runGateStep("git", ["-c", "core.quotePath=false", "diff", "--name-only"], {
    cwd: ROOT,
    timeoutMs: 30_000,
  });
  if (res.status !== 0) {
    return null;
  }
  const dirty = new Set((res.stdout || "").split(/\r?\n/).filter(Boolean).map(toPosix));
  return hits.filter((rel) => dirty.has(rel)).sort();
}

/**
 * 合并态（`MERGE_HEAD` 在场）下，「暂存面里**不是原样来自对方分支**」的那批路径。
 *
 * 为什么要在合并态收窄：合并未提交时 `git diff --cached` 是**相对
 * 第一父提交（合并前的自己）**的全量差异 —— 也就是整份对方分支的改动面。对方分支上
 * 任何存量未格式化文件都会被点名为「本次带来的」而阻断一次与本 PR 无关的解冲突
 * （被点名的那些相对对方分支是**零 diff**）。
 *
 * 为什么判面 = 「与 MERGE_HEAD 逐字不同的那批」： 的
 * 原始实现按「本分支相对分叉点以来的改动」（`resolveChangedFiles()`）求交集，但
 * 分叉点在对方分支前进之后就不含**解冲突时新建 / 新写**的文件 —— 那批文件在暂存面
 * （相对第一父）里、却不在分支改动面里，被悄悄滤出判据（现场：合并提交 48cea7615
 * 解冲突时新建的 `log-display-prefs.test.ts` 本地绿、GA 的 `--changed` 红）。改成
 * 直接与 `MERGE_HEAD` 逐字比对：对方带来的（index 与 MERGE_HEAD 相同，对方的 CI 已
 * 判过）剔掉；本侧改动、解冲突时改写 / 新建的文件全部留在判面里 —— 与 GA 侧
 * `--changed` 档（合并之后按 merge-base 三点 diff）对同一批文件给出同判。
 *
 * 实现：`git diff --cached MERGE_HEAD --name-only` 列出「index 与 MERGE_HEAD 不同」
 * 的路径；暂存面里不在这张清单里的就是原样来自对方的。与 `stagedFiles()` 同一把尺子
 * （`core.quotePath=false` + POSIX 路径）。读不出来返回 null ⇒ 调用方 fail-closed。
 *
 * @returns {Set<string> | null} 与 MERGE_HEAD 不同的暂存路径集合，或 null = 没读到读数
 */
function stagedDifferingFromMergeHead() {
  const res = runGateStep(
    "git",
    ["-c", "core.quotePath=false", "diff", "--cached", "MERGE_HEAD", "--name-only"],
    { cwd: ROOT, timeoutMs: 30_000 },
  );
  if (res.status !== 0) {
    return null;
  }
  return new Set((res.stdout || "").split(/\r?\n/).filter(Boolean).map(toPosix));
}

/**
 * oxfmt 调一次 `--check <targets…>` 的**共通壳**：三条 fail-closed 规则 +
 * 剥 ANSI + 抽文件名（两条收集器共用这一份，§12.12）。
 *
 * 三条 **fail-closed** 规则（本函数过去只有前两条的一半，因而存在一条
 * 「命令没跑成 → 报全库干净」的出路，见台账 E11）：
 * · 子进程被信号杀掉（`status === null`，含超时被杀）→ exit 2；
 * · 退出码不属于 {0, 1} → exit 2（配置写错 / 解析失败，oxfmt 会走这一档）；
 * · **退出 1 却一行文件都没列出来** → exit 2。
 * 第三条是关键：`--list-different` 返回 1 的含义是「有差异，清单在 stdout」，
 * 而清单为空与「命令根本没跑成」（例如 `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL
 * Command "prettier" not found`，退出码同样是 1 且 stdout 为空）在旧代码里
 * 长得一模一样 —— 于是门禁把「什么都没扫」读成「0 个文件未过（基线 0 个）/ OK」。
 *
 * @param {string} entry oxfmt 入口（已解析）
 * @param {string[]} targets 本次调用的目标（一个扫描根，或点名的一批文件）
 * @param {string} subject 报错/调试信息里的目标描述（如 `扫描根 src`、`点名的 7 份改动`）
 * @returns {string[]} 有差异的文件路径（oxfmt 原样交回的那批）
 */

module.exports = {
  mergeInProgress,
  changedFaceOrExit,
  stagedFiles,
  unstagedOverlap,
  stagedDifferingFromMergeHead,
};
