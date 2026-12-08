## Fixed

- **修工作流库那批用例在平台「类型检查」格上的 4 条红（#6357）**。`#6354` 带进来的
  `UseWorkflowActions.resync.test.tsx` 在 CI 上被判 `TS2352` / `TS2493` 各两条：
  `vi.fn(() => Promise.resolve())` 不声明入参 ⇒ `mock.calls` 的元素类型是空元组 `[]`，
  `call[0]` 恒为 `undefined`，于是 `call[0]?.sentinel` 与 `(call[0] as …)` 两边都编不过。
  现在 mock 声明了它真正收到的入参形状，断言改为解构读元组 —— 不缩窄、也不兜 `?.`。
  同批把 `patchParamMap` / `patchWorkflowIO` / `resyncWorkflow` 三处逐字相同的三行
  缓存作废收成 `invalidateWorkflowCaches(id)`，免得第四处再抄一遍。
