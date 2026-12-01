## Fixed

- `@ts-nocheck` 此前是本仓唯一一条「新增即豁免」的通道：写一行，整份脚本从类型判决面上消失，
  不红、不计数、不需要理由（立案时实测 103 份，其中 6 份光秃 —— 含 `pnpm doc:check` /
  `pnpm doc:render` 的执行者自己）。新增判据 `scripts/gates/check-ts-nocheck-ledger.cjs` 与台账
  `scripts/gates/.ts-nocheck-baseline.json` 做**双向对账**：清单外新增 ⇒ 红、台账里有而源码里
  没有了 ⇒ 红、任一条目没有可读理由（12 字下限 + 占位说法不算）⇒ 红。进 `.githooks/pre-commit`
  的 D0（纯读文件，< 0.3s）、`pnpm check:all` 的 `tsNocheckLedger` 与 GA `pr-gate.yml` 静态格。
  那 6 份光秃的补上了可读理由；台账**不记份数**（份数由判据每次现算，记进去就是第二份会漂的
  副本），只记每份属于哪一类与它凭什么还进不了类型面。
