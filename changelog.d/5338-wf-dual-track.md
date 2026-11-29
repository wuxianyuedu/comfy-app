## Added

- 工作流库：在线与本地允许同名（约束由应用层承：publishToOnline 在 keyed mutex 内
  find-or-create——drizzle-kit 0.31 的 SQLite diff 对 partial index 永不收敛，
  schema 不声明该索引），本地行详情头部
  新增「推送到在线」：同名在线行 find-or-create，按 #4377 连线保持口径同步内容，
  本地行原地不动（#5338）。⚠️ 旧的全量唯一索引由 migration 0016（`DROP INDEX wt_user_name_uniq`）与
  启动自动同步收敛——`DROP INDEX` 已入自动应用白名单（#5358：删索引不丢
  用户数据，db-push-core 判据同批放宽）。

## Changed

- 本地文件导入的双击防重改由内容校验和承接（同校验和已入库 → 幂等返回既有行），
  不再依赖名字唯一（#5338）。
