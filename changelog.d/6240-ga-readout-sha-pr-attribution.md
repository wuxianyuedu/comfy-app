## Fixed

- `GA 回调结论回读` 会把**别的预合并 sha 的旧回调**当成本 PR 的判决（#6240，#6237 现场）：
  `pulls/{n}/commit-statuses` 是按 sha 分会话的，而回读格此前只按 context 前缀
  `cnb/api_trigger_ga_verdict` 挑 + 「后写覆盖前写」取最新 ⇒ 本 PR 的预合并 sha 集合里那笔
  更早的 `conclusion=failure`（本跑 `pull_request` build 被 `cancel-in-progress` 换代）
  会在「本跑的回调还没到」那段窗口里被读成红，而同一张 PR 的
  `GA_LOG_RELAY_V1 run=47785554037 sha=6eae4fa7` 明写本分支 GA 已判绿。
- 修法：新增一条**两环归属链**。实测 `list-pull-commit-statuses` 的 status 项**不带 sha**，
  所以 ① `snOfTargetUrl()` 从 `target_url`（那笔回调 build 的日志页）取构建号；
  ② `readCallbackOwners()` 翻 `build get-build-logs --event api_trigger_ga_verdict`
  把 sn → 那笔回调绑的 sha 摊成表。`belongsToOtherRun()` 据此判：绑的 sha ≠ 本跑
  `CNB_PULL_REQUEST_MERGE_SHA` ⇒ **不入账** —— 与「没有」同一档（继续等 / 到预算 2，
  不是 1，也不打「错误日志怎么取」那句判红提示）。证据取不到就不作恶（照旧入账，
  与改动前逐字同形），认过即缓存（每 10s 一眼不重翻列表）。
  「同一跑」改按流水线 id 判：换了代时先到者为准，跨代比时间会让新代的绿被旧代的红翻掉。
- 回调 build 的判定脚本同批补一行 `target_check=bound|other-sha` 日志身份读数，只加日志，
  三态与 `GA_VERDICT` 折叠一字未动。
- 判据：`tests/ci-ga-verdict-readout.test.ts` 新增「别的预合并 sha 的旧回调不入账」一组
  （含 #6237 现场的主流程回归：只有别人那笔 failure 时到预算退 2 而不是 1；
  以及归属表读不到时行为与改动前同形）；`tests/no-platform-ci-config.test.ts` 同批钉住
  `.cnb.yml` 那行身份读数。归属链本身已在真实平台上跑通（`cnb-2f4-1k980ruo0`
  → sha `244336ec`，与本跑的 sha 逐字相同 ⇒ 入账；换一个 sha ⇒ 正确判不入账）。
