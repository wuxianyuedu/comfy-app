## Changed

- **拆文件第十八刀：`studio/workflow-library/WorkflowLibraryList.tsx` 776 → 三份**。
  - `workflow-library-list-state.ts`（136 行）：本地记忆层 —— 布局 / 视图 / 收藏 / 置顶 /
    最近这五口的 storage 键、读回纯函数，以及把它们收成 controller 的 `useWorkflowListUiState`。
  - `WorkflowLibraryListParts.tsx`（254 行）：纯呈现件 —— 视图切换工具栏（`WorkflowListToolbar`）、
    网格视图（`WorkflowGridView`）、树的分支行（`WorkflowTreeBranchRow`）、树的键盘导航
    （`handleTreeKeyDown`）。
  - `WorkflowLibraryList.tsx`（425 行）：入口组件本身 —— 行数据装配、虚拟滚动、拖拽与
    树 / 网格两种排布的取舍。

  方向单一：入口消费 controller 与呈现件，呈现件不回头读入口。`WorkflowLibraryList` 的出口名
  与 props 契约零改动，调用方 import 路径不变。

## Fixed

- **三条挂账归零**：`max-lines` 1 份；`curly` 11 处（拆后三份都 ≤400 行，加花括号不再撞 R5
  收缩棘轮）；`typescript/no-unnecessary-condition` 3 处（`taskType` 恒为 `string` 的两处 `??`
  兜底、`fileErr` 有 `= null` 默认值之后多余的那处 `!== undefined`）。
- **顺带清 `react/function-component-definition` 4 处**：四个内部组件（工具栏 / 网格 / 树行 /
  入口）改成 `const X = ({…}) => {…}` 形态，与先拆出的呈现件同形。
- `filename-case` 1 处按既有裁决登记：`WorkflowLibraryListParts.tsx` 要 PascalCase（R1 组件文件
  命名），而 `filename-case` 要 kebab —— 两条规则在组件文件上互斥，照既有清单落账。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
