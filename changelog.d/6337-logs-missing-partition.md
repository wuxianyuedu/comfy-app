## Fixed

- `pnpm logs` 在 `log/current/<分区>` 目录缺失时不再 ENOENT 崩溃（#6337）：`latestLog()` 把「分区目录不存在」按「该分区没有日志」处理（其他读目录错误照旧抛）；默认那一跑因此能在只有部分分区（如缺 `dev` / `shell`）的检出上正常列出其余分区并退 0。回归用例 `tests/logs-script.test.ts` 钉住缺失目录 / 空目录 / 取最新文件三条。
