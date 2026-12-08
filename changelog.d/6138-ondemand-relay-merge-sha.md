## Fixed

- **按需档日志搬运补上了「本地点名的目标提交」这一枚接线**（ISSUE #6138）：
  `pnpm ship --gh-logs pr:<号>` 在判绿的 PR 上永远拿不到日志 —— 它发起按需搬运
  （`relay_scope=all`）、GA 侧 relay 也落地了、评论也发了，但本地读者把这一格读成
  「这一跑还没搬回来」，等满 15 分钟预算后失败。

  根因是派发链上**没人把目标 sha 递出来**：`GA_LOG_MERGE_SHA` 只在调用方显式给
  `targetSha` 时才进 `inputs`，而唯一的生产调用方手里只有本地 `git rev-parse HEAD`
  （源分支头），它与 GA 侧 marker 里那个 `sha=`（`CNB_PULL_REQUEST_MERGE_SHA` = PR 的
  **预合并 sha**）「同树不同 sha」。于是按需派发恒不带这一枚，搬回来的 relay 恒是
  `sha=` 空串，而读者侧自 #6091 起「空 sha 一律不认」⇒ 日志搬进去了、永远不归属任何一笔。

  修法：`resolveOnDemandTargetSha` 在派发前按 PR 号读平台 `get-pull -v` 的
  `data.head.sha`（与 `readPullVerdict` 同一字段、同一来源，不另立判定），显式
  `sha:<sha>` 仍然优先；`ensureOnDemandLogs` 的轮询等的是**派发时真带出去的那一枚**，
  不再等调用方递进来的旧值。取不到时**照旧发起但不静默**：终端念一行「这条日志不会
  归属任何一笔」，而不是让读者侧把「等满预算」冒充成「还没搬」。
