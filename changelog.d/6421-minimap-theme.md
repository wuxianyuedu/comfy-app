## Fixed

- **画布小地图（MiniMap）背景随 light / dark 主题收口**（#6421）：
  新增 `--color-canvas-minimap-bg` 语义 token（浅色 `#f6f7f9` / 深色 `#0a0a0b`，
  与 `--color-canvas` 同档），`.react-flow__minimap` 将 React Flow
  `--xy-minimap-background-color` 与 `background-color` 指向它，不再回落到默认纯白。
  项目画布与工作流画布共用同一规则；`maskColor` / `nodeColor` 不变。
  新增 light / dark token、CSS 线接与组件 props 回归；项目画布深色 / 浅色真实浏览器
  `getComputedStyle().backgroundColor` 分别为 `rgb(10, 10, 11)` / `rgb(246, 247, 249)`，
  不再是 `rgb(255, 255, 255)`。
