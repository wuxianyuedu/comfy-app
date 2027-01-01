## Changed

- 公共运行时存量迁移第四批（B4 `gates`）：115 份判据脚本的三形态（`spawnDirect` / `stdoutWrite` / `argvSlice`）归零；全仓仍待迁 131 → 16 份（待迁移面 700 份，干净 684 份），三形态基线 `spawnDirect` 36 → 9、`stdoutWrite` 49 → 10、`argvSlice` 98 → 5。
- 判据里直连 `child_process` 的执行改走 `lib/proc.mjs` 的 `runCommand` / 既有 `runGateStep`：显式 `echo: false` 保持机器可解析输出，`timeout` 改 `timeoutMs`、`maxBuffer` / `input` / stdio 逐项保留；`claimed-file-retirement` 的字节流路径改用 `stdoutBytes`，避免中文多字节内容被解码后按字节切错位。
- `process.argv.slice(2)` 改走 `lib/cli.mjs` 的 `scriptArgs`，裸 `process.stdout.write` 改走 `lib/gate.mjs` 的 `writeStdout`；超 500 行基线的判据以等量删减头部注释空行 / 紧邻块保住不增长；`check-gate-repo-boilerplate` 的扫描正则与判据注释改写为不含旧直连形态字面量、仍命中原有模板。
- 临时仓夹具同步补公共运行时依赖：`tests/ps1-consistency.test.ts` 复制 `scripts/lib` / `scripts/launcher-core` / `src/lib/process`，`tests/check-ui-customizations.test.ts` 复制 `scripts/lib/cli.mjs`；刷新 `scripts/lib/runtime-migration-metrics.json` 的迁移后读数、`scripts/gates/.scripts-runtime-ratchet-baseline.json` 基线与生成态 `scripts/lib/runtime-migration-plan.md`。
