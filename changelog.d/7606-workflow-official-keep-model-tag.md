## Fixed

- **工作流「转为官方」后丢失模型标签、落入「未标记模型」（ISSUE 7606）**：`src/lib/workflow/workflow-copy-to-online.server.ts::copyLocalWorkflowToOnline` 此前逐字段拷贝 `rawJson / positions / paramMap / workflowIO / modes / defaultMode / taskType`，但漏拷存在关联表里的 `modelTags`（旧注释「模型标签不拷」已过时）。修法：读源行标签名（`getTemplateTagRows`），经 `upsertByNames` + `setModelTags` 落到目标在线行，覆盖 / 新建两条路径都带上；overwrite 的 rollback 还原 twin 旧标签（新建 rollback 删行，关联表 onDelete cascade 自动清）。仅当源行有标签时才写，避免给无标签行多一次事务。转云端 / 推送在线共用同一份复制语义，一并保留标签。补 `tests/workflow-convert-to-online.test.ts` 两条复现用例（含「按模型」树分组断言）。
