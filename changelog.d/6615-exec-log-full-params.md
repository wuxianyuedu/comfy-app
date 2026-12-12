## Added

- **执行日志追加一条「工作流完整参数」**（ISSUE #6615）：测试模型 / 工坊 / 画布走本地 ComfyUI 通道时，
  派发日志此前只打了工坊传下来的 `workflowInputs`（覆盖那几格），看不到工作流图里节点自带的其它参数
  （采样步数 / cfg / 模型名 / 分辨率选择器的比例·像素·倍数…）。现在在「输入参数（workflowInputs，N 项）」
  之后补一条「工作流完整参数（N 个节点）」，逐节点列 类型 / 标题 + 命名输入（UI 图取 `widgets_values_named`、
  API 图取 `class_type`+`inputs`）。新增纯函数 `workflow-params-summary.ts` 归一两种执行载荷：长文本（提示词 /
  说明）按上限缩略、MarkdownNote / Reroute 等无执行语义节点跳过、API 连线引用折成「←节点N」；整条按任务错误列
  预算截断。完整参数仍在 `task.params` / 历史「原始 JSON」，日志只是排障用的可读快照，不改提交载荷。
