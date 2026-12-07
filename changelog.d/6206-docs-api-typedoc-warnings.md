## Fixed

GA 每日档「API 文档生成与自检」恢复绿（#6206）：typedoc 的 7 条 warning 收口——4 个只在公开签名里出现的私有类型（`CpuTimesLike` / `OnlineCopyOrigin` / `OnlineCopyResult` / `ZipEntry`）登记进 `typedoc.json` 的 `intentionallyNotExported`（不为文档面反过来导出内部类型）；私有词表 `NETWORK_ERROR_TRANSLATIONS` 走 `externalSymbolLinkMappings`；`pnpm-resolve.ts` 里两处指向私有属性 / `scripts/` 实现的 `{@link}` 改为纯代码文本。`pnpm run docs:check` 现为 0 errors / 0 warnings，4232 份产物自检通过。

同批：master 上 `check-gate-thresholds.cjs` / `check-ts-nocheck-ledger.cjs` 新增的三处 `git ls-files` 调用补 `-c core.quotePath=false`，恢复 `tests/git-path-quoting.test.ts` 的判据（否则本 PR 的 test-gates 会被这条基线红拦住）。
