## Fixed

- 文档引用判据的两条探针用例改用稀疏 worktree 检出（约 1.7 千份而非全仓 8 千多份）并显式设置 `PROBE_TREE_TIMEOUT_MS`，同时为未 `dispose()` 的探针补上 `afterEach` / 进程退出兜底清理，避免 Windows 检出上建树超过全局 30s 超时与 `%TEMP%` / worktree 登记残留。
