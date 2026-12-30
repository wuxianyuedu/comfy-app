// 工坊桥的调用方身份：归一化（空白 / 长度 / 控制字符）、请求作用域（AsyncLocalStorage）、
// 环境变量兜底，以及「桥写审计带 actorId」的落库行为（内存 SQLite + 真 Drizzle）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { workshopDb: createTestDb() };
});

import { isRecord } from "~/lib/is-record";

import { getTestDb, seedUser } from "../../../tests/helpers/test-db";
import { auditLog } from "../db/schema";
import { workshopDb } from "./db";
import type { WorkshopSessionState } from "./types";
import {
  AGENT_NAME_MAX_LENGTH,
  bridgeActorId,
  currentBridgeActor,
  normalizeAgentName,
  parseAgentName,
  runWithBridgeActor,
  withBridgeActorTag,
} from "./bridge-actor";
import * as repo from "./repository";

const originalEnv = process.env["COMFYAPP_AGENT_ID"];

afterEach(() => {
  if (originalEnv === undefined) {
    delete process.env["COMFYAPP_AGENT_ID"];
  } else {
    process.env["COMFYAPP_AGENT_ID"] = originalEnv;
  }
});

/** auditLog.meta 是 JSON 文本列：解析成对象（不是对象直接抛，不做类型断言）。 */
function metaOf(raw: string | null | undefined): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw ?? "{}");
  if (!isRecord(parsed)) {
    throw new Error("auditLog.meta 不是 JSON 对象");
  }
  return parsed;
}

describe("normalizeAgentName", () => {
  it("去首尾空白、内部空白折成一个连字符、截断到上限", () => {
    expect(normalizeAgentName("  claude code ")).toBe("claude-code");
    expect(normalizeAgentName("zcode  --  dev")).toBe("zcode-dev");
    expect(normalizeAgentName("a".repeat(100))).toHaveLength(AGENT_NAME_MAX_LENGTH);
  });

  it("空 / 缺省 / 纯空白返回 null", () => {
    expect(normalizeAgentName(null)).toBeNull();
    expect(normalizeAgentName(undefined)).toBeNull();
    expect(normalizeAgentName("   ")).toBeNull();
  });

  it("含控制字符的身份直接判非法（不静默清洗）", () => {
    expect(normalizeAgentName("claude\ncode")).toBeNull();
    expect(normalizeAgentName("agent\u0000x")).toBeNull();
    expect(normalizeAgentName("agent\u007fx")).toBeNull();
  });

  it("parseAgentName 把「未声明」与「控制字符非法」分开报（HTTP 入口据此拒收）", () => {
    expect(parseAgentName(null)).toEqual({ ok: true, agent: null });
    expect(parseAgentName(undefined)).toEqual({ ok: true, agent: null });
    expect(parseAgentName("   ")).toEqual({ ok: true, agent: null });
    expect(parseAgentName("  claude code ")).toEqual({ ok: true, agent: "claude-code" });
    expect(parseAgentName("agent\u0007x")).toEqual({ ok: false, reason: "control-chars" });
    expect(parseAgentName("agent\u0085x")).toEqual({ ok: false, reason: "control-chars" });
  });

  it("actorId 与失败消息前缀：未声明时保持旧口径 / 原文", () => {
    expect(bridgeActorId(null)).toBe("workshop-bridge");
    expect(bridgeActorId("claude-code")).toBe("agent:claude-code");
    delete process.env["COMFYAPP_AGENT_ID"];
    expect(withBridgeActorTag("工坊会话不存在")).toBe("工坊会话不存在");
    expect(runWithBridgeActor("claude-code", () => withBridgeActorTag("工坊会话不存在"))).toBe(
      "[agent:claude-code] 工坊会话不存在",
    );
  });
});

describe("runWithBridgeActor / currentBridgeActor", () => {
  it("作用域内读到归一化后的名字，出了作用域回到 null（环境变量也未设时）", () => {
    delete process.env["COMFYAPP_AGENT_ID"];
    expect(currentBridgeActor()).toBeNull();
    const inside = runWithBridgeActor("  claude code ", () => currentBridgeActor());
    expect(inside).toBe("claude-code");
    expect(currentBridgeActor()).toBeNull();
  });

  it("异步回调同样带着身份（Promise 链上传播）", async () => {
    delete process.env["COMFYAPP_AGENT_ID"];
    const seen = await runWithBridgeActor("zcode", async () => {
      await Promise.resolve();
      return currentBridgeActor();
    });
    expect(seen).toBe("zcode");
  });

  it("没带身份（null / 非法）原样执行、不设作用域", () => {
    delete process.env["COMFYAPP_AGENT_ID"];
    expect(runWithBridgeActor(null, () => currentBridgeActor())).toBeNull();
    expect(runWithBridgeActor("bad\u0007name", () => currentBridgeActor())).toBeNull();
  });

  it("环境变量 COMFYAPP_AGENT_ID 作为兜底（无请求作用域时生效）", () => {
    process.env["COMFYAPP_AGENT_ID"] = "  codex  ";
    expect(currentBridgeActor()).toBe("codex");
  });
});

describe("桥写审计带上调用方身份（内存库落行）", () => {
  const tdb = getTestDb();

  beforeEach(() => {
    tdb.$reset();
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  });

  function sessionState(scriptMarkdown: string): WorkshopSessionState {
    return {
      idea: "灵感",
      meta: { title: "身份", type: "short_video", tone: "", logline: "", scriptMarkdown },
      scenes: [],
      characters: [],
      shots: [],
      stage: "script",
      projectId: null,
    };
  }

  it("作用域内写会话：auditLog.actorId = agent:<名>、meta.agent 记名字", async () => {
    const { sessionId } = await repo.createSession({ title: "身份" });
    await runWithBridgeActor("claude-code", () =>
      repo.updateState(sessionId, sessionState("# AI 写的")),
    );
    const rows = await workshopDb.select().from(auditLog);
    const last = rows.filter((row) => row.event === "record_updated").at(-1);
    expect(last?.actorId).toBe("agent:claude-code");
    expect(last?.actorType).toBe("ai");
    expect(metaOf(last?.meta)["agent"]).toBe("claude-code");
  });

  it("不带身份：保持旧口径 actorId = workshop-bridge、meta 里没有 agent", async () => {
    delete process.env["COMFYAPP_AGENT_ID"];
    const { sessionId } = await repo.createSession({ title: "身份" });
    await repo.updateState(sessionId, sessionState("# 无身份"));
    const rows = await workshopDb.select().from(auditLog);
    const last = rows.filter((row) => row.event === "record_updated").at(-1);
    expect(last?.actorId).toBe("workshop-bridge");
    expect(metaOf(last?.meta)["agent"]).toBeUndefined();
  });
});
