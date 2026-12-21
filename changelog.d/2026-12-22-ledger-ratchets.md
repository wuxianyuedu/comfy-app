## Fixed

- 豁免台账补上「只减不增 + 新增须签字」：`@ts-nocheck` 台账扫描面补上 `src` / `tools`（`src` 零容忍），相对 `origin/master` 新增条目须带 `movedFrom` 与 `movedIssue`，`--update` 同口径要求 `--moved-from` / `--moved-issue`。
- 覆盖率门槛表（`scripts/gates/coverage/thresholds-*.mjs`）进入 `check-gate-thresholds.cjs` 的扫描面，并由 `coverage-threshold-ratchet.cjs` 与主干逐键逐维度比较：任一维度下降须在 `scripts/gates/.coverage-thresholds-signed.json` 签字，否则阻断。
- 非空断言合法点登记键改为「文件 + 所在函数名 + 变量名 + 组下标」，同文件同名变量不再跨函数一刀放行；存量死登记清理。
