// ── Workshop MCP：stdio transport 入口（tools/workshop-mcp-stdio.ts）──
// 供外部 AI 客户端（Claude Desktop / Cline / 自定义 agent）以 stdio 连接。
// 用法：tsx tools/workshop-mcp-stdio.ts（或经 pnpm exec）。
// 注意：所有日志必须走 stderr，stdout 仅用于 MCP 协议帧。
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { LOOPBACK_HOST } from "~/lib/endpoints";
import { currentBridgeActor } from "~/server/workshop/bridge-actor";
import { workshopDataRoot } from "~/server/workshop/data-root";
import { resolveAppPort, resolveRepoRoot } from "../scripts/app-port.mjs";
/* 日志目的地钉到 fd 2，必须在加载 workshop-mcp（及其整条 logger 链）之前完成：
 * ESM 静态 import 会提升，所以这里只静态引无日志副作用的模块，MCP 侧用
 * 动态 import() —— 顺序由运行时保证，不依赖「哪个 import 写在前」的编排纪律。
 * 开关走近 `process.env` 而非 env.js：这是宿主级方向开关，不随包分发。 */
process.env["LOG_TO_STDERR"] = "1";

/* 桌面客户端给的 cwd 未必是应用根：按入口自身位置校准，配置与产物才不会
 * 随 cwd 漂移；两份检出并行时各归各的 data/。 */
const APP_ROOT = resolveRepoRoot();
const CWD_CORRECTED = process.cwd() !== APP_ROOT;
if (CWD_CORRECTED) {
  process.chdir(APP_ROOT);
}
const APP_URL =
  process.env["COMFYAPP_URL"] ?? `http://${LOOPBACK_HOST}:${resolveAppPort(APP_ROOT)}`;

async function main() {
  const { buildWorkshopMcpServer } = await import("@/server/mcp/workshop-mcp");
  const { createHttpMediaExecutor, createHttpCodeFilmExecutor } =
    await import("@/server/workshop/app-client");
  const server = buildWorkshopMcpServer({
    media: createHttpMediaExecutor(APP_URL),
    codefilm: createHttpCodeFilmExecutor(APP_URL),
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `[workshop-mcp-stdio] 应用根=${APP_ROOT} · 数据根=${workshopDataRoot(APP_ROOT)} · cwd 已校准=${CWD_CORRECTED} · 身份=${currentBridgeActor() ?? "未声明（可设 COMFYAPP_AGENT_ID）"}`,
  );
  // 进程随 transport 读取 stdin 保持存活；错误走 stderr，不污染协议流。
}

main().catch((error: unknown) => {
  console.error("[workshop-mcp-stdio] 启动失败:", error);
  /* `process.exitCode` 而不是 `process.exit`：后者会截断尚未 flush 的 stderr。
   * 起不来的 stdio 服务没有活着的 transport，事件循环自然排空即退。 */
  process.exitCode = 1;
});
