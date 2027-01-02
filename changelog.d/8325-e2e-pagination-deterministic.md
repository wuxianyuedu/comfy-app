## Fixed

- **日志翻页用例去掉墙钟耗时断言，改为切页后 DOM 结构判据（#8325）**：`e2e/critical-flows.spec.ts` 满页 2000 行翻页用例此前断言 `Date.now() - t0 < 1500`，把 Playwright 往返与 `expect` 轮询算进预算，CI 抖动下实测 1851ms 失败（此前被 `retries: 2` 掩盖）。改为切到第 2 页后复核 `[data-log-index]` 仍只渲染视口内几十行（<200），用结构性判据守虚拟化；同时压缩用例行数，满足 `e2e/critical-flows.spec.ts` 的 R5 只减不增棘轮。
