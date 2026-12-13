## Changed

- **dev 日志里的 `MaxListenersExceededWarning` 有了读数与结论（ISSUE #6430）**：`pnpm dev` 的 stderr 会连续滚出 `12 unpipe/error/close/finish listeners added to [Socket]` —— `--trace-warnings` 把它钉在 next@16.5.0 dev 的 static-paths worker（每路 `pool.getStdout().pipe(…).pipe(process.stdout)`，worker 收掉即解绑），冷 `staticPaths` 缓存下的并发首次渲染越过默认上限，应用程序里没有任何一帧；不调 `setMaxListeners`、不当内存泄漏处理。复现与判据见 `docs/guides/DEV-QUERIES.md` §10。
