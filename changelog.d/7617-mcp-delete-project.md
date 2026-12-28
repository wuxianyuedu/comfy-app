## Fixed

- **`workshop_delete_session` 只删会话行导致 AI 建的项目删不掉（ISSUE 7617）**：MCP 侧新增 `workshop_delete_project`（按 `projectId` 删项目并级联清理 project / production / 绑定会话 / 成片 / 任务行与磁盘产物，不可恢复），`workshop_delete_session` 描述写明只删会话行、项目仍留在列表；CLI 新增 `--delete-project <proj_...>`（经同一 MCP 工具，与 tRPC `project.delete` 共用一份级联核心）。项目级联实现抽成纯 Node 的 `delete-project-cascade-core.ts`，tRPC 与 MCP 各自注入 `db` / `workshopDb`，不再出现两套删除口径。
