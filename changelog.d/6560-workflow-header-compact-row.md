## Fixed

- **工作流库列表头落点徽标 + 批量选择挤成三行、留白多**（ISSUE #6560）：搜索框下方此前把
  「本机磁盘 共 N 个」「数据库 共 N 个」「批量选择」竖排三行（`WorkflowListHeader` 的两条
  `StorageUsageLine` + `WorkflowBatchToggle` 自带一行 `mt-2 flex justify-end`），每行都很短，
  中间与下方大片空白。现在收成**一行**：两条落点徽标并排、批量选择 `ml-auto` 顶到右侧，
  窄栏下 `flex-wrap` 自然回落（仍比原来省空间）。`WorkflowBatchToggle` 改为只渲染按钮本身，
  摆放交给表头统一管。落点徽标的悬停明细、批量进入 / 退出的行为不变。
