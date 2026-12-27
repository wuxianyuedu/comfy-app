## Added

- 定期发布版本递增（#7448）：`scripts/build/release-version.mjs` 读取当前 `tauri.conf.json` 与上一次 nightly `latest.json`，首版直接用当前版本（源版本升到 `0.2.0`），后续有签名构建自动在上一版上递增 patch（人工升 minor / major 时直接用新版本）；`package-desktop.yml` 在构建前调用 `version-set.mjs` 同步三处版本号（算出的版本与源码当前版本相同时跳过写入），签名安装包的 `.sig` 一并进安装版 artifact，确保定期发布能被 Tauri updater 识别为新版本。
- 更新通道说明补充自动版本递增口径（`docs/standards/launch-and-build.md` §7.1、FR-MC-04 产品文档）。
