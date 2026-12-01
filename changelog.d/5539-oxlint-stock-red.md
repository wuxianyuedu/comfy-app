## Fixed

- `lint` 档在 master 上有 9 条存量红（ISSUE #5539）：`#5531` 新增的
  `scripts/ci/ci-dependency-update-model.mjs` / `ci-dependency-update-pr.mjs` 与
  `tests/ci-dependency-update.test.ts` 撞上 `typescript/no-unsafe-*` 与
  `no-unsafe-type-assertion` 一族。改法是**收窄而不是压掉**：`JSON.parse` 出来的 `any`
  经 `~/lib/is-record` 的 `asRecord()` 收成宽松对象视图（复用既有出口，不另写守卫）、
  命名组逐字段判空、判别式联合按 `ok` 走 `flatMap` 收窄。同批补三条边界用例
  （`null` / 字符串行、`dependents` 里塞非对象、命名组对不上）。
