## Added

- MCP 新增自主成片统一入口（FR-AG-04）：`workshop_start_run` 立即返回 `runId` / `handle` 与当前 run，
  支持审批粒度、图 / 视频工作流、`skillSlug`、画幅 / 帧率 / 预算等启动入参；带 `wait=true` 或
  `waitSeconds`（≤60）时有界等待到下一停点，超时 `pending=true` 可续等，`approvalMode=auto` + wait
  可一键跑到终态；`workshop_get_run_status` 同批支持 `wait` / `waitSeconds` 续等。
- MCP 新增 `workshop_control_run`：`action=pause|resume|approve|cancel|regenerate_shot` 统一控制
  同一份 `production.run`，其中 `regenerate_shot` 经应用媒体执行器转调同一重出执行器；
  `workshop_run_to_next_stop` 与 `workshop_run_pause / resume / approve / cancel` 作为兼容入口保留。
- `workshop.startRun` tRPC schema 补齐 `skillSlug` / `relay` / `ttsWorkflowId` / 预算等字段，stdio HTTP
  入口不再丢字段；工具清单、`SERVER_INSTRUCTIONS` 与 MCP 文档同步更新。
