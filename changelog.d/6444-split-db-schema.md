## Changed

- **拆文件第二十七刀：`server/db/schema.ts` 815 → 三份**（沿用本目录既有的「拆分件 + 末尾
  `export *`」口径）。
  - `schema-llm.ts`（247 行）：模型与内容目录八表 —— LLM 配置 / 供应商 / 远端模型目录 /
    技能，以及成片项目与镜头、审计日志。
  - `schema-workshop.ts`（160 行）：工坊四处持久化表 —— MCP 会话 / 草稿 / `production` 主体 /
    资产。
  - `schema.ts`（430 行）：Better Auth 与用户侧基础表、四对 `relations`、行类型推断，以及
    各拆分件的原样再导出。

  表名、列形态、索引与 FK 一字未动；`~/server/db/schema` 的导入面与 `drizzle-kit push` 的
  导出面均无损（拆件里 `export *` 转出，本文件另需 `import` 一次才能在自己的 `relations` /
  `InferSelectModel` 里按名字引用 —— `export *` 只转出、不入作用域）。

## Fixed

- **一条挂账归零**：`max-lines` 1 份。
- 判据跟着代码走：`scripts/docs/doc-facts.cjs` 的 `db.tables.count` 是「逐份点名」的清单，
  拆出两份新 schema 后同批补进去（否则「现场计数」会比真实表数少 12 张，文档照着它改反而改错）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
