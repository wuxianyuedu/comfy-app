## Changed

- `src/lib` 根目录三簇归子域：`skills-seed*` ×10 → `src/lib/skills/`，`async-*` ×5 →
  `src/lib/async/`，`sqlite-*` ×5 → `src/lib/sqlite/`，对应 5 份测试随源码迁移；同步更新全部
  import 与覆盖率门槛登记，`DOMAIN_EXEMPT` 由 74 条降到 56 条（含 2 个人气转发壳）并新增「只减不增」回归用例。
