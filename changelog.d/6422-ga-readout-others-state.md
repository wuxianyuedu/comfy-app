## Fixed

- `GA 回调结论回读` 的结论行按**档**念，「别人那几笔的终态」不再被念成本跑的 `state=`（#6422 第二跑）：
  PR #6435 的 `stage-0` 日志里，上一行说「平台上另一笔回调（build … · `state=error`）
  不是本跑的结论」，下一行却是 `cnb/api_trigger_ga_verdict：state=error ⇒ 还没判完` ——
  入账的那一笔当时**根本没有 state**（本跑的回调还没到），那个 `error` 是别人那笔的。
  读者只会把它读成「本跑判了红、只是没认出来」，而下一步该做的事（等本跑的回调）
  一个字都没写出来。
- 修法两件，都在读数层：`readCallbackStatus` 在「看见的全是别人的 / 本笔认不出归属」
  时把 `state` 折成空串、原值另放 `unattributedState`；`answerLine` 先把结论行分档
  （认不出归属 / 本跑的回调还没到 / 本跑真未终态），再念 `state=` —— 只有第三档才念。
  别人的终态仍在上面的「不入账」那一行逐笔念原值，信息一个没丢。
- 退码一个字没改：仍是 fail-closed 的 `2`（没判过、拦合）；归属链两环在 PR 档令牌上
  403（缺 `repo-cnb-history:r`，#3491）那一面不在本单射程内。
- 判据：`tests/ci-ga-verdict-readout.test.ts` 新增一组 5 条（读数层折成空串 +
  `unattributedState` / 结论行三档各一条 / `#6422` 现场的主流程日志形状不许出现
  `state=error` 那个结论行）；一条既有断言随之从「念 status 缺席」改到「念本跑的回调还没到」。
