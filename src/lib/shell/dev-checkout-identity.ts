/**
 * 「这份进程跑的是哪个检出」—— **开发检出**形态下的身份（目录名 + 完整路径）。
 *
 * 为什么要有这一类：同时开多个实例（不同检出 / worktree）时，界面此前没有任何
 * 一处说明这个窗口跑的是哪份代码；靠端口反推是行外人做不到的事。
 *
 * 判据在服务端一处（`isDevCheckout()` + `process.cwd()`，见
 * `~/lib/shell/dev-checkout.server`），经 `/api/dev/server-id` 那条已有的探活
 * 通道递到前端 —— 不新开请求，也不让前端自己猜形态。standalone 分发没有这一项
 * （`null`）：那边没有「多个检出」这回事，本机路径也不该出现在界面上。
 */
export type DevCheckoutIdentity = {
  /** 目录名（`path.basename(process.cwd())`）：状态栏里显示的就是它。 */
  name: string;
  /** 完整路径：悬浮说明与「点击复制」用。 */
  root: string;
};

/**
 * 从探活应答里读出检出身份；字段不成立（standalone / 老版本端点 / 形状异常）
 * 一律 `null` —— 这一格是**可选读数**，读不到就不画，绝不编一个默认路径。
 */
export function readDevCheckoutIdentity(
  payload: Record<string, unknown>,
): DevCheckoutIdentity | null {
  const root = payload["checkoutRoot"];
  const name = payload["checkoutName"];
  if (typeof root !== "string" || root === "" || typeof name !== "string" || name === "") {
    return null;
  }
  return { name, root };
}
