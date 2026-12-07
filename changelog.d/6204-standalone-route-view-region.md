## Fixed

`design:audit:render` 的 standalone 路由内容区不再被误判成 shell（#6204）：`/settings` / `/models` / `/ui-kit` / `/workshop` 的页面根节点补 `data-view`（settings/workshop 用 `contents` 包裹，不改布局），`regionOf` 按现有的 `[data-view]` 判据即可把内容算作「本屏」。`settings` 屏的几何读数从「本屏 0 · 外壳共享 5 组 / 21 处」变为「本屏 5 组 / 21 处 · 外壳共享 0 / 0」；uiKit 的 2 组 / 3 处也归回本屏。`screen-render-page` 补 standalone `data-view` 的归属用例。
