## Fixed

- **CI：`ci-ga-verdict-readout.mjs` 越过全规则档 `max-lines`（400 行）⇒ PR 主列判红（ISSUE #6491 · PR #6487 现场）**：GA 侧 `typecheck-db-format` 那一格跑 `pnpm run lint`，报 `scripts/ci/ci-ga-verdict-readout.mjs:771:2: File has too many lines (402)` —— 该文件在 master 上已经是 403 行（非空非注释），而这个文件**不在** `scripts/lib/oxlint-full-ruleset-stock/max-lines.mjs` 的存量挂账名单里。于是判据本身没错、红也不是本 PR 带来的：此后任何人推 PR 都会撞上它。修法是把「判红了、日志去哪取」那条话术切出去：`errorLogsHint` 移进 `scripts/ci/ci-ga-verdict-hint-logs.mjs`，主文件原样再导出、既有 import 逐字不变；判据与轮询链一行未动，退码一个字不改。判据执行者台账补登这一份模块件。
