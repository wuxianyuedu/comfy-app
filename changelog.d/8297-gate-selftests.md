## Fixed

- 新增判据自测覆盖闸 `scripts/gates/check-gate-selftests.cjs`：门禁脚本在 `tests/` 下按文件名 / 路径查不到引用时，必须在 `scripts/gates/.gate-selftest-inventory.json` 登记状态（已有测试 / 仅间接覆盖 / 无测试）与理由，否则判红；接入 pre-commit D 组（重档静态判据），并更新 19 章 §19.3 第 9 条与 13 章 §13.5.8。
- 补齐高风险类门禁自测：`@ts-nocheck` 台账策略（豁免 / 台账 / 签字）、oxlint 零规则判据的暂存路径过滤与分批（跳过 / 白名单）、函数长度棘轮、check-format 扫描面白名单；另为覆盖闸本身补正反样本用例。
