## Changed

- 应用更新通道配置落地：`tauri.conf.json` 的 `plugins.updater` 指向 GitHub 镜像 nightly Release 的 `latest.json`，写入 minisign 公钥并启用 `requireSignedVersion`，同时开启 `bundle.createUpdaterArtifacts`；`FR-MC-04` 目录状态改为已上线。
- 更新签名与清单发布链：`package-desktop.yml` 在 `TAURI_SIGNING_PRIVATE_KEY` secret 在场时产签名安装包并生成 / 上传 `latest.json`，缺 secret 时用 `tauri.updater-off.conf.json` 覆盖关闭产签，保持桌包构建可绿；签名私钥只进 CI secret，不入库、不落日志。

## Fixed

- 更新通道未配置时不再只透出插件英文报错：实测 2.14.1 插件在空 `endpoints` 时抛 `EmptyEndpoints`，客户端统一折成「更新通道未配置」，不冒充「当前已是最新版本」。

## Added

- `scripts/build/update-manifest.mjs`：扫描带 `.sig` 的 NSIS / MSI 安装包生成 Tauri v2 静态更新清单（精确平台键 + `windows-x86_64` 兜底键），缺 `.sig` / 缺安装包 / 非 HTTPS 基址时报错。
- `tests/update-manifest.test.ts` 与 `tests/updater-config.test.ts`：钉清单字段、签名配对、通道配置与发布 workflow 接线。
- 文档补清 minisign 私钥持钥人（发布管理员 / GitHub Actions secret）与密钥轮换顺序；自动回滚能力边界单列在 PRODUCTION-GAPS F9。
