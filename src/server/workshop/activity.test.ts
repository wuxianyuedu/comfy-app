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
import { getWorkshopActivity } from "./activity";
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
