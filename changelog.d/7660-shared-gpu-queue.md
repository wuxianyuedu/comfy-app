## Added

- **新增 `workshop_get_queue` 共享 GPU 队列读数工具**：按 `sessionId`（解析绑定项目）或
  `projectId` 过滤，返回当前排队 / 运行中的任务列表
  `{ taskId, shotId, kind, actor, status, progress, queuePosition, startedAt, etaSeconds }`；
  排位按既有队列顺序（priority / sortOrder / createdAt / id）FIFO 给出，`queuePosition`
  表示前面还有几条任务（运行中为 0），`etaSeconds` 优先用近 20 条同类型成功任务的实际耗时
  估算，无历史时按任务类型粗略量级，不返回 `NaN`。
- **`workshop_poll_task` / `workshop_poll_video` 的 pending 项带上 `queuePosition` 与
  `etaSeconds`**：批量轮询同样合并队列读数；完成 / 失败项不携带这两个字段。
- `SERVER_INSTRUCTIONS` 与 `docs/workshop-mcp.md` 同步说明：提交生成任务前先查队列，
  多 AI 并行时按队列消耗安排分工与提交顺序。
