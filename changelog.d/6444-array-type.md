## Changed

- **「全规则档」B 批：`typescript/array-type` 整件清零**（577 处 / 116 份）。
  按预设口径 `default: "generic"`，把 `T[]` 统一改成 `Array<T>`；嵌套二维（`string[][]`）经两轮
  `--fix` 收敛成 `Array<Array<string>>`。`tsc --noEmit` 与全量 lint 均零报错。
- 挂账名单删 `array-type.mjs`，`LEDGERED_RULES` 16 → 15，`ZERO_RULES` 补登一条。

## Fixed

- `tests/build-fresh-checkout.test.ts`：reaper 拆件后仍只读入口那份，改为读整族文件。
- `tests/keepalive-watch-singleton.test.ts`：保活单例搬到 `lifecycle-keepalive-watch.ts`，判据改读整族。
- `scripts/gates/check-issue-refs.mjs`：`git ls-files` 补 `-c core.quotePath=false`（读路径的 git 调用，
  中文/emoji 文件名会被转义，ISSUE #2272 同一口径）。
- `.gate-executor-ledger.json` 摘掉已删除的 `array-type.mjs` 数据件登记。
