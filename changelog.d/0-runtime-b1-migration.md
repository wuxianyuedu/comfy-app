## Changed

- 公共运行时存量迁移第一批（B1 小域）：`scripts/lib` 三形态在 B1 域归零（18 份脚本全部迁移），全仓仍待迁 286 → 268 份；`argvSlice` 203 → 192、`stdoutWrite` 148 → 140、`spawnDirect` 81 → 73。
- 公共层 `lib/gate.mjs` 新增 `writeStdout`（原样 stdout 文本出口，不追加换行），供流式分片与 `--json` 等逐字输出迁移；`lib/runtime-metrics.mjs` 与 `scripts/README.md` 同步该出口口径。
- 直连 `child_process` 的 B1 脚本改走 `lib/proc.mjs` 的 `runGateStep`（保留超时、`stderr` 诊断与退出码语义）；`process.argv.slice(2)` 改走 `lib/cli.mjs` 的 `scriptArgs`；仅注释命中形态的三份脚本改写注释表述。
- 同步刷新 `scripts/gates/.scripts-runtime-ratchet-baseline.json` 与生成态 `scripts/lib/runtime-migration-plan.md`（基线只收紧）。
