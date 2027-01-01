## Fixed

- 备份覆盖到 `generated/` 下非 CAS 的任务产物 / 成片 / 素材：按内容哈希进共享对象库，`manifest.artifacts` 记「相对路径 → sha256 + size」，恢复时按清单写回存储根（已存在且哈希一致的跳过），删除产物目录后恢复能把文件写回
- 恢复完成后回扫库里引用的产物，缺失的数量与路径写进启动日志与恢复读数（`data/backups/last-restore.json`），设置页「恢复备份」区显示缺失提示；显式清理不删只被 `artifacts` 引用的对象
- 备份覆盖范围的文案与迁移说明对齐（设置页备份区、`data-locations.ts` 的 `backup-archive` / `task-artifacts-disk`、备份指南 §2.1 / §3.3、feature-specs）
