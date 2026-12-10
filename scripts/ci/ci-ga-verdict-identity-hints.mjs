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
 * `identityText` 是那一格**实际读到的日志正文**（已剥色，ISSUE #6487）—— 只在
 * `(no-line)` 那一档用得上：它把「那儿真没有那一行」与「有、只是判据没认下」分开。
 *
 * @typedef {{identity?: string, identityText?: string}} Why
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
 * @param {string} [text] 那一格**已剥色**的日志正文（ISSUE #6487）：只在 `(no-line)`
 *   那一档用 —— 给了它，话术才说得出「读到的正文里到底有没有那一行」，而不是一律念
 *   「里面没有这一行」。空串照旧按「没读到正文」念，不猜。
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）；认出来了或是空串时为空数组
 */
export function identityMarkLines(mark = "", text = "") {
  const suffix = "（这一枚只改读数，不改判决：退码仍是 2，fail-closed 拦合）";
  /** @param {string} body 正文 @returns {string} 正文 + 统一后缀 */
  const withSuffix = (body) => `${body}${suffix}`;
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
    /* 「读到了日志、里面没有那一行」这句话此前是**推定**，不是读数（ISSUE #6487）：
     * 现场（PR #6484 · `cnb-9j5-1k9ga3dpm`）那一格回来 89 行执行日志，自报行形状完全
     * 正确，话术却念「里面没有这一行」—— 把人指向「没跑到判定格 / 日志被截断」这个
     * 没有病因的方向。正文在手（`text` 非空）就按正文念：认得出那一行就明说「有、只是
     * 没认下」（判据那一侧的问题），认不出才继续念「真没有」。 */
    const seen = text.split("\n").filter((line) => line.includes("[ga-verdict] callback self"));
    if (seen.length > 0) {
      return [
        "[ga-readout]   回读侧那条「认回调自报身份」的路**读到了日志、里面确有** `[ga-verdict] callback self …`",
        `  ${seen.length} 行（首行照录）：\`${(seen[0] ?? "").trim()}\``,
        "  ⇒ 那是**认它的判据**在这一形上没认下，不是「那一笔没跑到判定格」——",
        withSuffix("  查 `selfReportedOf` 那一行正则，别去查日志有没有落地。"),
      ];
    }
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
