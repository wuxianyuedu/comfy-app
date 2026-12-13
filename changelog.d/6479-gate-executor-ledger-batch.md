## Fixed

- **判据执行者台账补齐 `scripts/ci/ci-ga-verdict-*` 八份零件的 `notGates` 登记**
  （PR #6480 · GA `重档静态判据` 红）：`check-gate-executors.cjs` 报 8 处不一致 ——
  `ci-ga-verdict-attribution` / `-executor` / `-hints` / `-ids` / `-owner` / `-owners` /
  `-probe` / `-verdict` 既不在判据表里，也没在 `scripts/gates/.gate-executor-ledger.json`
  的 `notGates` 里登记「它是什么 + 为什么不是判据」。这八份都是模块件（被
  `ci-ga-verdict-readout.mjs` / `-status.mjs` 一族 import，自己不判任何东西的成败），
  按 §13.5.12 的口径登记即可，判据本体一条不动。

  `notGates` 一处顺手按 basename 排序（新增条目要插到中间，不然下次 diff 会重排一片）。
