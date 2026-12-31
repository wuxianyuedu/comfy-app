## Fixed

- **`worktree:remove` 不再因 `node_modules` 真目录递归删除超时而留下 prunable 半状态**（#8012）：真目录先用同盘 `rename` 隔离出目标树再执行 `git worktree remove --force`，git 不再需要吞掉整棵大依赖树；git 注销超时预算由 60s 提到 300s，超时 / 没跑起来 / 非零退出分开报，不再落成「退 未知」。git 半途失败时改用 Node 删目标目录并 `git worktree prune` 收尾并回读登记，无法收净时给出可直接复制的 `git worktree prune` 与平台对应删除命令；`ship:cleanup` 调 `worktree-remove` 的预算同步抬到 900s。
