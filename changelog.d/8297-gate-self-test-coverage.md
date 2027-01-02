## Changed

- **新增门禁自测覆盖硬闸 `check-gate-self-tests`**：扫描 `scripts/gates/**`，在 `tests/**` 查不到
  引用的脚本必须登记在 `scripts/gates/.gate-self-test-ledger.json`（状态 + 理由）；新加无自测门禁、
  陈旧条目、状态非法或理由过短均阻断。`--report` 可复算盘点读数。
- 台账登记当前 24 份无直接引用脚本（拆件 / 工具模块，仅间接覆盖）；接入 pre-commit D0、声明步骤、
  门禁文档与 `scripts/README.md`，补正反样本用例。
