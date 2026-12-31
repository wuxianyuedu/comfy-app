## Fixed

- **模型适配：切换模式/模型后重置联调状态**：`AdapterCard` 按 `selectedModel::mode`
  重新挂载，切换后上一模式的预览/测试结果与样例响应 JSON 不再残留。
