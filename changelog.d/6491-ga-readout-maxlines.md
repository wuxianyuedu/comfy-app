## Fixed

- **CI：`ci-ga-verdict-readout.mjs` 越过全规则档 `max-lines`（400 行）⇒ PR 主列判红（ISSUE #6491 · PR #6487 现场）**：GA 侧 `typecheck-db-format` 那一格跑 `pnpm run lint`，报 `scripts/ci/ci-ga-verdict-readout.mjs:771:2: File has too many lines (402)` —— 该文件在 master 上已经是 403 行（非空非注释），而这个文件**不在** `scripts/lib/oxlint-full-ruleset-stock/max-lines.mjs` 的存量挂账名单里。于是判据本身没错、红也不是本 PR 带来的：任何人推 PR 都会撞上它（本 PR 只是最早撞上的那一笔）。修法是把「人读读数与话术」那一层（`attributionLines` / `errorLogsHint`）切到同族模块 `scripts/ci/ci-ga-verdict-lines.mjs`，主文件原样再导出、既有 import 逐字不变；判据与轮询链一行未动，退码一个字不改。同时补登判据执行者台账（新模块是模块件）。
