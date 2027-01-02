## Fixed

- `task.retry` 重试失败/超时任务时补传 `execPayload` 与 `claimedBy`，并在原任务缺少执行载荷时前置拒绝，避免重试任务入队后因缺载荷失败或因归属缺失滞留。
