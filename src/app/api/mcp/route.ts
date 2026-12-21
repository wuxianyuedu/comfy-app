// App-hosted Workshop MCP endpoint (Streamable HTTP, stateless, JSON response).
// This file is part of the build-time module graph: keep it ASCII-only with
// English comments (a multibyte char in a rendered code frame panics next build).
// The transport runs inside the Next process on the app's own port, so there is
// no second listener and no separate lifecycle to manage.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { logger } from "~/server/lib/logger";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";
import { buildWorkshopMcpServer } from "~/server/mcp/workshop-mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Stateless MCP POST endpoint. Each request gets a fresh server/transport pair;
 * no session store and no SSE stream. The same write-origin gate as other /api
 * write routes keeps cross-origin pages from driving these tools.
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

/** GET/DELETE are SSE/session operations; this stateless endpoint only serves POST. */
export function GET(): Response {
  return new Response("Method Not Allowed", { status: 405 });
}

export function DELETE(): Response {
  return new Response("Method Not Allowed", { status: 405 });
}
