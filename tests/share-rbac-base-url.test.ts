/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * 分享链接 RBAC 与公共基址：评审包仅项目 producer 可创建分享、成员可撤销自己签发的链接、
 * 分享 url 不读取环回 BETTER_AUTH_URL。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => (await import("./helpers/vi-mock-factories")).mockFactory14());
vi.mock("~/server/better-auth", async () =>
  (await import("./helpers/vi-mock-factories")).mockFactory20(),
);

import { resetShareAccessThrottle } from "~/server/lib/share-access";
import { buildShareUrl } from "~/server/lib/share-service";
import { db } from "~/server/db";
import * as schema from "~/server/db/schema";
import { createCallerFactory } from "~/server/api/trpc";
import { shareRouter } from "~/server/api/routers/share";
import { getTestDb, seedProduction, seedUser } from "./harness";
import { errorEnvelope, makeCtx, makeUser } from "./helpers/trpc";

const createCaller = createCallerFactory(shareRouter);
const tdb = getTestDb();

async function auditRows(): Promise<Array<typeof schema.auditLog.$inferSelect>> {
  return db.select().from(schema.auditLog);
}

async function seedRole(userId: string, role: "artist" | "post" | "producer"): Promise<void> {
  seedUser(tdb, { email: `${userId}@test.dev`, id: userId });
  const now = new Date();
  await db.insert(schema.teamMember).values({ addedBy: "user-a", createdAt: now, userId });
  await db.insert(schema.teamRoleAssignment).values({
    assignedBy: "user-a",
    createdAt: now,
    id: `tra-${userId}`,
    role,
    scopeId: "proj-1",
    scopeType: "project",
    updatedAt: now,
    userId,
  });
}

function callerFor(userId: string) {
  return createCaller(makeCtx({ user: makeUser({ email: `${userId}@test.dev`, id: userId }) }));
}

beforeEach(() => {
  tdb.$reset();
  resetShareAccessThrottle();
  seedUser(tdb, { email: "a@test.dev", id: "user-a" });
  seedUser(tdb, { email: "b@test.dev", id: "user-b" });
  seedProduction(tdb, { id: "proj-1", name: "评审项目", userId: "user-a" });
});

describe("分享链接 RBAC 与公共基址", () => {
  it("评审包仅项目 producer 可创建分享；artist/post 被拒并写 permission_denied 审计", async () => {
    await seedRole("artist-1", "artist");
    await seedRole("post-1", "post");
    await seedRole("producer-1", "producer");

    for (const userId of ["artist-1", "post-1"]) {
      const denied = await errorEnvelope(
        callerFor(userId).create({
          objectId: "proj-1",
          objectType: "review_package",
          permission: "download",
          recipient: "外发对象",
        }),
      );
      expect(denied.code).toBe("FORBIDDEN");
      const rows = await auditRows();
      const audit = rows.find(
        (row) =>
          row.event === "permission_denied" &&
          row.userId === userId &&
          row.objectId === "proj-1" &&
          row.outcome === "denied",
      );
      expect(audit).toBeTruthy();
    }

    const allowed = await callerFor("producer-1").create({
      objectId: "proj-1",
      objectType: "review_package",
      permission: "download",
      recipient: "外发对象",
    });
    expect(allowed.objectType).toBe("review_package");
    expect(allowed.permission).toBe("download");
  });

  it("artist/post/producer 都可撤销自己签发的链接，非管理员不能撤销他人链接，owner 可撤", async () => {
    await seedRole("artist-1", "artist");
    await seedRole("post-1", "post");
    await seedRole("producer-1", "producer");
    const now = new Date();
    for (const userId of ["artist-1", "post-1", "producer-1"]) {
      await db.insert(schema.shareLink).values({
        createdAt: now,
        expiresAt: new Date(now.getTime() + 3_600_000),
        id: `link-${userId}`,
        objectId: "proj-1",
        objectType: "review_package",
        permission: "download",
        projectId: "proj-1",
        recipient: "张三",
        updatedAt: now,
        userId,
      });
      const revoked = await callerFor(userId).revoke({ id: `link-${userId}` });
      expect(revoked).toEqual({ alreadyRevoked: false, revoked: true });
    }

    await db.insert(schema.shareLink).values({
      createdAt: now,
      expiresAt: new Date(now.getTime() + 3_600_000),
      id: "link-for-owner",
      objectId: "proj-1",
      objectType: "review_package",
      permission: "download",
      projectId: "proj-1",
      recipient: "李四",
      updatedAt: now,
      userId: "producer-1",
    });
    const postAttempt = await callerFor("post-1").revoke({ id: "link-for-owner" });
    expect(postAttempt).toEqual({ alreadyRevoked: false, revoked: false });
    const denied = (await auditRows()).find(
      (row) =>
        row.event === "permission_denied" &&
        row.userId === "post-1" &&
        row.objectId === "link-for-owner",
    );
    expect(denied?.outcome).toBe("denied");
    const ownerRevoked = await createCaller(makeCtx()).revoke({ id: "link-for-owner" });
    expect(ownerRevoked).toEqual({ alreadyRevoked: false, revoked: true });
  });

  it("公共分享基址：不读 BETTER_AUTH_URL，优先 SHARE_PUBLIC_BASE_URL，拒绝环回/非法 Origin", async () => {
    const prevBase = process.env["SHARE_PUBLIC_BASE_URL"];
    const prevBetter = process.env["BETTER_AUTH_URL"];
    try {
      delete process.env["SHARE_PUBLIC_BASE_URL"];
      process.env["BETTER_AUTH_URL"] = "http://127.0.0.1:3100";
      expect(buildShareUrl("tok-1", "http://127.0.0.1:3100")).toBe("/share/tok-1");
      expect(buildShareUrl("tok-1", "http://localhost:3000")).toBe("/share/tok-1");
      expect(buildShareUrl("tok-1", "http://[::1]:3000")).toBe("/share/tok-1");
      expect(buildShareUrl("tok-1", "https://app.example.com/some?x=1")).toBe("/share/tok-1");
      expect(buildShareUrl("tok-1", "javascript" + ":alert(1)")).toBe("/share/tok-1");
      expect(buildShareUrl("tok-1", "https://app.example.com/path/")).toBe(
        "https://app.example.com/path/share/tok-1",
      );
      process.env["SHARE_PUBLIC_BASE_URL"] = "https://share.example.com/";
      expect(buildShareUrl("tok-1", "http://192.168.1.20:3000")).toBe(
        "https://share.example.com/share/tok-1",
      );
      process.env["SHARE_PUBLIC_BASE_URL"] = "http://127.0.0.1:9999";
      expect(buildShareUrl("tok-1", "https://app.example.com")).toBe(
        "https://app.example.com/share/tok-1",
      );

      delete process.env["SHARE_PUBLIC_BASE_URL"];
      const ctx = makeCtx();
      ctx.headers.set("origin", "https://files.example.com");
      const created = await createCaller(ctx).create({
        objectId: "proj-1",
        objectType: "review_package",
        permission: "download",
        recipient: "张三",
      });
      expect(created.url).toBe(
        `https://files.example.com/share/${encodeURIComponent(created.token)}`,
      );
      expect(created.url).not.toContain("127.0.0.1");

      const noOrigin = await createCaller(makeCtx()).create({
        objectId: "proj-1",
        objectType: "review_package",
        permission: "download",
        recipient: "张三",
      });
      expect(noOrigin.url).toBe(`/share/${encodeURIComponent(noOrigin.token)}`);
      expect(noOrigin.url).not.toContain("127.0.0.1");
    } finally {
      if (prevBase === undefined) {
        delete process.env["SHARE_PUBLIC_BASE_URL"];
      } else {
        process.env["SHARE_PUBLIC_BASE_URL"] = prevBase;
      }
      if (prevBetter === undefined) {
        delete process.env["BETTER_AUTH_URL"];
      } else {
        process.env["BETTER_AUTH_URL"] = prevBetter;
      }
    }
  });
});
