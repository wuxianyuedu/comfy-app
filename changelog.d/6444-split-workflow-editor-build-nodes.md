## Changed

- **拆文件第五十三刀：`studio/workflow-editor/workflow-editor-build-nodes.ts` 654 → 两份**。
  - `workflow-editor-build-boundary.ts`（303 行）：**边界构建层** —— Z 层级常量、
    `GraphEntry` / `BoundaryPin` 类型、`buildBoundaryPinNode` / `buildBoundaryGroup`、
    `layoutBoundaryPins`，以及布局常量。
  - `workflow-editor-build-nodes.ts`（376 行）：`buildInitialNodes` 主体，从边界构建层导入
    `layoutBoundaryPins` 与层级常量，并按原路径转出边界构建层的公开符号。

  依赖方向单一：`buildInitialNodes` 读边界构建层的 `layoutBoundaryPins` 与常量，边界层不回头。

## Fixed

- **五条挂账归零**：`max-lines` 1 份、`typescript/no-unnecessary-condition` 4 处
  （`pin.name ?? ""` 的死兜底、`pin.pos.length >= 2` 在已收窄类型上的恒真、
  `bl.kind === "input"` 的重复比较、`savedPositions !== null/undefined` 在非空类型上的恒假）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
