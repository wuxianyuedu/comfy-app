## Fixed

- `pnpm ship` 的已落地守卫提前到阶段 0：在 commit / push 之前先查平台，已随历史 PR 落地的分支直接退 6，不再先把已清理的远端分支重新推活。
- 已落地守卫的判据与话术收成 `landedBranchGuard`，建 PR 那一格复用同一份实现；补回归用例断言 push / commit 一次都不发。
