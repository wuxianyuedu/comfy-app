import { CODE } from "./ship-core.mjs";

/**
 * 状态 → 退码的唯一映射（纯函数；行读数在 `runStatus` 里拼，退码只从这里出）。
 *
 * @param {{
 *   pullFound: boolean,
 *   windowComplete: boolean,
 *   isMergedTri: "merged"|"not_merged"|"unknown",
 *   mergeable: "conflict"|"mergeable"|"unknown",
 *   ciState: "green"|"red"|"cancelled"|"running"|"unknown"|"no-build"|"not-read",
 *   pullState?: "open"|"closed"|"merged"|"unknown",
 *   pullLifecycle?: "open"|"closed-unmerged"|"merged"|"unknown",
 * }} s 各格读数（`ciState` 的 `no-build` = 按 sha 没解析到 build；`not-read` = 状态取不到）
 *   `pullLifecycle` 是 PR 的**生命周期**三态（相关记录）：`closed-unmerged` =
 *   已关闭且没合并，这一条**不许**再念绿、也不许念「CI 在等」—— 它已经没有下一跑了。
 *   缺省（老调用形状 / 不传）时按「open」读，与引入这一格之前的行为逐字一致。
 * @returns {number} `CODE` 之一
 */
export function statusExitCode(s) {
  if (!s.pullFound) {
    /* 没找到 PR：窗口取满 ⇒ 「没提过 PR」是正面事实（退 1 提醒，与 --branches 同判）；
     * 扫到上界 / 清单没答 ⇒ 没取到，不是没提过（退 2）。 */
    return s.windowComplete ? CODE.RED : CODE.NOT_RUN;
  }
  /* 生命周期先于 CI 收口（相关记录）：关掉没合的 PR 没有「CI 在等 / CI 绿」这回事，
   * 拿它的历史读数去念绿会把「已放弃」读成「已交付」。 */
  const lifecycle = s.pullLifecycle ?? "open";
  if (lifecycle === "unknown") {
    return CODE.NOT_RUN;
  }
  if (lifecycle === "closed-unmerged") {
    return CODE.NOT_RUN;
  }
  if (s.isMergedTri === "unknown") {
    /* 相关记录：is_merged 缺键不按 false 读 ⇒ 没有结论。 */
    return CODE.NOT_RUN;
  }
  if (s.mergeable === "conflict") {
    return CODE.CONFLICT;
  }
  if (s.isMergedTri === "merged") {
    /* 落地是正面事实：CI / 关单两格是参考读数，不反过来改写它。 */
    return CODE.GREEN;
  }
  if (s.ciState === "green") {
    return CODE.GREEN;
  }
  if (s.ciState === "red") {
    return CODE.RED;
  }
  if (s.ciState === "no-build" || s.ciState === "cancelled" || s.ciState === "running") {
    return CODE.CI_PENDING;
  }
  /* 状态取不到 / 形状认不出 ⇒ 没结论，不猜。 */
  return CODE.NOT_RUN;
}

/**
 * CI 终态的一行读数（`classifyBuildOutcome` 的状态词 → 人话）。判定本体不在这一格。
 *
 * @param {"green"|"red"|"cancelled"|"running"|"unknown"} state 分类结果
 * @returns {string} 状态短语
 */
export function ciStateText(state) {
  if (state === "green") {
    return "绿";
  }
  if (state === "red") {
    return "红";
  }
  if (state === "cancelled") {
    return "被取消（这一跑没有 CI 结论）";
  }
  if (state === "running") {
    return "在跑";
  }
  return "取不到";
}
