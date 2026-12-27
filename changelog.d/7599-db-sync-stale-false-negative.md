## Fixed

- **状态栏点「同步」后 drizzle-kit 0.31.11 重建表成功仍报 stale（ISSUE 7599）**：`scripts/db/db-schema-state.mjs::ensureSchemaCurrent` 的 force 分支此前把 `applied.converged`（只看 `No changes detected|Changes applied` 关键词）当收敛唯一判据；0.31.11 在 `--force` 重建表落地时只输出 `Warning ...` + SQL 列表、不带这两个词，于是「库已改对」被误判 stale、反复点同步反复报错。修法：保留 `pushSettled` 严格口径，当 `!applied.converged` 且库结构摘要确实变化（`after !== before`）时补一次不写库的 dry-run 复核，以「库是否与 schema 一致」而非输出关键词判收敛；复核仍不一致才判 stale。补两条复现用例（0.31.11 warning-only 输出样本）。
