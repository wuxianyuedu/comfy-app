## Fixed

可访问名与可见文字不一致（Label in Name，#6153）：风格 / 脸 / 服饰 / 装饰 / 特效库的卡片按钮移除「选择 X：名称」式 `aria-label`（可见名称+说明+标签直接给可访问名，动作词移入 `aria-description`）；删除项目去掉「删除当前项目」、队列刷新/复制概览卡按可见文字重写；工作流库 treeitem 与排序按钮、UI 控件总览的分段浮层演示同步收口。`pnpm design:audit:render --no-shots` 的 `axe:label-content-name-mismatch` 明暗两态归零（修前本检出 59 处 / 13 屏）。
