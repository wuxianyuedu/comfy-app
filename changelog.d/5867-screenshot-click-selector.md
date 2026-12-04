## Added

- `pnpm screenshot` 新增 `--click <选择器>`（#5867）：页面就绪后点开对应控件再截，
  让「模式契约 / 控制台」这类非路由的 sidebar view 也能走同一入口，不必每次写一次性
  Playwright 脚本；点击走 `locator().first()`，容纳侧栏与页头同名多项。
  用法文档 `docs/guides/ui-screenshot.md` 已补示例。
