## Fixed

- **宿主心跳改为原子替换**：`scripts/launcher-core/executor-heartbeat.mjs` 先写
  同目录临时文件再 `rename` 覆盖心跳 JSON（Windows 下目标短暂占用时重试），
  宿主脚本改走这条写入；读侧不再读到空文件或半截 JSON，失败时清理临时文件并
  保留原有告警。
- **reaper 判死加连续确认窗口**：`reapDeadHostQueuedTasks` 单轮读到心跳缺失、
  损坏或过期只记日志并跳过，连续两轮（≥2 个 reaper 周期）不可用才把 host 片排队行
  标 FAILED；期间任一轮读到新鲜心跳会清零计数，过期心跳同样再给一轮宽限。
- 用例：`tests/reaper-dead-host.test.ts` 覆盖读空/损坏后恢复不判死、连续两轮不可用
  才标 FAILED、缺失→新鲜→缺失不判死，以及宿主脚本走临时文件 + rename 的形状。
