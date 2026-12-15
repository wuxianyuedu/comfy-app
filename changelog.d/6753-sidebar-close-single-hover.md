## Fixed

- 侧栏折叠轨上「悬停一行、整列关闭钮一起亮」：`studio/SidebarRowClose` 的 ✕ 浮现判据曾带一条**列级** `group-hover/menu-column:opacity-100`（ISSUE #6282 为「指针从行移向 ✕ 时行级悬停断了」加的），它表达的是「指针在这一列里」⇒ 悬停任意一行会让整列每行的 ✕ 同时出现（#6753）。现在只认本行：`group-hover/menu-item`（项目分组行走 `group-hover/row`）+ `group-focus-within/...` + ✕ 自己的 `hover:opacity-100` 兜底；列级组不再参与 ✕ 的可见性。#6282 那一档不回归 —— 层级（轨右缘热区 `z-0` < ✕ `z-base`）已由 `ui/sidebar` 保证，指针落在 ✕ 命中区里命中的就是它自己。
