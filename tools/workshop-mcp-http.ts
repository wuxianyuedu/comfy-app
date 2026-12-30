// ── Workshop MCP：HTTP(Streamable) transport 入口（tools/workshop-mcp-http.ts）───
// 独立 Node HTTP 服务，暴露 Streamable MCP 端点（端口由 scripts/app-port.mjs 的
// resolveMcpHttpPort 解析，基址见 MCP_HTTP_PORT_BASE），供应用内 agent 或支持 HTTP MCP
// 的客户端连接。与 stdio 共用同一份工具定义。
//
// 采用无状态模式（sessionIdGenerator: undefined + enableJsonResponse），
// 每个请求新建 server/transport，无需会话存储。日志走 stderr。
//
// **可达面是本机回环**：这些工具会改库、删会话、发起出图/出视频（花的是本机额度），
// 而入口没有任何鉴权 —— 所以「谁能连上」就是唯一的信任边界。`listen()` 省略 host
// 时 Node 绑 `::`（所有网卡，Windows 双栈下同形暴露 IPv4），同网段主机与用户浏览器里
// 打开的任意站点都能驱动它；故这里显式取 `~/lib/endpoints` 的 `LOOPBACK_HOST`
// （硬规则 20：回环主机只有这一个出处，且必须写 `127.0.0.1` 不写 `localhost`）。
import http from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { LOOPBACK_HOST } from "~/lib/endpoints";
import { mcpInvalidRequestErrorBody } from "~/server/mcp/mcp-json-rpc-error";
import { AGENT_HEADER, parseAgentName, runWithBridgeActor } from "~/server/workshop/bridge-actor";
import { workshopDataRoot } from "~/server/workshop/data-root";
import { resolveAppPort, resolveMcpHttpPort, resolveRepoRoot } from "../scripts/app-port.mjs";

/* 启动方（如桌面 MCP 客户端）给的 cwd 未必是应用根：在加载 MCP 模块图**之前**
 * 按入口自身位置校准到所属检出根，使配置与产物的相对路径不随 cwd 漂移；
 * 两份检出并行时各自定位到自己的根，产物各归各的 data/。 */
const APP_ROOT = resolveRepoRoot();
const CWD_CORRECTED = process.cwd() !== APP_ROOT;
if (CWD_CORRECTED) {
  process.chdir(APP_ROOT);
}
const { port: PORT, source: PORT_SOURCE } = resolveMcpHttpPort(APP_ROOT);
const ENDPOINT = process.env["MCP_HTTP_PATH"] ?? "/mcp";
const DATA_ROOT = workshopDataRoot(APP_ROOT);
const APP_URL =
  process.env["COMFYAPP_URL"] ?? `http://${LOOPBACK_HOST}:${resolveAppPort(APP_ROOT)}`;

/* 跨源默认**关闭**：本机原生 MCP 客户端不需要 CORS，而发出通配头等于把「任意网页
 * 可驱动这些写操作」这条路径打开。确有浏览器客户端时，用 `MCP_HTTP_ALLOWED_ORIGINS`
 * 逐条放行具体 origin（逗号分隔，不做通配）。 */
const ALLOWED_ORIGINS = (process.env["MCP_HTTP_ALLOWED_ORIGINS"] ?? "")
  .split(",")
  .map((entry) => entry.trim())
  .filter((entry) => entry.length > 0);

const httpServer = http.createServer((req, res) => {
  const origin = req.headers.origin;
  if (typeof origin === "string" && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Accept, MCP-Protocol-Version, X-Comfy-Agent",
    );
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }

  if (req.url?.startsWith(ENDPOINT) === true && req.method === "POST") {
    void handlePost(req, res);
    return;
  }

  res.writeHead(405, { "Content-Type": "text/plain" }).end("Method Not Allowed");
});

async function handlePost(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    const header = req.headers[AGENT_HEADER];
    const rawAgent = Array.isArray(header) ? (header[0] ?? null) : (header ?? null);
    const parsedAgent = parseAgentName(rawAgent);
    if (!parsedAgent.ok) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(mcpInvalidRequestErrorBody(`${AGENT_HEADER} 头含非法控制字符，拒绝请求`)),
      );
      return;
    }
    /* 动态 import 保证整条 MCP 模块图在 cwd 校准之后才求值（配置/产物路径按 cwd 起算）。 */
    const [{ buildWorkshopMcpServer }, { createHttpMediaExecutor, createHttpCodeFilmExecutor }] =
      await Promise.all([
        import("@/server/mcp/workshop-mcp"),
        import("@/server/workshop/app-client"),
      ]);
    const mcp = buildWorkshopMcpServer({
      media: createHttpMediaExecutor(APP_URL),
      codefilm: createHttpCodeFilmExecutor(APP_URL),
    });
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await runWithBridgeActor(parsedAgent.agent, () => transport.handleRequest(req, res));
  } catch (error) {
    console.error("[workshop-mcp-http] 处理请求失败:", error);
    if (!res.headersSent) {
      res.writeHead(500).end("Internal Server Error");
    }
  }
}

httpServer.listen(PORT, LOOPBACK_HOST, () => {
  /* 端口打印实测值而不是回显入参：`MCP_HTTP_PORT=0` 时内核分配随机端口，
   * 真实入口冒烟用例据此读回实际监听端口再发请求（回显 0 会连不上）。 */
  const address = httpServer.address();
  const listeningPort = typeof address === "object" && address !== null ? address.port : PORT;
  console.error(
    `[workshop-mcp-http] Workshop MCP HTTP 服务已启动: http://${LOOPBACK_HOST}:${listeningPort}${ENDPOINT}（仅本机回环；跨源客户端需登记 MCP_HTTP_ALLOWED_ORIGINS）`,
  );
  /* 启动即念出解析结果（端口 / 应用根 / 数据根），不让人猜当前指向哪份检出。 */
  console.error(
    `[workshop-mcp-http] 应用根=${APP_ROOT} · 数据根=${DATA_ROOT} · 端口来源=${PORT_SOURCE} · cwd 已校准=${CWD_CORRECTED}`,
  );
});

process.on("SIGTERM", () => {
  httpServer.close();
  process.exit(0);
});
process.on("SIGINT", () => {
  httpServer.close();
  process.exit(0);
});
