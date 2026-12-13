## Changed

- **底栏不再显示本地服务退出原因（#6423）**：`BrowserStatusBar` 删除中间那格 `DevServerExitItem`，用户看到的断开会话仍由最右「应用服务」状态点表达；完整退出原因保留在它的 tooltip 与消息中心历史里。`BrowserStatusBar.test.tsx` 改判「底栏可见文字里没有这句话，hover 状态点仍能读到原因」。
