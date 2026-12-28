## Added

- **MCP 调用方身份（同机多 AI 协同的地基）**：应用内 MCP 端点 `POST /api/mcp` 与独立 HTTP 入口 `tools/workshop-mcp-http.ts` 读 `x-comfy-agent` 请求头（纯 Node / stdio 入口读 `COMFYAPP_AGENT_ID` 环境变量），归一化（去空白、内部空白折连字符、限长 40、含控制字符判非法）后带进本次请求——`auditLog.actorId` 记 `agent:<名>`、`meta.agent` 记名字，`actorType` 仍为 `ai`；没带身份时保持旧口径（`actorId = workshop-bridge`）。含控制字符的 `x-comfy-agent` 头按非法请求 400 拒收（JSON-RPC `-32600`）；工具所有失败回包 / 冲突提示带 `[agent:<名>] ` 前缀。`SERVER_INSTRUCTIONS` 补「同机多 AI 协同」一条，告诉客户端在配置里带上 `x-comfy-agent`。多个 AI 同机写同一个项目时，审计可按 `actorId` 归因到具体 AI。
