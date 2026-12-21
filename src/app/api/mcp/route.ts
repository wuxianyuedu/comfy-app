// 应用内托管的工坊 MCP 端点（Streamable HTTP，stateless，JSON 应答）。
// transport 跑在 Next 进程内、复用应用自己的端口：没有第二个监听器，
// 也没有独立的进程生命周期要管。
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { logger } from "~/server/lib/logger";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";
import { buildWorkshopMcpServer } from "~/server/mcp/workshop-mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * stateless 的 MCP POST 端点：每个请求新建一对 server/transport，没有会话存储、
 * 不开 SSE 流。写请求走与其他 /api 写端点同一条同源闸，拦下跨站页面驱动这些工具。
 */
export async function POST(request: Request): Promise<Response> {
  const denied = rejectCrossOriginWrite(request);
  if (denied) {
    return denied;
  }
  try {
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      sessionIdGenerator: undefined,
    });
    const server = buildWorkshopMcpServer();
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logger.error(`[mcp] POST failed | ${reason}`);
    return Response.json(
      {
        jsonrpc: "2.0",
        error: { code: -32_603, message: "MCP request failed" },
        id: null,
      },
      { status: 500 },
    );
  }
}

/** GET/DELETE 是 SSE / 会话操作；本 stateless 端点只服务 POST。 */
export function GET(): Response {
  return new Response("Method Not Allowed", { status: 405 });
}

export function DELETE(): Response {
  return new Response("Method Not Allowed", { status: 405 });
}
