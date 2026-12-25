## Security

- CSP 补上零风险硬化项（`next.config.js` 与 `src-tauri/tauri.conf.json` 两处同口径）：`object-src 'none'`（本应用没有 `<object>`/`<embed>` 合法用例）、生产档 `upgrade-insecure-requests`（dev 档不加 —— HMR 全跑明文回环；本机回环是 potentially trustworthy origin，浏览器不升级 `http://127.0.0.1:*` / `ws://127.0.0.1:*`，ComfyUI 页签与 Tauri 事件通道不受影响）、`report-uri /api/csp-report`。新增上报端点 `src/app/api/csp-report/route.ts`：与其它写端点同一套闸（同源 + 限流），只读前 8 KB、白名单字段截断、坏 payload 一律 204，违规结构化写应用日志（不新开 `log/` 分区）。形状判据扩到 `tests/app-metadata-and-csp-shape.test.ts`（含两处 CSP 同口径与「report-uri 落点真实且挂了闸」），行为判据在同目录 `route.test.ts`。
- `script-src` 的 `'unsafe-inline'` **本次不动**：Next 的内联 RSC/hydration 脚本要 nonce 方案，须由代理层逐请求发 nonce，会推翻「CSP 在模块级算一次」的既有判据，壳内启动页那族还要单独给 hash —— 评估与实施已转单跟踪；台账 C6 记作「硬化项已补、剩余项转单」。
