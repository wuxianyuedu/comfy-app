## Added

- **工坊 MCP 批量工具、停点复合工具与会话投影（#7034）**：`workshop_generate_image` /
  `workshop_submit_video` 支持 `shotIds` 批量与 `only: "missing" | "stale"` 过滤，
  `workshop_poll_task` / `workshop_poll_video` 支持批量轮询，逐镜汇总成功与失败；
  新增 `workshop_run_to_next_stop`，薄封装应用内 `run.start` 并轮询到下一停点
  （`awaiting_approval` / `done` / `failed` / `paused` / `cancelled`）；`workshop_get_session`
  支持 `include` 投影（缺省仅镜头摘要）与 `shotOffset` / `shotLimit` 分页，`SERVER_INSTRUCTIONS`
  同步补充推荐用法。
