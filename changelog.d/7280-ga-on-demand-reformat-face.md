## Fixed

- **按需档 GA 跑的 `CNB_COMMIT` 不再恒空**：`pr-gate.yml` 的 `heavy-gates` 顶层 env 过去只读镜像 payload 的 `client_payload.cnb_commit`，而按需派发（`workflow_dispatch`）没有 payload ⇒ 那一格恒空 ⇒ `syntheticMergeRange()` 命中「没有 CNB_COMMIT ⇒ 没有可用的判决面」⇒「格式化提交与行为改动分离」记「没判」⇒ `ci-heavy-gates` 按「没判 1 条」退 1 ⇒ 整格 `failure`，`relayVerdictLine` 于是把「按需跑自身的形态缺口」念成「GA 判红」。现在改为按事件分形态取两枚来源（`client_payload.cnb_commit` / `github.event.inputs.head_sha`），与顶层 `CNB_PULL_REQUEST_TARGET_SHA` 逐字同形。
- **按需派的 `inputs.base_sha` 补上判决面基线**：`ci-ga-logs-on-demand.mjs` 现读一次 PR 详情（`data.base.sha`）并随派发送出（`--dry-run` 也读，计划里念的就是真会发出去的那一枚）；读不到就念一行「判决面基线读不到」并**不**送空串（判据照旧退「没判」，不编基线）。
