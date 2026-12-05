## Fixed

- **pr-gate relay step 的两枚按需 input 改事件分形态**：`GA_LOG_SCOPE` / `GA_LOG_RUN_ID`
  从「只读 `inputs.*`」改成 `github.event_name == 'repository_dispatch' && '' || inputs.* || ''`。
  `inputs` 上下文由 GitHub 按事件派生 —— `workflow_dispatch` 上存在，`repository_dispatch`
  上**不存在** ⇒ 本文件唯一的自动触发面（PR 镜像档派发）一进来就 `Unrecognized named-value`，
  整份 workflow 校验不过、GA 侧永远不建 run，而 CNB 侧只看自己的流水线、一点红都不出现。
  语义不变：自动档恒空串 ⇒ `relayScopeFromEnv` 不认识 ⇒ `scope=failed`（#3437 原样），
  按需档照旧读 `inputs.*`（#3667 原样）。两枚与同族 `CNB_PULL_REQUEST_IID` /
  `CNB_PULL_REQUEST_MERGE_SHA` 现在是同一形状。
- **判据改钉排除面**：`tests/no-platform-ci-config.test.ts` 的 #3667 那一格不再钉字面
  `inputs.*`（那正是本单的病灶），改为判「relay step 的 env 里不许出现 `github.event.inputs`」
  加「两枚都先判 `github.event_name`」，并保留「按需档仍读 `inputs.*`」的接线断言。
