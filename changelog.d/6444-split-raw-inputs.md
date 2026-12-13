## Changed

- **拆文件第三刀：`src/lib/comfyui/workflow-detail-raw-inputs.ts` 733 → 三份**。按职责切，
  入口只留装配；`workflow-detail-raw.ts` 的 re-export 与所有消费方的导入路径不变。
  - `workflow-detail-raw-inputs.ts`（121 行）：`buildRawInputs` 只剩装配 —— 尺寸表一趟、
    逐节点调 `entriesForNode`、收尾调富化。
  - `workflow-detail-raw-node-entries.ts`（358 行）：单个原始节点的四段 —— 旧配对（兜底）、
    顺序表配对、逐输入成条目（widget 值 / multiline / 作者名回填）、LoadImage 预览条目。
  - `workflow-detail-raw-proxy.ts`（428 行）：子图封装的 `proxyWidgets` 富化、边界 pin
    作者名表、`isUuidLikeClassType` / `isWrapperAliasSlot`；内联的两段（内部节点建索引、
    COMBO 候选那一趟）抽成模块级函数，嵌套从 5 降到 3。
- 判据与文案逐字未改。旧配对的「哨兵槽」判据（`widgets_values` 比带控件的输入多才跳格）
  与顺序表启用的条件（旧配对没吃满 / 一个都没配上）按原逻辑精确搬过去，没有换口径。
- `oxlint` 挂账名单：`max-depth` 的 6 处、`max-lines` 的 1 条、`no-shadow` 的 1 处从
  `workflow-detail-raw-inputs.ts` 摘掉（规则回到判决面）；`no-unnecessary-condition` 的 13 处
  与 `no-underscore-dangle` 的 9 处随代码搬到新文件（总数不变，名单改路径：13 → 1 / 3 / 9）。
- `await` 全部仍落在 for 循环里，三处新增的调用点按既有口径补了 `no-await-in-loop` 的
  行内禁用与理由（顺序依赖，不是可并行的集合）。
