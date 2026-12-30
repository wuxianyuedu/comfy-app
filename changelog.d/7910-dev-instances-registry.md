## Added

- **`pnpm dev:status` / `pnpm dev:clean`：多分支开发实例统一管理与孤儿清理**
  - `dev:status`（只读）列出所有检出的开发实例：端口、PID、启动时长、常驻内存、已建立连接数、是否已登记 / 孤儿；
  - `dev:clean` 默认只列计划，`--apply` 才真收；默认只收**孤儿**（编排器 PID 已死 / 心跳陈旧超过宽限），
    活会话要 `--all` 或 `--root` 显式点名；动手前逐 PID 复核命令行归属（路径边界版，跨分支不误杀），
    回收一律走 `kill-process-tree`（硬规则 3 的唯一出口）。
- **跨检出实例注册表**：会话锚点写盘时镜像一条记录到 OS app-data 的 `dev-instances/instance-<hash>.json`
  （`COMFY_DEV_REGISTRY_DIR` 可覆盖），随心跳刷新 `updated_at`，记录带检出根与分支 / commit。
- **编排器启动时跨检出孤儿自清**（`COMFYAPP_DISABLE_ORPHAN_SWEEP=1` 可关）：只收孤儿、探不到只记一句、不阻断启动。
- **`pnpm doctor:env` 增第 11 项「开发实例（跨检出孤儿巡检）」**：量到了且无孤儿 → ok；有孤儿 → 缺
  （出口 `pnpm dev:clean --apply`）；进程表 / 监听表没量到 → 没量到。

## Changed

- `launcher-core/procs.mjs` 新增 `processTable()`（跨平台进程表 + RSS）、导出 `netstatTcpSnapshot()`；
  新增 `launcher-core/proc-inventory.mjs`（监听端口反向表 `listeningPortMap`、`establishedConnectionsOnPort`）；
  二者与既有端口判据同族，探测起不来一律抛 `ProbeUnavailableError`（不把「没量到」念成「没有实例」）。
- doctor 的检查项计数文案（十项 → 十一项）同步到 `README.md` / `tools/README.md` / `docs/guides/doctor.md` /
  `docs/standards/launch-and-build.md`（§9.5 跨平台动作对照表补两行）。
