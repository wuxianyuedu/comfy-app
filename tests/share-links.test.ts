/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * FR-TM-05 分享链接：有效期 / 吊销 / 预览水印 / 干净母版下载权限 / 访问审计的端到端契约。
 * 公开访问走 `/share/<token>` 与 `/api/share/<token>/*`，管理走 tRPC `share.create/list/revoke`。
 */
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => (await import("./helpers/vi-mock-factories")).mockFactory14());
vi.mock("~/server/better-auth", async () =>
  (await import("./helpers/vi-mock-factories")).mockFactory20(),
);
vi.mock("~/lib/core/logger", async (importOriginal) => {
  const { loggerMockBoundary } = await import("./helpers/wire-mock-boundary");
  return loggerMockBoundary(await importOriginal<Record<string, unknown>>());
});
vi.mock("~/server/film/compose-ffmpeg", () => ({
  isFFmpegAvailable: vi.fn(() => Promise.resolve(true)),
  runFFmpeg: vi.fn(),
}));

import { resetShareAccessThrottle, SHARE_ACCESS_THROTTLE_MS } from "~/server/lib/share-access";
import { buildShareUrl } from "~/server/lib/share-service";
import { GET as openShare } from "~/app/share/[token]/route";
import { GET as downloadShare } from "~/app/api/share/[token]/download/route";
import { GET as previewShare } from "~/app/api/share/[token]/preview/route";
import { db } from "~/server/db";
import * as schema from "~/server/db/schema";
import { createCallerFactory } from "~/server/api/trpc";
import { shareRouter } from "~/server/api/routers/share";
import { runFFmpeg as runFFmpegMock } from "~/server/film/compose-ffmpeg";
import { getTestDb, seedFilm, seedProduction, seedUser } from "./harness";
import { createFakeClock } from "./harness/fakes";
import { errorEnvelope, makeCtx, makeUser } from "./helpers/trpc";

const createCaller = createCallerFactory(shareRouter);
const tdb = getTestDb();
const MASTER = Buffer.from("MASTER-VIDEO-BYTES-0123456789");
const SHOT_BYTES = Buffer.from("SHOT-VIDEO-BYTES");
let root = "";
let previousRoot: string | undefined;
let previousFont: string | undefined;
const watermarkState = { text: "" };

function first<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`缺少${label}`);
  }
  return value;
}

function tokenOf(input: { token: string }): string {
  return input.token;
}

async function openRoute(token: string): Promise<Response> {
  return await openShare(new NextRequest(`http://localhost/share/${encodeURIComponent(token)}`), {
    params: Promise.resolve({ token }),
  });
}

async function openDownloadRoute(token: string): Promise<Response> {
  return await openShare(
    new NextRequest(`http://localhost/share/${encodeURIComponent(token)}?download=1`),
    { params: Promise.resolve({ token }) },
  );
}

async function previewRoute(
  token: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return await previewShare(
    new NextRequest(`http://localhost/api/share/${encodeURIComponent(token)}/preview`, { headers }),
    { params: Promise.resolve({ token }) },
  );
}

async function downloadRoute(
  token: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return await downloadShare(
    new NextRequest(`http://localhost/api/share/${encodeURIComponent(token)}/download`, {
      headers,
    }),
    { params: Promise.resolve({ token }) },
  );
}

async function auditRows(): Promise<Array<typeof schema.auditLog.$inferSelect>> {
  return db.select().from(schema.auditLog);
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "comfy-share-"));
  previousRoot = process.env["COMFYAPP_GENERATED_ROOT"];
  process.env["COMFYAPP_GENERATED_ROOT"] = root;
  previousFont = process.env["COMFYAPP_WATERMARK_FONT"];
  const dummyFont = path.join(root, "test-watermark.font");
  await writeFile(dummyFont, "dummy font file");
  process.env["COMFYAPP_WATERMARK_FONT"] = dummyFont;
  await mkdir(path.join(root, "films"), { recursive: true });
  await writeFile(path.join(root, "films", "film-1.mp4"), MASTER);
  await writeFile(path.join(root, "films", "shot-1.mp4"), SHOT_BYTES);
  vi.mocked(runFFmpegMock).mockImplementation(async (args: Array<string>) => {
    const source = first(args[args.indexOf("-i") + 1], "ffmpeg 输入");
    const target = first(args.at(-1), "ffmpeg 输出");
    const filter = first(args[args.indexOf("-vf") + 1], "ffmpeg 滤镜");
    const match = /textfile='(?<path>[^']+)'/u.exec(filter);
    const textPath = match?.groups?.["path"]?.replaceAll(String.raw`\:`, ":");
    if (textPath !== undefined) {
      watermarkState.text = await readFile(textPath, "utf8");
    }
    await copyFile(source, target);
    return { code: 0, stderr: "" };
  });
});

afterAll(async () => {
  if (previousRoot === undefined) {
    delete process.env["COMFYAPP_GENERATED_ROOT"];
  } else {
    process.env["COMFYAPP_GENERATED_ROOT"] = previousRoot;
  }
  if (previousFont === undefined) {
    delete process.env["COMFYAPP_WATERMARK_FONT"];
  } else {
    process.env["COMFYAPP_WATERMARK_FONT"] = previousFont;
  }
  await rm(root, { force: true, recursive: true });
});

beforeEach(async () => {
  tdb.$reset();
  resetShareAccessThrottle();
  watermarkState.text = "";
  vi.mocked(runFFmpegMock).mockClear();
  seedUser(tdb, { email: "a@test.dev", id: "user-a" });
  seedUser(tdb, { email: "b@test.dev", id: "user-b" });
  const now = new Date();
  seedProduction(tdb, { id: "proj-1", name: "评审项目", userId: "user-a" });
  seedFilm(tdb, {
    finalVideo: "/api/generated/films/film-1.mp4",
    id: "film-1",
    projectId: "proj-1",
    title: "成片 A",
    userId: "user-a",
  });
  await db.insert(schema.filmShot).values({
    createdAt: now,
    filmId: "film-1",
    heading: "镜头一",
    id: "shot-1",
    order: 0,
    prompt: "prompt",
    updatedAt: now,
    videoPath: "/api/generated/films/shot-1.mp4",
  });
});

describe("tRPC share.create / list / revoke", () => {
  it("签发后打开路由 302 跳预览，列表带 active 状态且不回吐令牌", async () => {
    const created = await createCaller(makeCtx()).create({
      objectId: "film-1",
      objectType: "film",
      permission: "view",
      recipient: " 张三 ",
    });
    expect(created.permission).toBe("view");
    expect(created.watermark).toBe(true);
    expect(created.recipient).toBe("张三");
    expect(created.path).toBe(`/share/${encodeURIComponent(created.token)}`);

    const listed = await createCaller(makeCtx()).list();
    const row = first(
      listed.items.find((item) => item.id === created.id),
      "分享列表行",
    );
    expect(row.status).toBe("active");
    expect("token" in row).toBe(false);

    const res = await openRoute(tokenOf(created));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      `http://localhost/api/share/${encodeURIComponent(created.token)}/preview`,
    );
    // 入口只重定向，成功访问审计由终端路由记录一次（避免重复记账）
    const beforePreview = (await auditRows()).filter((item) => item.event === "share_accessed");
    expect(beforePreview).toHaveLength(0);

    const preview = await previewRoute(created.token);
    expect(preview.status).toBe(200);
    const accesses = (await auditRows()).filter((item) => item.event === "share_accessed");
    expect(accesses).toHaveLength(1);
    expect(accesses[0]?.action).toBe("preview");
  });

  it("配置校验与对象归属：只看档禁关水印、TTL 越界、评审包不能只看、他人成片 404", async () => {
    const caller = createCaller(makeCtx());
    expect(
      (
        await errorEnvelope(
          caller.create({
            objectId: "film-1",
            objectType: "film",
            permission: "view",
            recipient: "张三",
            watermark: false,
          }),
        )
      ).message,
    ).toContain("水印");
    expect(
      (
        await errorEnvelope(
          caller.create({
            expiresInSeconds: 60,
            objectId: "film-1",
            objectType: "film",
            permission: "view",
            recipient: "张三",
          }),
        )
      ).code,
    ).toBe("BAD_REQUEST");
    expect(
      (
        await errorEnvelope(
          caller.create({
            objectId: "proj-1",
            objectType: "review_package",
            permission: "view",
            recipient: "张三",
          }),
        )
      ).message,
    ).toContain("评审包");
    expect(
      (
        await errorEnvelope(
          caller.create({
            objectId: "film-1",
            objectType: "film",
            permission: "view",
            recipient: "张三",
          }),
        )
      ).code,
    ).toBe("OK");

    const other = createCaller(makeCtx({ user: makeUser({ id: "user-b", email: "b@test.dev" }) }));
    expect(
      (
        await errorEnvelope(
          other.create({
            objectId: "film-1",
            objectType: "film",
            permission: "view",
            recipient: "越权",
          }),
        )
      ).code,
    ).toBe("NOT_FOUND");
    const deniedAudits = (await auditRows()).filter(
      (row) =>
        row.event === "permission_denied" &&
        row.objectId === "film-1" &&
        row.userId === "user-b" &&
        row.outcome === "denied",
    );
    expect(deniedAudits).toHaveLength(1);
  });
});

describe("预览水印与下载权限", () => {
  it("只看档：预览烧入被分享者水印并可播放，下载母版被拒且写 share_denied 审计", async () => {
    const created = await createCaller(makeCtx()).create({
      objectId: "film-1",
      objectType: "film",
      permission: "view",
      recipient: "张三",
    });
    const preview = await previewRoute(created.token);
    expect(preview.status).toBe(200);
    expect(preview.headers.get("content-type")).toBe("video/mp4");
    expect(preview.headers.get("cache-control")).toBe("private, no-store");
    expect(preview.headers.get("content-disposition")).toContain("inline");
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(MASTER);
    expect(watermarkState.text).toContain("仅限预览");
    expect(watermarkState.text).toContain("张三");
    expect(watermarkState.text).toContain("有效期至");
    const ffmpegCall = vi.mocked(runFFmpegMock).mock.calls[0];
    const previewFilter = String(ffmpegCall?.[0]?.[ffmpegCall[0].indexOf("-vf") + 1]);
    expect(previewFilter).toContain("drawtext=");
    expect(previewFilter).toContain("fontfile='");
    expect(previewFilter).toContain("textfile='");

    const download = await downloadRoute(created.token);
    expect(download.status).toBe(403);
    expect(await download.json()).toMatchObject({ reason: "download_not_allowed" });
    expect(await readFile(path.join(root, "films", "film-1.mp4"))).toEqual(MASTER);

    const audits = await auditRows();
    const denied = audits.find(
      (item) => item.event === "share_denied" && item.action === "download",
    );
    expect(denied?.outcome).toBe("download_not_allowed");
    expect(denied?.userId).toBe("user-a");
    const accessed = audits.find(
      (item) => item.event === "share_accessed" && item.action === "preview",
    );
    expect(JSON.parse(accessed?.after ?? "{}")).toEqual({
      expiresAt: created.expiresAt,
      objectId: "film-1",
      objectType: "film",
      permission: "view",
      recipient: "张三",
      watermark: true,
    });
  });

  it("下载档：下载拿到干净母版，预览默认仍带水印、可显式关闭", async () => {
    const caller = createCaller(makeCtx());
    const created = await caller.create({
      objectId: "shot-1",
      objectType: "shot",
      permission: "download",
      recipient: "李四",
    });
    const download = await downloadRoute(created.token);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toContain("attachment");
    expect(download.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await download.arrayBuffer())).toEqual(SHOT_BYTES);

    const preview = await previewRoute(created.token);
    expect(preview.status).toBe(200);
    expect(vi.mocked(runFFmpegMock)).toHaveBeenCalledTimes(1);
    expect(watermarkState.text).toContain("李四");

    const clean = await caller.create({
      objectId: "film-1",
      objectType: "film",
      permission: "download",
      recipient: "王五",
      watermark: false,
    });
    vi.mocked(runFFmpegMock).mockClear();
    const cleanPreview = await previewRoute(clean.token);
    expect(cleanPreview.status).toBe(200);
    expect(Buffer.from(await cleanPreview.arrayBuffer())).toEqual(MASTER);
    expect(vi.mocked(runFFmpegMock)).not.toHaveBeenCalled();
  });

  it("下载支持 Range 分段返回", async () => {
    const created = await createCaller(makeCtx()).create({
      objectId: "film-1",
      objectType: "film",
      permission: "download",
      recipient: "李四",
    });
    const res = await downloadRoute(created.token, { range: "bytes=0-5" });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 0-5/${MASTER.length}`);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(MASTER.subarray(0, 6));
  });

  it("评审包只能以下载档分享，打开链接自动转下载并返回 zip", async () => {
    const created = await createCaller(makeCtx()).create({
      objectId: "proj-1",
      objectType: "review_package",
      permission: "download",
      recipient: "团队",
    });
    const open = await openRoute(created.token);
    expect(open.status).toBe(302);
    expect(open.headers.get("location")).toBe(
      `http://localhost/api/share/${encodeURIComponent(created.token)}/download`,
    );
    const download = await downloadRoute(created.token);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/zip");
    expect(download.headers.get("content-disposition")).toContain("attachment");
    const bytes = new Uint8Array(await download.arrayBuffer());
    expect(String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 1)).toBe("PK");
  });
});

describe("访问记账节流（一次访问只记一条）", () => {
  it("open 后连续 Range 预览只写一条 share_accessed 与一次 lastAccessedAt", async () => {
    const created = await createCaller(makeCtx()).create({
      objectId: "film-1",
      objectType: "film",
      permission: "view",
      recipient: "张三",
    });
    const open = await openRoute(created.token);
    expect(open.status).toBe(302);
    const chunkA = await previewRoute(created.token, { range: "bytes=0-5" });
    expect(chunkA.status).toBe(206);
    const chunkB = await previewRoute(created.token, { range: "bytes=6-11" });
    expect(chunkB.status).toBe(206);
    const whole = await previewRoute(created.token);
    expect(whole.status).toBe(200);

    const accesses = (await auditRows()).filter((item) => item.event === "share_accessed");
    expect(accesses).toHaveLength(1);
    expect(accesses[0]?.action).toBe("preview");
    const rows = await db
      .select()
      .from(schema.shareLink)
      .where(eq(schema.shareLink.id, created.id));
    expect(rows[0]?.lastAccessedAt).not.toBeNull();
  });

  it("?download=1 打开后下载只产生一条 action=download 的 share_accessed", async () => {
    const created = await createCaller(makeCtx()).create({
      objectId: "film-1",
      objectType: "film",
      permission: "download",
      recipient: "李四",
    });
    const open = await openDownloadRoute(created.token);
    expect(open.status).toBe(302);
    expect(open.headers.get("location")).toBe(
      `http://localhost/api/share/${encodeURIComponent(created.token)}/download`,
    );
    const download = await downloadRoute(created.token);
    expect(download.status).toBe(200);

    const accesses = (await auditRows()).filter((item) => item.event === "share_accessed");
    expect(accesses).toHaveLength(1);
    expect(accesses[0]?.action).toBe("download");
  });

  it("超出节流窗口后再次访问重新记账并刷新 lastAccessedAt", async () => {
    const created = await createCaller(makeCtx()).create({
      objectId: "film-1",
      objectType: "film",
      permission: "view",
      recipient: "张三",
    });
    const clock = createFakeClock("2026-01-01T00:00:00.000Z");
    const restore = clock.install();
    try {
      expect((await previewRoute(created.token)).status).toBe(200);
      expect((await previewRoute(created.token)).status).toBe(200);
      const firstAt = (
        await db.select().from(schema.shareLink).where(eq(schema.shareLink.id, created.id))
      )[0]?.lastAccessedAt;
      expect((await auditRows()).filter((item) => item.event === "share_accessed")).toHaveLength(1);

      clock.advance(SHARE_ACCESS_THROTTLE_MS);
      expect((await previewRoute(created.token)).status).toBe(200);
      const secondAt = (
        await db.select().from(schema.shareLink).where(eq(schema.shareLink.id, created.id))
      )[0]?.lastAccessedAt;
      expect(secondAt?.getTime()).toBeGreaterThan(firstAt?.getTime() ?? 0);
      expect((await auditRows()).filter((item) => item.event === "share_accessed")).toHaveLength(2);
    } finally {
      restore();
    }
  });
});

describe("有效期与吊销", () => {
  it("过期令牌返回 410 expired 并写拒绝审计", async () => {
    const created = await createCaller(makeCtx()).create({
      objectId: "film-1",
      objectType: "film",
      permission: "view",
      recipient: "张三",
    });
    await db
      .update(schema.shareLink)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.shareLink.id, created.id));

    const res = await openRoute(created.token);
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ reason: "expired" });
    const denied = (await auditRows()).find((item) => item.event === "share_denied");
    expect(denied?.outcome).toBe("expired");
  });

  it("撤销后立即失效，重复撤销幂等且列表状态为 revoked", async () => {
    const caller = createCaller(makeCtx());
    const created = await caller.create({
      objectId: "film-1",
      objectType: "film",
      permission: "view",
      recipient: "张三",
    });
    const revoked = await caller.revoke({ id: created.id });
    expect(revoked).toEqual({ alreadyRevoked: false, revoked: true });
    const again = await caller.revoke({ id: created.id });
    expect(again).toEqual({ alreadyRevoked: true, revoked: false });
    const listed = await caller.list();
    expect(listed.items.find((item) => item.id === created.id)?.status).toBe("revoked");
    const res = await openRoute(created.token);
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ reason: "revoked" });
    expect((await auditRows()).filter((item) => item.event === "share_revoked")).toHaveLength(1);
  });

  it("非法令牌返回 403，不存在对象返回 404", async () => {
    const bad = await openRoute("not-a-real-token");
    expect(bad.status).toBe(403);
    expect(await bad.json()).toMatchObject({ reason: "malformed" });
    expect(
      await errorEnvelope(
        createCaller(makeCtx()).create({
          objectId: "film-404",
          objectType: "film",
          permission: "view",
          recipient: "张三",
        }),
      ),
    ).toMatchObject({ code: "NOT_FOUND" });
  });
});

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
    const shared: Array<{ id: string; userId: string }> = [];
    for (const userId of ["artist-1", "post-1", "producer-1"]) {
      const created = await callerFor(userId).create({
        objectId: "film-1",
        objectType: "film",
        permission: "view",
        recipient: "张三",
      });
      const revoked = await callerFor(userId).revoke({ id: created.id });
      expect(revoked).toEqual({ alreadyRevoked: false, revoked: true });
      shared.push({ id: created.id, userId });
    }

    const artistLink = shared[0];
    expect(artistLink).toBeTruthy();
    const postAttempt = await callerFor("post-1").revoke({ id: artistLink!.id });
    expect(postAttempt).toEqual({ alreadyRevoked: false, revoked: false });
    const denied = (await auditRows()).find(
      (row) =>
        row.event === "permission_denied" &&
        row.userId === "post-1" &&
        row.objectId === artistLink!.id,
    );
    expect(denied?.outcome).toBe("denied");

    const another = await callerFor("artist-1").create({
      objectId: "film-1",
      objectType: "film",
      permission: "view",
      recipient: "李四",
    });
    const ownerRevoked = await createCaller(makeCtx()).revoke({ id: another.id });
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
        objectId: "film-1",
        objectType: "film",
        permission: "view",
        recipient: "张三",
      });
      expect(created.url).toBe(
        `https://files.example.com/share/${encodeURIComponent(created.token)}`,
      );
      expect(created.url).not.toContain("127.0.0.1");

      const noOrigin = await createCaller(makeCtx()).create({
        objectId: "film-1",
        objectType: "film",
        permission: "view",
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
