## Fixed

- **测试模型 · 本地工作流超时会取消服务端任务（#7769）**：`runWorkflowModelTest` 的 30 分钟超时安全阀除退订 SSE 外同时调用 `cancelLocalTask(taskId)`，并通过 `detachAbort` 在正常落定 / 超时 / 取消路径清理 signal 监听，避免留下幽灵任务占队列。
- 回归：`workflow-model-test-runtime.test.ts`「30 分钟超时后退订并取消服务端任务，不把任务留在队列里」。
