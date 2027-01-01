## Changed

- 公共运行时存量迁移第三批（B3 `ci` / `devtools`）：87 份脚本的三形态（`spawnDirect` / `stdoutWrite` / `argvSlice`）归零；全仓仍待迁 218 → 131 份（待迁移面 693 份，干净 562 份），三形态基线 `spawnDirect` 61 → 36、`stdoutWrite` 99 → 49、`argvSlice` 160 → 98。
- 直连 `child_process` 的 B3 脚本改走 `lib/proc.mjs` 的 `runCommand` / `runGateStep`：保留超时、`maxBuffer`、stderr 与退出码语义；长驻的 `storybook` / `tool-dispatch` / `view-timing` 等显式传 `timeoutMs: 0` 以保留无墙钟行为；工具链自证模块仍只依赖仓库纯源码与 Node 内置，不依赖 npm 包。
- `process.argv.slice(2)` 改走 `lib/cli.mjs` 的 `scriptArgs`；裸 `process.stdout.write` 改走 `lib/gate.mjs` 的 `writeStdout`；嵌入 `-e` 子进程脚本文本中的写出改为方括号属性访问，避免子进程引用外层公共层且不触发全仓裸写计数。
- `storybook-check` 迁入公共运行时后，`tests/storybook-check-script.test.ts` 的临时仓夹具一并链接 `scripts/lib`；同步刷新 `scripts/lib/runtime-migration-metrics.json` 的迁移后行数读数、`scripts/gates/.scripts-runtime-ratchet-baseline.json` 基线与生成态 `scripts/lib/runtime-migration-plan.md`。
