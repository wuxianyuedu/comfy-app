## Added

- 工作流库：在线与本地允许同名（`wt_user_name_uniq` 改 partial unique index，仅约束
  在线行——在线 = 数据库稳定版同名唯一，本地 = 开发版不受名字约束），本地行详情头部
  新增「推送到在线」：同名在线行 find-or-create，按 #4377 连线保持口径同步内容，
  本地行原地不动（#5338）。⚠️ 改索引生成 `DROP INDEX`：启动自动同步与 `db:push --force` 都会拦下
  （护栏把 DROP INDEX 列入人工确认档），收敛路径 = 手动
  `DROP INDEX wt_user_name_uniq;`（不丢数据）→ 重跑 `pnpm db:push`。怪癖已立案。

## Changed

- 本地文件导入的双击防重改由内容校验和承接（同校验和已入库 → 幂等返回既有行），
  不再依赖名字唯一（#5338）。
