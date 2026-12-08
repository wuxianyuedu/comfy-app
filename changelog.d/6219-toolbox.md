## Added

- 新增独立工具台 `pnpm toolbox`（`tools/toolbox/`）：不进主应用的本地页面，按分组列出 `tools/**/*.ps1` 入口与精选 `pnpm` 脚本（含 `design:audit` / `design:audit:render`），显示每个工具文件头的注释说明；点选即运行并实时流式输出，标「会改文件 / 库」「长驻 / 分钟级」的二次确认。执行面复用应用内控制台的同一个 `createConsoleRunner`（单槽、10 分钟上限、输出上限、整棵进程树回收）。只绑 `127.0.0.1`，运行请求只收工具 id，客户端不能传任意命令行。指南见 `docs/guide-toolbox.md`。
