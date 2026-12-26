## Security

- `script-src` 去掉 `'unsafe-inline'`：主窗口通过 `src/proxy.ts` 逐请求注入 nonce + `strict-dynamic`（CSP 构建唯一出处 `src/lib/csp.ts`，`COMFY_CSP_NONCE=0` 可回退）；Tauri 启动页为固定内联脚本与窗口按钮兜底属性改用 sha256/unsafe-hashes 放行，两处同口径禁止 unsafe-inline。
