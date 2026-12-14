## Added

- CI（每日档）：新增 `每日 YAML 真解析` 一格（ISSUE #3063 档位 ②）。`scripts/ci-actionlint.mjs` 用 actionlint 1.7.7 对 `.github/workflows/*.yml` 做真解析（补 `check:ci-yaml` 判不到的 GH Actions 语义错：非法 `on:` / 未知 step 键 / `uses` 形态 / 表达式语法）；`.cnb.yml` 没有公开 schema，仍走 `check:ci-yaml`。取用**零网络**：二进制预置在节点常驻根 `ci-tools/actionlint-1.7.7`（`resolveToolRoot`，与 #2525 同一条路），版本与 sha256 钉在脚本顶部；缺件退 2、哈希不符退 1、起不来退 2，均不下载、不静默跳过，末行是结论。`.cnb.yml` 同步：`COMFYAPP_CI_DAILY_GATES` 与 `*daily_gates` 各加一格；守护测试 `tests/no-platform-ci-config.test.ts` 的 `DAILY_GATES` / `GATE_TIER_LEDGER` 同步登记。用例：`tests/ci-actionlint.test.ts`（16 条，含三态、样进常驻根、末行结论）。
