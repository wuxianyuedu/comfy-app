## Changed

- **同一外壳与同一动作收口到一份实现**（ISSUE #6108）：模型适配与模式契约左栏共用
  `SideNavShell`；`Button` 的 `destructive` 变体标为 `danger` 的 legacy 别名（同一份类串），
  两处「不可撤销覆盖」按钮统一 `danger`；UI 控件总览改用 `DocumentFrame`，视口高度字面量
  收成 `APP_VIEWPORT_HEIGHT_CLASS`（设置页两处与总览共用）；镜头评审弹窗的裁决徽标改走
  `ui/badge` 的 tone 轴；备份路径框改用 `ui/input`；设置·日志的三段分组标题改 `<h3>`；
  工坊视频 stage 的同屏重复片段计数删掉，导航摘要与正文同一句式。
