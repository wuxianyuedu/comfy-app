## Fixed

- **修复每日全量 E2E 的队列桩批次**（ISSUE #6041，run 47452016871 · sha a3d8bd87）：`e2e/queue-monitor.spec.ts` 的 `stubQueueScreen` 只登记了 `task.summary/task.list/llm.configGet/llm.modeContractsGet/generationControl.pauseState/…`，而 `QueueMonitorView` 内挂的 ModelTestTree 会拉 `llm.providersGet`——该过程与 `task.list` 同批出现在首屏 mount，`stubTrpc` 的「整批有一个没主就 continue」纪律让 task.list 一起静默打回真库（fresh runner 空表）→ `toHaveCount(3)` 读到 0、位次方向与「提前」两条用例判红。补 `llm.providersGet: { models: [], providers: [] }` 桩即可；与 #5910 同一族失效模式。本单只跑通「2 failed」的两条；`e2e/a11y-pages.spec.ts` 那条按每日档报告属 flaky（首次红、retry 绿、Playwright 记 flaky 不红），另议。
