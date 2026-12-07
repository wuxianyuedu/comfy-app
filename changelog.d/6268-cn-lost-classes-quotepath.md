## Fixed

- **`check-cn-lost-classes` 的暂存清单读路径补上 `core.quotePath=false`（#6268，基线红、不是 #6261 引入）**：`execFileSync("git", ["diff", "--cached", "--name-only"])` 在 `core.quotePath=true`（CI 默认）下会把非 ASCII 路径转义，按路径比对会失配。`tests/git-path-quoting.test.ts` 的静态守卫在「改动面碰到 `scripts/**`」时才被固定结构清单选中，所以从 #6233 落地后一直未触发；#6261 改 `scripts/devtools/worktree-add.mjs` 时把它带出。补守卫，不新增 EXEMPT。
