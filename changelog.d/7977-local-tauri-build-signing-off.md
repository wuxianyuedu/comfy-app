## Fixed

- **本地没有更新签名私钥时打桌包不再停在退 1**：`tauri.conf.json` 的
  `bundle.createUpdaterArtifacts: true` 让打包器在**产出安装包之后**才去签 `.sig`，签不出来就
  `Error A public key has been found, but no private key` 退 1 —— 包在盘上、退码是红的。
  这条取舍此前只落在 `.github/workflows/package-desktop.yml` 那一格的 if 判定里（`--config
  src-tauri/tauri.updater-off.conf.json`），本地没有执行者。现在 `tools/scripts/build-all.ps1`
  按 `TAURI_SIGNING_PRIVATE_KEY` 是否置着自动补这把旗标（置着就裸跑、产 `.sig`），本地的命令表
  也补上同一条出口：`README.md` / `docs/standards/build-pipeline.md` / `desktop-packaging.md` /
  `windows-and-cross-platform.md` / `docs/guides` 相关命令与 `tools/README.md`。
- 回归由 `tests/updater-config.test.ts` 钉：一键构建按 `TAURI_SIGNING_PRIVATE_KEY` 决定要不要关产签，
  本机命令表里点得出 `tauri.updater-off.conf.json`。
