## Fixed

- `pnpm doctor:env` 不再把 `db:push` 管理的本地库（结构指纹已 synced、迁移账本为空）误判为「迁移账本缺」并指向走不通的 `pnpm db:migrate`；判据复用 `db-migrate` 自己的 `probeSchemaFresh` 读数，账本部分应用或指纹落后时仍按缺处理（#6356）。
