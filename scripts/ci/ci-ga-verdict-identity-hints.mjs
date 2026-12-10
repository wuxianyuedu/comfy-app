#!/usr/bin/env node
/**
 * `ci-ga-verdict-identity-hints.mjs` —— GA 回读族里**「回调自报身份」这条出路**
 * 那一段人读读数（ISSUE #6476）。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-hints.mjs` 拆开时同一个理由（那份自己已经 300 行、而
 * `ci-ga-verdict-readout.mjs` 撞过 900 行硬闸）：每多一种「这条出路走不通」的形态，
 * 长的都是**数据**（散文），不是逻辑。混在一份里时前者会把机制层推到
 * `check-infra-file-size.cjs` 的 R5 上 —— 那一闸没有基线可登记，撞上去就是阻断。
 *
 * ## 判据一个字都不在这里
 *
 * 本模块只把调用方读到的**那枚标记**（`ci-ga-verdict-owner.mjs` 的
 * `identityReadingOfCallbackLog` 输出面）折成句子：不读平台、不改退码、不决定
 * 收不收工。认不出仍是 `2`（fail-closed 拦合）。
 *
 * @module scripts/ci/ci-ga-verdict-identity-hints — 「自报身份」那条出路走到了哪一步
 */

/**
 * 「这一档为什么读写不出来」那几枚**可选**读数（与 `status` 的判据分开）。
 *
 * `identity` 是「回调自报身份」这条出路的缺席形态（{@link identityMarkLines}）——
 * 它只喂话术，不参与任何判决。
 *
 * @typedef {{identity?: string}} Why
 */

/**
 * 「回调自报身份」那条出路这一跑走到了哪一步（ISSUE #6476）。
 *
 * 现场（PR #6466 · `cnb-qfp-1k9g0vhg2` · stage-0，2m11s 后 exit 2）这一格一边把
 * 「回读侧认回调自报的身份」印成**可走的**两条出路之一，一边又说不出它为什么没走通
 * —— 读的人照着那句去查 `identityOfCallbackLog`，只会看见它确实什么都没读回来。
 *
 * 三种「认不出」在旧读数上长得一模一样，下一步却完全不同，所以逐条分开念：
 *
 *   · `(denied)` —— 那一次读被读权挡回来了（与归属链 403 同源）⇒ 换证据，别再指望日志；
 *   · `(no-content)` / `(no-line)` —— 读到了、里面没有那一行（平台对已过清理期的跑
 *     回骨架 / 这一笔的日志里没有 `[ga-verdict] callback …`）⇒ 换通路（派发侧送
 *     `GA_CALLBACK_SHA`），等下一笔也不会把那一行等出来；
 *   · `(broken)` / `(no-input)` —— 读不成 / 连构建号都没有 ⇒ 看一眼执行者。
 *
 * 判据一个字不改：认不出仍是 `2`（fail-closed 拦合），这里只补一句**这条路自己**
 * 的读数（与 `absent` / `denied` 两枚同一族：证据缺席要分得开）。
 *
 * @param {string} [mark] {@link identityReadingOfCallbackLog} 的那一枚读数
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）；认出来了或是空串时为空数组
 */
export function identityMarkLines(mark = "") {
  const suffix = "（这一枚只改读数，不改判决：退码仍是 2，fail-closed 拦合）";
  /** @param {string} text 正文 @returns {string} 正文 + 统一后缀 */
  const withSuffix = (text) => `${text}${suffix}`;
  if (mark === "(denied)") {
    return [
      "[ga-readout]   回读侧那条「认回调自报身份」的路**这一跑也被读权挡回来了**（403）⇒",
      withSuffix(
        "  同一条读权、同一个成因，别再指望它；改走派发侧（`GA_CALLBACK_SHA` 送进 `env`）。",
      ),
    ];
  }
  if (mark === "(no-content)") {
    return [
      "[ga-readout]   回读侧那条「认回调自报身份」的路**这一次读到了应答、里面没有日志正文**",
      "  （平台对已过清理期的跑只回骨架）⇒ 那一行 `callback sha=…` 已经不在了，等下一笔也等不到；",
      withSuffix("  改走派发侧（`GA_CALLBACK_SHA` 送进 `env`）。"),
    ];
  }
  if (mark === "(no-line)") {
    return [
      "[ga-readout]   回读侧那条「认回调自报身份」的路**读到了日志、里面没有** `[ga-verdict] callback …`",
      withSuffix(
        "  那一行（那一笔可能没跑到判定格，或日志被截断）⇒ 它答不出归属，改走派发侧" +
          "（`GA_CALLBACK_SHA` 送进 `env`）。",
      ),
    ];
  }
  if (mark === "(broken)") {
    return [
      "[ga-readout]   回读侧那条「认回调自报身份」的路**这一次没读成**（执行者出错 / 平台非 403 地",
      withSuffix("  回了个空的）⇒ 先看一眼那一笔与执行者，别按「读权没有」处置。"),
    ];
  }
  if (mark === "(no-input)") {
    return [
      withSuffix(
        "[ga-readout]   回读侧那条路连构建号都没有（`target_url` 认不出 sn）⇒ 它根本没跑。",
      ),
    ];
  }
  return [];
}
