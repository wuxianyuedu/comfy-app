## Fixed

- `ship` 合并态快照的清理在 Windows 真正生效：`git init` / `git add` 落的只读 `.git` 对象
  会让裸 `rmSync` 退 EPERM、递归删除半途而废，实测 `%TEMP%/comfy-ship-merge-state-*`
  19 棵约 1GB。改走新增的 `scripts/lib/rm-tree.mjs`（全树 chmod 可写后重试删），
  删不动在 stderr 留一行并指到 `pnpm temp:sweep`，不再静默。
- 「快照目录用完即删」的用例改为 tar 注入面（`materializeMergeSnapshot` 新增 `tar`
  形态 = `node <stub>`）后在 win32 照跑 —— 原先 `it.skipIf(win32)` 恒跳，Windows 上
  这条契约从未被验证；条件 skip 台账同步摘除该条。
- 新增 `pnpm temp:sweep`（`scripts/devtools/temp-sweep.mjs`）：扫 `%TEMP%` 下本仓前缀
  （`comfy-ship-merge-state-*` / `ast-gates-probe-*` / `comfy-precommit.*` 等）的过龄 /
  超体积残留，默认只列计划，`--clean` 才删（同一份 chmod 重试出口，删不动逐条点名）。
- `tests/ast-gates-aggregate.test.ts` 的 `probeRepo()` / `runInScratchGit()` 临时目录补
  `afterAll` 清理（同一份 chmod 重试出口；夹具起过 `git add`，对象文件只读）。
- `ship-preflight.mjs` 的合并态段整段抽成 `ship-merge-state.mjs` 的 `runMergeStateRecheck`
  （树 → 快照 → 判据 → 读数行 → 快照清理收在一处，快照清理在它的 finally 收口），
  preflight 只按三态压码，行数棘轮同步回落（560 → 511 行）。
