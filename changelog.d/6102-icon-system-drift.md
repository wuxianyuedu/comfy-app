## Fixed

图标体系漂移（#6102）：5 份手写「画布」svg 收成 `ui/canvas-glyph`（lucide `PanelsTopLeft`，尺寸只收 16/20/24、线宽 2），导航 / 外壳 / 项目分区栏 / 项目卡片 / 空态统一引用；侧栏 26 枚图标从 22px/1.8 收口到 20px + lucide 默认线宽，顶栏与命令面板不再各写 `strokeWidth` / `stroke-2!`。`⚙` / `✕` 字符图标全部换成 lucide `Settings` / `X`（画布设置抽屉、导入弹窗、供应商模型行等 13 处）；工坊 Agent 浮层、ComfyUI 控制台、视频队列的状态 / 占位图标收敛到 16 档，消息中心空态改走 `EmptyState` 基元渲染。新增 `tests/icon-single-source.test.ts` 钉住「画布图标单一出处 / 无 `strokeWidth={1.8}` / 无字符图标」。
