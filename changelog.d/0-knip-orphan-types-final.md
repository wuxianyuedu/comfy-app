## Changed

- **收尾 #7877「孤立死类型」边界的最后 2 个真死类型**：`src/lib/workshop/types.ts` 的 `StageStatus`（原消费方 `PipelineStage` 已清理）、`src/lib/log/runtime-log-pack.server.ts` re-export 行里未被消费的 `RuntimeLogFileName`（含其 import）。经 knip 五维度 + 全仓词频 `≤1` 交叉核验，地基层「全仓仅声明处出现」的孤立死类型至此归零；`ReviewScoreAnchor` / `ReviewRubricDimension` 因是内部 schema 在 typedoc 文档链的唯一引用出口保留。
- 边界的判据侧已由 knip 五维度只读盘点 + `ignoreExportsUsedInFile: true` 覆盖，存量逐批清理继续；`check-dead-exports.cjs` 收编到 knip 的硬闸动作见 #7909。
