## Added

- **来源 / 类型筛选改成可多选下拉（只显示勾选集合）**（ISSUE #6534）：
  - 新增通用控件 `src/components/ui/multi-select-menu.tsx`（pill 触发器 + base-ui Popover，
    每项一行 `role="checkbox"`、即时 onChange、顶部「全选 / 全不选」、可选计数徽标；默认全勾 = 显示全部）。
  - **工作流库**：页头「全部来源 / 全部类型」由单选 `SelectMenu` 换成多选下拉；`filterWorkflows` /
    `filterPending` 的 `source`/`type` 单值改为 `sources`/`types` 勾选集合（全勾 = 该维不筛，等价旧「全部」；
    子集 = 只显示勾中；空集 = 该维什么都不显示）。模型标签筛选仍是单选。
  - **测试模型**：左栏原本只有树 + 搜索，新增「来源 / 用途」两枚多选筛选（`ModelTreeFacetBar`），
    按选中集合过滤树条目（`applyModelTreeFacets`，两维取交集），默认全勾、本地持久化（`comfyapp:model-test:tree-facets`），
    筛选把候选全藏起来时给「放宽筛选」的空态提示。
