## Fixed

- **侧栏开合偏好终于被读回来（#6296）**：`setOpen` 一直写 `sidebar_state` cookie，但注释指向的 `(main)/layout.tsx` 已不存在、`defaultSidebarOpen` 也没人传，刷新后总是回到展开。`browser-storage` 补 `readCookieItem`；`SidebarProvider` 用 `useSyncExternalStore`（server snapshot `null`、client snapshot 读 cookie，水合后采用，不 mismatch）把它接进 `resolveRailCollapsed` 的 `preferredOpen`。宽窗 + cookie=false 现在按用户偏好收起且不标成「自动」；窄窗仍归纪律。补 2 条 cookie 读侧用例 + 2 条侧栏偏好用例。
