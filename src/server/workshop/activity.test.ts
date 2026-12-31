// 工坊变更活动流（读 auditLog）：set_meta 后可读到条目、since / actor 过滤与分页。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { workshopDb: createTestDb() };
});

import { eq } from "drizzle-orm";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";
import { auditLog } from "../db/schema-llm";
import { workshopSession } from "../db/schema";
import { getWorkshopActivity, summarizeAuditChanges } from "./activity";
import { workshopDb } from "./db";
import * as orchestrator from "./orchestrator";
import * as repo from "./repository";

const tdb = getTestDb();

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

async function seededProject() {
  const { sessionId } = await repo.createSession({ title: "活动流测试" });
  const rows = await workshopDb
    .select()
    .from(workshopSession)
    .where(eq(workshopSession.id, sessionId));
  const projectId = rows[0]?.projectId;
  if (projectId === undefined || projectId === null) {
    throw new Error("绑定失败：会话行没有 projectId");
  }
  return { projectId, sessionId };
}

describe("workshop_get_activity 变更活动流", () => {
  it("set_meta 后能读到该条：actor / 对象 / 摘要", async () => {
    const { projectId, sessionId } = await seededProject();
    await orchestrator.setMeta(sessionId, { title: "新标题", tone: "温暖" });

    const result = await getWorkshopActivity({ sessionId });
    expect(result.projectId).toBe(projectId);
    expect(result.items.length).toBeGreaterThan(0);
    const latest = result.items[0];
    expect(latest).toBeDefined();
    expect(latest?.actor).toBe("workshop-bridge");
    expect(latest?.objectType).toBe("project_content");
    expect(latest?.objectId).toBe(projectId);
    expect(latest?.summary).toContain("title");
    expect(latest?.summary).toContain("新标题");
    expect(latest?.changes.some((change) => change.field === "title")).toBe(true);
    expect(JSON.stringify(latest)).not.toContain("scriptMarkdown");
  });

  it("since 过滤与 actor 过滤生效", async () => {
    const { projectId, sessionId } = await seededProject();
    const now = Date.now();
    await workshopDb.insert(auditLog).values([
      {
        event: "record_updated",
        actorId: "agent:alpha",
        actorType: "ai",
        action: "update",
        objectType: "project_content",
        objectId: projectId,
        projectId,
        before: JSON.stringify({ title: "旧A" }),
        after: JSON.stringify({ title: "新A" }),
        createdAt: new Date(now - 60 * 60_000),
      },
      {
        event: "record_updated",
        actorId: "agent:beta",
        actorType: "ai",
        action: "update",
        objectType: "project_content",
        objectId: projectId,
        projectId,
        before: JSON.stringify({ title: "旧B" }),
        after: JSON.stringify({ title: "新B" }),
        createdAt: new Date(now - 2 * 60_000),
      },
    ]);

    const byActor = await getWorkshopActivity({ projectId, actor: "agent:alpha" });
    expect(byActor.items.map((item) => item.actor)).toEqual(["agent:alpha"]);
    expect(byActor.items[0]?.summary).toContain("新A");

    const since = new Date(now - 10 * 60_000).toISOString();
    const recent = await getWorkshopActivity({ sessionId, since });
    expect(recent.items.some((item) => item.actor === "agent:alpha")).toBe(false);
    expect(recent.items.some((item) => item.actor === "agent:beta")).toBe(true);
  });

  it("summarizeAuditChanges 覆盖标量 / 数组 / 镜头增删改与畸形 JSON", () => {
    expect(summarizeAuditChanges(null, null)).toEqual([]);
    expect(summarizeAuditChanges("{bad", JSON.stringify({ title: "新" }))).toEqual([
      expect.objectContaining({ field: "title", after: "新" }),
    ]);

    const before = JSON.stringify({
      arr: [1, 2],
      count: 1,
      flag: true,
      nil: null,
      output: { ratio: "16:9" },
      shots: [
        { id: "s1", prompt: "旧", description: "原", n: 1 },
        { id: "s2", prompt: "删除" },
      ],
      title: "旧",
    });
    const after = JSON.stringify({
      added: "新增",
      arr: [1, 2, 3],
      count: 2,
      flag: false,
      nil: "值",
      output: { ratio: "9:16" },
      shots: [
        { id: "s1", prompt: "新", description: "改", n: 2 },
        { id: "s3", prompt: "新增镜头" },
      ],
      title: "新",
    });
    const changes = summarizeAuditChanges(before, after);
    expect(changes.some((change) => change.field === "shots:s1.prompt")).toBe(true);
    expect(changes.some((change) => change.field === "shots:s2")).toBe(true);
    expect(changes.some((change) => change.field === "shots:s3")).toBe(true);
    expect(changes.some((change) => change.field === "added")).toBe(true);
    expect(changes.some((change) => change.before === "null")).toBe(true);
    expect(changes.some((change) => change.after === "[3 项]")).toBe(true);

    const badArray = summarizeAuditChanges(
      JSON.stringify({ shots: "旧形状" }),
      JSON.stringify({ shots: "新形状" }),
    );
    expect(badArray).toHaveLength(1);
    expect(badArray[0]?.field).toBe("shots");
  });

  it("缺 action / actor 的旧行按事件与 userId 回落，并校验入参", async () => {
    const { projectId, sessionId } = await seededProject();
    await workshopDb.insert(auditLog).values([
      {
        event: "record_created",
        userId: "user-fallback",
        ip: "unknown",
        meta: null,
        actorId: null,
        action: null,
        objectType: null,
        objectId: null,
        projectId,
        before: null,
        after: null,
        createdAt: new Date(Date.now() - 1000),
      },
      {
        event: "custom_event",
        userId: null,
        ip: "unknown",
        meta: null,
        actorId: null,
        action: null,
        objectType: null,
        objectId: null,
        projectId,
        before: null,
        after: null,
        createdAt: new Date(Date.now() - 2000),
      },
    ]);
    const result = await getWorkshopActivity({
      projectId,
      since: Date.now() - 5000,
      before: Date.now() + 1000,
    });
    const fallback = result.items.find((item) => item.action === "create");
    expect(fallback?.actor).toBe("user-fallback");
    expect(fallback?.objectType).toBe("project");
    const unknown = result.items.find((item) => item.action === "custom_event");
    expect(unknown?.actor).toBe("unknown");

    await expect(getWorkshopActivity({})).rejects.toThrow(/sessionId 或 projectId/);
    await expect(getWorkshopActivity({ sessionId: "sess-missing" })).rejects.toThrow(/不存在/);
    await expect(getWorkshopActivity({ projectId, since: "not-a-time" })).rejects.toThrow(/since/);
    await expect(getWorkshopActivity({ projectId, before: "not-a-time" })).rejects.toThrow(
      /before/,
    );

    await workshopDb
      .update(workshopSession)
      .set({ projectId: null })
      .where(eq(workshopSession.id, sessionId));
    const unbound = await getWorkshopActivity({ sessionId });
    expect(unbound.projectId).toBeNull();
    expect(unbound.items).toEqual([]);
  });

  it("before / limit 游标分页并给出 activeActors 在场读数", async () => {
    const { projectId } = await seededProject();
    const now = Date.now();
    await workshopDb.insert(auditLog).values([
      {
        event: "record_updated",
        actorId: "agent:alpha",
        actorType: "ai",
        action: "update",
        objectType: "project_content",
        objectId: projectId,
        projectId,
        before: JSON.stringify({ title: "1" }),
        after: JSON.stringify({ title: "2" }),
        createdAt: new Date(now - 30 * 60_000),
      },
      {
        event: "record_updated",
        actorId: "agent:beta",
        actorType: "ai",
        action: "update",
        objectType: "project_content",
        objectId: projectId,
        projectId,
        before: JSON.stringify({ title: "3" }),
        after: JSON.stringify({ title: "4" }),
        createdAt: new Date(now - 5 * 60_000),
      },
    ]);

    const first = await getWorkshopActivity({ projectId, limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.hasMore).toBe(true);
    expect(first.nextBefore).toBe(first.items[0]?.at);
    const next = await getWorkshopActivity({ projectId, limit: 1, before: first.nextBefore ?? "" });
    expect(next.items[0]?.at).not.toBe(first.items[0]?.at);
    expect(next.items.some((item) => item.actor === "agent:alpha")).toBe(true);

    const actors = await getWorkshopActivity({ projectId, windowMinutes: 10 });
    expect(actors.activeActors.some((actor) => actor.actor === "agent:beta")).toBe(true);
    expect(actors.activeActors.some((actor) => actor.actor === "agent:alpha")).toBe(false);
    expect(actors.activeActors[0]?.lastActiveAt).toBeTruthy();
  });
});
