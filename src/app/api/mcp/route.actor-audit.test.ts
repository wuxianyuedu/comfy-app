/**
 * 工坊 MCP 调用方身份的端到端判据：真实 `POST /api/mcp` + 真实 workshop MCP 服务端 +
 * 内存 SQLite / 真 Drizzle。判据即诉求的验收条目：
 * 带 `x-comfy-agent: claude-code` 调 `workshop_set_meta` → 审计行 `actorId === "agent:claude-code"`；
 * 不带时回落到 `workshop-bridge`；含控制字符的头被 400 拒收。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as SchemaStatusModule from "~/server/schema-status";

const logger = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("~/server/lib/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory17(logger),
);

vi.mock("~/server/workshop/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { workshopDb: createTestDb() };
});
vi.mock("~/server/api/workshop-media-executor", () => ({
  createAppMediaExecutor: () => undefined,
}));
vi.mock("~/server/api/codefilm-mcp-executor", () => ({
  createAppCodeFilmExecutor: () => undefined,
}));
vi.mock("~/server/schema-status", async (importOriginal) => ({
  ...(await importOriginal<typeof SchemaStatusModule>()),
  assertWorkshopSchemaWritable: () => undefined,
  readSchemaStatus: () => ({ ok: true, canPush: true, phase: "ready" }),
}));

import { isRecord } from "~/lib/is-record";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { auditLog } from "~/server/db/schema";
import { workshopDb } from "~/server/workshop/db";
import * as repo from "~/server/workshop/repository";
import { POST } from "./route";

const URL = "http://127.0.0.1:4321/api/mcp";

function callTool(
  id: number,
  name: string,
  args: Record<string, unknown>,
  agent?: string,
): Request {
  return new Request(URL, {
    method: "POST",
    headers: {
      Host: "127.0.0.1:4321",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(agent === undefined ? {} : { "x-comfy-agent": agent }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
}

function metaOf(raw: string | null | undefined): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw ?? "{}");
  if (!isRecord(parsed)) {
    throw new Error("auditLog.meta 不是 JSON 对象");
  }
  return parsed;
}

function hasToolError(body: unknown): boolean {
  const result = isRecord(body) ? body["result"] : undefined;
  return isRecord(result) && result["isError"] === true;
}

const tdb = getTestDb();

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  logger.error.mockClear();
  delete process.env["COMFYAPP_AGENT_ID"];
});

describe("POST /api/mcp · 调用方身份写入审计", () => {
  it("带 x-comfy-agent: claude-code 写 workshop_set_meta → actorId = agent:claude-code、meta.agent 记名字", async () => {
    const { sessionId } = await repo.createSession({ title: "身份审计" });
    const res = await POST(
      callTool(1, "workshop_set_meta", { sessionId, title: "改名" }, "claude-code"),
    );
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(hasToolError(body), JSON.stringify(body)).toBe(false);

    const rows = await workshopDb.select().from(auditLog);
    const last = rows.filter((row) => row.event === "record_updated").at(-1);
    expect(last?.actorId).toBe("agent:claude-code");
    expect(last?.actorType).toBe("ai");
    expect(metaOf(last?.meta)["agent"]).toBe("claude-code");
  });

  it("不带 x-comfy-agent 写 workshop_set_meta → actorId 保持旧口径 workshop-bridge、meta 没有 agent", async () => {
    const { sessionId } = await repo.createSession({ title: "身份审计" });
    const res = await POST(callTool(2, "workshop_set_meta", { sessionId, title: "无身份改名" }));
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(hasToolError(body), JSON.stringify(body)).toBe(false);

    const rows = await workshopDb.select().from(auditLog);
    const last = rows.filter((row) => row.event === "record_updated").at(-1);
    expect(last?.actorId).toBe("workshop-bridge");
    expect(metaOf(last?.meta)["agent"]).toBeUndefined();
  });

  it("x-comfy-agent 含控制字符 → 400 拒收，且不产生任何审计行", async () => {
    const { sessionId } = await repo.createSession({ title: "身份审计" });
    const before = (await workshopDb.select().from(auditLog)).length;
    const res = await POST(
      callTool(3, "workshop_set_meta", { sessionId, title: "不该写入" }, "bad\u0007agent"),
    );
    expect(res.status).toBe(400);
    const body: unknown = await res.json();
    expect(body).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32_600 } });
    const after = (await workshopDb.select().from(auditLog)).length;
    expect(after).toBe(before);
  });

  it("工具失败回包带上调用方身份前缀", async () => {
    const res = await POST(
      callTool(4, "workshop_get_session", { sessionId: "missing" }, "claude-code"),
    );
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(hasToolError(body)).toBe(true);
    expect(JSON.stringify(body)).toContain("[agent:claude-code] 工坊会话不存在：missing");
  });
});
