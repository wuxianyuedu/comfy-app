## Fixed

- 桌面 nightly 发布工作流缺 `TAURI_SIGNING_PRIVATE_KEY` 时直接失败，不再以无签名配置构建并绕过更新清单步骤保持绿色任务。
- 上传滚动 Release 前逐个校验安装包对应的 `.sig` 文件，缺失即拒绝 `--clobber` 上传，避免未签名安装包覆盖 `latest.json` 引用的同版本签名资产。
- 更新相关文档与静态测试同步新的签名发布约束。
