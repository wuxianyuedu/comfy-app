/**
 * FR-TM-03 服务端 RBAC 集成测试：角色分配 / 撤销 / 审计、观察者越权拒绝、
 * 美术能改镜头不能改剧本、撤销后越权被拒、无成员记录保留本机单用户路径。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { z } from "zod";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);

import { appRouter } from "~/server/api/root";
import { rbacRouter } from "~/server/api/routers/rbac";
import { createCallerFactory, createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import * as schema from "~/server/db/schema";
import { getTestDb, seedUser } from "../../../../tests/harness";
import { errorEnvelope, makeCtx, makeUser } from "../../../../tests/helpers/trpc";

const createAppCaller = createCallerFactory(appRouter);
const testRouter = createTRPCRouter({
  run: createTRPCRouter({
    editShot: authedProcedure
      .input(z.object({ projectId: z.string().min(1) }))
      .mutation(({ input }) => ({ ok: true, projectId: input.projectId })),
  }),
  workshop: createTRPCRouter({
    reviseScript: authedProcedure
      .input(z.object({ projectId: z.string().min(1) }))
      .mutation(({ input }) => ({ ok: true, projectId: input.projectId })),
  }),
});
const createTestCaller = createCallerFactory(testRouter);

function callerOf(id: string) {
  return createAppCaller(makeCtx({ user: makeUser({ email: `${id}@test.dev`, id }) }));
}
function testCallerOf(id: string) {
  return createTestCaller(makeCtx({ user: makeUser({ email: `${id}@test.dev`, id }) }));
}

async function seedTeam(): Promise<void> {
  const tdb = getTestDb();
  tdb.$reset();
  for (const id of ["owner", "artist-1", "observer-1", "writer-1", "producer-1"]) {
    seedUser(tdb, { email: `${id}@test.dev`, id });
  }
  await tdb.insert(schema.project).values({
    edges: [],
    id: "proj-1",
    name: "测试项目",
    nodes: [],
    userId: "owner",
  });
}

beforeEach(async () => {
  await seedTeam();
});

describe("FR-TM-03 角色分配 / 撤销与审计", () => {
  it("assignRole 落库并写 role_changed；重复授予是变更，listAssignments 可查", async () => {
    const owner = callerOf("owner");
    const first = await owner.rbac.assignRole({
      role: "artist",
      scopeId: "proj-1",
      scopeType: "project",
      userId: "artist-1",
    });
    expect(first?.role).toBe("artist");
    expect(first?.scopeId).toBe("proj-1");
    expect(first?.assignedBy).toBe("owner");

    const second = await owner.rbac.assignRole({
      role: "post",
      scopeId: "proj-1",
      scopeType: "project",
      userId: "artist-1",
    });
    expect(second?.role).toBe("post");

    const listed = await owner.rbac.listAssignments({ userId: "artist-1" });
    expect(listed.assignments).toHaveLength(1);
    expect(listed.assignments[0]?.role).toBe("post");

    const auditRows = await getTestDb().select().from(schema.auditLog);
    expect(auditRows.map((row) => row.event)).toEqual(["role_changed", "role_changed"]);
    expect(auditRows.every((row) => row.userId === "owner")).toBe(true);
  });

  it("revokeRole 删除授权并写 role_changed；成员记录保留（后续调用按无角色拒绝）", async () => {
    const owner = callerOf("owner");
    await owner.rbac.assignRole({
      role: "observer",
      scopeId: "proj-1",
      scopeType: "project",
      userId: "observer-1",
    });
    const removed = await owner.rbac.revokeRole({
      scopeId: "proj-1",
      scopeType: "project",
      userId: "observer-1",
    });
    expect(removed).toEqual({ removed: true });
    const listed = await owner.rbac.listAssignments({ userId: "observer-1" });
    expect(listed.assignments).toHaveLength(0);

    const denied = await errorEnvelope(
      testCallerOf("observer-1").run.editShot({ projectId: "proj-1" }),
    );
    expect(denied.code).toBe("FORBIDDEN");

    const auditRows = await getTestDb().select().from(schema.auditLog);
    expect(auditRows.map((row) => row.event)).toEqual([
      "role_changed",
      "role_changed",
      "permission_denied",
    ]);
  });

  it("无 teamMember 的记录保留本机单用户路径（不被 RBAC 拦截）", async () => {
    const owner = callerOf("owner");
    await expect(owner.series.create({ title: "本机项目" })).resolves.toBeTruthy();
  });
});

describe("FR-TM-03 越权拒绝与对象级授权", () => {
  it("观察者访问任一写 procedure 都被拒，并留 permission_denied 审计", async () => {
    const owner = callerOf("owner");
    await owner.rbac.assignRole({
      role: "observer",
      scopeId: "proj-1",
      scopeType: "project",
      userId: "observer-1",
    });
    const observer = callerOf("observer-1");
    const denied = await errorEnvelope(observer.series.create({ title: "越权创建" }));
    expect(denied.code).toBe("FORBIDDEN");
    expect(denied.message).toContain("edit:episode");

    const auditRows = await getTestDb().select().from(schema.auditLog);
    const deniedRow = auditRows.find((row) => row.event === "permission_denied");
    expect(deniedRow?.userId).toBe("observer-1");
    expect(deniedRow?.meta).toContain("series.create");
  });

  it("美术能改镜头不能改剧本；编剧能改剧本不能改镜头", async () => {
    const owner = callerOf("owner");
    await owner.rbac.assignRole({
      role: "artist",
      scopeId: "proj-1",
      scopeType: "project",
      userId: "artist-1",
    });
    await owner.rbac.assignRole({
      role: "screenwriter",
      scopeId: "proj-1",
      scopeType: "project",
      userId: "writer-1",
    });

    const artist = testCallerOf("artist-1");
    await expect(artist.run.editShot({ projectId: "proj-1" })).resolves.toEqual({
      ok: true,
      projectId: "proj-1",
    });
    const artistScript = await errorEnvelope(artist.workshop.reviseScript({ projectId: "proj-1" }));
    expect(artistScript.code).toBe("FORBIDDEN");

    const writer = testCallerOf("writer-1");
    await expect(writer.workshop.reviseScript({ projectId: "proj-1" })).resolves.toEqual({
      ok: true,
      projectId: "proj-1",
    });
    const writerShot = await errorEnvelope(writer.run.editShot({ projectId: "proj-1" }));
    expect(writerShot.code).toBe("FORBIDDEN");
  });

  it("对象归属人是导演（不受授权表限制）；跨项目授权不顶替本项目", async () => {
    const owner = testCallerOf("owner");
    await expect(owner.run.editShot({ projectId: "proj-1" })).resolves.toEqual({
      ok: true,
      projectId: "proj-1",
    });

    const creator = callerOf("owner");
    await creator.rbac.assignRole({
      role: "director",
      scopeId: "proj-other",
      scopeType: "project",
      userId: "artist-1",
    });
    const artist = testCallerOf("artist-1");
    const denied = await errorEnvelope(artist.run.editShot({ projectId: "proj-1" }));
    expect(denied.code).toBe("FORBIDDEN");
  });
});

describe("FR-TM-03 rbac 路由执行者登记", () => {
  it("rbacRouter 三个 procedure 均可被直接调用", async () => {
    const caller = createCallerFactory(rbacRouter)(makeCtx());
    const listed = await caller.listAssignments();
    expect(listed.assignments).toEqual([]);
    const assigned = await caller.assignRole({
      role: "producer",
      scopeId: "",
      scopeType: "global",
      userId: "producer-1",
    });
    expect(assigned?.role).toBe("producer");
    const revoked = await caller.revokeRole({
      scopeId: "",
      scopeType: "global",
      userId: "producer-1",
    });
    expect(revoked.removed).toBe(true);
  });
});

describe("FR-TM-03 角色授权唯一性与并发 upsert", () => {
  it("并发重复 assign 同一 (userId, scopeType, scopeId) 只留一行，角色为原子覆盖结果", async () => {
    const owner = callerOf("owner");
    const roles = ["artist", "post", "producer", "observer"] as const;
    await Promise.all(
      roles.map((role) =>
        owner.rbac.assignRole({
          role,
          scopeId: "proj-1",
          scopeType: "project",
          userId: "artist-1",
        }),
      ),
    );
    const rows = await getTestDb()
      .select()
      .from(schema.teamRoleAssignment)
      .then((all) => all.filter((row) => row.userId === "artist-1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.scopeId).toBe("proj-1");

    await owner.rbac.assignRole({
      role: "producer",
      scopeId: "proj-1",
      scopeType: "project",
      userId: "artist-1",
    });
    const after = await getTestDb()
      .select()
      .from(schema.teamRoleAssignment)
      .then((all) => all.filter((row) => row.userId === "artist-1"));
    expect(after).toHaveLength(1);
    expect(after[0]?.role).toBe("producer");
  });

  it("历史重复行（旧库缺唯一约束）下 revokeRole 按三元组一次清干净并写审计", async () => {
    const tdb = getTestDb();
    const now = new Date().toISOString();
    try {
      await tdb.run(sql`DROP INDEX IF EXISTS team_role_assignment_user_scope_uniq`);
      await tdb.run(
        sql`INSERT INTO teamRoleAssignment (id, userId, role, scopeType, scopeId, assignedBy, createdAt, updatedAt) VALUES
          ('dup-1', 'artist-1', 'artist', 'project', 'proj-1', 'owner', ${now}, ${now}),
          ('dup-2', 'artist-1', 'producer', 'project', 'proj-1', 'owner', ${now}, ${now})`,
      );
      const owner = callerOf("owner");
      const removed = await owner.rbac.revokeRole({
        scopeId: "proj-1",
        scopeType: "project",
        userId: "artist-1",
      });
      expect(removed).toEqual({ removed: true });
      const left = await tdb
        .select()
        .from(schema.teamRoleAssignment)
        .then((all) => all.filter((row) => row.userId === "artist-1"));
      expect(left).toHaveLength(0);
      const auditRows = await tdb.select().from(schema.auditLog);
      expect(auditRows.some((row) => row.event === "role_changed")).toBe(true);
    } finally {
      await tdb.run(sql`DELETE FROM teamRoleAssignment WHERE id IN ('dup-1', 'dup-2')`);
      await tdb.run(
        sql`CREATE UNIQUE INDEX IF NOT EXISTS team_role_assignment_user_scope_uniq ON teamRoleAssignment (userId, scopeType, scopeId)`,
      );
    }
  });
});
