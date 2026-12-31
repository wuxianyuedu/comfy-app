/* sequential-await: 限流桶按请求到达顺序逐次计次，需逐次判定第几次被拒 */
import { beforeEach, describe, expect, it } from "vitest";

import { isPlainRecord } from "~/lib/is-record";
import { resetRateLimitBuckets } from "~/server/api/middleware/rate-limit";
import { MCP_RATE_LIMIT_POLICIES } from "~/server/mcp/mcp-rate-limit-policy";
import { rejectOverMcpRateLimit } from "./rate-limit";

const URL = "http://127.0.0.1:4321/api/mcp";

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(URL, {
    method: "POST",
    headers: { Host: "127.0.0.1:4321", "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function toolCallRequest(name: string, headers: Record<string, string> = {}): Request {
  return post(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } },
    headers,
  );
}

describe("POST /api/mcp 限流分档", () => {
  beforeEach(() => {
    resetRateLimitBuckets();
  });

  it("逐镜扇出 50 次 workshop_get_image 不触发 429（视觉 QA 常见节奏）", async () => {
    for (let i = 0; i < 50; i += 1) {
      expect(await rejectOverMcpRateLimit(toolCallRequest("workshop_get_image"))).toBeNull();
    }
  });

  it("只读档位用满后第 N+1 次回 429：Retry-After + JSON-RPC 错误信封", async () => {
    const policy = MCP_RATE_LIMIT_POLICIES.read;
    for (let i = 0; i < policy.max; i += 1) {
      expect(await rejectOverMcpRateLimit(toolCallRequest("workshop_get_image"))).toBeNull();
    }
    const limited = await rejectOverMcpRateLimit(toolCallRequest("workshop_get_image"));
    expect(limited?.status).toBe(429);
    const retryAfter = limited?.headers.get("retry-after") ?? "";
    expect(retryAfter).toMatch(/^[1-9]\d*$/);
    const body: unknown = await limited?.json();
    expect(body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32_000 } });
    const error = isPlainRecord(body) ? body["error"] : undefined;
    const data = isPlainRecord(error) ? error["data"] : undefined;
    expect(isPlainRecord(data) ? data["retryAfterSeconds"] : undefined).toBe(Number(retryAfter));
  });

  it("伪造 x-forwarded-for 换不到新桶：同档打满后换头仍 429", async () => {
    const policy = MCP_RATE_LIMIT_POLICIES.write;
    for (let i = 0; i < policy.max; i += 1) {
      const forged = { "x-forwarded-for": `203.0.113.${i}` };
      expect(
        await rejectOverMcpRateLimit(toolCallRequest("workshop_generate_image", forged)),
      ).toBeNull();
    }
    const limited = await rejectOverMcpRateLimit(
      toolCallRequest("workshop_generate_image", { "x-forwarded-for": "198.51.100.77" }),
    );
    expect(limited?.status).toBe(429);
  });

  it("读写各自一桶：写档打满不影响读档", async () => {
    for (let i = 0; i < MCP_RATE_LIMIT_POLICIES.write.max; i += 1) {
      expect(await rejectOverMcpRateLimit(toolCallRequest("workshop_generate_image"))).toBeNull();
    }
    expect((await rejectOverMcpRateLimit(toolCallRequest("workshop_generate_image")))?.status).toBe(
      429,
    );
    expect(await rejectOverMcpRateLimit(toolCallRequest("workshop_get_image"))).toBeNull();
  });

  it("协议方法单独一档：initialize / tools/list 用满不影响读写额度", async () => {
    const policy = MCP_RATE_LIMIT_POLICIES.protocol;
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
    for (let i = 0; i < policy.max; i += 1) {
      expect(await rejectOverMcpRateLimit(post(list))).toBeNull();
    }
    expect((await rejectOverMcpRateLimit(post(list)))?.status).toBe(429);
    expect(await rejectOverMcpRateLimit(toolCallRequest("workshop_get_image"))).toBeNull();
  });

  it("JSON-RPC 批量整批只计一次：300 次批量读请求（每次 5 条）全部放行", async () => {
    const batch = Array.from({ length: 5 }, (_, index) => ({
      jsonrpc: "2.0",
      id: index + 1,
      method: "tools/call",
      params: { name: "workshop_get_image", arguments: {} },
    }));
    for (let i = 0; i < 300; i += 1) {
      expect(await rejectOverMcpRateLimit(post(batch))).toBeNull();
    }
  });

  it("批量里夹写类调用按最高档计：整批记入写档，不占读档", async () => {
    const batch = [
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "workshop_get_image" } },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "workshop_generate_image" },
      },
    ];
    for (let i = 0; i < MCP_RATE_LIMIT_POLICIES.write.max; i += 1) {
      expect(await rejectOverMcpRateLimit(post(batch))).toBeNull();
    }
    expect((await rejectOverMcpRateLimit(post(batch)))?.status).toBe(429);
    expect(await rejectOverMcpRateLimit(toolCallRequest("workshop_get_image"))).toBeNull();
  });

  it("无法解析的 body 落写档：没有宽松额度可拿", async () => {
    for (let i = 0; i < MCP_RATE_LIMIT_POLICIES.write.max; i += 1) {
      expect(await rejectOverMcpRateLimit(post("not-json"))).toBeNull();
    }
    expect((await rejectOverMcpRateLimit(post("not-json")))?.status).toBe(429);
  });
});
