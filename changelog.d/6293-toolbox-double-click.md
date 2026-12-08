## Added

- 独立工具台补 Windows 双击入口 `tools/start/toolbox.ps1`（#6293）：双击启动 `pnpm toolbox`，并在监听成功后经 `src/lib/shell/open-in-browser.ts` 自动用系统默认浏览器打开页面；服务端新增 `--open`（缺省仍只打印 URL，保持终端用法不变）。停止仍是窗口内 `Ctrl+C`（先回收在跑的命令）。跨平台入口仍是同一条 `pnpm toolbox`，`.ps1` 只做定位 → 转交 → 收尾。指南 `docs/guide-toolbox.md`。
