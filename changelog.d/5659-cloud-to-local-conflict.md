## Fixed

- 云端/官方模型「转本地」同名冲突不再无脑落盘（ISSUE #5659）：
  - 转本地前先查本机同名磁盘工作流；有同名弹出**差异对比窗口**（任务类型/模式、对外参数、连线/输出、关键配置、RAW 图逐项对照），用户明确选「覆盖 / 另存为新名 / 取消」，默认不覆盖、不丢本地内容。
  - 服务端 `workflow.localConflicts` 返回同名本地行 + 纯 diff（`workflowLocalDiff`）；`workflow.exportForLocalEdit` 增 `mode: block|overwrite|rename`，**服务端收口不产生两条同名磁盘行**；`overwrite` 更新既有本地行、`rename` 唯一改名，同 checksum 幂等保留。
  - 同名判据 + 唯一改名收在 `workflow-name-conflict.ts`（纯函数，应用层承唯一性）。
  - 同批测试：纯 diff（7）、纯同名（4）、服务端冲突/三分支（5）、UI 用例（2）。
