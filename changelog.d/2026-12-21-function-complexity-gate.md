## Added

- **函数复杂度判据（改动面）**：新增 `scripts/gates/check-function-complexity.cjs` 并进 AST 聚合档（`run-ast-gates.cjs` 的 GATES 表）：改动到的函数 **圈复杂度 > 15 / 嵌套深度 > 4 / 参数 > 5** 即红（阈值与 `.gate-thresholds.json` 同批）——只判与本次暂存新增行相交的函数，全量档只出分布读数（全仓 16172 个函数：圈复杂度 P50 1 / P95 9 / P99 20 / 最大 89，> 15 的 300 个；嵌套最大 4、参数最大 5）。自测 `tests/check-function-complexity.test.ts`；规范 §19.3 对应行状态改为「硬闸（改动面）」。
