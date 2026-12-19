## Fixed

- **GA 判红时让 CNB 侧点名「红在哪个 job」**：CNB 的 `GA 回调结论回读` 只回读 GA 总结论、认不出是哪个 job 红（commit-status 的 description 平台写不了），读者只能回 GA 日志大海捞针、还容易把「没判」的 warning 误读成红。现在把 `ci-ga-logs-relay.mjs` 里的评论/描述渲染族按职责拆到 `ci-ga-logs-comment.mjs`（原文件贴着 oxlint `max-lines: 400` 硬闸，腾出空间），主文件 re-export 保住测试与 `ship-gh-logs` 的 import 路径不变；再让 `collectFailedJobLogs` 带回失败 job 名、`renderVerdictReadout` 在 PR 评论里念一行「红在哪些 job：<names>」。只进评论正文、不进 marker、不改承重退码与 commit-status。
