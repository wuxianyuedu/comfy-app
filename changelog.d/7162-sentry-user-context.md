## Changed

- **Sentry 用户上下文收口（台账 D4，承接单 7162）**：本机单用户桌面应用不送身份型 user（PII 且对排障无意义），服务端 `src/sentry.server.config.ts` 新增 `buildServerSentryTags`，只带零 PII 的 `run_id`（来自 launcher 透传的 `COMFYAPP_RUN_ID`，与本机 `log/runs/` 及日志行前缀同源，拿不到不编值），把远端 Sentry 崩溃与不出机器的本机日志接起来；补单测。离线缓冲明确判为取舍（后台静默上报，断网丢一条对用户体感无优化，本机 `log/` 已兜底，自建 transport 成本与隐私风险大于收益），同步更新 PRODUCTION-GAPS D4 与 10 §10.8 口径。
