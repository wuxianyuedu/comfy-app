## Fixed

- CNB「GA 判决回读」预算与 GA 最长 job 超时对齐：`POLL_BUDGET_MS` 由 70m 抬到 **100m**
  （`pr-gate.yml` 最长 job `test-gates` 90m + 10m 余量），`.cnb.yml` 外框 `timeout` 由 75m 抬到
  **105m**；同步更新 `docs/guides/ci-ga-flow.md`、`docs/standards/08-异步与副作用.md` 与相关注释 / 用例。
- 新增跨文件一致性判据（`tests/no-platform-ci-config-3.test.ts`）：从 `pr-gate.yml` 解析 job 级
  最大 `timeout-minutes`，断言 `POLL_BUDGET_MS` 与 `.cnb.yml`「GA 判决回读」外框均 ≥ 该值 + 10m 余量
  且外框宽于脚本预算；两侧任一漂移即红。
