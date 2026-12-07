## Fixed

- `GA 回调结论回读` 会把**别的 sha 的旧回调**当成本 PR 的判决（#6240，#6237 现场）：
  `pulls/{n}/commit-statuses` 是按 sha 分会话的，而回读格此前只按 context 前缀
  `cnb/api_trigger_ga_verdict` 挑 + 「后写覆盖前写」取最新 ⇒ 预合并 sha 集合里那笔
  更早的 `conclusion=failure`（`sha=3a9b4242`，本跑 `pull_request` 事件已被
  `cancel-in-progress` 换代、它那笔回调挂在一笔永远等不到 PR 事件的旧 sha 上）
  会在「本跑的回调还没到」那段窗口里被读成红，而同一张 PR 的
  `GA_LOG_RELAY_V1 run=47785554037 sha=6eae4fa7` 明写本分支 GA 判绿。
- 修法：`ci-ga-verdict-readout.mjs` 新增 `belongsToOtherRun()`，按两条**能自证**的证据
  归户 —— ① commit-status 的 `sha` 与本跑预合并 sha（`.cnb.yml` 显式 `--sha` 传
  `CNB_PULL_REQUEST_MERGE_SHA`）；② `target_url` 里的 PR 号与本 PR。两条都取到且都不
  指向本跑 ⇒ **不入账**（与「没有」同一档：继续等 / 到预算 2，不是 1，也不打
  「错误日志怎么取」那句判红提示）。证据取不到照旧入账，不改老形态。
  「同一跑」改按流水线 id 判：换了代时先到者为准，跨代比时间会让新代的绿被旧代的红翻掉。
- 回调 build 的判定脚本同批补一行 `target_check=bound|other-sha` 日志身份读数
  （`GA_CALLBACK_SHA` vs `CNB_PULL_REQUEST_MERGE_SHA`），只加日志，三态与 `GA_VERDICT`
  折叠一字未动。
- 判据：`tests/ci-ga-verdict-readout.test.ts` 新增「别的 sha / 别的 PR 的旧回调不入账」
  一组（含 #6237 现场的主流程回归：只有别人那笔 failure 时到预算退 2 而不是 1）；
  `tests/no-platform-ci-config.test.ts` 同批钉住 `.cnb.yml` 那行身份读数。
