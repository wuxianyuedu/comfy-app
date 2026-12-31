/**
 * MCP JSON-RPC 错误响应体（协议层错误，不是 REST 信封）。
 *
 * 放在 `src/server/mcp/` 而不是 `src/app/api/mcp/route.ts`：REST route 守卫用例
 * 扫描 `src/app/api` 下的 `{ error: { code: ... } }` 字面量，JSON-RPC 的
 * `error: { code, message }` 是协议规定形状，不是手写 REST 信封 —— 收进这里
 * 让 route 只调用工厂，避免被误判为 REST 手写信封。
 */
type McpErrorBody = {
  error: { code: number; data?: Record<string, unknown>; message: string };
  id: null;
  jsonrpc: "2.0";
};

function mcpErrorBody(code: number, message: string, data?: Record<string, unknown>): McpErrorBody {
  return {
    jsonrpc: "2.0",
    error: data === undefined ? { code, message } : { code, data, message },
    id: null,
  };
}

export function mcpInternalErrorBody(message: string): McpErrorBody {
  return mcpErrorBody(-32_603, message);
}

/** 请求本身不合法（如调用方身份头含控制字符）：JSON-RPC -32600。 */
export function mcpInvalidRequestErrorBody(message: string): McpErrorBody {
  return mcpErrorBody(-32_600, message);
}

/**
 * 限流拒绝：服务端错误 -32000，配合 HTTP 429 与 `Retry-After` 回给客户端。
 * `data.retryAfterSeconds` 与响应头同值，AI 客户端可据此续等而不是当成端点故障。
 */
export function mcpRateLimitedErrorBody(retryAfterSeconds: number): McpErrorBody {
  return mcpErrorBody(-32_000, `请求过于频繁，请在 ${retryAfterSeconds} 秒后重试`, {
    retryAfterSeconds,
  });
}
