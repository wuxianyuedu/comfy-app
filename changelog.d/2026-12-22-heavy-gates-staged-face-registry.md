## Added

- 新增 `tests/heavy-gates-staged-face-registry.test.ts`：把钩子里带 `--staged` / `--changed` 的 26 条判据与平台重档形态做成期望表（全量 / `--changed` / `--offline` / `--all` / 基线区间 / `not-judged`），新增带旗标判据不登记即红，且核平台 argv 不带 `--staged` / `--changed`。
