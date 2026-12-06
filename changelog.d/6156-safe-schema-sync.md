## Fixed

老库升级不再被「点击同步会清表」卡死（#6156）：`ensureSchemaCurrent` 的 force 路径先拿一份不写库的语句清单，遇到 drizzle-kit 把 `.default(0)` 误判成「无默认值」而生成的 `delete from task` + `ADD ... DEFAULT 0 NOT NULL` 时，跳过清表、直接执行等价 ADD，再按 force 收剩余的建索引等安全语句；保不了数据的删列 / 重建表仍按用户在确认弹窗里确认的口径走，保数据 ADD 失败则停在该档、不退回清表。实测库副本（38 行 task、缺 `sortOrder` 与 `llmConfig.extraModels`）：同步后两列补上、索引重建、38 行与 1 行配置全部保留、设置页恢复正常。

同批：状态栏确认弹窗改为「同步会先尝试保数据…」；设置页降级态补一句「若底部状态栏提示数据库结构过期，先从那里完成同步再重试」；`pnpm db:push` 的拦截输出列出可保数据的等价 ADD。
