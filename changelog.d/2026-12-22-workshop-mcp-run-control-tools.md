## Fixed

- `docs/workshop-mcp.md` 工具表补齐 `workshop_run_pause` / `workshop_run_resume` / `workshop_run_approve` / `workshop_run_cancel` 四行（入参、状态转移、stdio 宿主限制），与正文和代码注册一致；产品文档中的 MCP 工具数同步为 32。
- 工具数对账判据补上 `VERBS` 表模板字面量注册形态（`workshop-run-control-tool.ts`），堵住「工具表漏列四动词却仍判绿」的盲区。
