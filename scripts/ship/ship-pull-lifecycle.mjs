/**
 * ship-pull-lifecycle.mjs —— PR 的**生命周期三态**（ISSUE #5458）。
 *
 * 为什么要有这一格：平台删分支那条钩子对「有 PR 记录」一律拒删，而它吐回的话是
 * 「有打开的 Pull Request」。于是**关闭但没合并**的 PR 会永久锁住它的分支 ——
 * 「关掉一张误建的 PR 再清分支」这条常规收尾走不通（#5451 / `pr-5451` 的现场）。
 * 那个报错改不了（平台侧），能改的是本仓自己：别再在读数里把这样一条念成
 * 「那条分支的内容落地了」或「CI 在等」。
 *
 * `ship` 原有的判据**只认 `is_merged`**（`ship-branches.mjs` 的落地判定）：那对
 * 「合了没」是对的，但它把 `state=closed` 的其余两态（关了没合 / 关了且合了）
 * 压成了同一个 `false`。本模块把 `is_merged` 与 `state` 两件原值折成三态：
 *
 *   · `merged`          —— `is_merged === true`（落地是**正面事实**，state 说什么都不改它）；
 *   · `closed-unmerged` —— `state === "closed"` 且 `is_merged !== true`
 *                         ⇒ 这条 PR 已放弃，它的分支**不该**再被当成「等工作」；
 *   · `open`            —— 其余（含 `state` 缺键：缺键按「还开着」读，与引入这一格
 *                          之前的行为逐字一致 —— 不给读数加戏）。
 *
 * ⚠️ 这不是第二条落地判据：`landed` 仍然只由 `is_merged === true` 给出（硬规则 28②
 * 的「终态只认两个原值」不变）。本模块答的是**另一个问题**——「这条 PR 还在不在工作」。
 *
 * 判据只在这里写一次，`--status` 与 `--branches` 两处都 import 它。
 */

/**
 * @typedef {"open" | "closed-unmerged" | "merged" | "unknown"} PullLifecycle
 */

/**
 * 从 `readPullVerdict` 的归一结果（或平台原样的 `data` 段）取出生命周期。
 *
 * @param {{isMergedTri?: "merged"|"not_merged"|"unknown", isMerged?: boolean | null, state?: string | null} | null | undefined} pv
 *   缺 `isMergedTri`（老调用形状）时退回读 `isMerged` 布尔；`ship-branches.mjs` 的落地读数
 *   行（`isMerged` / `state` 都可为 null，`null` = 那一格没取到）也直接喂它。
 * @returns {PullLifecycle} `unknown` 只出现在「`is_merged` 缺键」那一格（#3059 的三态），
 *   那时既不能说它在工作，也不能说它已放弃。
 */
export function pullLifecycleOf(pv) {
  if (!pv) {
    return "unknown";
  }
  const tri =
    pv.isMergedTri ??
    (pv.isMerged === null || pv.isMerged === undefined
      ? "unknown"
      : pv.isMerged
        ? "merged"
        : "not_merged");
  if (tri === "unknown") {
    return "unknown";
  }
  if (tri === "merged") {
    return "merged";
  }
  return String(pv.state ?? "").trim() === "closed" ? "closed-unmerged" : "open";
}

/**
 * 生命周期的中文字面（读数用，只有一份）。
 *
 * @param {PullLifecycle} lifecycle
 * @returns {string}
 */
export function pullLifecycleText(lifecycle) {
  if (lifecycle === "merged") {
    return "已合并";
  }
  if (lifecycle === "closed-unmerged") {
    return "已关闭、未合并";
  }
  if (lifecycle === "unknown") {
    return "缺键（读不出）";
  }
  return "开着";
}

/**
 * 「这一条不是在工作，那它现在的出口是什么」—— 逐态一句话（读数旁的那一行）。
 *
 * `closed-unmerged` 的出口按 #5458 的现场写实：**平台不允许删还有 PR 记录的分支**，
 * 所以出口不是「删分支」，而是「留 ref，别再把它的读数当交付」。
 *
 * @param {PullLifecycle} lifecycle
 * @returns {string} 空串 = 不需要这一行（开着 / 已合并）
 */
export function pullLifecycleNote(lifecycle) {
  if (lifecycle === "closed-unmerged") {
    return (
      "这条 PR 已关闭且没有合并 ⇒ 它没有再跑一轮 CI 的机会，" +
      "它的分支也不能当「等工作 / 待交付」读（平台不允许删还有 PR 记录的分支，" +
      "关闭未合并的 PR 会一直占着那条 ref）。要真清掉：先重开这张 PR 再合并，" +
      "或在平台上以合并以外的方式收掉它的记录。"
    );
  }
  if (lifecycle === "unknown") {
    return "is_merged 缺键 ⇒ 这一格没有结论（缺键不按 false 读，#3059）。";
  }
  return "";
}
