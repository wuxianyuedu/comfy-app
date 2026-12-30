## Changed

- **项目列表与项目产出不再静默截断**：`project.list` 返回 `{ items, total, hasMore }` 并支持 `offset` / `take`；`project.outputs` 支持 `offset` 并返回 `total` / `hasMore`。产出面板在命中上限时显示「仅显示最近 N 条，共 M 条」并提供「加载更多」，CLI 与 e2e 项目列表解析兼容新旧两种回包形状。
