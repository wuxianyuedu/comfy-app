## Fixed

- **`task.delete` 拒绝删除活动任务**：此前只做归属校验就删库行并清产物目录，
  `QUEUED` / `RUNNING` 行可以直接被删，导致在飞执行继续占 GPU，收口时下载的文件
  又因行不存在跳过写库、留在磁盘成为无主孤儿（收口侧的产物回滚与删除链按 taskId
  反查目录已在同批主干修复落地）。现在非终态任务返回
  `PRECONDITION_FAILED`「任务正在排队/执行中，请先取消」，不删库行也不动目录。
- 用例：`src/server/api/routers/task-procedures-delete.test.ts` 覆盖 RUNNING / QUEUED 删除被拒。
