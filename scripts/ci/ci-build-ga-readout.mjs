/**
 * `ci-build-ga-readout.mjs` —— 「红在 GA 回调结论回读那格」的**成因分型**（ISSUE #6515）。
 *
 * ## 它补的是哪一格
 *
 * `pnpm ship --diagnose` 把红格与其失败行摆出来了，但回读格（`GA 回调结论回读`）的红
 * 有两种完全不同的真相，而平台读数一模一样 —— 同一个格名、同一个 `data.status=error`、
 * 同一句「任务执行失败，返回码：2」：
 *
 *   · **判据按设计退 2**（认不出本跑那一笔回调的归属，fail-closed 拦合）—— 代码没问题，
 *     该做的是补读权或把本跑那一笔 `GA_CALLBACK_SHA` 送进来；
 *   · **那一格自己跑挂了**（脚本抛异常 / 哪一步没起来）—— 该去修代码。
 *
 * 分不开的代价是读者按错的那一半去查（#6515 现场：红格报的是回读格的 fail-closed，
 * 而真正的代码红在 lint 那一格）。
 *
 * ## 为什么只能问日志
 *
 * 平台不给格级的「这是我按设计退的」这一栏：`data.error` 对两者都是同一句。唯一的当场
 * 证据是那一格**自己念的那一行** —— `emitNoFact()` 的统一出口
 * `[ga-readout] 结论：exit 2 —— 没判过（fail-closed：没等到结论不许合）`。
 *
 * ## 它是读数，不是判据
 *
 * `classifyBuildOutcome()` 的 `state`、`--diagnose` 的退码，一个字都不经过这里（红仍是红）。
 * 本模块只回答「该去修哪一半」。住在独立文件里是因为 `ci-build-classify.mjs` 顶在
 * `max-lines`（400）的余量上：同一族里的判断留在那边，这一格的判词在这里。
 */

/**
 * 回读格**按设计收工**时自己念的那一行（ISSUE #6515）。
 *
 * 逐字对的是 `ci-ga-verdict-readout.mjs` 的 `emitNoFact()` —— 那是这一格唯一一处
 * 「没判过」的统一出口（预算到顶与取证提前收工共用），所以只要那一行在正文里，
 * 这一格的退 2 就一定是判据的结论。形状对拍在 `tests/ci-build-readout.test.ts`。
 */
const GA_READOUT_NO_FACT_LINE = /\[ga-readout\]\s*结论：exit 2\s*——\s*没判过/u;

/**
 * 「GA 回读格」退 `2` 是**判据的结论**还是**它自己跑挂了**（ISSUE #6515）。
 *
 * 三类读数：
 *
 *   · `fail-closed` —— 正文里有那句收工读数：这是判据的结论，不是崩溃；
 *   · `crashed` —— 正文拿到了但没有那句：脚本自己挂了；
 *   · `unknown` —— 没有正文可看（取不到 / 平台没给），不下结论。
 *
 * @param {{text: string}} io 那一格的日志正文（`normalizeStageContent` 之后）
 * @returns {"fail-closed" | "crashed" | "unknown"} 这一格退 2 的成因分类
 */
export function gaReadoutExitKind({ text }) {
  /* `text` 按 `fetchStageDetail()` 的契约恒是 `normalizeStageContent()` 归一后的字符串，
   * 这里不做 `??` 兜底 —— 那一层兜底只会让「类型说它可能缺席」变成一句死判据。 */
  const body = String(text);
  if (body.trim() === "") {
    return "unknown";
  }
  return GA_READOUT_NO_FACT_LINE.test(body) ? "fail-closed" : "crashed";
}

/**
 * 回读格 fail-closed 那一段该念什么（纯函数，用例逐条钉）。
 *
 * 三段各说一件事：① 这一格是**按设计**退的、不是崩了；② 真正的代码红在哪几格；
 * ③ 「同一个 CNB 跑里没有别的失败格」**不等于**「没有代码红」（门禁本体在 GA）——
 *    下一动作是取 GA 判红日志，不是去补一枚 PR 档结构性拿不到的读权（见下面那支的注释）。
 *
 * @param {{kind: "fail-closed" | "crashed" | "unknown", otherFailed: string[]}} io
 *   `kind` 是 {@link gaReadoutExitKind} 的结论；`otherFailed` 是同一跑里**别的**红格名
 * @returns {string[]} 逐行读数（`kind` 为 `unknown` 时为空：没正文就不编）
 */
export function gaReadoutExitLines({ kind, otherFailed }) {
  const tag = "[build-readout]";
  const others = otherFailed.filter((name) => name !== "");
  if (kind === "fail-closed") {
    return [
      `${tag}   这一格是 fail-closed 收工（\`[ga-readout] 结论：exit 2 —— 没判过\` 在正文里），` +
        "**不是执行器崩溃**：它按设计退 2 拦住合并，代码这一侧没有可修的东西",
      others.length > 0
        ? `${tag}   真正的代码红在别的格：${others.slice(0, 3).join("、")} —— 去那几格查失败行`
        : /* 「没有别的失败格」**不**等于「没有代码红」（ISSUE #6675）：这一跑的门禁本体在 GA，
           * CNB 侧只有回读这一格 —— 别的格一个都没红，只说明 CNB 侧没别的格，不说明 GA 没判红。
           * 旧话术从这里推出「⇒ 没有代码红；下一动作是补读权（`repo-cnb-history:r`）或送
           * `GA_CALLBACK_SHA`」，两半都是错的方向：
           *   · 那枚读权在 PR 档**结构性拿不到**（#3491，且没有开关可改 #2551）⇒ 「补读权」
           *     不是一个做得到的动作（同一句口径本仓已在 `ci-ga-verdict-hints.mjs` 的
           *     `ownersDeniedLines` 写过：「所以「补读权」不是下一动作」——两处不许打架）；
           *   · 送 `GA_CALLBACK_SHA` 是**派发侧**的接线，读日志的人动不了它。
           * 可做的那一步是去取 GA 判红日志（附件挂在 PR 正文/评论，ISSUE #3454）。 */
          `${tag}   同一跑里没有别的失败格 —— 但门禁本体在 GA，CNB 侧只有这一格，` +
          "**不能据此说没有代码红**；下一动作是取 GA 判红日志：`pnpm ship --gh-logs pr:<号>`" +
          "（先读站内 relay 评论，取不到再读 PR 正文里那份「最新镜像」，两处都带同源附件链，" +
          "ISSUE #3454）。" +
          `\n${tag}   \`repo-cnb-history:r\` 在 PR 档**结构性拿不到**（#3491，无开关 #2551）⇒ ` +
          "「补读权」不是下一动作；`GA_CALLBACK_SHA` 是派发侧接线，读日志的人不必动它。",
    ];
  }
  if (kind === "crashed") {
    return [
      `${tag}   这一格拿到了正文，但正文里**没有**那句 fail-closed 收工读数 ⇒ ` +
        "它更可能是自己跑挂了（脚本异常 / 哪一步没起来），去正文里看第一段栈或非零退出",
    ];
  }
  return [];
}
