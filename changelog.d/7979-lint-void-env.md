## Fixed

- `playwright.config.ts` 的 `void env;` 触发 oxlint `typescript(no-meaningless-void-operator)`，`pnpm run lint` 在干净主线上就退 1（`base-check` 复算为 `baseline-red`：本检出 1 / `origin/master` 1）⇒ 挡在所有人的 `ESLint 零警告` 那一格。`resolveE2eWorkers()` 把入参收窄后，`env` 只作为 `cpus` 缺省值的实参（`resolveLocalCpus(env)`）在用，删掉那行 `void`，并把「入参为什么留着」写进注释。
- 本条不是本 PR 引入的：`node scripts/gates/base-check.mjs pnpm run lint` 的复算证据见上；单独立一个 commit 收掉。
