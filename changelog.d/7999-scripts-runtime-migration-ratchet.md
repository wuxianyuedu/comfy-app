## Added

- **`scripts/lib` 公共运行时迁移棘轮**（`scripts/gates/check-scripts-runtime-ratchet.cjs`，D 组钩子步骤「脚本公共运行时迁移棘轮」）：三条形态（直连 `child_process` / 裸 `process.stdout.write` / 自取 `process.argv.slice(2)`）的命中份数记在 `scripts/gates/.scripts-runtime-ratchet-baseline.json`，只降不增；**迁移账之外的新脚本**再出现这三条形态即红（棘轮挡不住「删旧添新」的对穿）。`--update` 只许收紧、拒涨，`--init` 只用于首次落地，旗标写错退 2。
- **迁移读数的现算口径**（`scripts/lib/runtime-metrics.mjs`）：三条形态的正则、待迁移面（`scripts/` 下 `.mjs`/`.cjs`，不含 `scripts/lib/**`）、按域待迁移清单、迁移账的六条量法都只有这一处。`scripts/lib/runtime-migration-metrics.json` 的 `after` 半边改为由它现算（`tests/scripts-lib-runtime.test.ts` 逐条比对）——手写的数只有过期或被随手改两种下场。
- **按域待迁移清单**（`scripts/lib/runtime-migration-plan.md`）：由 `--write-plan` 从现算读数生成，按域分组（`gates` 115 / `ci` 44 / `devtools` 43 …），用例核它与现算一致。
- **`scripts/README.md` 的「公共运行时」一节**：8 个模块的职责与入口表、一份判据脚本最小骨架范例、三条约束（新脚本不许自建 / 存量只降不增 / 按域推进）与四条命令。同时修正 `lib/` 的份数（9 → 39）。

## Changed

- **`lib/cli.mjs` 新增 `scriptArgs()`**：`process.argv.slice(2)` 这一句在脚本里各写一遍，就是 argc 读取口有多少份的计数。12 份已迁移脚本全部改用它 ⇒ 迁移账里的 `argv` 一格从 **10 归零**（首轮迁移时 `rust-coverage` 与 `check-deps-freshness` 各补写了一行，读数从 9 涨到 10；这就是那次「为什么涨」的答案，口径记在 `runtime-metrics.mjs`）。
- **新基线进「手改抬数」归属审计表**：`scripts/gates/.scripts-runtime-ratchet-baseline.json` 补登记为 `self-test`（`tests/scripts-runtime-ratchet.test.ts` 的真仓读数 ⇄ 基线逐条对账就是它的执行者）—— `tests/baseline-tamper-audit.test.ts` 按磁盘现算核「点号 JSON 无漏无双」，新落一份账而不登记当场红。
