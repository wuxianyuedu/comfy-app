## Fixed

- `workshop_submit_video` 回包的 `taskId` 是成片 id：新增 `pollWith: "workshop_poll_video"` 引导，并让 `workshop_poll_task` / `workshop_get_task_status` / `workshop_cancel_task` 识别成片 id（含 `film:` 前缀），不再得到假的「任务不存在」。
- `workshop_poll_video` 增加 `waitSeconds`（0–60）有界等待；`poll_task` / `poll_video` 超时统一回 `pending: true`、当前进度与 `nextPollSeconds` 建议间隔，超时不是失败，可继续调用等待。
