import { checkRateLimit, rateLimitRetryAfterMs } from "~/server/api/middleware/rate-limit";
import { mcpRateLimitedErrorBody } from "~/server/mcp/mcp-json-rpc-error";
import {
  classifyMcpRateLimitClass,
  MCP_RATE_LIMIT_POLICIES,
  type McpRateLimitClass,
} from "~/server/mcp/mcp-rate-limit-policy";

/** 桶键的唯一出处（端点名 + 档位，不含任何客户端请求头）。 */
export function mcpRateLimitBucketKey(cls: McpRateLimitClass): string {
  return `rest:workshop-mcp:${cls}`;
}

/**
 * 应用内 MCP 端点的限流闸：`POST /api/mcp` 每次都会新建 server + transport 并拉起
 * 整套工具注册面，属于「会拉进程面」的贵端点。
 *
 * - 按请求体归到 `protocol` / `read` / `write` 一档，各档独立预算（档位与理由见
 *   `mcp-rate-limit-policy`）：只读工具按逐镜扇出的真实节奏放宽，写 / 生成类保持收紧。
 * - 键只由端点名与档位组成，不读 `x-forwarded-for` 之类客户端可伪造的请求头：
 *   换头换桶的绕过不再成立，同一端点每个档位只有一个本地桶。
 * - JSON-RPC 批量（数组）整批按最高档记一次，不按批内条数放大。
 * - 超限回 HTTP 429 + `Retry-After` + JSON-RPC 错误信封（-32000），客户端知道要等
 *   多久再续，而不是看到裸 429 把端点当坏掉。
 */
export async function rejectOverMcpRateLimit(request: Request): Promise<Response | null> {
  let body: unknown;
  try {
    body = await request.clone().json();
  } catch {
    /* catch-ignore: 非 JSON / 空 body 读不出档位，按最严的写档计，不能让坏请求白拿宽松额度 */
    body = undefined;
  }
  const cls = classifyMcpRateLimitClass(body);
  const policy = MCP_RATE_LIMIT_POLICIES[cls];
  const key = mcpRateLimitBucketKey(cls);
  if (checkRateLimit(key, policy.max, policy.windowMs)) {
    return null;
  }
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil(rateLimitRetryAfterMs(key, policy.windowMs) / 1000),
  );
  return Response.json(mcpRateLimitedErrorBody(retryAfterSeconds), {
    status: 429,
    headers: { "Retry-After": String(retryAfterSeconds) },
  });
}
