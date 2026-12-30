## Added

- **本地可信增量校验入口 `pnpm verify:changed`**（别名 `pnpm check:changed`）：按改动面（含工作区）串跑四档，全部调既有执行者、不新立判定 —— format（`check-format.cjs --changed`）、lint（oxlint，旗标取自 `package.json` 的 `lint:oxlint`，目标换成改动面里的源码）、typecheck（`pnpm run typecheck`）、受影响用例（`run-affected-tests.mjs --changed-stdin`，`COMFY_AFFECTED_SEGMENT=affected`）。退出码三态 0 绿 / 1 有档红 / 2 没跑起来或改动面为空；每档默认 180s 墙钟预算，到点按「没跑起来」收。用法：`pnpm verify:changed [--changed <路径…>] [--no-tests] [--workers <n>] [--json]`。

## Changed

- **本地受影响用例默认并发收敛到 1**（`scripts/ci/ci-load.mjs` 的 `resolveAffectedWorkers`）：共享机 / Windows 上多 worker 的失效形态是 vitest 池 `Failed to start forks worker` / `Timeout waiting for worker to respond`，整批读成「未校验」。CI 侧（CNB / GA）按核折算一个数不改；人的显式出口 `COMFY_CI_MAX_WORKERS` / `COMFY_PRECOMMIT_MAX_WORKERS` 照旧优先。
- `pnpm work:status` 作为 `pnpm status:checkout` 的别名入口（同一实现）。
