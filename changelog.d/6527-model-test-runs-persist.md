## Fixed

- **测试模型「运行记录」关掉应用窗口再打开就没了**（ISSUE #6527）：
  `useModelTestRuns`（`src/components/workshop/model-test-runs.ts`）此前把运行记录存在组件内存
  `useState` 里，没有任何持久化——页面/窗口一重载即归零，之前跑过的记录与「按此参数重跑」的可复用参数全丢。
  同类的工作流库运行记录（`~/lib/workflow/workflow-run-store`）早已做 localStorage 写穿，测试模型这一路没跟上。
  现在复用同一套地基（`~/lib/browser-storage`）：挂载时 hydrate（只认承重字段、坏条目丢弃、不回落假数据）、
  变更后写穿、`clearRuns` 落盘（清空不只是清内存）、按 sessionKey 保留最近 30 条、监听 `storage` 事件跨窗口同步；
  重开后新记录 id 不与恢复来的撞车（序号计数器从已有最大值之后起）。SSR / 隐私模式 / 配额满静默降级为仅会话内。
