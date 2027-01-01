/* sequential-await: 顺序依赖：后一页的 cursor 来自前一页 */
import type * as FsPromises from "node:fs/promises";
/**
 * task.router 集成测试。mock 边界：~/server/db（内存数据库替身）、~/server/better-auth、~/lib/core/logger（静音，同时给
 * 「失败必须有日志」硬规则留可断言句柄）、fs/promises（替换 `stat`/`rm` —— openFolder 的「目录存在」分支与 delete 的产物清理
 * 都不触真实磁盘，也不许往仓库 public/generated 写删）。repository 与限流中间件均走真实实现。
 */
import path from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";

const { statMock, rmMock } = vi.hoisted(() => ({
  statMock: vi.fn<(path: string) => Promise<unknown>>(() => {
    throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  }),
  rmMock: vi.fn<(path: string, opts?: unknown) => Promise<void>>(() => Promise.resolve(undefined)),
}));

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async (importOriginal) =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory06(importOriginal),
);
vi.mock("fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof FsPromises>()),
  stat: statMock,
  rm: rmMock,
}));

import { createCallerFactory } from "~/server/api/trpc";
import { taskRouter } from "~/server/api/routers/task";
import { logger } from "~/lib/core/logger";
import { generatedRoot } from "~/lib/media/output-paths";
import {
  getTestDb,
  seedUser,
  seedTask,
  seedWorkflowTemplate,
  type Row,
} from "../../../../tests/harness";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(taskRouter);
const tdb = getTestDb();

const COVER = (id: string, localPath: string, mediaType = "image"): Row => ({
  id,
  localPath,
  mediaType,
  seed: "42",
  width: 512,
  height: 512,
  isCover: true,
  sortIndex: 0,
});

/** 写侧形状的封面地址：删除 / 打开侧现在从它反推目录。 */
const coverOf = (taskId: string): Row =>
  COVER(`img-${taskId}`, `/api/generated/image/TestModel/T2I/${taskId}/img_0.png`);
const outputDirOf = (taskId: string): string =>
  path.resolve(generatedRoot(), "image", "TestModel", "T2I", taskId);

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  seedUser(tdb, { id: "user-b", email: "b@test.dev" });
});

// ─────────────────────────────────── summary ───────────────────────────────────

describe("task.summary", () => {
  const todayStartedAt = new Date("2026-11-19T00:00:00.000Z");
  const yesterday = new Date("2026-11-18T23:59:59.999Z");
  const today = new Date("2026-11-19T12:00:00.000Z");

  it("昨天创建、今天完成计今日完成；今天创建、昨天完成不计", async () => {
    seedTask(tdb, {
      id: "finished-today",
      userId: "user-a",
      status: "SUCCEEDED",
      createdAt: yesterday,
      finishedAt: today,
    });
    seedTask(tdb, {
      id: "created-today-finished-yesterday",
      userId: "user-a",
      status: "SUCCEEDED",
      createdAt: today,
      finishedAt: yesterday,
    });

    const res = await createCaller(makeCtx()).summary({
      todayStartedAt: todayStartedAt.toISOString(),
    });

    expect(res).toEqual({ failedToday: 0, queued: 0, running: 0, succeededToday: 1 });
  });

  it("今日 FAILED 计失败；历史失败与今日 CANCELLED 不计完成或失败", async () => {
    seedTask(tdb, {
      id: "failed-today",
      userId: "user-a",
      status: "FAILED",
      createdAt: yesterday,
      finishedAt: today,
    });
    seedTask(tdb, {
      id: "failed-before-today",
      userId: "user-a",
      status: "FAILED",
      createdAt: yesterday,
      finishedAt: yesterday,
    });
    seedTask(tdb, {
      id: "cancelled-today",
      userId: "user-a",
      status: "CANCELLED",
      createdAt: today,
      finishedAt: today,
    });

    const res = await createCaller(makeCtx()).summary({
      todayStartedAt: todayStartedAt.toISOString(),
    });

    expect(res).toEqual({ failedToday: 1, queued: 0, running: 0, succeededToday: 0 });
  });

  it("QUEUED/RUNNING 跨日期与项目计数，且其他用户不计入", async () => {
    seedTask(tdb, {
      id: "queued-yesterday",
      userId: "user-a",
      status: "QUEUED",
      createdAt: yesterday,
    });
    seedTask(tdb, {
      id: "queued-today",
      userId: "user-a",
      status: "QUEUED",
      projectId: "project-a",
      createdAt: today,
    });
    seedTask(tdb, {
      id: "paused",
      userId: "user-a",
      status: "PAUSED_BY_HUMAN",
      createdAt: yesterday,
    });
    seedTask(tdb, {
      id: "running-today",
      userId: "user-a",
      status: "RUNNING",
      projectId: "project-a",
      claimedAt: today,
      createdAt: yesterday,
    });
    seedTask(tdb, {
      id: "other-queued",
      userId: "user-b",
      status: "QUEUED",
      createdAt: today,
    });
    seedTask(tdb, {
      id: "other-running",
      userId: "user-b",
      status: "RUNNING",
      claimedAt: today,
      createdAt: today,
    });
    seedTask(tdb, {
      id: "other-finished",
      userId: "user-b",
      status: "SUCCEEDED",
      finishedAt: today,
      createdAt: today,
    });
    seedTask(tdb, {
      id: "other-failed",
      userId: "user-b",
      status: "FAILED",
      finishedAt: today,
      createdAt: today,
    });

    const res = await createCaller(makeCtx()).summary({
      todayStartedAt: todayStartedAt.toISOString(),
    });

    expect(res).toEqual({ failedToday: 0, queued: 3, running: 1, succeededToday: 0 });
  });
});

// ───────────────────────────────────── list ─────────────────────────────────────

describe("task.list", () => {
  it("空库返回空列表", async () => {
    const res = await createCaller(makeCtx()).list({});
    expect(res.tasks).toEqual([]);
  });

  it("statusCounts / todayCounts 是全量计数，不受 take 截断（#5073）", async () => {
    seedTask(tdb, {
      id: "q-old",
      userId: "user-a",
      status: "QUEUED",
      createdAt: new Date("2020-01-01T00:00:00Z"),
    });
    seedTask(tdb, {
      id: "q-today",
      userId: "user-a",
      status: "QUEUED",
      createdAt: new Date(),
    });
    seedTask(tdb, {
      id: "ok-today",
      userId: "user-a",
      status: "SUCCEEDED",
      createdAt: new Date(),
    });
    const res = await createCaller(makeCtx()).list({ take: 1 });
    expect(res.tasks).toHaveLength(1);
    expect(res.statusCounts["QUEUED"]).toBe(2);
    expect(res.todayCounts["QUEUED"]).toBe(1);
    expect(res.todayCounts["SUCCEEDED"]).toBe(1);
  });

  it("投影带回 finishedAt / claimedAt；countStatus 与行 status 解耦（#5076）", async () => {
    seedTask(tdb, {
      id: "old-failed",
      userId: "user-a",
      status: "FAILED",
      createdAt: new Date("2020-01-01T00:00:00Z"),
      finishedAt: new Date(),
    });
    seedTask(tdb, {
      id: "new-ok",
      userId: "user-a",
      status: "SUCCEEDED",
      createdAt: new Date(),
    });
    const res = await createCaller(makeCtx()).list({
      take: 10,
      status: "FAILED",
      countStatus: "SUCCEEDED,FAILED,CANCELLED",
    });
    expect(res.tasks.map((t) => t.id)).toEqual(["old-failed"]);
    expect(res.tasks[0]?.finishedAt).toBeInstanceOf(Date);
    expect(res.statusCounts["FAILED"]).toBe(1);
    expect(res.statusCounts["SUCCEEDED"]).toBe(1);
  });

  it("返回封面/进度/checkpoint 投影，mediaType 按封面与 taskType 推断，createdAt 倒序", async () => {
    seedTask(tdb, {
      id: "task-img",
      userId: "user-a",
      type: "TXT2IMG",
      status: "COMPLETED",
      params: { checkpoint: "sdxl.safetensors", seed: 42 },
      images: [COVER("img-1", "/generated/task-img/1.png")],
      progress: 1,
      createdAt: new Date(2000),
    });
    seedTask(tdb, {
      id: "task-video",
      userId: "user-a",
      type: "T2V",
      status: "RUNNING",
      images: [
        {
          ...COVER("img-2", "/generated/task-video/2.mp4", "video"),
          isCover: false,
          sortIndex: 1,
        },
      ],
      error: null,
      createdAt: new Date(1000),
    });

    const res = await createCaller(makeCtx()).list({});
    expect(res.tasks.map((t) => t.id)).toEqual(["task-img", "task-video"]);
    const img = res.tasks[0]!;
    expect(img.cover).toBe("/generated/task-img/1.png");
    expect(img.checkpoint).toBe("sdxl.safetensors");
    expect(img.mediaType).toBe("image");
    expect(img.progress).toBe(1);
    expect(img.error).toBeNull();
    expect(img.outputCount).toBe(1);
    /* 封面实际像素随产物行下发（卡片优先读它，不必再解码探针）。 */
    expect(img.coverWidth).toBe(512);
    expect(img.coverHeight).toBe(512);
    expect(res.tasks[1]!.mediaType).toBe("video"); // taskType "T2V" → /2V$/ 兜底
    expect(res.tasks[1]!.outputCount).toBe(1);
  });

  it("老行没记宽高 ⇒ 投影给 null（卡片据此退回解码探针，不拿 0 冒充尺寸）", async () => {
    seedTask(tdb, {
      id: "task-legacy",
      userId: "user-a",
      type: "TXT2IMG",
      status: "COMPLETED",
      images: [
        { ...COVER("img-legacy", "/generated/task-legacy/1.png"), height: null, width: null },
      ],
      createdAt: new Date(2000),
    });
    const res = await createCaller(makeCtx()).list({});
    expect(res.tasks[0]?.coverWidth).toBeNull();
    expect(res.tasks[0]?.coverHeight).toBeNull();
  });

  it("outputCount 来自已装载的 task.images 行数：多图 / 多视频都按个计数（#5702）", async () => {
    seedTask(tdb, {
      id: "task-multi-image",
      userId: "user-a",
      images: [
        COVER("img-a", "/generated/multi/a.png"),
        { ...COVER("img-b", "/generated/multi/b.png"), isCover: false, sortIndex: 1 },
        { ...COVER("img-c", "/generated/multi/c.png"), isCover: false, sortIndex: 2 },
      ],
    });
    seedTask(tdb, {
      id: "task-multi-video",
      userId: "user-a",
      type: "T2V",
      images: [
        COVER("vid-a", "/generated/multi/a.mp4", "video"),
        {
          ...COVER("vid-b", "/generated/multi/b.mp4", "video"),
          isCover: false,
          sortIndex: 1,
        },
      ],
    });
    const res = await createCaller(makeCtx()).list({});
    expect(res.tasks.find((task) => task.id === "task-multi-image")?.outputCount).toBe(3);
    expect(res.tasks.find((task) => task.id === "task-multi-video")?.outputCount).toBe(2);
  });

  it("视频不排在首位时 videoPath 仍指到那个文件（cover / mediaType 都答不了这一列）", async () => {
    /* 执行侧的落盘顺序是先 images 后 videos，而 `isCover` 取第一条 —— 于是一条
     * 视频任务的 `cover` 很可能是一张预览图、`mediaType` 也跟着判成 image。
     * 「这一行有没有可下载的视频」只有握着产出行数组的服务端答得了。 */
    seedTask(tdb, {
      id: "task-video",
      userId: "user-a",
      type: "VIDEO",
      images: [
        COVER("img-1", "/api/generated/task-video/img_0.png"),
        {
          ...COVER("img-2", "/api/generated/task-video/vid_0.mp4", "video"),
          isCover: false,
          sortIndex: 1,
        },
      ],
    });
    seedTask(tdb, {
      id: "task-img",
      userId: "user-a",
      type: "TXT2IMG",
      images: [COVER("img-3", "/api/generated/task-img/1.png")],
    });

    const res = await createCaller(makeCtx()).list({});
    const video = res.tasks.find((t) => t.id === "task-video")!;
    expect(video.cover).toBe("/api/generated/task-video/img_0.png");
    expect(video.mediaType).toBe("image");
    expect(video.videoPath).toBe("/api/generated/task-video/vid_0.mp4");
    /* 没有视频产出行 → null（不是缺键、也不是空串），客户端据此判「没有可下载的」。 */
    expect(res.tasks.find((t) => t.id === "task-img")!.videoPath).toBeNull();
  });

  it("media 过滤只保留对应类型", async () => {
    seedTask(tdb, { id: "task-img", userId: "user-a", type: "TXT2IMG" });
    seedTask(tdb, { id: "task-video", userId: "user-a", type: "T2V" });
    const res = await createCaller(makeCtx()).list({ media: "video" });
    expect(res.tasks.map((t) => t.id)).toEqual(["task-video"]);
  });

  it("status 过滤（逗号分隔 → 大写化 in 查询）", async () => {
    seedTask(tdb, { id: "task-done", userId: "user-a", status: "COMPLETED" });
    seedTask(tdb, { id: "task-run", userId: "user-a", status: "RUNNING" });
    const res = await createCaller(makeCtx()).list({ status: "completed" });
    expect(res.tasks.map((t) => t.id)).toEqual(["task-done"]);
  });

  it("projectId 过滤", async () => {
    seedTask(tdb, { id: "task-in", userId: "user-a", projectId: "proj-1" });
    seedTask(tdb, { id: "task-out", userId: "user-a", projectId: "proj-2" });
    const res = await createCaller(makeCtx()).list({ projectId: "proj-1" });
    expect(res.tasks.map((t) => t.id)).toEqual(["task-in"]);
  });

  it("q 关键词同时搜提示词 / 工作流名 / 模型标签，大小写不敏感（#5706）", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wt-flux",
      userId: "user-a",
      modelTags: [{ id: "tag-flux", userId: "user-a", name: "Cat Flux" }],
    });
    seedTask(tdb, { id: "by-prompt", userId: "user-a", prompt: "A CAT on a table" });
    seedTask(tdb, { id: "by-workflow", userId: "user-a", workflowName: "cat-style" });
    seedTask(tdb, { id: "by-tag", userId: "user-a", params: { workflow: "wt-flux" } });
    seedTask(tdb, { id: "other", userId: "user-a", prompt: "a dog" });

    const res = await createCaller(makeCtx()).list({ q: "cat" });
    expect(res.tasks.map((t) => t.id).sort()).toEqual(["by-prompt", "by-tag", "by-workflow"]);
    /* 计数与行同一套 WHERE：角标不能继续报全库条数。 */
    expect(res.total).toBe(3);
    expect(res.statusCounts["SUCCEEDED"]).toBe(3);
  });

  it("q 把 % / _ 当普通字符，不当 LIKE 通配符（#5706）", async () => {
    seedTask(tdb, { id: "percent", userId: "user-a", prompt: "100% cotton" });
    seedTask(tdb, { id: "underscore", userId: "user-a", prompt: "under_score" });
    seedTask(tdb, { id: "plain", userId: "user-a", prompt: "plain text" });

    const caller = createCaller(makeCtx());
    expect((await caller.list({ q: "%" })).tasks.map((t) => t.id)).toEqual(["percent"]);
    expect((await caller.list({ q: "_" })).tasks.map((t) => t.id)).toEqual(["underscore"]);
  });

  it("dateFrom / dateTo 按最近活动时刻过滤：完成 > 领取 > 提交（#5706）", async () => {
    const dateFrom = "2026-11-02T00:00:00.000Z";
    const dateTo = "2026-11-03T23:59:59.999Z";
    seedTask(tdb, {
      id: "finished-new",
      userId: "user-a",
      createdAt: new Date("2020-01-01T00:00:00.000Z"),
      finishedAt: new Date("2026-11-02T10:00:00.000Z"),
    });
    seedTask(tdb, {
      id: "claimed-new",
      userId: "user-a",
      createdAt: new Date("2020-01-01T00:00:00.000Z"),
      claimedAt: new Date("2026-11-03T10:00:00.000Z"),
    });
    /* 提交时刻新、完成时刻旧：COALESCE 取到旧的 finishedAt ⇒ 不在窗口内。 */
    seedTask(tdb, {
      id: "finished-old",
      userId: "user-a",
      createdAt: new Date("2026-11-03T12:00:00.000Z"),
      finishedAt: new Date("2020-01-01T00:00:00.000Z"),
    });
    seedTask(tdb, {
      id: "created-new",
      userId: "user-a",
      createdAt: new Date("2026-11-04T00:00:00.000Z"),
    });

    const res = await createCaller(makeCtx()).list({ dateFrom, dateTo });
    expect(res.tasks.map((t) => t.id).sort()).toEqual(["claimed-new", "finished-new"]);
    expect(res.total).toBe(2);
  });

  it("关键词 / 项目 / 状态 / 日期组合过滤，行与计数同口径（#5706）", async () => {
    const recent = new Date("2026-11-05T10:00:00.000Z");
    seedTask(tdb, {
      id: "in-cat-ok",
      userId: "user-a",
      finishedAt: recent,
      projectId: "proj-1",
      prompt: "cat",
      status: "SUCCEEDED",
    });
    seedTask(tdb, {
      id: "in-cat-failed",
      userId: "user-a",
      finishedAt: recent,
      projectId: "proj-1",
      prompt: "cat",
      status: "FAILED",
    });
    seedTask(tdb, {
      id: "other-project-cat",
      userId: "user-a",
      finishedAt: recent,
      projectId: "proj-2",
      prompt: "cat",
      status: "SUCCEEDED",
    });
    seedTask(tdb, {
      id: "in-project-dog",
      userId: "user-a",
      finishedAt: recent,
      projectId: "proj-1",
      prompt: "dog",
      status: "SUCCEEDED",
    });
    seedTask(tdb, {
      id: "in-cat-old",
      userId: "user-a",
      finishedAt: new Date("2020-01-01T00:00:00.000Z"),
      projectId: "proj-1",
      prompt: "cat",
      status: "SUCCEEDED",
    });

    const res = await createCaller(makeCtx()).list({
      countStatus: "SUCCEEDED,FAILED",
      dateFrom: "2026-11-01T00:00:00.000Z",
      projectId: "proj-1",
      q: "cat",
      status: "SUCCEEDED",
    });
    expect(res.tasks.map((t) => t.id)).toEqual(["in-cat-ok"]);
    /* countStatus 与行 status 解耦，但关键词 / 项目 / 日期与行同一套 WHERE。 */
    expect(res.total).toBe(2);
    expect(res.statusCounts).toEqual({ FAILED: 1, SUCCEEDED: 1 });
  });

  it("media 与关键词组合：服务端先按 SQL 过滤再迭代补页（#5706）", async () => {
    seedTask(tdb, { id: "cat-video", userId: "user-a", prompt: "cat", type: "T2V" });
    seedTask(tdb, { id: "cat-image", userId: "user-a", prompt: "cat", type: "TXT2IMG" });
    seedTask(tdb, { id: "dog-video", userId: "user-a", prompt: "dog", type: "T2V" });

    const res = await createCaller(makeCtx()).list({ media: "video", q: "cat" });
    expect(res.tasks.map((t) => t.id)).toEqual(["cat-video"]);
  });

  it("分页：hasMore 随页推进、两页不重不漏（#4594）", async () => {
    /* 回归现场：此前 scanOnce 只取 PAGE 行，`rows.length > PAGE` 恒假 ⇒ hasMore 恒 false，
     * 历史列表翻不过第一页；且 relational 分支把 offset 静默丢弃，第二页会重复第一页。
     * 9 条任务、每页 2 条：五页拼起来必须恰好覆盖全部 id（created 全异，排序确定），
     * hasMore 依次 true×4 → false（最后一页靠「多取一行」判完，不靠「行数不足」。 */
    for (let i = 0; i < 9; i += 1) {
      seedTask(tdb, { id: `task-${i}`, userId: "user-a", createdAt: new Date(9000 - i * 1000) });
    }
    const caller = createCaller(makeCtx());
    const seen: Array<string> = [];
    let cursor = 0;
    for (let page = 0; page < 5; page += 1) {
      const res = await caller.list({ take: 2, cursor });
      seen.push(...res.tasks.map((t) => t.id));
      const expectedHasMore = page < 4;
      expect(res.hasMore, `page${page + 1}`).toBe(expectedHasMore);
      cursor += res.tasks.length;
    }
    expect(seen).toEqual([
      "task-0",
      "task-1",
      "task-2",
      "task-3",
      "task-4",
      "task-5",
      "task-6",
      "task-7",
      "task-8",
    ]);
    expect(cursor).toBe(9);
  });

  it("order=newest/oldest 按最近活动时刻跨页排序，cursor 与 ORDER BY 同序不重不漏（#5701）", async () => {
    /* 现场：A 三天前提交、刚刚完成；B 今天提交并完成 —— 提交序会把 A 排到
     * 后面，前端按 finishedAt 二次排序又只在已加载页内生效，翻页后旧任务
     * 突然插到前面。排序必须下推服务端，且 cursor（skip）走同一顺序。 */
    seedTask(tdb, {
      id: "a-old-submit-new-finish",
      userId: "user-a",
      createdAt: new Date("2026-11-30T00:00:00Z"),
      finishedAt: new Date("2026-12-03T00:00:00Z"),
    });
    seedTask(tdb, {
      id: "b-new-submit-mid-finish",
      userId: "user-a",
      createdAt: new Date("2026-12-01T00:00:00Z"),
      finishedAt: new Date("2026-12-02T12:00:00Z"),
    });
    seedTask(tdb, {
      id: "c-mid",
      userId: "user-a",
      createdAt: new Date("2026-12-02T00:00:00Z"),
      finishedAt: new Date("2026-12-02T00:00:00Z"),
    });
    seedTask(tdb, {
      id: "d-old",
      userId: "user-a",
      createdAt: new Date("2026-11-29T00:00:00Z"),
      finishedAt: new Date("2026-12-01T00:00:00Z"),
    });
    const caller = createCaller(makeCtx());
    const first = await caller.list({ take: 2, order: "newest" });
    const second = await caller.list({
      take: 2,
      cursor: first.nextScanCursor,
      order: "newest",
    });
    expect([...first.tasks, ...second.tasks].map((task) => task.id)).toEqual([
      "a-old-submit-new-finish",
      "b-new-submit-mid-finish",
      "c-mid",
      "d-old",
    ]);
    expect(first.hasMore).toBe(true);
    expect(second.hasMore).toBe(false);

    const oldestFirst = await caller.list({ take: 2, order: "oldest" });
    const oldestSecond = await caller.list({
      take: 2,
      cursor: oldestFirst.nextScanCursor,
      order: "oldest",
    });
    expect([...oldestFirst.tasks, ...oldestSecond.tasks].map((task) => task.id)).toEqual([
      "d-old",
      "c-mid",
      "b-new-submit-mid-finish",
      "a-old-submit-new-finish",
    ]);
  });

  it("不传 order 时仍是队列口径（sortOrder / createdAt），历史排序不影响队列", async () => {
    seedTask(tdb, {
      id: "created-old-finished-now",
      userId: "user-a",
      createdAt: new Date("2026-11-30T00:00:00Z"),
      finishedAt: new Date("2026-12-03T00:00:00Z"),
    });
    seedTask(tdb, {
      id: "created-new",
      userId: "user-a",
      createdAt: new Date("2026-12-02T00:00:00Z"),
    });
    const res = await createCaller(makeCtx()).list({});
    expect(res.tasks.map((task) => task.id)).toEqual(["created-new", "created-old-finished-now"]);
  });

  it("media 过滤分页：cursor 是扫描前沿 nextScanCursor，翻页不重不漏（#4741）", async () => {
    /* 缺陷现场：服务端 cursor 是对全量任务的 SQL skip，客户端却按「过滤后
     * 命中数」推进 —— 后续页从已扫过的位置重扫，重复返回已见行（UI 靠 id
     * 去重掩盖，读放大）。服务端显式回传扫描前沿后，按它翻页必须不重不漏。 */
    for (let i = 0; i < 6; i += 1) {
      seedTask(tdb, {
        id: `task-${i}`,
        userId: "user-a",
        type: i % 2 === 0 ? "TXT2IMG" : "T2V",
        createdAt: new Date(9000 - i * 1000),
      });
    }
    const caller = createCaller(makeCtx());
    const seen: Array<string> = [];
    let cursor = 0;
    for (let page = 0; page < 4; page += 1) {
      const res = await caller.list({ take: 2, cursor, media: "video" });
      seen.push(...res.tasks.map((t) => t.id));
      cursor = res.nextScanCursor;
      if (!res.hasMore) {
        break;
      }
    }
    /* 3 条视频（task-1/3/5）按新到旧一页不重不漏；前沿推进到表尾 6。 */
    expect(seen).toEqual(["task-1", "task-3", "task-5"]);
    expect(cursor).toBe(6);
  });

  it("超过 60 条仍按完整队列定位：新到旧分页不改变提交序", async () => {
    for (let i = 0; i < 65; i += 1) {
      seedTask(tdb, {
        id: `queued-${String(i + 1).padStart(2, "0")}`,
        userId: "user-a",
        status: "QUEUED",
        createdAt: new Date(Date.UTC(2026, 10, 19, 0, 0, i)),
      });
    }
    const caller = createCaller(makeCtx());
    const first = await caller.list({ take: 60, status: "QUEUED" });
    const second = await caller.list({
      take: 60,
      cursor: first.nextScanCursor,
      status: "QUEUED",
    });

    expect(first.tasks).toHaveLength(60);
    expect(first.hasMore).toBe(true);
    expect(first.nextScanCursor).toBe(60);
    expect(second.tasks).toHaveLength(5);
    expect(second.hasMore).toBe(false);
    expect(new Set([...first.tasks, ...second.tasks].map((task) => task.id)).size).toBe(65);
    const positions = [...first.tasks, ...second.tasks].map((task) => task.queuePosition);
    expect(positions).toHaveLength(65);
    expect([...positions].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(
      Array.from({ length: 65 }, (_unused, index) => index + 1),
    );
    expect(first.tasks[0]?.queuePosition).toBe(65);
    expect(first.tasks.at(-1)?.queuePosition).toBe(6);
    expect(second.tasks[0]?.queuePosition).toBe(5);
    expect(second.tasks.at(-1)?.queuePosition).toBe(1);
  });

  it("非 QUEUED 的 queuePosition 为 null，并保留 RUNNING 的 claimedAt", async () => {
    const claimedAt = new Date("2026-11-19T12:00:00.000Z");
    seedTask(tdb, { id: "queued", userId: "user-a", status: "QUEUED" });
    seedTask(tdb, {
      id: "running",
      userId: "user-a",
      status: "RUNNING",
      claimedAt,
    });
    seedTask(tdb, { id: "succeeded", userId: "user-a", status: "SUCCEEDED" });
    seedTask(tdb, { id: "failed", userId: "user-a", status: "FAILED" });
    seedTask(tdb, { id: "cancelled", userId: "user-a", status: "CANCELLED" });

    const res = await createCaller(makeCtx()).list({});
    const byId = new Map(res.tasks.map((task) => [task.id, task]));

    expect(byId.get("queued")?.queuePosition).toBe(1);
    for (const id of ["running", "succeeded", "failed", "cancelled"]) {
      expect(byId.get(id)?.queuePosition).toBeNull();
    }
    expect(byId.get("running")?.claimedAt).toEqual(claimedAt);
  });

  it("其他用户的队列不改变当前用户的位次", async () => {
    seedTask(tdb, {
      id: "other-before",
      userId: "user-b",
      status: "QUEUED",
      createdAt: new Date("2026-11-19T09:00:00.000Z"),
    });
    seedTask(tdb, {
      id: "mine-earlier",
      userId: "user-a",
      status: "QUEUED",
      createdAt: new Date("2026-11-19T10:00:00.000Z"),
    });
    seedTask(tdb, {
      id: "other-between",
      userId: "user-b",
      status: "QUEUED",
      createdAt: new Date("2026-11-19T11:00:00.000Z"),
    });
    seedTask(tdb, {
      id: "mine-later",
      userId: "user-a",
      status: "QUEUED",
      createdAt: new Date("2026-11-19T12:00:00.000Z"),
    });
    seedTask(tdb, {
      id: "other-after",
      userId: "user-b",
      status: "QUEUED",
      createdAt: new Date("2026-11-19T13:00:00.000Z"),
    });

    const res = await createCaller(makeCtx()).list({ status: "QUEUED" });

    expect(res.tasks.map(({ id, queuePosition }) => ({ id, queuePosition }))).toEqual([
      { id: "mine-later", queuePosition: 2 },
      { id: "mine-earlier", queuePosition: 1 },
    ]);
  });

  it("createdAt 相同时按 id 稳定排序并分配队列位次", async () => {
    const createdAt = new Date("2026-11-19T12:00:00.000Z");
    for (const id of ["queue-c", "queue-a", "queue-b"]) {
      seedTask(tdb, { id, userId: "user-a", status: "QUEUED", createdAt });
    }

    const res = await createCaller(makeCtx()).list({ status: "QUEUED" });

    expect(res.tasks.map(({ id, queuePosition }) => ({ id, queuePosition }))).toEqual([
      { id: "queue-c", queuePosition: 3 },
      { id: "queue-b", queuePosition: 2 },
      { id: "queue-a", queuePosition: 1 },
    ]);
  });

  it("Zod 校验：take 越界 / 非法 media → BAD_REQUEST", async () => {
    const caller = createCaller(makeCtx());
    await expect(caller.list({ take: 0 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(caller.list({ take: 201 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      caller.list({
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 故意喂不在枚举里的值：zod 闸必须拦下（线上载荷可绕过编译期类型）
        media: "doc" as never,
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});

// ──────────────────────────────────── detail ────────────────────────────────────

describe("task.detail", () => {
  it("返回自己的任务（含全部产出图）", async () => {
    seedTask(tdb, {
      id: "task-1",
      userId: "user-a",
      images: [COVER("img-1", "/generated/task-1/1.png")],
    });
    const task = await createCaller(makeCtx()).detail({ id: "task-1" });
    expect(task.id).toBe("task-1");
    /* SAFETY: 类型断言已复核 */
    expect((task.images as Array<Row>).map((i) => i["id"])).toEqual(["img-1"]);
  });

  it("不存在 / 他人任务 → 同一个 NOT_FOUND（不给探测 id 用）", async () => {
    seedTask(tdb, { id: "task-b", userId: "user-b" });
    const caller = createCaller(makeCtx());
    await expect(caller.detail({ id: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(caller.detail({ id: "task-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("返回工作流上挂的模型名（modelName，与 list 同口径；ISSUE #4855）", async () => {
    seedWorkflowTemplate(tdb, {
      id: "tpl-1",
      userId: "user-a",
      modelTags: [{ id: "tag-1", userId: "user-a", name: "minimax_h3" }],
    });
    seedTask(tdb, {
      id: "task-m",
      userId: "user-a",
      params: { workflow: "tpl-1" },
    });
    const task = await createCaller(makeCtx()).detail({ id: "task-m" });
    expect(task.modelName).toBe("minimax_h3");
  });

  it("没挂模型标签 / 模板引用缺失时 modelName 如实为 null（前端回落工作流名）", async () => {
    seedTask(tdb, {
      id: "task-n",
      userId: "user-a",
      params: { workflow: "tpl-missing" },
    });
    const task = await createCaller(makeCtx()).detail({ id: "task-n" });
    expect(task.modelName).toBeNull();
  });
});

// ──────────────────────────────────── cancel ────────────────────────────────────

describe("task.cancel", () => {
  it("置为 CANCELLED 并写 finishedAt", async () => {
    seedTask(tdb, { id: "task-1", userId: "user-a", status: "RUNNING" });
    expect(await createCaller(makeCtx()).cancel({ id: "task-1" })).toEqual({
      ok: true,
    });
    const row = tdb.$tables.tasks.find((t) => t["id"] === "task-1")!;
    expect(row["status"]).toBe("CANCELLED");
    expect(row["finishedAt"]).toBeInstanceOf(Date);
  });

  it("越权:非归属者取消他人任务抛 NOT_FOUND 且任务不受影响", async () => {
    seedTask(tdb, { id: "task-1", userId: "user-a", status: "RUNNING" });
    await expect(
      createCaller(makeCtx({ user: { id: "user-b", email: "b@test.dev", name: null } })).cancel({
        id: "task-1",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const row = tdb.$tables.tasks.find((t) => t["id"] === "task-1")!;
    expect(row["status"]).toBe("RUNNING");
  });
});

// ─────────────────────────────── cancelAll (#5064) ───────────────────────────────

describe("task.cancelAll", () => {
  it("只取消当前用户的非终态任务：终态与他人行原样不动，计数如实", async () => {
    seedTask(tdb, { id: "mine-queued", userId: "user-a", status: "QUEUED" });
    seedTask(tdb, { id: "mine-running", userId: "user-a", status: "RUNNING" });
    seedTask(tdb, { id: "mine-done", userId: "user-a", status: "SUCCEEDED" });
    seedTask(tdb, { id: "others-queued", userId: "user-b", status: "QUEUED" });

    const res = await createCaller(makeCtx()).cancelAll();
    expect(res).toEqual({ cancelled: 2, failed: 0, total: 2 });

    const status = (id: string) => tdb.$tables.tasks.find((t) => t["id"] === id)!["status"];
    expect(status("mine-queued")).toBe("CANCELLED");
    expect(status("mine-running")).toBe("CANCELLED");
    expect(status("mine-done")).toBe("SUCCEEDED");
    expect(status("others-queued")).toBe("QUEUED");
  });

  it("重复点幂等：第二轮候选为空，不重复记取消", async () => {
    seedTask(tdb, { id: "t1", userId: "user-a", status: "QUEUED" });
    const caller = createCaller(makeCtx());
    expect((await caller.cancelAll()).cancelled).toBe(1);
    expect(await caller.cancelAll()).toEqual({ cancelled: 0, failed: 0, total: 0 });
  });

  it("空队列返回三个 0，不发任何取消", async () => {
    expect(await createCaller(makeCtx()).cancelAll()).toEqual({
      cancelled: 0,
      failed: 0,
      total: 0,
    });
  });
});

// ──────────────────────────────── reorder ────────────────────────────────

describe("task.reorder", () => {
  it("把排队行提前到队首：只改 sortOrder，不动 createdAt / 他人行；列表顺序跟着变", async () => {
    const first = new Date("2026-01-01T00:00:00Z");
    seedTask(tdb, {
      id: "head",
      userId: "user-a",
      status: "QUEUED",
      sortOrder: 0,
      createdAt: first,
    });
    seedTask(tdb, {
      id: "target",
      userId: "user-a",
      status: "QUEUED",
      sortOrder: 0,
      createdAt: new Date(first.getTime() + 1000),
    });
    seedTask(tdb, { id: "foreign", userId: "user-b", status: "QUEUED", sortOrder: 0 });

    const caller = createCaller(makeCtx());
    expect(await caller.reorder({ id: "target" })).toEqual({
      ok: true,
      detail: "已提前到队首，下一轮就轮到它",
    });
    const target = tdb.$tables.tasks.find((t) => t["id"] === "target")!;
    expect(target["sortOrder"]).toBe(-1);
    expect(target["createdAt"]).toEqual(new Date(first.getTime() + 1000));
    expect(tdb.$tables.tasks.find((t) => t["id"] === "head")!["sortOrder"]).toBe(0);
    expect(tdb.$tables.tasks.find((t) => t["id"] === "foreign")!["sortOrder"]).toBe(0);
    /* 列表按 sortOrder 倒序：target 在末尾 = 队列页反转后的第 1 位。 */
    expect((await caller.list({ take: 10 })).tasks.map((t) => t.id)).toEqual(["head", "target"]);
  });

  it("运行中 / 终态 / 他人行 / 不存在的行都不可重排：回 ok:false 并落日志", async () => {
    seedTask(tdb, { id: "head", userId: "user-a", status: "QUEUED" });
    seedTask(tdb, { id: "running", userId: "user-a", status: "RUNNING" });
    seedTask(tdb, { id: "done", userId: "user-a", status: "SUCCEEDED" });
    seedTask(tdb, { id: "foreign", userId: "user-b", status: "QUEUED" });

    const caller = createCaller(makeCtx());
    for (const id of ["running", "done", "foreign", "nope"]) {
      const res = await caller.reorder({ id });
      expect(res).toEqual({ ok: false, detail: "这条已开跑或已结束，无法调整顺序" });
      /* 不存在的行取不到 sortOrder，按 0 兜底即可（这条用例判的是没被改过）。 */
      expect(tdb.$tables.tasks.find((t) => t["id"] === id)?.["sortOrder"] ?? 0).toBe(0);
    }
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("task.reorder"));
    expect((await caller.list({ take: 10 })).tasks.map((t) => t.id).sort()).toEqual([
      "done",
      "head",
      "running",
    ]);
  });

  it("已经是队首时幂等回报，不写入新的 sortOrder", async () => {
    seedTask(tdb, { id: "head", userId: "user-a", status: "QUEUED", sortOrder: -5 });
    seedTask(tdb, { id: "tail", userId: "user-a", status: "QUEUED", sortOrder: 0 });
    expect(await createCaller(makeCtx()).reorder({ id: "head" })).toEqual({
      ok: true,
      detail: "这条已经在队首了",
    });
    expect(tdb.$tables.tasks.find((t) => t["id"] === "head")!["sortOrder"]).toBe(-5);
  });
});

// ─────────────────────────────── workflow snapshot ───────────────────────────────

describe("task.workflow", () => {
  it("返回快照字段", async () => {
    seedTask(tdb, {
      id: "task-1",
      userId: "user-a",
      workflowSnapshot: {
        workflow: { nodes: [] },
        source: "canvas",
        capturedAt: "t0",
      },
    });
    const res = await createCaller(makeCtx()).workflow({ id: "task-1" });
    expect(res).toEqual({
      workflow: { nodes: [] },
      source: "canvas",
      capturedAt: "t0",
    });
  });

  it("归属与快照同查：查不到 / 他人任务都走同一个 NOT_FOUND", async () => {
    /* #5124：workflow 此前先 `findByIdWithImages` 判归属（整行重列）再
     * `findSnapshotById` 读快照，同一 MB 列读两遍。现在一条窄投影同时取
     * userId 与快照；查不到与越权必须仍不可区分。 */
    seedTask(tdb, { id: "task-1", userId: "user-b" });
    await expect(createCaller(makeCtx()).workflow({ id: "task-1" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(createCaller(makeCtx()).workflow({ id: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("快照为 null → 全 null；任务不存在 → 抛错", async () => {
    seedTask(tdb, { id: "task-1", userId: "user-a", workflowSnapshot: null });
    const caller = createCaller(makeCtx());
    expect(await caller.workflow({ id: "task-1" })).toEqual({
      workflow: null,
      source: null,
      capturedAt: null,
    });
    await expect(caller.workflow({ id: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("他人任务 → NOT_FOUND（台账 A2：快照里是整份工作流，越权读等于抄走别人的图）", async () => {
    seedTask(tdb, {
      id: "task-b",
      userId: "user-b",
      workflowSnapshot: {
        workflow: { nodes: [{ type: "KSampler" }] },
        source: "canvas",
        capturedAt: "t0",
      },
    });
    const caller = createCaller(
      makeCtx({ user: { id: "user-a", email: "a@test.dev", name: null } }),
    );
    await expect(caller.workflow({ id: "task-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    // 不存在的 id 走同一条出口：越权与「查不到」不可区分，不给探测 id 用
    await expect(caller.workflow({ id: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

// ─────────────────────────────────── openFolder ───────────────────────────────────

describe("task.openFolder", () => {
  it("localPath 路径穿越 → FORBIDDEN（目录白名单）", async () => {
    seedTask(tdb, {
      id: "task-1",
      userId: "user-a",
      images: [COVER("img-1", "/api/generated/../../outside/x.png")],
    });
    await expect(createCaller(makeCtx()).openFolder({ id: "task-1" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("目录不存在 → { opened: false, reason: '该任务尚未生成文件目录' }", async () => {
    seedTask(tdb, { id: "task-1", userId: "user-a", images: [coverOf("task-1")] });
    const res = await createCaller(makeCtx()).openFolder({ id: "task-1" });
    expect(res.opened).toBe(false);
    expect(res.reason).toBe("该任务尚未生成文件目录");
    expect(res.absolutePath).toBe(outputDirOf("task-1"));
  });

  it("目录存在（stat mock）→ { opened: true, comfyappUrl }", async () => {
    seedTask(tdb, { id: "task-1", userId: "user-a", images: [coverOf("task-1")] });
    statMock.mockResolvedValueOnce({ isDirectory: () => true });
    const res = await createCaller(makeCtx()).openFolder({ id: "task-1" });
    expect(res.opened).toBe(true);
    expect(res.comfyappUrl).toMatch(/^comfyapp:\/\/open\?path=/);
  });

  it("他人任务 → NOT_FOUND", async () => {
    seedTask(tdb, { id: "task-b", userId: "user-b" });
    await expect(createCaller(makeCtx()).openFolder({ id: "task-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

// ───────────────────────────────── delete（限流） ─────────────────────────────────

describe("task.delete（rateLimitedProcedure）", () => {
  it("删除自己的任务：产物目录整体删掉、行被移除", async () => {
    seedTask(tdb, {
      id: "task-1",
      userId: "user-a",
      images: [coverOf("task-1")],
    });
    expect(await createCaller(makeCtx()).delete({ id: "task-1" })).toEqual({
      ok: true,
    });
    expect(rmMock).toHaveBeenCalledWith(outputDirOf("task-1"), {
      recursive: true,
      force: true,
    });
    expect(tdb.$tables.tasks.find((t) => t["id"] === "task-1")).toBeUndefined();
  });

  it("产物目录从库里的 localPath 反推（与落盘侧同一布局），项目任务同走一条", async () => {
    /* 旧写法在这里只拼 `public/generated/<taskId>`，而 executor-finalize 对
     * 项目任务落的是另一层 —— 「在画布里删任务」于是永远删不到目录，磁盘单调
     * 增长，且失败被 .catch 吞掉、日志里一个字都没有。现在地址就是落盘事实。 */
    seedTask(tdb, {
      id: "task-1",
      userId: "user-a",
      projectId: "proj-1",
      images: [coverOf("task-1")],
    });
    await createCaller(makeCtx()).delete({ id: "task-1" });
    expect(rmMock).toHaveBeenCalledWith(outputDirOf("task-1"), { recursive: true, force: true });
  });

  it("id 形状越界 → 不动磁盘、只删库行，并把原因落日志（台账 A8 的另一半）", async () => {
    /* 落库的 id 正常是服务端 cuid，这里故意 seed 一行穿越形状的 id：
     * 判据不许依赖「上游生成不了坏形状」这一条口头保证 —— `fs.rm(..., recursive)`
     * 拿到根外路径就是整目录级别的破坏。 */
    const evil = path.join("..", "..", "outside");
    seedTask(tdb, {
      id: evil,
      userId: "user-a",
      images: [COVER("img-evil", "/api/generated/../../outside/x.png")],
    });
    expect(await createCaller(makeCtx()).delete({ id: evil })).toEqual({
      ok: true,
    });
    expect(rmMock).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("越界"));
    expect(tdb.$tables.tasks.find((t) => t["id"] === evil)).toBeUndefined();
  });

  it("磁盘删不掉不阻塞删库，但失败原因必须可见（硬规则 4）", async () => {
    seedTask(tdb, { id: "task-1", userId: "user-a", images: [coverOf("task-1")] });
    rmMock.mockRejectedValueOnce(new Error("EBUSY: resource busy"));
    expect(await createCaller(makeCtx()).delete({ id: "task-1" })).toEqual({
      ok: true,
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("EBUSY"));
    expect(tdb.$tables.tasks.find((t) => t["id"] === "task-1")).toBeUndefined();
  });

  it("RUNNING 任务被拒（PRECONDITION_FAILED），不删库行也不删目录", async () => {
    seedTask(tdb, {
      id: "task-running",
      userId: "user-a",
      status: "RUNNING",
      images: [coverOf("task-running")],
    });
    await expect(createCaller(makeCtx()).delete({ id: "task-running" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "任务正在排队/执行中，请先取消",
    });
    expect(rmMock).not.toHaveBeenCalled();
    expect(tdb.$tables.tasks.find((t) => t["id"] === "task-running")).toBeDefined();
  });

  it("QUEUED 任务同样被拒，不删库行也不删目录", async () => {
    seedTask(tdb, {
      id: "task-queued",
      userId: "user-a",
      status: "QUEUED",
      images: [coverOf("task-queued")],
    });
    await expect(createCaller(makeCtx()).delete({ id: "task-queued" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "任务正在排队/执行中，请先取消",
    });
    expect(rmMock).not.toHaveBeenCalled();
    expect(tdb.$tables.tasks.find((t) => t["id"] === "task-queued")).toBeDefined();
  });

  it("他人任务 → NOT_FOUND", async () => {
    seedTask(tdb, { id: "task-b", userId: "user-b" });
    await expect(createCaller(makeCtx()).delete({ id: "task-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(rmMock).not.toHaveBeenCalled();
  });

  // 21 次串行调用叠加 timingMiddleware 的 dev 随机延迟，放宽本用例超时
  it("限流：同用户 10s 窗口内第 21 次调用 → TOO_MANY_REQUESTS", async () => {
    seedTask(tdb, { id: "task-a", userId: "user-a" });
    const caller = createCaller(
      makeCtx({ user: { id: "user-b", email: "b@test.dev", name: null } }),
    );
    // 前 20 次：命中 NOT_FOUND 分支（同时消耗限流配额）
    for (let i = 0; i < 20; i++) {
      await expect(caller.delete({ id: "task-a" })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    }
    await expect(caller.delete({ id: "task-a" })).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
  }, 30_000);
});
