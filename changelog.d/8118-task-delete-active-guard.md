## Fixed

- **`task.delete` 拒绝删除活动任务**：此前只做归属校验就删库行并清产物目录，
  `QUEUED` / `RUNNING` 行可以直接被删，导致在飞执行继续占 GPU，收口时下载的文件
  又因行不存在跳过写库、留在磁盘成为无主孤儿。现在非终态任务返回
  `PRECONDITION_FAILED`「任务正在排队/执行中，请先取消」，不删库行也不动目录。
- **成功收口未落库时回滚本次已下载产物**：`claimFinalize` 失败、`writeTerminal`
  返回非 `written` 或抛出时，清理本次 `downloadArtifacts` 写下的文件，避免任务行
  已删 / 已由别处收口后留下孤儿文件。
- 用例：`src/server/api/routers/task.test.ts` 覆盖 RUNNING / QUEUED 删除被拒；
  `src/lib/comfyui/executor-finalize-rollback.test.ts` 覆盖已下载文件的磁盘回滚。
