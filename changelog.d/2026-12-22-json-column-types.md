## Changed

- 52 个 SQLite `mode: "json"` 列全部挂上 `$type<JsonColumnType<"表.列">>`：读出的静态类型由 `src/server/db/json-columns.ts` 的 schema 推导，不再是 `unknown`；登记表用例同时校验每列都挂 `JsonColumnType`。
- 数据访问层写入 JSON 列前统一走 `parseJsonColumn` / `parseNullableJsonColumn` / `parseOptionalJsonColumn` 校验（非法形状带列名与行标识抛出，不落库），并补 `repository-production.test.ts` 的写入拒绝用例；`production.run`、`task.params`、`workflowTemplate` 等调用点同批收口。
- `llmConfig.extraModels` 按实际混合数组形状登记为数组 schema，`task.rawCli` 按行数组登记为字符串数组 schema；§19.3「每个 JSON 列一个读侧 schema」状态从待建改为硬闸。
