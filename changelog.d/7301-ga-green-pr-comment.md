## Changed

- **GA 镜像 PR gate 判绿也发 PR 评论（#7301）**：`.github/workflows/pr-gate.yml` 自动档（`repository_dispatch`）的 `GA_LOG_SCOPE` 从空串改为 `all`，判红判绿都把非 skipped 的全部 job 日志搬到 CNB 并写 PR 评论；人工 `workflow_dispatch` 仍可用 `inputs.relay_scope` 选 `failed`。全量日志标题从「按需全量」改为「全量」，并同步工作流契约、relay 与 `ship-gh-logs` 读取侧用例。
