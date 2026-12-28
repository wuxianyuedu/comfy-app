## Changed

- 优化 `scripts/gates/check-gate-thresholds.cjs` 的 `absentInTree`：原实现按账本 79 条逐条 spawn `git ls-files --error-unmatch`、`main()` 两次 filter 共 158 次 git 子进程，Windows 上每次 ≈130ms ⇒ 单次 pre-commit / pre-push 的「判据自身的数值 ⇄ 账同批」这一格耗 21–50s，随账本条目增长线性变慢。改为一次 `git ls-files -z` 批量取全树文件集合并缓存，判据语义（路径在不在 git 索引里）与缺席读数不变、git 取不到时回落老口径；实测单格 21.9s → 2.9s，pre-commit / pre-push 各省约 20–30s。补 `treeFiles()` 全树集合口径注释，保留原有 23 条 `analyze()` 单测。
