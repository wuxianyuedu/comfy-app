## Changed

- 工作流库详情点「测试」时，没挂模型标签、没完成工坊封装这两种**本地就能判**的原因就地提示在工作流库界面，不再跳到测试模型页（跳过去也选不到这条工作流，只是一次空跳）。提示条可关闭、换一条工作流即清；挂好标签 / 配完对外参数后再点照旧跳转，按钮保持可点。
  判据与文案收在 `src/components/workshop/model-test-open-target.ts` 的 `modelTestPrecheckForWorkflow`（详情侧与测试页的落位判据共用同一份，`no-candidate` 仍留在测试页判）；提示条的样式沿用测试页的 `ModelTestOpenNoticeBanner`。
