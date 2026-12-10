## Fixed

- 侧栏悬停串色：`ui/sidebar` 的整列容器与每行 li 曾挂同名 `group/menu-item`，Tailwind 命名组变体「任一同名祖先命中即成立」，于是指针落在侧栏任意处、整列导航项同时亮起悬停背景。列级让位（ISSUE #6282 的图标轨 ✕ / rail / 胶片拉宽）改挂独立组名 `menu-column`，行内反馈只认本行（#6392）。
