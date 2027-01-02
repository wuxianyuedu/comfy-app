## Fixed

- `data/app-settings.json` 改为复用共享 `atomicWriteText`（同目录临时文件 + fsync + 原子 rename），
  保留串行化与写后缓存更新；保存中途失败时旧文件仍可解析，不留半截 JSON。
- 读取损坏时不再静默回退默认：保留旧值（有缓存）/ 退默认（首次），把坏文件另存为
  `.corrupt-<时刻>` 并通过 `getSettingsCorruptNotice` → `setting.get` 把原因与副本路径带到设置页告警；
  只有文件确实不存在时才按默认值处理，重新保存后告警清除。
- `app-data` 备份归档前对 `.json` 顶层文件做可读性校验，发现损坏在备份结果 `warnings` 与界面提示里告警，
  不再静默归档坏文件。
