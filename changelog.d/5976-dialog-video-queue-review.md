## Fixed

- **视频队列弹窗（FR-OP-02）弹窗评审 3 项（#5976）**：① P1「刷新」纯文字点击区跌破 WCAG 2.5.8 24×24 底线 ⇒ 改 `ui/button` `size="icon-xs"`（24px）配 `RefreshCw` 图标，纯图标补名走 `Hint` 的 `accessibleName`；② P2 加载失败只有一句「加载队列失败」、无原因、无就地重试、成功后不清 ⇒ 换 `ui/alert` 错误块（title「读取队列失败」+ description「可能原因：应用服务未启动 / 网络中断」+ 根因详情 `errorMessage` + 「重试」直连 `loadTasks`），`loadTasks` 成功分支 `setError("")`；③ P2 空态手绘 `<p>` ⇒ 走 `ui/empty-state` 唯一出口，title「暂无视频生成任务」+ description「本队列只显示已提交的 VIDEO 任务；新视频请到创作台『视频』模式生成。」，并修 `EmptyState` `variant="panel"` 档此前丢掉 `description` / `action` 的缺陷（现在渲染，与 `page` 档对齐）。
