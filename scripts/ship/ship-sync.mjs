#!/usr/bin/env node
/**
 * ship-sync.mjs —— `pnpm ship` 合并验真后的**本地同步那一格**（ISSUE #4450 / #5559）。
 *
 * 从 `ship-local.mjs` 拆出来的理由：同步结果的**结论行**现在要按真实结果分岔
 * （成功才说「已同步」），那一格与「commit / push」的变化方向不同，而
 * `ship-local.mjs` 已经 855 行、再叠这一段就撞 `check-infra-file-size.cjs` 的
 * 900 行硬闸（出口只有一个：按职责拆）。
 *
 * 口径：
 *   · checkout / pull 跟 PR 的**实际 base** 走，不写死 master（栈式 PR / 换默认分支时
 *     切错分支会把验真后的本地状态落到错误基线上）；
 *   · `checkout` 失败时**不再 pull** —— 否则会把 trunk 拉到当前（错误）分支上；
 *   · 返回 `{ ok, reason }`，结论行由 `renderLocalSyncConclusionLines()` 按它分岔：
 *     失败绝不再打印「已同步」（ISSUE #5559：上一行 `exit 128`、下一行说同步）。
 *   合并验真的结论不依赖这一步（它看平台回执 + 落地验真）。
 */

/**
 * 一次 `run` 的最小形状（与 `ship.mjs` 注入的那份同源，不在此重新定义判据）。
 * @typedef {{status: number, stdout: string, stderr: string, error: string | null}} SyncRunResult
 */

/**
 * 一行 `run` 结果里的 git 原话（优先 stderr，其次 stdout 的第一条非空行）。
 * 取不到任何输出时退回错误码 —— **不编原因**。
 *
 * @param {SyncRunResult} result
 * @returns {string}
 */
function firstGitLine(result) {
  for (const text of [result.stderr, result.stdout]) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const line = String(text ?? "")
      .split(/\r?\n/u)
      .map((value) => value.trim())
      .find((value) => value !== "");
    if (line !== undefined) {
      return line;
    }
  }
  return result.error ?? `exit ${result.status}`;
}

/**
 * 合并验真后的本地同步（#4450）：checkout / pull 跟 PR 的实际 base 走，不写死
 * master——栈式 PR / 换默认分支时切错分支会把验真后的本地状态落到错误基线上。
 *
 * 返回**这次同步的真实结果**（ISSUE #5559）：调用方的结论行必须按它分岔，
 * 不能在第一行念完 `exit 128` 之后仍然常量地写「已同步」。
 *
 * @param {{run: (cmd: string, args: string[], opts?: object) => SyncRunResult, log: (line: string) => void, remote: string, trunk: string}} io
 * @returns {{ok: boolean, reason: string | null}}
 */
export function syncLocalTrunkAfterMerge({ run, log, remote, trunk }) {
  const checkoutResult = run("git", ["checkout", trunk]);
  if (checkoutResult.status !== 0) {
    const reason = `checkout ${trunk} 失败：${firstGitLine(checkoutResult)}`;
    log(
      `[ship] 本地同步：checkout ${trunk} 没跑起来（exit ${checkoutResult.status}）——合并验真结论不变`,
    );
    log("[ship] 本地同步：checkout 没成功，跳过 pull（不在错误分支上拉取）。");
    return { ok: false, reason };
  }
  const pullResult = run("git", ["pull", "--ff-only", remote, trunk]);
  if (pullResult.status !== 0) {
    const reason = `pull ${remote}/${trunk} 失败：${firstGitLine(pullResult)}`;
    log(
      `[ship] 本地同步：pull ${remote}/${trunk} 没跑起来（exit ${pullResult.status}）——合并验真结论不变`,
    );
    return { ok: false, reason };
  }
  return { ok: true, reason: null };
}

/**
 * 本地同步的收尾结论（ISSUE #5559）：**成功才说「已同步」**。
 *
 * 失败时按实际结果念出 git 的原话与出口（提交 / stash / reset），并把远端分支那半句
 * 边界声明原样保留 —— 合并验真已成立，本地没跟上与远端分支删没删是两件事。
 *
 * @param {{ok: boolean, reason: string | null, remote: string, trunk: string, cleanBranch: boolean}} input
 * @returns {string[]}
 */
export function renderLocalSyncConclusionLines({ ok, reason, remote, trunk, cleanBranch }) {
  if (ok) {
    return [
      cleanBranch
        ? `[ship] 本地 ${trunk} 已同步。远端分支交给下一段（--clean-branch）收。`
        : `[ship] 本地 ${trunk} 已同步。远端分支**没删**（这一跳没要 --clean-branch）。`,
    ];
  }
  return [
    `[ship] 本地 ${trunk} **未同步**（${reason ?? "原因取不到"}）——合并已验真，结论不变；但工作树没跟上远端。`,
    `[ship]   出口：先提交或 stash 本地改动 / 处理未推出的提交，再 git pull --ff-only ${remote} ${trunk}；确认可丢弃本地改动时 git reset --hard ${remote}/${trunk}。`,
    cleanBranch
      ? "[ship]   远端分支仍交给下一段（--clean-branch）收。"
      : "[ship]   远端分支**没删**（这一跳没要 --clean-branch）。",
  ];
}
