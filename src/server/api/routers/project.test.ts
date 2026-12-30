import type * as LoggerModule from "~/lib/core/logger";
/**
 * project.router 集成测试（台账 A3 越权判据）：id 全由客户端生成（localStorage `proj_*`），读/写/删都得证明越不过去。
 * `upsert` update 分支曾只按 id 定位 → 抄 id 即可覆盖他人画布（本批修复）；`delete` 走 `deleteForUser`，越界须「什么都没删」
 * 而非报错；`get`/`patch`/`outputs` 拒他人。mock 仅 db、better-auth、logger（静音，留「拒绝要有日志」句柄）。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import path from "node:path";
import type * as FsPromises from "node:fs/promises";

import { generatedRoot } from "~/lib/media/output-paths";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
/* 级联删除（#4737）会清磁盘产物：mock 掉 fs/promises 的 rm，断言「删了哪些路径」
 * 而不是真动仓库里的 generated/（与 task.test.ts 同一手法）。 */
const { rmMock } = vi.hoisted(() => ({
  rmMock: vi.fn<(path: string, opts?: unknown) => Promise<void>>(() => Promise.resolve(undefined)),
}));
vi.mock("fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof FsPromises>()),
  rm: rmMock,
}));

import { createCallerFactory } from "~/server/api/trpc";
import { projectRouter } from "~/server/api/routers/project";
import { logger } from "~/lib/core/logger";
import * as schema from "~/server/db/schema";
import {
  getTestDb,
  seedUser,
  seedProject,
  seedTask,
  type Row,
} from "../../../../tests/helpers/test-db";
import { errorEnvelope, makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(projectRouter);
const tdb = getTestDb();

/** user-b 的 context（越权用例的请求方；`makeCtx()` 缺省是 user-a）。 */
const ctxB = () => makeCtx({ user: { id: "user-b", email: "b@test.dev", name: null } });

const NODES = [{ id: "n1", type: "workflow", position: { x: 0, y: 0 } }];
const EDGES = [{ id: "e1", source: "n1", target: "n1" }];

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  seedUser(tdb, { id: "user-b", email: "b@test.dev" });
});

// ───────────────────────────────────── list ─────────────────────────────────────

describe("project.list", () => {
  it("只返回自己的项目，按 updatedAt 倒序", async () => {
    seedProject(tdb, {
      id: "p-old",
      userId: "user-a",
      name: "旧",
      updatedAt: new Date("2026-01-01"),
    });
    seedProject(tdb, {
      id: "p-new",
      userId: "user-a",
      name: "新",
      updatedAt: new Date("2026-06-01"),
    });
    seedProject(tdb, { id: "p-b", userId: "user-b", name: "别人的" });

    const res = await createCaller(makeCtx()).list();
    expect(res.items.map((p) => p.id)).toEqual(["p-new", "p-old"]);
    expect(res.total).toBe(2);
    expect(res.hasMore).toBe(false);
  });

  it("空库返回空列表", async () => {
    expect(await createCaller(makeCtx()).list()).toEqual({
      items: [],
      total: 0,
      hasMore: false,
    });
  });

  it("分页与截断标记：offset/take 与 total/hasMore 一致", async () => {
    for (let i = 0; i < 3; i += 1) {
      seedProject(tdb, {
        id: `p-${i}`,
        userId: "user-a",
        name: `项目${i}`,
        updatedAt: new Date(2026, 0, i + 1),
      });
    }
    const page = await createCaller(makeCtx()).list({ offset: 1, take: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
    expect(page.hasMore).toBe(true);
  });
});

// ──────────────────────────────────── upsert ────────────────────────────────────

describe("project.upsert", () => {
  it("新建：行落在请求方名下，nodes/edges 原样存", async () => {
    const res = await createCaller(ctxB()).upsert({
      projectId: "proj_b1",
      name: "画布一",
      nodes: NODES,
      edges: EDGES,
    });
    expect(res.userId).toBe("user-b");
    const row = tdb.$tables.projects.find((p) => p["id"] === "proj_b1")!;
    expect(row["name"]).toBe("画布一");
    expect(row["nodes"]).toEqual(NODES);
    expect(row["edges"]).toEqual(EDGES);
  });

  it("覆盖自己的项目：仍然一行，内容换掉", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "旧名" });
    await createCaller(makeCtx()).upsert({
      projectId: "p1",
      name: "新名",
      nodes: NODES,
    });
    const rows = tdb.$tables.projects.filter((p) => p["id"] === "p1");
    expect(rows).toHaveLength(1);
    expect(rows[0]!["name"]).toBe("新名");
    expect(rows[0]!["nodes"]).toEqual(NODES);
  });

  it("他人项目的 id → FORBIDDEN，且对方那一行一字不动（越权写）", async () => {
    seedProject(tdb, {
      id: "p-victim",
      userId: "user-a",
      name: "受害者画布",
      nodes: NODES,
      edges: EDGES,
    });
    await expect(
      createCaller(ctxB()).upsert({
        projectId: "p-victim",
        name: "被覆盖",
        nodes: [],
        edges: [],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const row = tdb.$tables.projects.find((p) => p["id"] === "p-victim")!;
    expect(row["name"]).toBe("受害者画布");
    expect(row["nodes"]).toEqual(NODES);
    expect(row["userId"]).toBe("user-a");
    // 拒绝要有可查的出口（硬规则 4）：这条链路的客户端是「尽力而为的镜像」，
    // 失败被前端吞掉，服务端这一行 warn 是唯一留下的痕迹。
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("p-victim"));
  });

  it("Zod 校验：空 id / 空 name → BAD_REQUEST", async () => {
    const caller = createCaller(makeCtx());
    await expect(caller.upsert({ projectId: "", name: "x" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(caller.upsert({ projectId: "p1", name: "" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});

// ────────────────────────────────────── get ──────────────────────────────────────

describe("project.get", () => {
  it("返回自己的项目", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "我的" });
    const res = await createCaller(makeCtx()).get({ projectId: "p1" });
    expect(res.name).toBe("我的");
  });

  it("他人项目 / 不存在 → 同一个错误信封，且码是 NOT_FOUND（不给探测 id 用）", async () => {
    seedProject(tdb, { id: "p-b", userId: "user-b", name: "别人的" });
    const caller = createCaller(makeCtx());
    /** 把错误信封整个取出来比 —— 只比 `message` 的话，500 与 404 可以同文案，
     *  「同形」就成了假的；码进比较才是那句口径的机器判据。 */
    /* 「码 | 文案」两维一起比：收窄与默认值都在同一条出口（`tests/helpers/trpc`）。 */
    const envelope = (p: Promise<unknown>) =>
      errorEnvelope(p).then((e) => `${e.code}|${e.message}`);
    const foreign = await envelope(caller.get({ projectId: "p-b" }));
    const missing = await envelope(caller.get({ projectId: "nope" }));
    expect(foreign).toBe(missing);
    expect(foreign.split("|")[0]).toBe("NOT_FOUND");
  });
});

// ──────────────────────────────────── patch ────────────────────────────────────

describe("project.patch", () => {
  it("只覆盖传入的字段，未传的保持原值", async () => {
    seedProject(tdb, {
      id: "p1",
      userId: "user-a",
      name: "旧名",
      nodes: NODES,
    });
    const res = await createCaller(makeCtx()).patch({
      projectId: "p1",
      name: "新名",
    });
    expect(res.name).toBe("新名");
    expect(res.nodes).toEqual(NODES);
  });

  it("三个字段都给 → 一起写回", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "旧名" });
    const res = await createCaller(makeCtx()).patch({
      projectId: "p1",
      name: "新名",
      nodes: NODES,
      edges: EDGES,
    });
    expect(res).toMatchObject({ name: "新名", nodes: NODES, edges: EDGES });
  });

  it("他人项目 → 不改一行、抛NOT_FOUND", async () => {
    seedProject(tdb, {
      id: "p-a",
      userId: "user-a",
      name: "受害画布",
      nodes: NODES,
    });
    await expect(
      createCaller(ctxB()).patch({ projectId: "p-a", name: "改掉" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const row = tdb.$tables.projects.find((p) => p["id"] === "p-a")!;
    expect(row["name"]).toBe("受害画布");
    expect(row["nodes"]).toEqual(NODES);
  });
});

// ──────────────────────────────────── delete ────────────────────────────────────

describe("project.delete（rateLimitedProcedure）", () => {
  it("删自己的项目", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "我的" });
    expect(await createCaller(makeCtx()).delete({ projectId: "p1" })).toEqual({
      ok: true,
    });
    expect(tdb.$tables.projects.find((p) => p["id"] === "p1")).toBeUndefined();
  });

  it("他人项目 → NOT_FOUND 且那一行还在（id+userId 双条件，附属行也一行不动）", async () => {
    seedProject(tdb, { id: "p-b", userId: "user-b", name: "别人的" });
    await expect(createCaller(makeCtx()).delete({ projectId: "p-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(tdb.$tables.projects.find((p) => p["id"] === "p-b")).toBeDefined();
  });

  it("不存在的项目 → NOT_FOUND", async () => {
    await expect(createCaller(makeCtx()).delete({ projectId: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("级联清理：production / 会话 / 成片（含镜与文件）/ 任务（含图与日志）/ 产物目录（#4737）", async () => {
    seedProject(tdb, { id: "p-casc", userId: "user-a", name: "要删的" });
    await tdb.insert(schema.production).values({ id: "p-casc", userId: "user-a", title: "内容面" });
    await tdb.insert(schema.workshopSession).values({ id: "ws-1", projectId: "p-casc" });
    await tdb.insert(schema.filmProject).values({
      id: "film-1",
      userId: "user-a",
      projectId: "p-casc",
      title: "成片",
      script: "剧本",
      type: "short_video",
    });
    await tdb
      .insert(schema.filmShot)
      .values({ id: "fsh-1", filmId: "film-1", order: 0, prompt: "镜" });
    seedTask(tdb, {
      id: "t-1",
      userId: "user-a",
      projectId: "p-casc",
      type: "TXT2IMG",
      status: "SUCCEEDED",
    });
    await tdb.insert(schema.taskImage).values({
      id: "img-1",
      taskId: "t-1",
      localPath: "/api/generated/projects/p-casc/t-1/a.png",
    });
    await tdb
      .insert(schema.taskLog)
      .values({ taskId: "t-1", seq: 0, t: 1, level: "info", msg: "x" });

    expect(await createCaller(makeCtx()).delete({ projectId: "p-casc" })).toEqual({ ok: true });

    expect(tdb.$tables.projects.find((p) => p["id"] === "p-casc")).toBeUndefined();
    const prod = await tdb.select().from(schema.production);
    expect(prod).toEqual([]);
    const sessions = await tdb.select().from(schema.workshopSession);
    expect(sessions).toEqual([]);
    expect(tdb.$tables.tasks.find((t) => t["id"] === "t-1")).toBeUndefined();
    expect(tdb.$tables.taskImages.find((i) => i["id"] === "img-1")).toBeUndefined();
    expect(tdb.$tables.taskLogs.find((l) => l["taskId"] === "t-1")).toBeUndefined();
    const films = await tdb.select().from(schema.filmProject);
    expect(films).toEqual([]);
    const shots = await tdb.select().from(schema.filmShot);
    expect(shots).toEqual([]);
    /* 磁盘：项目产物整目录 + 成片文件，各删一次。 */
    expect(rmMock).toHaveBeenCalledWith(path.resolve(generatedRoot(), "projects", "p-casc"), {
      recursive: true,
      force: true,
    });
    expect(rmMock).toHaveBeenCalledWith(path.resolve(generatedRoot(), "films", "film-1.mp4"), {
      force: true,
    });
  });
});

// ──────────────────────────────────── outputs ────────────────────────────────────

describe("project.outputs", () => {
  const IMG = (id: string, localPath: string): Row => ({
    id,
    localPath,
    mediaType: "image",
    seed: "7",
    width: 512,
    height: 512,
    isCover: true,
    sortIndex: 0,
  });

  it("返回该项目下任务的投影（params 拆字段 + 产出图列表）", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "我的" });
    seedTask(tdb, {
      id: "t1",
      userId: "user-a",
      projectId: "p1",
      type: "TXT2IMG",
      prompt: "cat",
      params: {
        seed: 7,
        size: "1024x1024",
        steps: 20,
        cfg: 6.5,
        sampler: "euler_a",
        checkpoint: "sd.safetensors",
      },
      referenceImages: ["/api/generated/ref.png"],
      images: [IMG("i1", "/api/generated/p1/t1/img_0.png")],
    });
    // 再种一条「别的项目」的任务：outputs 按项目取任务（项目本身已判过归属），
    // 这条不许混进结果。
    seedTask(tdb, { id: "t2", userId: "user-a", projectId: "p-other" });

    const res = await createCaller(makeCtx()).outputs({ projectId: "p1" });
    expect(res.outputs).toHaveLength(1);
    expect(res.total).toBe(1);
    expect(res.hasMore).toBe(false);
    const [out] = res.outputs;
    expect(out).toMatchObject({
      id: "t1",
      type: "TXT2IMG",
      prompt: "cat",
      seed: "7",
      size: "1024x1024",
      sampler: "euler_a",
      steps: 20,
      cfg: 6.5,
      checkpoint: "sd.safetensors",
    });
    expect(out!.referenceImages).toEqual(["/api/generated/ref.png"]);
    expect(out!.images.map((i: { id: string }) => i.id)).toEqual(["i1"]);
  });

  it("params 是标量（数据损坏）时读侧按列名与行标识抛出", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "我的" });
    seedTask(tdb, { id: "t-num", userId: "user-a", projectId: "p1", params: 42 });
    const failure = await createCaller(makeCtx())
      .outputs({ projectId: "p1" })
      .then(
        () => null,
        (error: unknown) => error,
      );
    const messages: Array<string> = [];
    let current: unknown = failure;
    for (let depth = 0; depth < 6 && current instanceof Error; depth += 1) {
      messages.push(current.message);
      current = current.cause;
    }
    expect(messages.join(" | ")).toMatch(/task\.params.*t-num/);
  });

  it("params 是空对象时照常回落 null 字段", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "我的" });
    /* `seedTask` 把 `params: null` 归一成 `{}`（列是 NOT NULL），这里测空对象这一态。 */
    seedTask(tdb, { id: "t-null", userId: "user-a", projectId: "p1", params: null });
    const res = await createCaller(makeCtx()).outputs({ projectId: "p1" });
    expect(res.outputs.map((o) => o.id)).toEqual(["t-null"]);
    for (const out of res.outputs) {
      expect(out).toMatchObject({
        seed: null,
        size: null,
        steps: null,
        cfg: null,
        sampler: null,
        checkpoint: null,
      });
    }
  });

  it("他人项目 → 抛NOT_FOUND（台账 A3）", async () => {
    seedProject(tdb, { id: "p-b", userId: "user-b", name: "别人的" });
    seedTask(tdb, {
      id: "t-b",
      userId: "user-b",
      projectId: "p-b",
      images: [IMG("i-b", "/api/generated/p-b/t-b/img_0.png")],
    });
    await expect(createCaller(makeCtx()).outputs({ projectId: "p-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("不存在的项目 → 同一句NOT_FOUND", async () => {
    await expect(createCaller(makeCtx()).outputs({ projectId: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("超过 take 时返回 total 与 hasMore，offset 可翻页", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "我的" });
    seedTask(tdb, { id: "t1", userId: "user-a", projectId: "p1" });
    seedTask(tdb, { id: "t2", userId: "user-a", projectId: "p1" });
    seedTask(tdb, { id: "t3", userId: "user-a", projectId: "p1" });
    const first = await createCaller(makeCtx()).outputs({ projectId: "p1", take: 2 });
    expect(first.outputs).toHaveLength(2);
    expect(first.total).toBe(3);
    expect(first.hasMore).toBe(true);
    const second = await createCaller(makeCtx()).outputs({ projectId: "p1", take: 2, offset: 2 });
    expect(second.outputs).toHaveLength(1);
    expect(second.hasMore).toBe(false);
  });
});

// ─────────────────────────────── filmOutput / setFilmOutput ───────────────────────────────

describe("project.filmOutput / setFilmOutput", () => {
  it("缺省返回 16:9 / 1080p / 24 fps", async () => {
    seedProject(tdb, { id: "p-new", userId: "user-a", name: "新项目" });
    const res = await createCaller(makeCtx()).filmOutput({ projectId: "p-new" });
    expect(res.output).toEqual({ clarity: "1080p", fps: 24, ratio: "16:9 横屏" });
  });

  it("局部更新持久化；短比例 / 清晰度别名归一后读回一致", async () => {
    seedProject(tdb, { id: "p1", userId: "user-a", name: "我的" });
    const saved = await createCaller(makeCtx()).setFilmOutput({
      projectId: "p1",
      ratio: "9:16",
      clarity: "720p",
      fps: 30,
    });
    expect(saved.output).toEqual({ clarity: "1k", fps: 30, ratio: "9:16 竖屏" });
    const got = await createCaller(makeCtx()).filmOutput({ projectId: "p1" });
    expect(got.output).toEqual(saved.output);
    const prod = await tdb.select().from(schema.production);
    expect(prod.find((row: { id: string }) => row.id === "p1")?.output).toEqual(saved.output);
  });

  it("交付前放大开关可保存与关闭", async () => {
    seedProject(tdb, { id: "p-up", userId: "user-a", name: "放大" });
    const saved = await createCaller(makeCtx()).setFilmOutput({
      projectId: "p-up",
      upscaleToTarget: true,
    });
    expect(saved.output.upscaleToTarget).toBe(true);
    const got = await createCaller(makeCtx()).filmOutput({ projectId: "p-up" });
    expect(got.output.upscaleToTarget).toBe(true);
    const off = await createCaller(makeCtx()).setFilmOutput({
      projectId: "p-up",
      upscaleToTarget: false,
    });
    expect(off.output).not.toHaveProperty("upscaleToTarget");
  });

  it("不存在的项目读写均 NOT_FOUND，且不产生孤儿 production 行", async () => {
    await expect(createCaller(makeCtx()).filmOutput({ projectId: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      createCaller(makeCtx()).setFilmOutput({ projectId: "nope", fps: 30 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await tdb.select().from(schema.production)).toEqual([]);
  });

  it("他人项目读写均截断为 NOT_FOUND，且不改对方 production 行", async () => {
    seedProject(tdb, { id: "p-b", userId: "user-b", name: "别人的" });
    await expect(createCaller(makeCtx()).filmOutput({ projectId: "p-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      createCaller(makeCtx()).setFilmOutput({ projectId: "p-b", fps: 30 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await tdb.select().from(schema.production)).toEqual([]);
  });
});
