## Fixed

- **测试模型 · 查看记录不改生成中状态、重跑恢复清理旧结果（#7778）**：`viewRun` 载入历史参数 / 产物 / 日志时不再改写 `generating` 与 `generatingSince`，仅读取展示字段；`restoreRun` 把目标运行的输入方式写回对应会话格，并清空该格旧产物、错误、请求 / 响应读数、提交行、任务 id / 日志、用量与工作流进度后恢复参数。
- 回归：`use-model-test.test.ts`「viewRun 载入历史时不改写当前格的生成中状态」「restoreRun 清理当前格旧结果与日志，只恢复目标参数」。
