#!/usr/bin/env node
// @ts-nocheck -- 门禁共用件：R5「改动不得增长」棘轮的纯判据 + git 读数（供 check-file-structure.cjs 调用，自己不判成败）
/**
 * R5 收缩棘轮（ISSUE #6511 立，ISSUE #6601 改判）：900 是**硬上限**、不是目标。改动一个基线已超
 * 「推荐规模」的文件时，**不许把它改大**；往下缩是方向、不是每笔触碰强塞的工作量。
 *
 * 为什么从「必须降一个台阶」改成「不得增长」（ISSUE #6601）：原口径把上限直接压在基线之下
 * （`base = 603 ⇒ 上限 573`），于是**一行都没改长**的触碰（换 token、改文案、修一行逻辑）
 * 也被硬拦 —— master 上 >500 行的 `src/**` 有 150 个，拆分工作被摊到每一笔不相关的改动上，
 * 现网 PR #6571 为此连红七次。硬闸 900 与「不碰不受限」都保留，收缩改为读数建议。
 *
 * 刻意与仓库历史上被删掉的「账本式棘轮」（#1811）区分开：
 *   · 基线**取自 git 合并基线**（该文件在 base 处的行数），仓里没有可手改的 JSON 账本，
 *     所以不存在「改账本把新超限文件登记成存量」那条后门；
 *   · 它**不是第二道尺寸闸** —— 不会因为文件 > 推荐值就拦（没人碰的 850 行文件可以一直 850），
 *     只拦「你把它改大了」。
 *
 * 无基线可比（非 git 环境 / 浅克隆 / 沙箱无 origin / 该文件在基线不存在 = 新增）时**跳过**，
 * 不误伤 —— 与硬闸不同，棘轮的前提是「有基线才谈收缩」。
 */
const { spawnSync } = require("node:child_process");

/** 纯判据：改动后该文件允许的最大行数。
 *  base ≤ recommended ⇒ 不受棘轮（返回 Infinity，可正常增长）；否则上限就是基线本身 —— **不得增长**。
 *  @param {number} base 基线行数 @param {number} recommended 推荐规模
 *  @returns {number} 允许上限（当前行数须 ≤ 它） */
function ratchetCeiling(base, recommended) {
  if (!(base > recommended)) {
    return Number.POSITIVE_INFINITY;
  }
  return base;
}

/** 收缩建议：这一步建议收到哪一行（`max(推荐, 基线 − 台阶)`，不逼到推荐以下）。
 *  只出**读数**，不进退码 —— 拦合那一问由 `ratchetCeiling` 单独回答。
 *  base ≤ recommended ⇒ null（本来就没超限，不建议收缩）。
 *  @param {number} base 基线行数 @param {number} recommended 推荐规模 @param {number} step 建议台阶
 *  @returns {number|null} 建议上限；不适用时 null */
function ratchetTarget(base, recommended, step) {
  if (!(base > recommended)) {
    return null;
  }
  return Math.max(recommended, base - step);
}

/** 合并基线：优先 `merge-base HEAD origin/master`，退回 `origin/master`，再退回 `HEAD`。都取不到 → null。
 *  @param {string} [root] @returns {string|null} */
function resolveBaseRef(root = process.cwd()) {
  const mb = spawnSync("git", ["merge-base", "HEAD", "origin/master"], {
    cwd: root,
    encoding: "utf8",
    timeout: 15_000,
  });
  if (mb.status === 0 && mb.stdout.trim() !== "") {
    return mb.stdout.trim();
  }
  for (const ref of ["origin/master", "HEAD"]) {
    const v = spawnSync("git", ["rev-parse", "--verify", ref], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
    if (v.status === 0 && v.stdout.trim() !== "") {
      return v.stdout.trim();
    }
  }
  return null;
}

/** 相对 baseRef 被「修改」的文件（`--diff-filter=M`，天然排除新增 / 删除 / 改名）。
 *  @param {string} baseRef @param {string[]} pathspecs 仓库根相对 POSIX 根（如 ["src"]）
 *  @param {string} [root] @returns {string[]|null} 取不到 git → null（调用方据此跳过，不冒充「无改动」） */
function changedModifiedFiles(baseRef, pathspecs, root = process.cwd()) {
  const args = [
    "-c",
    "core.quotePath=false",
    "diff",
    "--name-only",
    "--diff-filter=M",
    baseRef,
    "--",
    ...pathspecs,
  ];
  const res = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 30_000 });
  if (res.status !== 0) {
    return null;
  }
  return (res.stdout || "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((f) => f.split("\\").join("/"));
}

/** 某文件在 baseRef 处的行数；不存在 / 取不到 → null（新增文件走这一支，棘轮跳过）。
 *  @param {string} baseRef @param {string} rel 仓库根相对 POSIX 路径 @param {string} [root]
 *  @returns {number|null} */
function baseLineCount(baseRef, rel, root = process.cwd()) {
  const res = spawnSync("git", ["show", `${baseRef}:${rel}`], {
    cwd: root,
    encoding: "utf8",
    timeout: 15_000,
  });
  if (res.status !== 0) {
    return null;
  }
  return res.stdout.split("\n").length;
}

module.exports = {
  baseLineCount,
  changedModifiedFiles,
  ratchetCeiling,
  ratchetTarget,
  resolveBaseRef,
};
