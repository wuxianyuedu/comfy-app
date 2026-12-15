## Fixed

- **ship 收尾不再把 pull 失败念成「本地 master 已同步」**（#5559）：`syncLocalTrunkAfterMerge`
  此前只把 checkout / pull 的失败打印成一行读数，`ship-platform` 的结论行却是常量
  「本地 master 已同步」——上一行 `exit 128`、下一行说同步，两行互相打脸。
  现在同步函数返回真实结果 `{ ok, reason }`，结论行按它分岔：
  - 成功：`本地 <trunk> 已同步`（原话保留，`--clean-branch` 那半句照旧）；
  - 失败：`本地 <trunk> **未同步**（<git 原话>）` + 出口（提交 / stash 后
    `git pull --ff-only`，或确认可丢弃时 `git reset --hard`），不再出现「已同步」；
  - `checkout` 失败时不再继续 pull（避免把 trunk 拉到错误分支上）。
    合并验真的结论不变（它不依赖这一次本地同步）。补三条回归用例。
