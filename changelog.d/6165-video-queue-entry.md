## Fixed

- **视频队列弹窗补回入口（ISSUE #6165）**：`VideoQueueModal` 此前没有任何打开者，
  连同 `videoQueueOpen` 状态是死入口。现在队列屏顶部操作条新增「视频队列」按钮
  （`QueueActionBar`），打开只读视频队列弹窗；产品文档 FR-OP-02 记下入口。
- 渲染态审计同步：`surface:video-queue` 从「运行期到不了」清单移除，
  `openSurface("video-queue")` 先经命令面板切到「队列」、再点「视频队列」按钮；
  用例补 `planFor` 的打开动作与 `QueueMonitor` 的入口转交。
- 边界：弹窗仍只读（批量提交早已退役）；详情入口仍以历史视图为准（#2422）。
