## Added

- **新增 `workshop_get_activity` 变更活动流工具**：按时间倒序读取项目 `auditLog`，返回
  `{ at, actor, action, objectType, objectId, summary, changes }`；before/after 压成
  「改了哪项、从什么到什么」的可读摘要（镜头 / 角色 / 场景按 id 比对），不返回整包 JSON。
  支持 `sessionId` / `projectId`、`since`、`before` 分页游标、`limit` 与 `actor` 过滤，
  回包附 `activeActors`（近 `windowMinutes` 分钟默认 10 有动作的 actor 与最后活动时间）。
- **写工具 stale / 冲突提示指路活动流**：冲突错误与 `stale` 回包提示先看
  `workshop_get_activity` 了解变更流，再决定重读或覆盖。
