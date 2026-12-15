## Fixed

- **lint 扫描面不再静默丢掉根目录 `*.config.*`（ISSUE #5573）**：`package.json` 的 `lint:oxlint` 末尾 `*.config.{js,mjs,cjs,ts}`（裸名 oxlint 不展开、不报错）改成 `./*.config.{js,mjs,cjs,ts}`，根目录 `next.config.js`/`postcss.config.js`/`drizzle.config.ts`/`oxlint.config.ts`/`oxlint.parity.config.mjs`/`playwright.config.ts`/`vitest.config.ts` 真正被扫（实测 3384 文件）；同批把 `next.config.js:48` 那条一旦被扫到就退 1 的**死 `oxlint-disable-next-line`** 处置掉（`spawnSync` `stdout ?? ''` 本就不需要 `no-unnecessary-condition` 豁免，保留为普通注释）；新增 `tests/lint-scan-covers-root-config.test.ts`。
