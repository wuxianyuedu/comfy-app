## Changed

- `src/components/studio` 根目录 152 份文件按功能分批迁入 `shell/` / `workflow/` / `film/` / `canvas/` / `logs/` / `models/` / `panels/`，根目录直接文件收口到 1 份（`VideoQueueModal.tsx`）；同步重写全仓 import、测试路径与登记台账。
- `check-view-hotspots` 的 `--staged` 档跳过「仅 import / 路径改名变化」的文件：目录搬迁不会因既有热点文件的历史体量被拦（函数体有实质改动的照判）。
