## Added

- **测试模型：多模型并排对比与跨模型运行记录**（#5716）：会话层本就按
  「用途 + 模式 + 模型」隔离，但界面一次只展示一个模型，比较两个模型需要
  来回切换并手工记录。
- 新增「多模型对比（2–4 个）」：勾选同模式候选后，用当前输入并行触发各格
  生成；并排格显示每格状态 / 产物或回复 / 耗时 / 错误，单格可单独取消，
  不影响其他格；页面明示远端按上游计费、本地占用 ComfyUI 队列。
- 运行记录新增「当前模型 / 全部模型」范围切换，跨模型对照同一份参数与结果。
- 复用现有会话隔离与 `generate(key, values, referenceImages)` / `cancelGenerate(key)`
  句柄，不重写生成引擎；会话键格式收口到 `modelTestSessionKey`。
- 回归判据：`ModelTestComparePanel.test.tsx`（勾选后并行触发 sessionKey、
  不足 2 个禁用、并排状态 / 结果 / 耗时、单格取消）；`model-test-runs.test.ts`
  的 `runsForScope`；`model-test-config.test.ts` 的会话键格式。
