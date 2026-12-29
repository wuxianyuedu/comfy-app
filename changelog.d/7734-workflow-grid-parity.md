## Fixed

- **工作流库网格视图与列表行对齐**：切到网格后缺批量选择、收藏 / 置顶，正文 meta 还直接输出
  `taskType` / `sourceOf` 原始码（`T2I` / `disk`），也没有 ✓ / ！状态徽标。网格卡片现在复用
  列表行的控件与徽标（`WorkflowRowParts`：勾选、收藏、置顶、`WorkflowRowStatusBadges`）与
  本地化标签（`TaskTypeChip` / `SourceTag`），批量模式点卡片 = 勾选（`pickWorkflowItem`）；
  占位灰块换成按用途分类给图标的渐变块。列表行的同名控件一并抽到 `WorkflowRowParts`，
  两边只有一份实现。
