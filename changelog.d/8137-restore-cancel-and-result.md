## Fixed

- 待恢复登记现在可以取消：`requestRestore` 用同目录临时文件 + fsync + 原子 rename 写
  `restore-request.json`，`readRestoreRequestState` 显式区分「没有标记 / 标记损坏」，
  新增 `clearRestoreRequest` 与 `setting.backupCancelRestore`，设置页给出「取消恢复登记」
  /「清除损坏标记」按钮，不再只能靠再登记一份来覆盖。
- 启动链 `applyPendingRestoreAtBoot` 把每次尝试的结果原子持久化到
  `data/backups/restore-result.json`（时间 / 状态 / from / reason / safetyBackup / appDataNote）；
  `backupList` 同时返回 `lastRestoreResult` 与 `pendingMarkerError`，设置页对失败显示原因与
  清除出口、成功后不再展示陈旧的「重启后生效」，消除界面与实际尝试状态不一致的重启循环。
- 标记与结果读写拆到 `scripts/db/restore-marker.mjs`，对外仍由 `db-backup-core.mjs` 转出口。
