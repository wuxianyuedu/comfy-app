## Removed

- 退役 `scripts/ci/ci-ga-verdict-*.mjs` 一族里**已无真实入口**的 24 份脚本：GA 判决链收敛成「CNB 单条 `质量门禁` 流水线 + GA 三格判据与失败 relay」之后，`api_trigger_ga_verdict` 回调流水线与它的站内回读格（`GA 回调结论回读`）一起撤下，这一族只剩「被 GA 日志 relay 评论 import 的 `ci-ga-verdict-callback.mjs`」与「`package.json` 点名的 `ci-ga-verdict-attendance.mjs`」两个真入口；其余 24 份只剩相互引用与自己的用例。
- 同批删掉这 24 份的 14 份专属用例（`tests/ci-ga-verdict-*.test.ts`）与离线对拍夹具 `tests/fixtures/ga-verdict-callback-legacy.sh`（它服务的 `.cnb.yml` 内联 sh 判定格已随回调流水线撤下，对拍对象不存在了）。
- 从 `scripts/gates/.gate-executor-ledger.json` 的 `notGates` 摘掉这 24 条登记（脚本已删除，留着就是孤儿条目）。

## Changed

- `scripts/devtools/.scripts-inventory-baseline.json`：无真实入口清单里撤掉这 24 条，并把规模上限按当前实测收紧（脚本 780 份 / 291826 行 / gates 218 份 / package scripts 163 个）——`pnpm scripts:inventory --check` 的「无真实调用者候选」归零。
- `scripts/ci/ci-token-scopes.mjs` 是同批 25 份里唯一**不是**孤岛的那一份：它有自己的五条命令行形态与规范正文（§13.10.16「用法」），只是平台档随自托管执行面退役 ⇒ 从「测试孤岛」改登记为「独立读数工具」，留给人工作业用。
- 清理 24 份脚本的残留引用：`tests/no-platform-ci-config.test.ts`（预算基准改取 `ci-github-verdict-read.mjs` 的 `POLL_BUDGET_MS`、两条「不许接回主列」的断言改守 `ci-ga-verdict-` 前缀）、`tests/ci-build-readout.test.ts`（删掉那条读已删文件形状的断言）、`tests/conditional-skip-registry.test.ts`（摘掉已删用例的 skip 登记）、`scripts/ci/ci-build-ga-readout.mjs` 与 `scripts/ci/ci-ga-verdict-callback.mjs` 的头注、`docs/standards/08-异步与副作用.md` 与 `docs/guides/ga-migration-checklist.md` 的旧文件名引用。
