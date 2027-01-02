## Fixed

- **bundle 预算基线对齐 CI 实测读数（#8323）**：`scripts/gates/.bundle-budget-baseline.json` 的 `metric.gzip` 从 `2986810` 改为 Linux CI 实测的 `2986908`（+98 B），`baselineRev` 指到 `3ceabada3`。本 PR 未改任何客户端源码，文件数同为 275、raw 反而下降约 0.4 KB；差异来自基线在 Windows 本机构建上生成、而 PR 档硬档在 Linux runner 上执行。PR 内贴出 before/after 读数作为认账记录；后续更新基线须在 Linux CI 环境生成。
