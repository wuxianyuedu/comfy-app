## Fixed

- **共享存储根缺失 / 未挂载时备份不再静默成功为 0 个 CAS 素材**：`backupCasObjects` 动手前先复核
  存储根（复用 `storage-root.mjs` 的 `storageMarkerState` / `initializeStorageRoot` 判据）——
  显式配置的根（`COMFYAPP_GENERATED_ROOT` 或 `data/storage.json` 的 `root`）必须已存在、是目录、
  带合法 `.comfyapp-storage.json` 标记，缺失 / 未初始化 / 标记无效一律返回 `{ ok: false, reason }`，
  绝不返回 `blobs: []` 的成功结果；失败发生在发布快照之前，`createBackup` 不会接着轮转把更早的
  完整备份挤掉。默认根 `<应用根>/generated` 缺失 / 还没 CAS 目录仍算真正的 0 个，读数里用
  `blobs.casEmpty` 区分「默认根空」(info) 与「已配置的根没有对象目录」(warn)。
- **恢复拒绝写入失联的存储根，不再创建挂载点目录**：`restoreBackupCasObjects` 用同一份校验
  （默认根要写回时按启动预检口径初始化），配置的根不可用时返回失败、数据库与待恢复标记都不动；
  清单里 0 个素材时不碰共享存储根，不阻断数据库恢复。
- **备份提示念出 CAS 素材份数**：`backupNotice`（`pnpm db:backup` / `--force` 同步前自动备份）
  与设置页提示条同口径显示「N 个 CAS 素材（复用 / 复制）」，0 个时点明「不含 CAS 素材」及原因，
  已配置的根里没有对象目录按告警档显著提示；设置页把数据库 / 本机应用数据 / CAS 读数并成一条
  提示，不再只报「已备份数据库」。
- 用例：`tests/db-backup-cas.test.ts` 补「存储根缺失不轮转旧备份 / 不建失联目录」「标记缺失或
  无效」「默认根真空 vs 配置根缺对象目录」「恢复拒绝写入失联根 / 整个不存在的根」；
  `tests/db-backup-notice.test.ts` 与 `use-settings-page-backup.test.ts` 钉提示文案。
- **generated 产物备份 / 恢复 / 巡检复用同一份存储根校验**：`backup-artifacts.mjs` 原先自建
  `activeStorageRoot`（只解析路径、不校验根），现改走 `resolveCasStorageRoot` —— 共享存储根失联时
  备份失败（不按「0 个产物」成功）、恢复拒绝写入不创建挂载点目录、巡检报出根不可用。
