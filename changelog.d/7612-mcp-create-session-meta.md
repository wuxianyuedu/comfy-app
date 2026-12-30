## Fixed

- `workshop_create_session` 的 `type` / `tone` / `logline` 不再被 production 默认值覆盖：新建项目时与标题一并写入 production，之后 `workshop_get_session` 读回与入参一致；绑定既有 `projectId` 时按 patch 语义只改显式给出的元信息字段。
- 项目类型取值严格校验：`workshop_create_session` 与 `workshop_set_meta` 对词表外的 `type` 直接报错并列出可选值，不再静默回落或忽略（#7612）。
