## Fixed

- `pnpm ship --gh-logs pr:<号>` 的认领目标改成 **PR 的预合并 sha**（平台 `pull_request` build 的 `sha`），不再拿本地源分支 HEAD 去比：两者「同树不同 sha」，于是第一笔判红 relay 恒判成 sha-mismatch、再等满 904s 预算也读不到日志（#6189 现场）。
- 按需派发（`api_trigger_ga_logs`）的 relay 身份：`get-pull` 的 `data.head.sha` 读不出时取那条 `pull_request` build 的 sha；派发带出去的目标提交与认领/轮询**同源**（`GA_LOG_MERGE_SHA` 与 `head_sha` 都指同一笔），落地 relay 不再是空 `sha=`。
- GA 侧 relay 的身份末位兜 `inputs.head_sha`（`pr-gate.yml` 先按 `github.event_name` 分形态），空身份不再让读者把「搬进来了」读成「没搬」。
- sha 对不上时的读数补全：念出目标 sha 与本地 HEAD 的关系（「同树不同 sha」）并给出 `--gh-logs sha:<sha>` 的显式出口；判据不放松，仍不拿旧 sha 的日志冒充当前失败。
