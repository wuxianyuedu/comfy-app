## Fixed

历史任务卡里两个可滚动提示词区（卡片定高预览 + 全文弹窗）补为键盘焦点站点（#6160）：`tabIndex={0}` + `focus-visible:ring-2` 可见焦点环，axe `scrollable-region-focusable` 从 14 处（7 卡 × 2 区）归零；键盘 Tab 可落到滚动区并用方向键滚动查看被裁掉的文字。`HistoryTaskCard` 用例补两条 DOM 判据（tabindex / 焦点环类）。
