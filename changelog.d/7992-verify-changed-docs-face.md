## Fixed

- **`pnpm verify:changed` 补上文档面：改动命中 `docs/**` / `README.md` / `AGENTS.md` /
  `docs/reference-facts.md` / `CHANGELOG.md` / `package.json` / `.githooks/pre-commit`
  时增跑 `check-doc-references.cjs`（= `pnpm doc:check`）；改动命中 `AGENTS.md` 那张改动范围表
  或它的数据源（`scripts/docs/doc-reading-map.mjs` / `doc-reading-table.mjs`）时加跑
  `doc-reading-table.mjs --check`。此前这两档不在入口里，只改文档的改动四档全绿、提交时被
  D0 / 平台拦下（`pnpm verify:changed` 自称「本地可信增量校验」却漏了文档面）。
  两档各自带「按面未触及跳过」的读数（跳过不冒充判过），失败走既有三态退码、并入合计码。
- 判据（`tests/verify-changed.test.ts`）：面判定命中 / 跳过、「文档面干净 ⇒ 退 0」、
  「新增未登记规范文档 ⇒ 非 0 并点名该文件」、「手改 AGENTS.md 改动范围表 ⇒ 退 1」，
  以及 `main()` 里两档各自的独立语句。
- 台账与文档同步：`scripts/gates/.gate-executor-ledger.json` 的 `verify-changed.mjs` 条目、
  `README.md` 与 `docs/guides/DEV-QUERIES.md` 的 `verify:changed` 描述。
