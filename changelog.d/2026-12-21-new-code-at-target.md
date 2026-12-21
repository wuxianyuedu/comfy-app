## Changed

- **新代码按目标值判、存量只减不增**：`check-function-length.cjs` 在硬闸 400 行之外加第二把尺——新写的函数（合并基线上对不到同名同位次）超过 200 行即阻断；合并基线里已超过 200 行的函数被本次改动碰到时不得比基线更长（函数级增长棘轮：基线由同一扫描器在 `git show <base>:<file>` 上现算，函数按「文件 + 名字 + 首次出现序号」对位，没碰到的存量不判）。函数扫描器与棘轮判据拆为共享分片 `scripts/gates/function-length-scan.cjs`、`scripts/gates/function-length-ratchet.cjs`。
- **文件面同口径**：`check-file-structure.cjs` 的 R5 增长棘轮去掉对 `.test.` 的排除，并新增新建文件目标值 500 行（`src/**` 含测试、`tests/**`）；`check-infra-file-size.cjs` 为 `scripts/**`、`tools/**` 补上同一形状的增长棘轮（基线 > 500 行不得改大）与新建文件 500 行目标值；阈值进 `.gate-thresholds.json`。规范 §12.6 / §12.13 / §4.1 / §19.3 同步为「新代码 200，存量 400 且只减不增」。
