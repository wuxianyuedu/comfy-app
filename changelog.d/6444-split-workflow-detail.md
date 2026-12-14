## Changed

- **拆文件第十一刀：`comfyui/workflow-detail.ts` 868 → 三份**。
  - `workflow-detail-model.ts`（173 行）：下发形状 `WorkflowDetailFull` 一族 +
    `isWorkflowDetailFull` / `parseWorkflowDetailJson` / `requireWorkflowDetailJson` /
    `parsePositionsColumn`（纯数据、无 IO）。
  - `workflow-detail-json.ts`（345 行）：详情 JSON 的构建。
  - `workflow-detail.ts`（379 行）：缓存失效、节点类收集、`buildWorkflowDetailFull` /
    `buildSubgraphDetail`，公开面原样转出。

## Fixed

- `no-unnecessary-condition` **4 处归零**：`raw.nodes` / `definitions.subgraphs` 在收窄处已保证
  非空，去掉多余的 `?.`；一处 `!n ||` 恒假判断删掉。
- `max-lines` 1 条、`no-underscore-dangle` 1 处（`_meta`，改路径到 json 件）。
- `theme-colors` 豁免表按新路径改登记（「类别色兜底 `#3b3b3b`」）。
