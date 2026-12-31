// 应用内托管的工坊 MCP 端点（Streamable HTTP，stateless，JSON 应答）。
// transport 跑在 Next 进程内、复用应用自己的端口：没有第二个监听器，
// 也没有独立的进程生命周期要管。
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { logger } from "~/server/lib/logger";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";
import { mcpInternalErrorBody, mcpInvalidRequestErrorBody } from "~/server/mcp/mcp-json-rpc-error";
import { buildWorkshopMcpServer } from "~/server/mcp/workshop-mcp";
import { createAppMediaExecutor } from "~/server/api/workshop-media-executor";
import { createAppCodeFilmExecutor } from "~/server/api/codefilm-mcp-executor";
import {
  AGENT_HEADER,
  formatBridgeActorMessage,
  parseAgentName,
  runWithBridgeActor,
} from "~/server/workshop/bridge-actor";
import { rejectOverMcpRateLimit } from "./rate-limit";

/**
 * stateless 的 MCP POST 端点：每个请求新建一对 server/transport，没有会话存储、
 * 不开 SSE 流。写请求走与其他 /api 写端点同一条同源闸，拦下跨站页面驱动这些工具。
 */
export async function POST(request: Request): Promise<Response> {
  const denied = rejectCrossOriginWrite(request);
  if (denied) {
    return denied;
  }
  /* 同机多 AI 协同：请求头 `x-comfy-agent` 声明调用方身份；含控制字符直接拒收。 */
  const parsedAgent = parseAgentName(request.headers.get(AGENT_HEADER));
  if (!parsedAgent.ok) {
    return Response.json(mcpInvalidRequestErrorBody(`${AGENT_HEADER} 头含非法控制字符，拒绝请求`), {
      status: 400,
    });
  }
  const actor = parsedAgent.agent;
  /* 限流收口（写端点限流覆盖硬闸的要求）：每个 POST 都新建一对 server/transport
   * 并 connect，拉起一整套工坊工具注册面，属于「会拉进程面」的贵端点。按请求体
   * 分档（protocol / read / write）各自预算，只读工具按逐镜扇出的真实节奏放宽；
   * 429 带 Retry-After 与 JSON-RPC 错误信封（见 ./rate-limit）。GET/DELETE 是
   * 405 桩，没有可计费的动作，不挂。 */
  const limited = await rejectOverMcpRateLimit(request);
  if (limited) {
    return limited;
  }
  try {
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    const server = buildWorkshopMcpServer({
      media: createAppMediaExecutor(),
      codefilm: createAppCodeFilmExecutor(),
    });
    await server.connect(transport);
    /* 归一化后的身份带进本次请求的工具调用与桥写审计（工具失败回包也会带上前缀）。 */
    return await runWithBridgeActor(actor, () => transport.handleRequest(request));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logger.error(`[mcp] POST failed | ${formatBridgeActorMessage(actor, "internal")} | ${reason}`);
    return Response.json(
      mcpInternalErrorBody(formatBridgeActorMessage(actor, "MCP request failed")),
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
