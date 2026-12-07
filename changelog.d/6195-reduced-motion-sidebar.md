## Fixed

减少动效档下首页的非零过渡声明从 43 处降到 20 处（#6195）：侧栏开合（面板 `width/left/right` 200ms、菜单项 `width/height/padding` 150ms）归入规范 06 §6.7 的第 ② 档「大位移」，在 `prefers-reduced-motion: reduce` 下对 `sidebar` / `sidebar-container` / `sidebar-rail` / `sidebar-group-label` / `sidebar-menu-button` 统一 `transition-duration: 0s !important`；打开态胶片的自绘 `transition-[width,box-shadow]` 加 `motion-reduce:transition-none`。剩余 20 处是 §6.7 ③ 明确豁免的短程 hover/focus 反馈（tooltip / 按钮底色 / 折叠箭头），保持不动。`data-slot` 收集器同批补认 Base UI `useRender` 的 `slot:` 写法（否则 `sidebar-menu-button` 等会被误判成源码里不存在）。
