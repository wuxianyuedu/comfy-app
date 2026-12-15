## Changed

- **拆文件第十七刀：`comfyui/workflow-subgraph-parse-graph.ts` 678 → 两份**。
  - `workflow-subgraph-parse-graph.ts`（223 行）：边界事实采集（`boundarySlotsByNode` /
    `parseSubgraphLinks` / `parseSubgraphSlots` 与三个共享 interface）。
  - `workflow-subgraph-parse-graph-build.ts`（570 行）：`buildSubgraphGraph`（API 图构建）
    与 `SubgraphGraphResult`，以及为守 `max-depth` 抽出的四个小步骤。

  方向单一：build 读边界事实，边界事实不回头。`workflow-subgraph-parse.ts` 的
  re-export 按新归属改指向，消费者 import 路径与出口面零改动。

## Fixed

- **四条挂账归零**：`max-lines`、`max-depth` 10 处（`collectProxyAuthorLabels` /
  `foldInputLink` / `foldOutputLinks` / `loadImagePreviewEntry` 四步，连同把两处嵌套 `if`
  并成单条判据）……`no-underscore-dangle` 1 处（官方 wire 键 `_meta` 改用常量键写入，
  读侧走本地 `titleByNode` 表，两头都不出现带下划线的标识符）、
  `typescript/no-unnecessary-condition` 9 处（裸 id / 输出项的 `?.`、恒真的 `!inp` 与
  `flags !== null`；`flags` 用 `?? {}` 兜空）。

  判据文案未改：抽函数只搬位置，注释与结论口径逐字保留。
