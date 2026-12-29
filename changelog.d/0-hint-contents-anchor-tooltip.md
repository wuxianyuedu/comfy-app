## Fixed

- 悬停提示（如模式契约「必填 / 可选」徽标的悬浮说明）飘到窗口左上角：`Hint` 的 `wrap` 档锚点 `display: contents` 不生成盒子、`getBoundingClientRect` 恒为全 0，Base UI Positioner 据此把气泡算到视口左上角（实测 `(-12, 4)`）。保留 `contents` 壳承接 hover 与布局，`TooltipContent` 透传 `anchor` 指向壳内有盒子的真实子元素（实测回到按钮上方 `(239, 275)`），并补回归用例。
