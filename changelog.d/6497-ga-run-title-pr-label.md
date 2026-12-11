## Fixed

- **GA 的 run 列表上，按需档那几十条 `PR #manual · <sha>` 只有 sha、念不出在修什么**（ISSUE #6497）：
  按需派发走的是 `workflow_dispatch`，没有 PR 号、payload 里也没有标题，于是
  `.github/workflows/pr-gate.yml` 的 `run-name` 一路退回 `PR #manual · <sha>` —— 一串同形条目
  既认不出「哪张 PR / 哪张单」，也读不出「这是按需档」与「自动档漏了 PR 号」的区别。三段都改成
  **各自可选、空串不占位**：标签位认 `client_payload.pr_label`（没有就退回 `PR #<号>`，手动派发读
  `inputs.pr_label`）、标题位认 `client_payload.pr_title`（手动派发读 `inputs.pr_title`）、sha 位恒在
  末尾且不截断（回读格靠整 sha 认领本跑）。派发侧同步补齐：`ship-ga-logs-on-demand.mjs` 用
  `get-pull -v` 读出 `PR #<号>` 与平台标题（归一成单行、取不到就留空、不编标题），经
  `--env GA_LOG_PR_LABEL / GA_LOG_PR_TITLE` 带进平台池，`ci-ga-logs-on-demand.mjs` 再把它们送进
  `workflow_dispatch` 的 inputs；派发前念一行「GA run 标题：…」，两段都缺时明说只有 sha。
  `buildRunName()` 与 workflow 同口径改（没有 PR 号就不占那一格），`dispatchPayload()` 在
  `pr_number` 为空时送显式的 `manual` 占位词 —— 自动档（有 IID）一位未变。
  判据、退码与 relay 认领一字未动：这次改的只是 run 标题怎么拼。
