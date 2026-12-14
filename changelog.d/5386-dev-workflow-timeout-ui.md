## Added

- 开发版就地覆盖在线工作流超时（ISSUE #5386）：正式版仍以仓库固件为权威（配置跟仓库走），
  开发版在工作流详情头部新增「超时 Nmin / 固件默认」胶囊，输入正整数分钟写回本机库
  `paramMap.timeoutMs`；复用 `MetaEditorController.patchParamMap` 整列透传，不抹掉对外参数连线 /
  模式默认值 / 多参考图端点，不改 DB schema、不新增 tRPC 字段。`resolveWorkflowTimeoutMs`
  加 `nodeEnv` 注入位：dev 优先级「行内 > 固件 > 全局」，prod 逐字保持「固件 > 行内 > 全局」；
  非法行内值回落。执行链仍只按 `task.params.timeoutMs` 取值，不回查模板。产品 FR-WF-24，
  需求数 144 → 145；FR-WF-23 的第⑤条改为指向本单。\n\n
