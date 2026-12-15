## Changed

- **拆文件第十五刀：`comfyui/raw-overrides.ts` 807 → 三份 + 入口**。
  - `raw-overrides-shapes.ts`（129 行）：JSON 宽松视图、节点 / 子图身份的 zod 形状、
    覆盖项与节点类型，以及子图定义查表 `subgraphDefs`。
  - `raw-overrides-node.ts`（250 行）：`resolveRawNode`（顶层 id / `宿主:内部` 链 /
    旧数据裸 id 三种形态）、具名控件的 `widgets_values` 槽位换算（含 seed 哨兵）、
    读侧的图内默认值。
  - `raw-overrides-subgraph.ts`（294 行）：wrapper 覆盖同步到内层节点 + 抵消 comfy-cli
    提升控件回写的宿主数组漂移。
  - `raw-overrides.ts`（215 行）：`applyRawOverrides` / `applyApiOverrides` /
    `coerceApiInputValue`，其余出口原样转出。

  形状契约单独立一份是因为入口要按宿主链下钻子图、子图同步又要认同一个定义表 ——
  两边都从叶子取，谁都不用回头引用谁。调用方导入路径与导出面零改动。

## Fixed

- **两条挂账归零**：`max-lines`（807 行 → 215 行）、`typescript/no-unnecessary-condition`
  9 处（`inp?.widget` 那一族在 `RawUiNode.inputs` 上恒非空；`inputs[i]` 的索引访问
  受 `noUncheckedIndexedAccess` 影响仍保留 `?.`，`neutralizePromotedHostDrift` 的
  `raw === null || raw === undefined` 被 `typeof raw !== "object"` 覆盖）。
