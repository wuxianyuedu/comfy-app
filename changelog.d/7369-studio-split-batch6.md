## Changed

- `src/components/studio` 拆分批 6：`HomePage` / `NavItems` / `TopBar` / `SourceModal` / `ToastProvider` / `ViewOpenReport` 等 48 份文件迁入 `panels/`，同步全仓 import、屏幕清单与测试路径；根目录直接文件 49 → 1（仅保留 `VideoQueueModal.tsx`）。
