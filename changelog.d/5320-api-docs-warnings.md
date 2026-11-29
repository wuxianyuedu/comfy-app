## Fixed

- 每日档「API 文档生成与自检」红（ISSUE #5320）：`CoverageShot`（`src/lib/workshop/coverage.ts`）与
  `ShotWithParams`（`src/server/film/audio-task.ts`）是私有类型，却被导出函数签名引用，typedoc 报
  「referenced ... but not included in the documentation」两条 warning ⇒ 判据按「JSDoc 漂移 / 收不进文档的符号」
  退 1。两处改为导出并补中文 JSDoc，随函数签名进 API 文档；判据与产物形态一字未改。
