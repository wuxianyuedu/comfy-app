## Fixed

- **模型适配：输入映射删空不再静默丢模式**：`validateAdapterInputs` 对空 inputs 返回
  「每个模式至少保留一条输入映射」错误并禁用保存；编辑卡显示错误提示。服务端
  `workshopAdaptersSave` 校验归一化后丢弃的模式并回 `BAD_REQUEST`，不再静默吃掉配置。
