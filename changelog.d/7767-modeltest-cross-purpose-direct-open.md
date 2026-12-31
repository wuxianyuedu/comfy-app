## Fixed

- **测试模型 · 工作流库直送跨用途工作流可落位（#7767）**：候选目录新增不按当前用途过滤的全量工作流候选供落位判据使用，并按工作流 `category` 映射用途；`workflowForLocate` 返回 `found` 语义，工作流已不在清单时返回 `workflow-unavailable` 原因与可读文案，不再误报「没挂模型标签」；直送成功按目标模式切换到正确用途 / 模式 / 候选。
- 回归：`model-test-open-target.test.ts`「跨用途工作流（视频）在全量候选里命中时按视频用途落位」「工作流找不到…不回落成没挂模型」，`use-model-test.test.ts`「图片用途下直送视频工作流…」。
