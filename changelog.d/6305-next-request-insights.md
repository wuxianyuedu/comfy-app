## Added

- **启用 Next 16.5 Request Insights（dev-only，ISSUE #6305）**：`next.config.js` 的 `experimental.requestInsights: IS_DEV`，生产构建关闭；dev 起来后 `pnpm exec next experimental-request-insights list` / `get <id>` 可看 App Router 请求的编译 / RSC / 数据分段耗时。真机读数：`/settings` 4.51s、`/workshop` 2.23s、`/workspace` 4.55s；`get` 能展开 `compile route` / `render route` / `waitShellReady` 等 span。文档 `launch-and-build.md` 增加入口与边界；补配置形状用例。
