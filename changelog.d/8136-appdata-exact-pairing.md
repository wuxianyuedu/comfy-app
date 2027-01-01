## Fixed

- 设置页「应用数据」配对改成服务端按快照键精确计算：读 manifest 的 `appData.dir`，
  无 manifest 时用 `appDataNameForBackup(dbName)`（带同秒 `-n` 序号）并校验目录存在；
  `backupList` 直接下发每份备份的 `hasAppData` / `pairedAppDataDir`，视图删掉
  `stampOfDbBackup` + `includes(stamp)` 的子串猜测，恢复确认与徽标都消费服务端配对结果。
  同秒 base / `-2` / `-3` 多份备份不再互相串台，也不会把 base 的应用数据误标或误传给 `-2` 恢复。
- `listBackups` 排序改为时刻 → ordinal → 名字三级倒序（与 `selectBackupsToPrune` 同口径），
  同秒多份顺序确定；清单与配对逻辑拆到 `scripts/db/backup-listing.mjs` 守住行数门禁。
