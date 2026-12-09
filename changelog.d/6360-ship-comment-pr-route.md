## Fixed

- `pnpm ship --comment <号>` 现在认得 PR 号（#6360）：先走单子评论路由
  `issues post-issue-comment`，404 再自动改试 `pulls post-pull-comment`；写后回读跟着实际路由切
  （`list-issue-comments --sort -created` / `list-pull-comments`，后者没有 `--sort`）。
  两条路由都失败时，失败读数带路由名与平台的 `errcode` / `errmsg`，不再吞成一句「没跑起来」。
  同批：`--dry-run` 念出自动路由，`ship-core` 的 `--comment` 计划行去掉 PR 侧不存在的 `--sort`。
