## Fixed

- **GA 判红里「job 被取消」不再冒充「判据红」（#6546）**：`pr-gate.yml` 的
  `concurrency.cancel-in-progress` 在同一 PR 重派时会掐掉正在跑的 job，而回调把
  `conclusion=cancelled` 一律折成 `failure` 送回 CNB —— 现场（PR #6532）受影响用例
  5 块全部 `exit 0`、**一条断言都没红**，CNB 侧却与「判据红」长得一样，读者要翻一份
  284KB 的 GA 日志才发现没有红。现在：
  - `verdictFromConclusion("cancelled")` ⇒ `unknown`（未判定），不再是 `failure`；
  - `conclusionFromJobResults` 改为**真红优先**（failure / timed_out / action_required
    任一在场仍算红），只有取消才算 `cancelled`；
  - 判定端（`ci-ga-verdict-judge.mjs` 与 `.cnb.yml` 内联那段同形分支）对
    `unknown | cancelled` 退 `2`，话术点名 `superseded/cancelled, not a red assertion`。
    fail-closed 一个字不松：被取代那一跑仍**不放行**（没跑完 ≠ 判过），只是不再谎报成
    「代码红了」。
