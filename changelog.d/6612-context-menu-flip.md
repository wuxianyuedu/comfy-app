## Fixed

- **应用内右键菜单靠窗口底部时被切掉**（ISSUE #6612）：手写菜单此前 `left/top` 直接取
  `event.clientX/clientY`，既没有「下方装不下就翻到点上方」，也没有把菜单夹进视口——视口底边一撞，
  超出部分既看不见也点不到。现在落点计算抽成纯函数 `placeContextMenu`（`place-menu.ts`）：
  放不下就整体翻上、翻过去仍放不下就夹进视口（四周留 4px 边距）、比可用高度还高时给出
  `maxHeight` 上限并允许内部滚动（对应 ISSUE #4188「按可用空间限高，不许写死整屏比例」的口径）。
  组件在 `useLayoutEffect` 里量一次尺寸后写 `style`，菜单项内容、`role="menu"` / `menuitem` 语义、
  `pointerdown` 收起纪律与全窗口兜底监听口径均不变。
