## Fixed

- **`pending-merge-loss` 在「改写冲突」上误报修正（ISSUE #5554）**：规则②「结果版 == MERGE_HEAD 侧某一版」此前只看 blob 形状相同，在同一行两侧各写一遍、解冲突时结果恰好等于对方那版但 HEAD 侧别处改动仍在的**改写冲突**上稳定误报；`scanPendingMerge` 加**改动量下界** `PENDING_MERGE_LOSS_REVERT_RATIO=0.5`：只有当 HEAD→结果的 `git diff --numstat` 改动行数 ≥ 该比例 × HEAD 侧（merge-base→HEAD）总改动行数（即真整份取一侧、HEAD 改动几乎全消失）才拦；`numstat` 取不到保守按命中、不伪装绿；**真整份取一侧仍拦**（`tests/pending-merge-loss-gate` 真阳性保持）；`merged-side-loss-git`「取证只走 `merged-side-loss-git` + 不逐文件 `--`」约束保持；`numstat` 只 `git diff --numstat --no-renames a b` 两 blob、不 `cat-file`、不 `-- <file>`。
