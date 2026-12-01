## Changed

- 开启「悬停显示错误与按钮」后不再撑高卡片：错误条与动作排收进 `absolute top-full` 覆盖面板，悬停 / 键盘聚焦时以不透明背景盖住下方格子，卡片本体占位固定。两档共用同一份 `errorBar` / `actionBar` JSX，内容全程留在 DOM 与无障碍树；真机悬停前后卡高恒为 151px、面板 opacity 由 0 变 1。
