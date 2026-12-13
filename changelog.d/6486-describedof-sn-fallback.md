## Fixed

- **`GA 回调结论回读` 在 status 项不带 `target_url` 时也去认自报身份了**（ISSUE #6486）。
  现场（PR #6480 · `cnb-83a-1k9g3eqtu` · stage-0 · 2m24s）：自报行的形状已经修好
  （#6480），可这一格仍退 `2`：

  ```
  [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**（读不出来 ≠ 它是本跑的）
  [ga-readout]   回调 build=cnb-p8c-1k9g3j237 · state=error · 绑 sha=(未标) · 本跑 sha=587096b5
  ```

  而同一笔回调 build **自己的日志**里那行是好的
  （`[ga-verdict] callback self sha=587096b5… pr=6480`），`identityOfCallbackLog()`
  认得出。根因在 `scripts/ci/ci-ga-verdict-status.mjs` 的 `describedOf(item)`：构建号
  只从 `snOfTargetUrl(target_url)` 取，取不到就直接返回空 ⇒ 注入的 `identityOf`
  **一次都没被调用**，那条唯一不要构建历史读权（`repo-cnb-trigger:r`）的路白放着。
  而平台那份 status 项确实可以不带 `target_url`（同一跑里 `latestSn` 是靠
  「本跑 sha 只枚举出一笔」兜的）。

  改法：`describedOf` 在 `target_url` 认不出构建号时回落到同一个兜底
  （`onlyOneEnum` 的 sn）；**多笔时不猜**。退码一字不改（认不出仍是 `2`），
  变的只是「已有的那条路真的被走到」。

  ⚠️ 这一条只借**构建号**、不借**归属**：`belongsToOtherRun` 那一步照旧只看
  `target_url` 认得出的那一笔，别把兜底读数变成第二条入账路。

  用例在 `tests/ci-ga-verdict-readout.test.ts`：「不带 `target_url` + 只枚举出一笔 ⇒
  自报身份被问到」「枚举出多笔 ⇒ 仍认不出」「回读格现场：不再念认不出归属」。
