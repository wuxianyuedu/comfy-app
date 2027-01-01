## Added

- **`pnpm worktree:prune-probes`（探针临时 worktree 残留的盘点 + 显式收尾入口）**：进程被强杀 /
  超时截断时探针（`doc-probe-tree-*`、临时快照）不走 exit hook，会在主仓留下一条 detached 的
  worktree 登记与系统临时目录里那棵树，而既有的 `worktree:remove`（单条点名）与 `ship:cleanup`
  （只认已落地分支）都覆盖不到。新入口只收三类可疑残留 —— 路径带 `doc-probe-tree-*` 一级目录的
  探针树、目录已不在的登记、detached 且 `mtime` 超过 `--max-age-days`（默认 7 天）的；
  主 worktree 与「有分支 / 未超龄」的一律不动。**默认只列计划**，`--yes` 才逐条调
  `worktree-remove.mjs`（先摘 `node_modules` 链接再注销登记），目录已不在的那类走
  `git worktree prune`；收完回读 `git worktree list` 对账，回执不当结论。
- **`pnpm status:checkout` 的下一步提示**：worktree 清单命中同一份判据时多念一行「其中 N 棵是
  没人认领的残留」并指向 `worktree:prune-probes`（判据复用同一实现，不另写一套）。
- 用例 `tests/worktree-prune-probes.test.ts`（12 条：porcelain 解析、三类判据与主 / 有分支豁免、
  旗标解析、夹具仓库里干跑不删 / `--yes` 收干净 / 目录已不在走 prune、`status:checkout` 的
  suspects 复用）。
