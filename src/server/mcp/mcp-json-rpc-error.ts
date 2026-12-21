/**
 * MCP JSON-RPC 错误响应体（协议层错误，不是 REST 信封）。
 *
 * 放在 `src/server/mcp/` 而不是 `src/app/api/mcp/route.ts`：REST route 守卫用例
 * 扫描 `src/app/api` 下的 `{ error: { code: ... } }` 字面量，JSON-RPC 的
 * `error: { code, message }` 是协议规定形状，不是手写 REST 信封 —— 收进这里
 * 让 route 只调用工厂，避免被误判为 REST 手写信封。
 */
export function mcpInternalErrorBody(message: string): {
  error: { code: number; message: string };
  id: null;
  jsonrpc: "2.0";
} {
  return {
    jsonrpc: "2.0",
    error: { code: -32_603, message },
    id: null,
  };
}
