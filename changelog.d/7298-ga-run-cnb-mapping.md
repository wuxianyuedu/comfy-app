## Fixed

- **GA 镜像 run 列表能直接对上 CNB 构建，且不再在 `--gh-logs pr:` 时误发 `workflow_dispatch`（#7298）**：
  - `pr-gate.yml` 的 `run-name` 去掉重复渲染的 PR 标签；新增 `cnb_short` 段，自动档 run 标题形如 `PR #7294 · 标题 · CNB 090982bc · <合成 merge sha>`，末尾完整 sha 仍是回读格认领本跑的凭据。
  - 镜像派发 payload 增 `cnb_short`（源分支头前 8 位），`buildRunName()` 接收 `cnbCommit` 渲染 `CNB <short>`。
  - `ship-ga-logs-on-demand.mjs` 的 `readPullMergeBuildSha()` 跳过仍在跑（非终态）的构建，只认最近一条终态构建；按需日志 run 的标签带 `· 按需日志`，与自动档区分；两条只读函数拆到 `ship-ga-logs-on-demand-read.mjs`（原导出保持兼容，主模块回落到文件长度硬闸下）。
  - 补单测覆盖 payload 字段、run 标题与在跑构建过滤。
