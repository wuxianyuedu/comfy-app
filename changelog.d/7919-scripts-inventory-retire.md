## Added

- **scripts 全量入口调用图盘点与只降不增规模基线**：`pnpm scripts:inventory`（`scripts/devtools/scripts-inventory.mjs`）从 `package.json` scripts、`.githooks/*`、`.cnb.yml`、`.github/workflows/*`、`tools/**` 与根级配置现算调用图，`tools/tools.registry.json` 只认 dispatch 目标；逐文件给出入口来源、调用者、所属链、用例、文档引用与最近修改日期（`--json` / `--report <路径>` / `--check`）。基线 `scripts/devtools/.scripts-inventory-baseline.json` 逐条登记独立工具与数据台账的存在理由，规模上限只降不增，`--check` 同时要求无真实调用者候选为零。契约用例 `tests/scripts-inventory.test.ts`。

## Removed

- 退役被 `affected-launch-junit-io.mjs` 覆盖的旧脚本 `scripts/affected-tests/affected-launch-junit.mjs`，及台账条目。
- 退役已由 `tests/ci-ga-trigger-map.test.ts` 接住的旧每日 YAML 真解析链：`scripts/ci/ci-actionlint.mjs` 与 `tests/ci-actionlint.test.ts`，并清理 `scripts/ci/ci-cache-slot.mjs` 注释与台账条目。
- 退役无调用者、无用例的一次性 spike 探针 `scripts/ci/probe-cnb-annotations.mjs` 与台账条目。
- 退役已完成的一次性迁移脚本 `scripts/db/migrate-artifact-taxonomy.mts`，并同步清理两份文档引用。
- 退役无调用者的 Windows 薄壳 `scripts/devtools/storage-root.ps1`、`scripts/gates/screen-audit.ps1`、`scripts/gates/screen-render.ps1`，跨平台对照表改为按需档的 `pnpm` 命令说明。
- 收敛重复的手动格式别名 `format:ratchet` / `format:reformat-guard`（底层脚本与钩子执行者不变）。

## Changed

- 盘点前实测（本次改动前）：`scripts/` 803 份 / 298625 行 / gates 218 份 / `package.json` scripts 162 个；本次退役并与 master 同步后的实测：801 份 / 298860 行 / gates 216 份 / 162 个（脚本数与 gates 数下降；行数/脚本命令数因 master 同期新增而高于盘点前快照，已按当前实测锁定为新的只降不增上限）。
