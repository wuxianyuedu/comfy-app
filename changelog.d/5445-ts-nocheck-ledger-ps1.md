## Fixed

- `@ts-nocheck` 台账这一档最初只登记进 `scripts/gates/quality-gate.mjs` 的 `GATES`，漏了
  同一份门禁表的另一个宿主 `scripts/gates/quality-gate.ps1` —— `tests/ps1-consistency.test.ts`
  的「两侧的门禁名集合一致」当场判红（PR #5543 的 CI 现场：`受影响用例` 一格 1 failed，
  `expected [ 'bundleBudget', …(15) ] to deeply equal [ 'bundleBudget', …(16) ]`，差的就是
  `tsNocheckLedger`）。现在 `.ps1` 侧补齐三处：`Mode` 用法行、`param` 的 `ValidateSet`、
  `$Blocks` 里的门禁块（紧跟 `envContract`，与 `.mjs` 同序），`Run = $true` 与 `.mjs` 的
  「在 `all` 里」对齐。漏一侧的后果正是这条防线要拦的形态：Windows 上
  `-Mode tsNocheckLedger` 报「参数不在可选集合内」，Linux 上 `check:all` 悄悄多跑一档。
