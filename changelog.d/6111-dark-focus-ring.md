## Fixed

- **暗色主题下项目入口闸的输入框焦点不可见**（ISSUE #6111）：手写 `<input>` 的
  `focus:border-border-strong` 在暗色档与常态边框同值（`#262628`）⇒ 零可见差。
  改用 `ui/input` 基元（`focus-visible:border-ring`，品牌色）。`globals.css` 的暗色
  `border` / `border-strong` 处补注释：两者同值，不得用作焦点 / 强弱指示。
