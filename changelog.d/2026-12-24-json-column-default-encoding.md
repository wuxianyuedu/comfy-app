## Fixed

- JSON 列（`mode: "json"`）的字符串默认值改为 SQL 字面量（`sql\`'[]'\``/`sql\`'{}'\``）：此前 `.default("[]")`会在 Drizzle 插入省略该列时被再序列化一次，库里落成`"[]"`（带引号的字符串），读回即「字符串冒充数组」。涉及 `project`/`character`/`characterProfile`/`workshopSession`/`workshopDraft`/`production` 的 JSON 列；新增的读侧校验正好把这一形态识别为数据损坏。
- `src/lib/core/repository.test.ts` 的默认列断言改为读回即 schema 形状（数组），不再钉住双编码的字符串。
