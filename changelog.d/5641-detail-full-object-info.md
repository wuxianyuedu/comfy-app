## Fixed

- 工作流详情首次打开（ISSUE #5641 / `workflow.detailFull`）：`raw.ts` 新增按类拉取地基 `fetchObjectInfoClass(es)`（逐类 5 分钟缓存 / 30s 失败负缓存 / 在途去重 / 单类失败只缺一项），`fetchWidgetOrderTable` 与 `createObjectInfoResolvers` 接受工作流实际涉及的 class_type 集合；`detailFull` / 子图详情从 raw 节点收集类名注入，不再为一张小工作流下载全量 `/api/object_info`（实测 5MB / 10s → 17 类小请求 / 约 21KB）。回归用例验证不请求全量端点、控件顺序与 COMBO 候选仍能还原。
