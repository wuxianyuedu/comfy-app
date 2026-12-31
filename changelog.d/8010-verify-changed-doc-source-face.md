## Fixed

- **`pnpm verify:changed` 的 docs 档触发面补上「权威源面」**：此前只收文档侧
  （`docs/**` / `README.md` / `AGENTS.md` / `CHANGELOG.md` / `docs/reference-facts.md` /
  `package.json` / `.githooks/pre-commit`），而 `doc:check` 的事实是从**源码与配置**现读的
  —— 只改权威源（如给 `src/server/db/schema-workshop.ts` 加一张表）就能把它判红，而本地
  那一档按面跳过 ⇒ 四档全绿、提交 / 平台被拦。现在 docs 档按「文档面 ∪ 权威源面」判定，
  判据本身一字未改，只改「谁触发它」。
- **触发面搬进 `scripts/docs/doc-check-face.mjs`**（`DOC_FACE` / `DOC_SOURCE_FACE` /
  `READING_TABLE_FACE` 与 `faceHits` / `docFaceHits`）：面是声明式清单（像
  `fixed-gate-input-faces.mjs` 的 `INPUT_FACES`），由 `tests/verify-changed.test.ts` 逐条
  断言「至少命中一个被跟踪路径」；搬出来是为了让已超 R5 推荐规模的 `verify-changed.mjs`
  不再增长。权威源面逐条对上 FACTS 现读的路径：`tauri.conf.json`、`.env.example`、
  `scripts/app-port.mjs`、`src/lib/endpoints.ts`、`docs/product/feature-catalog.md`、
  `src/server/db/schema*.ts`、`src/lib/media/output-layout.ts` / `output-paths.ts`、
  `tools/scripts/start-shadcn-registry.ps1`、`.gitignore`、`scripts/**`。
- 判据（`tests/verify-changed.test.ts`）：权威源面清单对上 FACTS 面、每条面至少命中一个
  被跟踪路径、面判定（权威源命中 / 与 `doc:check` 无关的 `src/**` 不命中）、按面跳过，
  以及「给 schema 加一张表 ⇒ docs 档真的跑、非 0 并点名 `db.tables.count`」。
- 台账与文档同步：`scripts/gates/.gate-executor-ledger.json` 增 `doc-check-face.mjs` 的
  notGates 条目并改 `verify-changed.mjs` 的描述；`README.md` 与
  `docs/guides/DEV-QUERIES.md` 的 `verify:changed` 一句改为「docs 档在文档面或权威源面
  命中时跑」。
- **迁移账与按域待迁移清单随本次收行 / 合并刷新**：`scripts/lib/runtime-migration-metrics.json` 的
  `after.totalLines` 6965 → 6926（`verify-changed.mjs` 把触发面搬进 `doc-check-face.mjs` 后少了
  39 行，`countMigrated()` 现算比对当场红）；`scripts/lib/runtime-migration-plan.md` 由
  `check-scripts-runtime-ratchet.cjs --write-plan` 重生成（待迁移面 663 → 664 份，新增的
  `scripts/docs/doc-check-face.mjs` 进了面）。
