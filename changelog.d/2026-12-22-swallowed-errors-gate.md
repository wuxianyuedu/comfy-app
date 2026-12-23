## Added

- **吞异常有判据**：新增 `scripts/gates/check-swallowed-errors.cjs` 并挂进 AST 聚合档。对 `src/**`（非测试）的每个 `CatchClause`，块内满足任一即通过：含 `throw`、含日志 / 上报出口的调用（`LOG_SINK_PATTERNS` 唯一名单）、含 `catch-ignore: <理由 ≥ 12 字>` 标记注释、或有语句且向调用方 `return` 错误值；三种都不满足即红。`--staged` 只判与新增行有交集的 catch 块，全量档 / `--report` 只出读数恒退 0；`--with-tests` 把测试文件单列读数。
- **存量定性**：`src` 与 `tests` 里只有注释的 catch 块把原注释转成固定形状的 `/* catch-ignore: <理由> */` 标记（短注释补全到 ≥ 12 字，测试清理夹具理由注明清理语义）。
- `gate-scan-read.cjs` 抽出共享 `stagedAddedLinesByFile()`（合并提交中按 `MERGE_HEAD` 取基准），`check-function-complexity.cjs` 改用同一实现；阈值 `MIN_REASON_CHARS = 12` 进 `.gate-thresholds.json`，§19.3 与 14 章 E9 同步。
