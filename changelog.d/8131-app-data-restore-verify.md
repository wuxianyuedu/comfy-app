## Fixed

- **应用数据恢复补齐清单实物校验，空目录 / 缺文件 / 同大小篡改一律拒**：备份时给
  `app-data-backup-*` 记逐文件清单（文件名 + 字节数 + sha256），恢复前拿目录实物逐项
  比对，不一致直接拒绝，且这道校验**排在换数据库之前**（`requestRestore` 与
  `applyPendingRestore` 都过）。此前只有「目录名存在」这一级守卫 —— 把备份目录清空
  后恢复仍返回成功、日志写「本机应用数据已随同恢复」，而 `data/` 一个文件没换。
- `restoreAppDataBackup` 返回真实的复制文件数（此前硬编码 `files: 0`），失败时如实
  返回已建好的退路目录名（此前丢成 `null`），并按「这次写过的那几份」把 `data/` 回滚
  到恢复前 —— 不留半恢复现场。
- 数据库已换好但应用数据恢复失败时，结果不再是 `status: "restored"`：落成
  `failed` + `databaseRestored`（标记保留、下次启动只重试应用数据这一段），
  启动链据此念出「库已换好、本机应用数据没有恢复」，并把 `databaseRestored` /
  失败原因 / 退路目录记进 `data/backups/last-restore.json` 读数，设置页「备份与恢复」
  能看见这条告警。
