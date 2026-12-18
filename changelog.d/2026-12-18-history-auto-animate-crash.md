## Fixed

- **历史页 `auto-animate` 崩溃与「切回刷新一次」**：`HistoryVirtualCardGrid` 把 `auto-animate` 挂在虚拟化容器上，而页签是「常驻挂载、仅 CSS 隐藏」——切走时容器宽度量到 0 走「全量渲染」分支、切回时恢复宽度切成「虚拟化行」分支，整棵子树在两态间重建。`auto-animate` 的 MutationObserver 因此 ① 对整批卡片重放 FLIP（表现为切回刷新一次），② 在虚拟化行增删时于 `deletePosition` 读一个已移除元素的 `rect.top` 崩 `Cannot read properties of undefined (reading 'top')`。现在**移除该虚拟化列表上的 auto-animate**（`useAutoAnimate`/`animateRef`/`setRefs` 一并摘掉，`ref` 直接用 `setListEl`），条目级 FLIP 动画随之取消，回到该文件「列表不挂 FLIP」的原意；同步删掉测试里两条 FLIP 挂载用例。
