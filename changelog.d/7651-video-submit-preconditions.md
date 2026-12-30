## Fixed

- `workshop_submit_video` 提交前同步校验会话 / 镜头、视频工作流与首帧图（显式 `useFirstFrame` 需定稿图，缺图时需可用图类工作流或尾帧接力），不满足直接返回可行动错误、不建任务、不返回假 `taskId`；成片管线未启动时也不再回「已提交」（#7651）。
- 视频批量汇总把 `status: "failed"` 的镜头归入 `failed` 并保留原始错误文本；提交成功回包注明用 `workshop_poll_video` 轮询（不再引导用 `workshop_poll_task` 查影片 taskId）。
