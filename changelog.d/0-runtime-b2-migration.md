## Changed

- 公共运行时存量迁移第二批（B2 六域）：`db`、`affected-tests`、`build`、`ship`、`docs`、`platform` 共 50 份脚本的三形态（`spawnDirect` / `stdoutWrite` / `argvSlice`）归零；全仓仍待迁 268 → 218 份（待迁移面 218 份，干净 469 份，总扫描面 687 份），三形态基线 `spawnDirect` 73 → 61、`stdoutWrite` 140 → 99、`argvSlice` 192 → 160。
- `lib/gate.mjs` 的 `writeStdout` 返回底层流的写入受理结果（支持可选 flush 回调），承接提交脚本里「写完后才退出」的既有语义，同时不触发 void 表达式判据。
- 直连 `child_process` 的 B2 脚本改走 `lib/proc.mjs` 的 `runGateStep`（保留超时、`maxBuffer`、stderr 诊断与退出码语义）；`process.argv.slice(2)` 改走 `lib/cli.mjs` 的 `scriptArgs`；仅注释命中形态的若干脚本改写注释表述。
- 同步刷新 `scripts/gates/.scripts-runtime-ratchet-baseline.json` 与生成态 `scripts/lib/runtime-migration-plan.md`（基线只收紧）；并适配三处运行时判据与 `merge-changelog` 临时仓夹具的传递依赖。
- `db/db-schema-state.mjs` 迁移后静态 import `lib/gate.mjs` 使其进入编排器的相对 import 闭包，两份 standalone 白名单同步登记 `lib/gate.mjs`（`RUNTIME_SCRIPTS` 与 `ALLOWED_SCRIPTS` 保持同源）。
