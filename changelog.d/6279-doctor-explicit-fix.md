## Added

- **`doctor:env` 新增显式 `--fix-index` / `--fix-db`（#6279）**：`--fix-index` 跑 `pnpm agent:index --init`；`--fix-db` 只在迁移账本已量到且少于 `drizzle/` 文件数时跑 `pnpm db:migrate`（不跑 `db:push` / `db:backup`）。两者都支持 `--dry-run`（只打印命令与迁移读数），且**不进入默认 `--fix`**；默认三件（hooks / env / comfy-cli venv）与原有退码不变。补 4 条用例（账本读不到不迁移 / dry-run 不执行 / 无修复旗标退 2 / flag 与 command 分离）。
