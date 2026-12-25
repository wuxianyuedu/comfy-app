## Added

- 操作审计统一落库：`auditLog` 增加 actor、runId、对象、before/after、outcome 与变更单关联等结构化列，
  `authedProcedure` mutation 中间件、production REST 保存与工坊纯 Node 桥统一写入，可按项目 / 对象 /
  actor / runId / 事件查询（`audit.list`）。
- AI 改动变更单通道：新增 `changeRequest` 表与提案 → 审批 / 驳回流程，自主 run 的剧本、角色、分镜与
  剧本改写经变更单落库，`stage` 模式批准前不改 production，`run.approve`（含工坊 MCP）通过后生效，
  `auto` 模式自动审批但保留申请与批准两条审计；提供 `changeRequest.list / requestContent / approve / reject`。

## Changed

- run 启动生成持久化 `runId`，审批与变更单审计可追溯到具体 run；RBAC 角色变更改由统一审计中间件产出，
  避免手工与通用路径重复记账。
