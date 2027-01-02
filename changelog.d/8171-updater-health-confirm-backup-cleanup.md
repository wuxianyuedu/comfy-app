## Fixed

- 更新后的健康确认不再以页面壳挂载为准：`UpdateCheckProvider` 改为调用 `confirmAppUpdateHealthy`，仅当存在待确认更新时轮询核心服务 `/api/health`（要求 200 且 `status=ok`），通过后经过观察期再次确认才清除 pending；超时或探测失败保留 pending 供下次启动重试或回滚。
- 回滚健康标记校验当前版本必须等于待确认目标版本，或等于回滚前版本且通过 helper 回执与哈希校验，否则拒绝清除。
- 确认健康后清理 `updater-backup/` 备份目录与残留 `updater-backup.staging-*` 临时目录；无待确认状态时也会回收遗留备份产物，避免旧可执行文件长期占用磁盘。
- 补充前端健康确认与 Rust 备份清理/版本校验回归用例。
