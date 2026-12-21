/**
 * 应用内托管 MCP 路由的行为判据：POST 完成 initialize + tools/list，
 * 写端点同源闸拦跨站，GET/DELETE（SSE/会话操作）明确 405。这里 mock 掉工具服务端，
 * 判的是「路由把 transport / server 装配起来」这件事本身；工具清单的翻译另有
 * src/server/mcp/workshop-mcp.test.ts 守着。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { isRecord, isUnknownArray } from "~/lib/is-record";

const logger = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("~/server/lib/logger", () => ({ logger }));

/* 每请求一份新的 server（与路由一致）：stateless transport 不许跨请求复用。
 * `throwOnBuild` 让「装配失败」这条失败路径可复现，判日志 + 不回显内部原因。 */
const buildState = vi.hoisted(() => ({ throwOnBuild: false }));
vi.mock("~/server/mcp/workshop-mcp", () => ({
  buildWorkshopMcpServer: () => {
    if (buildState.throwOnBuild) {
      throw new Error("secret-internal-reason");
    }
    const server = new McpServer({ name: "comfy-workshop", version: "1.0.0" });
    server.registerTool("probe", { description: "probe" }, () => ({
      content: [{ type: "text", text: "ok" }],
    }));
    return server;
  },
}));

import { DELETE, GET, POST } from "./route";

const URL = "http://127.0.0.1:4321/api/mcp";

function frame(id: number, method: string, params: Record<string, unknown> = {}): string {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params });
}

function post(body: string, origin?: string): Request {
  return new Request(URL, {
    method: "POST",
    headers: {
      /* Node 的 Request 不像浏览器那样自动补 Host；同源闸按 Host 头取自己的源，
       * 测试里显式给，和真实 HTTP 请求一致。 */
      Host: "127.0.0.1:4321",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(origin === undefined ? {} : { Origin: origin }),
    },
    body,
  });
}

const INIT = frame(1, "initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "route-test", version: "1" },
});
const LIST = frame(2, "tools/list");

beforeEach(() => {
  logger.error.mockClear();
  buildState.throwOnBuild = false;
});

describe("POST /api/mcp", () => {
  it("initialize 回 200 与 serverInfo，且是 JSON 响应（无 SSE 流）", async () => {
    const res = await POST(post(INIT));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body: unknown = await res.json();
    expect(body).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: { serverInfo: { name: "comfy-workshop" } },
    });
  });

  it.for([10, 11])("每个请求新建 transport：第 %s 次 tools/list 都回得出工具清单", async (id) => {
    const res = await POST(post(frame(id, "tools/list")));
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(body).toMatchObject({ jsonrpc: "2.0", id });
    const result = isRecord(body) ? body.result : undefined;
    const tools = isRecord(result) ? result.tools : undefined;
    expect(isUnknownArray(tools)).toBe(true);
    const names = isUnknownArray(tools)
      ? tools.map((tool) => (isRecord(tool) ? tool.name : undefined))
      : [];
    expect(names).toContain("probe");
  });

  it("跨站 Origin 被同源闸拦下（403），且不进 MCP 处理", async () => {
    const res = await POST(post(LIST, "https://evil.example"));
    expect(res.status).toBe(403);
  });

  it("同源 Origin 放行", async () => {
    const res = await POST(post(LIST, "http://127.0.0.1:4321"));
    expect(res.status).toBe(200);
  });

  it("装配失败走 500 JSON-RPC 错误信封，内部原因落日志不回显", async () => {
    buildState.throwOnBuild = true;
    const res = await POST(post(LIST));
    expect(res.status).toBe(500);
    const body: unknown = await res.json();
    expect(body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32_603 } });
    expect(JSON.stringify(body)).not.toContain("secret-internal-reason");
    expect(logger.error).toHaveBeenCalled();
  });
});

describe("GET / DELETE /api/mcp", () => {
  it("SSE / 会话操作明确 405", () => {
    expect(GET().status).toBe(405);
    expect(DELETE().status).toBe(405);
  });
});

describe("构建期模块图约束", () => {
  it("route.ts 源码纯 ASCII（next-code-frame 渲染多字节会 panic，AGENTS 硬规则 16）", () => {
    const src = readFileSync(join(process.cwd(), "src/app/api/mcp/route.ts"), "utf8");
    // eslint-disable-next-line no-control-regex
    expect(/[^\u0000-\u007F]/.test(src)).toBe(false);
  });
});
