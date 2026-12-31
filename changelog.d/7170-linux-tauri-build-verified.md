## Changed

- **跨平台出包从「未验证」变成「Linux 上真跑过」**：Debian 12 / x86_64 本机跑
  `pnpm tauri build --config src-tauri/tauri.updater-off.conf.json`，`bundle/` 下三份桌包全出
  （deb 130.5 MiB / rpm 130.7 MiB / AppImage 216.9 MiB），包里有 `usr/bin/node` 146.6 MB（sidecar）与
  `static/` 载荷（2988 个文件 / 162.4 MB）；冷 5m19s（`cargo build --release` 2m23s）、暖 2m39s。
  读数与三条前提（系统库、`pnpm env:init`、签名私钥那枚旗标）写进
  `docs/standards/windows-and-cross-platform.md` §9.3，台账 B6 勾掉并改写为「已收」（剩下 macOS 没跑过）。
- **顺带补一条本地出口**：裸 `pnpm tauri build` 在三份包产出**之后**会停在
  `Error A public key has been found, but no private key` 退 1 —— `createUpdaterArtifacts: true`
  的签名面此前只在 workflow 里给了 `tauri.updater-off.conf.json` 那条路，本机没有照抄出口。现写进 §9.3。
