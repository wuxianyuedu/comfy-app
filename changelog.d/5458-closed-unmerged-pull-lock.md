## Fixed

- **关闭但未合并的 PR 不再被念成「在工作 / 已交付」**（ISSUE #5458）：`scripts/ship/ship-pull-lifecycle.mjs` 把 `is_merged` 与 `state` 两件原值折成三态 —— `merged` / `closed-unmerged` / `open`，落地判据仍**只**由 `is_merged === true` 给出（硬规则 28② 一个字不动）。`pnpm ship --status` 对 `closed-unmerged` 不再读 CI、不念绿（退 2 而非 0），并当场念出真实出口：平台不允许删还有 PR 记录的分支，报错原话是「有打开的 Pull Request」而 `state=closed` —— 关闭未合并的 PR 会一直占着那条 ref。`pnpm ship --branches` 与 `pnpm ship:branch-clean` 同样补上这一行读数，不再把「关掉一张误建的 PR 再清分支」读成「等 CI 就能删」。
