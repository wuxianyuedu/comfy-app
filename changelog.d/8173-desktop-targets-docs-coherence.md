## Fixed

- 桌面构建目标与发布能力口径收敛：`src-tauri/tauri.conf.json` 的 `bundle.targets` 只保留官方发布平台 Windows 的 `nsis` + `msi`；Linux 本地构建改为显式 `--bundles deb,rpm,appimage`，并明确其仅用于本地自测、不进入发布或自动更新通道。
- `docs/standards/build-pipeline.md` 的更新与回滚说明同步到当前实现（`updater_rollback.rs` 完整载荷备份、回滚点准备失败默认阻断与持久化警告、`/api/health` 健康确认、确认后清理 `updater-backup/`、安装失败版本校验），并修正 `PRODUCTION-GAPS.md`、`feature-catalog.md`、`feature-specs.md`、`windows-and-cross-platform.md`、README 与 workflow 注释里的冲突口径。
- 增加文档一致性测试，钉住 bundle targets、workflow 平台、更新清单平台边界与各处回滚说明不再漂移。
