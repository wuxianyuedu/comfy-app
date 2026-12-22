## Added

- 新增 `src/server/db/json-columns.ts`：SQLite 52 个 `mode: "json"` 列的读侧 Zod schema 登记表（`表.列` 为键）与统一 `parseJsonColumn` / `serializeJsonColumn` 校验出口；`tests/json-column-registry.test.ts` 扫描 schema 文件与登记表键双向对账，并钉住非法读/写形状被拒。
