## Changed

- **dev 噪音读数补上复现条件与对照档（ISSUE #6430）**：`MaxListenersExceededWarning` 只在**首帧现场编译窗口 + 真浏览器**下出现（Link 预取把十几条路由的首次渲染同时排进来）—— 两次独立启动 2/2 复现、都停在 `12` 个监听器；而纯 HTTP 并发 6 / 12 路、24 路「发起即取消」在编译冷热两档都是 0 条，「请求并发数」因此不是充分条件。命令与判据见 `docs/guides/DEV-QUERIES.md` §10。
