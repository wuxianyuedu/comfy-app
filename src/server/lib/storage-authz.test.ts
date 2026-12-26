/**
 * FR-TM-06 存储授权对象级用例：系列归属链、跨系列拒绝、观察者成员放行与不可见用户拒绝。
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});

import { db } from "~/server/db";
import * as schema from "~/server/db/schema";
import {
  auditPermissionDenied,
  createStorageAuthzContext,
  enforceArtifactAccess,
  StorageAccessDeniedError,
} from "~/server/lib/storage-authz";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const URL_A = `/api/generated/objects/sha256/aa/${"a".repeat(64)}`;
const URL_B = `/api/generated/objects/sha256/bb/${"b".repeat(64)}`;

async function seedSeriesProject(input: {
  ownerUserId: string;
  projectId: string;
  seriesId: string;
  shotUrl: string;
}): Promise<void> {
  const now = new Date();
  await db.insert(schema.series).values({
    createdAt: now,
    id: input.seriesId,
    title: input.seriesId,
    updatedAt: now,
    userId: input.ownerUserId,
  });
  await db.insert(schema.season).values({
    createdAt: now,
    id: `season-${input.seriesId}`,
    seasonNumber: 1,
    seriesId: input.seriesId,
    title: "",
    updatedAt: now,
  });
  await db.insert(schema.episode).values({
    createdAt: now,
    episodeNumber: 1,
    id: `ep-${input.seriesId}`,
    projectId: input.projectId,
    seasonId: `season-${input.seriesId}`,
    synopsis: "",
    title: "",
    updatedAt: now,
  });
  await db.insert(schema.project).values({
    createdAt: now,
    edges: [],
    id: input.projectId,
    name: input.projectId,
    nodes: [],
    updatedAt: now,
    userId: input.ownerUserId,
  });
  await db.insert(schema.production).values({
    characters: [],
    createdAt: now,
    id: input.projectId,
    output: {},
    progress: {},
    scenes: [],
    scriptReview: {},
    shots: [{ id: "shot-1", imageUrl: input.shotUrl }],
    title: input.projectId,
    tone: "",
    type: "short_video",
    updatedAt: now,
    userId: input.ownerUserId,
    workflowDefaults: {},
  });
}

beforeEach(async () => {
  tdb.$reset();
  seedUser(tdb, { email: "a@test.dev", id: "owner-a" });
  seedUser(tdb, { email: "b@test.dev", id: "owner-b" });
  seedUser(tdb, { email: "m@test.dev", id: "member-m" });
  seedUser(tdb, { email: "o@test.dev", id: "outsider-o" });
  await seedSeriesProject({
    ownerUserId: "owner-a",
    projectId: "proj-a",
    seriesId: "series-a",
    shotUrl: URL_A,
  });
  await seedSeriesProject({
    ownerUserId: "owner-b",
    projectId: "proj-b",
    seriesId: "series-b",
    shotUrl: URL_B,
  });
  await db.insert(schema.teamMember).values({ addedBy: "owner-a", userId: "member-m" });
  await db.insert(schema.teamRoleAssignment).values({
    role: "observer",
    scopeId: "series-a",
    scopeType: "series",
    userId: "member-m",
  });
});

describe("storage-authz 系列级对象权限", () => {
  it("归属人可读本系列产物；本系列观察者成员可读；其他系列成员与无授权用户被拒", async () => {
    const owner = await createStorageAuthzContext("owner-a");
    expect(owner.checkArtifact(URL_A).allowed).toBe(true);
    expect(owner.checkArtifact(URL_A).reason).toBe("allowed_owner");
    expect(owner.checkArtifact(URL_B).allowed).toBe(false);

    const member = await createStorageAuthzContext("member-m");
    const allowed = member.checkArtifact(URL_A);
    expect(allowed.allowed).toBe(true);
    expect(allowed.reason).toBe("allowed_assignment");
    expect(allowed.role).toBe("observer");
    expect(member.checkArtifact(URL_B).allowed).toBe(false);

    const outsider = await createStorageAuthzContext("outsider-o");
    const denied = outsider.checkArtifact(URL_A);
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe("forbidden");
  });

  it("项目级授权同样按系列归属链判定：观察者可读本系列项目，跨系列项目拒绝", async () => {
    const member = await createStorageAuthzContext("member-m");
    const own = member.checkProject("proj-a");
    expect(own.allowed).toBe(true);
    expect(own.exists).toBe(true);
    expect(own.reason).toBe("allowed_assignment");
    const foreign = member.checkProject("proj-b");
    expect(foreign.allowed).toBe(false);
    expect(foreign.reason).toBe("forbidden");
    expect(member.seriesIdForProject("proj-a")).toBe("series-a");
  });

  it("跨系列引用默认拒绝：目标项目引用其他系列的独占产物时即使两端都归属当前用户也拒绝", async () => {
    await db.insert(schema.project).values({
      createdAt: new Date(),
      edges: [],
      id: "proj-cross",
      name: "跨系列项目",
      nodes: [{ id: "n1", data: { imageUrl: URL_B } }],
      updatedAt: new Date(),
      userId: "owner-a",
    });
    const owner = await createStorageAuthzContext("owner-a");
    const decision = owner.checkArtifact(URL_B, { projectId: "proj-cross" });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("cross_series");
    await expect(
      enforceArtifactAccess({
        auditPath: "/reviewPackage.exportProjectPackage",
        authorizer: owner,
        headers: new Headers(),
        target: { projectId: "proj-cross" },
        url: URL_B,
        userId: "owner-a",
      }),
    ).rejects.toBeInstanceOf(StorageAccessDeniedError);
    const auditRows = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.event, "permission_denied"));
    expect(auditRows.some((row) => row.objectId === URL_B && row.outcome === "denied")).toBe(true);
  });

  it("拒绝审计落 permission_denied，并保留动作、对象与拒绝原因", async () => {
    await auditPermissionDenied({
      action: "view",
      headers: new Headers({ "x-forwarded-for": "10.0.0.7" }),
      objectId: URL_A,
      objectType: "artifact",
      path: "/api/generated",
      projectId: "proj-a",
      reason: "forbidden",
      role: null,
      userId: "outsider-o",
    });
    const rows = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.event, "permission_denied"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: "outsider-o",
      objectId: URL_A,
      objectType: "artifact",
      outcome: "denied",
      projectId: "proj-a",
      userId: "outsider-o",
    });
    expect(rows[0]?.meta).toContain('"reason":"forbidden"');
  });
});
