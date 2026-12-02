## Fixed

- 工作流库详情头部的「导入画布」按钮已移除，整条「使用工作流 → workspace pending 载荷 → 画布落下 workflow 节点」链路一并删除（#5675）：`onUse` / `actions.use` / `handleUse` / `onUseWorkflow` / `pendingCanvasWorkflow` / `onConsumePendingWorkflow` / `useCanvasHydration` 的 pending 分支全部清理，不留零消费孤儿。画布自身右键新建 workflow 节点与节点上的工作流选择不受影响。
- 产品文档 FR-CV-05 标注该入口下线。
