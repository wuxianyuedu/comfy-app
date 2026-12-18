## Changed

- **拆文件第四十六刀：`studio/ModelLibrary.tsx` 675 → 三份**。
  - `ModelLibraryListParts.tsx`（285 行）：**列表侧子组件** —— `ModelFolderNav`（目录导航）、
    `ModelListSkeleton`（列表骨架）、`ModelList`（列表）、`ModelRowLine`（行），以及行高常量
    `MODEL_ROW_H` 与行动作类型 `ModelRowActions`。
  - `ModelLibraryDetailParts.tsx`（183 行）：**详情侧子组件** —— `ModelDetailPanel`（详情面板）、
    `ModelDetailRow`（详情行）。
  - `ModelLibrary.tsx`（230 行）：主组件 `ModelLibrary`，从两部分件导入子组件。

  依赖方向单一：列表件依赖详情件（`ModelList` 渲染 `ModelDetailPanel`），详情件不反向；
  主组件依赖两部分件。为满足箭头函数不提升的 `no-use-before-define`，子组件按依赖顺序排列
  （`ModelRowLine` 在 `ModelList` 前、`ModelDetailRow` 在 `ModelDetailPanel` 前）。

## Fixed

- **十条挂账归零**：`max-lines` 1 份、`react/function-component-definition` 7 处
  （7 个组件全部改成 `const X = ({…}) => {…}` 形态）、`typescript/no-unnecessary-condition`
  1 处（详情面板的扫描时刻投影 —— `scannedAt` 是外部扫描数据、可空，按既有口径留守卫 + 行内理由）。

`unicorn/filename-case` 的两个新文件按 R1 的 PascalCase 组件约定登记进挂账（与同目录其它
PascalCase 组件同口径）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。渲染结构与调用方零改动。
