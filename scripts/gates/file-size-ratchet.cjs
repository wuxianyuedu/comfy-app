#!/usr/bin/env node
// @ts-nocheck -- 门禁共用件：R5「改动即收缩」棘轮的纯判据 + git 读数（供 check-file-structure.cjs 调用，自己不判成败）
/**
 * R5 收缩棘轮（ISSUE #6511）：900 是**硬上限**、不是目标。改动一个基线已超「推荐规模」的文件时，
 * 必须把它往推荐规模方向**降下来**，而不是贴墙交差、把债留给下一个人。
 *
 * 刻意与仓库历史上被删掉的「账本式棘轮」（#1811）区分开：
 *   · 基线**取自 git 合并基线**（该文件在 base 处的行数），仓里没有可手改的 JSON 账本，
 *     所以不存在「改账本把新超限文件登记成存量」那条后门；
 *   · 它**不是第二道尺寸闸** —— 不会因为文件 > 推荐值就拦（没人碰的 850 行文件可以一直 850），
 *     只拦「你改了它、却没让它变小」。
 *
 * 无基线可比（非 git 环境 / 浅克隆 / 沙箱无 origin / 该文件在基线不存在 = 新增）时**跳过**，
 * 不误伤 —— 与硬闸不同，棘轮的前提是「有基线才谈收缩」。
 */
const { spawnSync } = require("node:child_process");

/** 纯判据：改动后该文件允许的最大行数。
 *  base ≤ recommended ⇒ 不受棘轮（返回 Infinity）；否则要求至少降一个 step，但不逼到 recommended 以下。
 *  @param {number} base 基线行数 @param {number} recommended 推荐规模 @param {number} step 每次至少降的行数
 *  @returns {number} 允许上限（当前行数须 ≤ 它） */
function ratchetCeiling(base, recommended, step) {
  if (!(base > recommended)) {
    return Number.POSITIVE_INFINITY;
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
  resolveBaseRef,
};
