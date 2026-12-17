## Changed

- **拆文件第四十刀：`studio/queue/QueueMonitorView.tsx` 721 → 两份**。
  - `QueueMonitorViewParts.tsx`（348 行）：**三个子区块组件** —— `RunningCard`（在线跑动富卡）、
    `QueueListSections`（排队 / 最近两段列表分区）、`QueueRunningSection`（跑动中分区）。
  - `QueueMonitorView.tsx`（398 行）：主视图本体（`memo` 包装的 `QueueMonitorViewInner`），
    从 parts 文件导入三个子区块。

## Fixed

- **四条挂账归零**：`max-lines` 1 份、`react/function-component-definition` 4 处
  （四个组件全部改成 `const X = ({…}) => {…}` 形态；主视图按既有口径「先命名箭头、再 memo 包」，
  保住显示名）。

`unicorn/filename-case` 的新文件 `QueueMonitorViewParts.tsx` 按 R1 的 PascalCase 组件约定
登记进挂账（与同目录其它 PascalCase 组件同口径）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。渲染结构与调用方零改动。
