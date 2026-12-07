## Fixed

底部状态栏「日志面板」按钮在错误计数 > 0 时，把可见数字带进可访问名（#6181）：`日志面板 (关)，8 条错误 — Ctrl+Shift+L`，Label in Name 成立，axe `label-content-name-mismatch` 在该形态下归零；错误数为 0 时名字与原来一致。`BrowserStatusBar.test.tsx` 的 LogProvider 桩改为可设计数，补一条「计数 > 0 时名字包含徽标数字」的用例。
