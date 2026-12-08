## Fixed

- 侧栏收缩态选中不再叠「外 32px 紫框 + 内 28px 紫框 + 左竖线 + 焦点环」：有打开态胶片的项在折叠档只保留胶片上的 `selection-edge` 框，外层 `data-active:shadow` 与 `::before` 竖线淡出；未打开页签的项仍保留原框 + 竖线。全局导航项与项目行同口径（#6282）。
- 外层按钮 transition 补 `box-shadow` 与胶片 150ms 过渡对齐；移除失效的折叠档 `before:z-10`；同步 `AppShell.sidebar-open-state.test.tsx` 单一线索 + 未打开项保留用例。
