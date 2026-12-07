## Changed

- **功能 worktree 统一落仓内 `.worktrees/`，完成当次清理（#6261）**：`pnpm worktree:add` 的落点判据不再接受系统临时目录（临时目录只留给 `base-check.mjs` / `probe-worktree.ts` 这类不经该入口的自动化探针）；`worktree:remove` 的收尾提示补上「先摘 worktree、再删分支」的顺序。AGENTS.md 硬规则 30、规范 §13.6.2 / §15.7 与 `tests/worktree-location.test.ts` 的契约说明同批更新；功能完成（PR 合并 / 关闭 / 放弃）后当次执行 `pnpm worktree:remove .worktrees/<名>` → `git worktree prune`，避免分支被 worktree 检出导致 `pnpm ship --clean-branch` 删不掉。
