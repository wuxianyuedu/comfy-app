/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * `src/lib/core/repository*.ts` 的集成测试（ISSUE 565 覆盖率爬坡）。
 *
 * 为什么不是单测：这一层此前**零覆盖**，而它被 30+ 个 router / route / 执行链
 * 依赖 —— 它的正确性完全由「SQL 怎么写」决定（`count(列)` vs `count(*)`、
 * `onConflictDoUpdate` 的 target、`and()` 里 `undefined` 的短路、JSON 列的
 * 加解密顺序）。这些都不是靠 mock 断言调用次数能测到的。
 *
 * 因此走 `tests/helpers/test-db.ts` 的**内存 SQLite + 真 Drizzle**：
 * 用真 SQL 跑真表结构，mock 边界只有 `~/server/db`（把 db 换成内存实例）与
 * `~/server/better-auth`（仓储不鉴权，但 barrel 会连带加载）。
 *
 * 「写进去的密钥必须是密文」这类断言**故意读 `$tables` 的原始行**：断言解密后
 * 的返回值只能证明「读没问题」，证明不了「落盘不是明文」。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
import { DrizzleRepository } from "~/lib/core/repository-base";
import { isRecord } from "~/lib/is-record";

/** `NotFoundError` 从**定义处**导入而不是 `repository-base`：基类只是 import 它
 *  （没有 re-export），`TaskWithCover` 也只经 `repository-task` 可用 —— 见本文件
 *  末尾「零消费导出」那一组断言。 */
import { NotFoundError } from "~/lib/core/errors";
import { projectRepository } from "~/lib/core/repository-project";
import { taskRepository } from "~/lib/core/repository-task";
import { workflowTemplateRepository } from "~/lib/core/repository-workflow-template";
import { workflowModelTagRepository } from "~/lib/core/repository-model-tag";
import { modelRepository } from "~/lib/core/repository-model";
import { filmRepository, filmShotRepository } from "~/lib/core/repository-film";
import { skillRepository } from "~/lib/core/repository-skill";
import {
  userRepository,
  llmConfigRepository,
  llmProviderRepository,
  remoteModelRepository,
  saveLlmSettings,
  parseAdaptersDocJson,
} from "~/lib/core/repository-user";
import { decryptLlmKey } from "~/lib/llm/secrets";
import { db } from "~/lib/db";
import { SETTINGS_DB_WRITE } from "~/lib/retry-policy";
import { postRepository } from "~/lib/core/repository-post";
import {
  armStatementFailure,
  getTestDb,
  seedUser,
  seedRemoteModel,
  seedWorkflowTemplate,
} from "../../../tests/helpers/test-db";

const tdb = getTestDb();

/** 把 catch 到的 `unknown` 收窄成「必有 message、cause 可选」的形态：drizzle 把
 *  宿主抛出的原因挂在 `cause` 上，断言要看 message 与 cause.message 两段。 */
function errorText(error: unknown): { cause?: { message?: string }; message: string } {
  if (!isRecord(error)) {
    throw new Error(`期望 Error 形态，实际收到 ${typeof error}`);
  }
  const message = typeof error["message"] === "string" ? error["message"] : "";
  const cause =
    isRecord(error["cause"]) && typeof error["cause"]["message"] === "string"
      ? { message: error["cause"]["message"] }
      : undefined;
  return cause === undefined ? { message } : { cause, message };
}

beforeEach(() => {
  tdb.$reset();
});

/* ─────────────────────────────── Task ─────────────────────────────── */

describe("TaskRepository", () => {
  const queued = {
    userId: "u1",
    type: "TXT2IMG",
    prompt: "一只猫",
    params: { steps: 20 },
    workflowName: "wf-a",
  };

  beforeEach(() => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedUser(tdb, { id: "u2", email: "u2@test.dev" });
  });

  it("findByIdsWithImages 与逐条 findByIdWithImages 等价，且去重 / 缺行不补位（5149）", async () => {
    const a = await taskRepository.createQueued({ ...queued });
    const b = await taskRepository.createQueued({ ...queued });
    const [withImagesA, withImagesB] = await Promise.all([
      taskRepository.findByIdWithImages(a.id),
      taskRepository.findByIdWithImages(b.id),
    ]);
    const batch = await taskRepository.findByIdsWithImages([a.id, a.id, b.id, "missing-task-id"]);
    expect(batch).toHaveLength(2);
    expect(batch.map((row) => row.id).sort()).toEqual([a.id, b.id].sort());
    const byId = new Map(batch.map((row) => [row.id, row]));
    expect(byId.get(a.id)?.images).toEqual(withImagesA?.images);
    expect(byId.get(b.id)?.images).toEqual(withImagesB?.images);
    /* 窄投影：重列那四个字段根本不在返回行上。 */
    expect(byId.get(a.id)).not.toHaveProperty("workflowSnapshot");
    expect(await taskRepository.findByIdsWithImages([])).toEqual([]);
  });

  it("countStatusesWithToday 与三次独立 count 等价（5124 合并重复聚合）", async () => {
    const a = await taskRepository.createQueued({ ...queued });
    const b = await taskRepository.createQueued({ ...queued, projectId: "p1" });
    await taskRepository.finalizeSuccess(a.id, { resultImages: [], params: {} });
    expect(b.projectId).toBe("p1");

    const filter = { projectId: undefined, statusList: undefined };
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const combined = await taskRepository.countStatusesWithToday("u1", filter, todayStart);
    const [total, statusCounts, todayCounts] = await Promise.all([
      taskRepository.countByUser("u1", filter),
      taskRepository.countByStatusByUser("u1", filter),
      taskRepository.countByStatusByUser("u1", filter, todayStart),
    ]);
    expect(combined).toEqual({ total, statusCounts, todayCounts });
    expect(combined.total).toBe(2);
  });

  it("createQueued 落 QUEUED 且可带 projectId / snapshot；listByUser 支持分页与状态过滤", async () => {
    const t1 = await taskRepository.createQueued({
      ...queued,
      projectId: "p1",
      shotId: "s7",
      workflowSnapshot: { nodes: [] },
      referenceImages: ["a.png"],
    });
    expect(t1).toMatchObject({
      status: "QUEUED",
      projectId: "p1",
      shotId: "s7",
    });
    // 归属列要真落盘、真读得回来（内存 SQLite 真库，不是 mock 的调用断言）
    expect((await taskRepository.findById(t1.id))?.shotId).toBe("s7");
    expect(t1.workflowSnapshot).toEqual({ nodes: [] });

    const t2 = await taskRepository.createQueued(queued);
    await taskRepository.finalizeFailure(t2.id, "炸了");

    expect(await taskRepository.listByUser("u1")).toHaveLength(2);
    expect(await taskRepository.listByUser("u1", { take: 1 })).toHaveLength(1);
    // skip 单独给（不带 take）：SQLite 的 OFFSET 必须跟 LIMIT，
    // 此前这里会生成 `limit -1 offset ?` 并抛 `near "offset": syntax error`
    expect(await taskRepository.listByUser("u1", { skip: 1 })).toHaveLength(1);
    expect(
      (await taskRepository.listByUser("u1", { statusList: ["FAILED"] })).map((r) => r.id),
    ).toEqual([t2.id]);
    expect(await taskRepository.listByUser("u1", { projectId: "p1" })).toHaveLength(1);
    // 只出自己的
    expect(await taskRepository.listByUser("u2")).toEqual([]);
    // 不传归属的旧形状调用点落 NULL（不能污染成空串，否则「无归属」与「归属为空」
    // 在库里同形）——放在用例末尾：它新增一行，会改变上面的条数断言。
    expect((await taskRepository.createQueued(queued)).shotId).toBeNull();
  });

  it("listByUser / findByProjectIdWithImages 不拉四个重列（4411）", async () => {
    const { task } = await import("~/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const t = await taskRepository.createQueued({
      ...queued,
      projectId: "p1",
      workflowSnapshot: { nodes: [{ heavy: "x".repeat(2048) }] },
      execPayload: { raw: { nodes: [] } },
    });
    /* rawCli / logs 是执行侧收口才写的列：测试里直接落库，形状与执行后一致。 */
    await tdb
      .update(task)
      .set({ rawCli: ["x".repeat(4096)], logs: [{ level: "info", line: "boot" }] })
      .where(eq(task.id, t.id));

    /* 两个分页口径（take 走 relational findMany / 只给 skip 走普通 select）都必须
     * 裁掉重列 —— 列表页把它们整批拉回再丢弃，node:sqlite 的同步反序列化直接压
     * 在事件循环上。 */
    const card = await taskRepository.listByUser("u1", { take: 1, includeImages: true });
    expect(card[0]?.images).toBeDefined();
    for (const heavy of ["execPayload", "rawCli", "workflowSnapshot", "logs"]) {
      expect(heavy in (card[0] ?? {})).toBe(false);
    }
    const paged = await taskRepository.listByUser("u1", { skip: 0, includeImages: true });
    expect(paged[0]?.images).toBeDefined();
    for (const heavy of ["execPayload", "rawCli", "workflowSnapshot", "logs"]) {
      expect(heavy in (paged[0] ?? {})).toBe(false);
    }

    /* 详情路径不受影响：仍取全列（重绘 / 放大要读 snapshot）。 */
    const detail = await taskRepository.findByIdWithImages(t.id);
    expect(detail).toMatchObject({ execPayload: { raw: { nodes: [] } } });
    expect(detail?.rawCli).toEqual(["x".repeat(4096)]);

    /* project.outputs 的取数路径：列裁剪 + take 下推。 */
    await taskRepository.createQueued({ ...queued, projectId: "p1" });
    const outs = await taskRepository.findByProjectIdWithImages("p1");
    expect(outs).toHaveLength(2);
    for (const heavy of ["execPayload", "rawCli", "workflowSnapshot", "logs"]) {
      expect(heavy in (outs[0] ?? {})).toBe(false);
    }
    const firstPage = await taskRepository.findByProjectIdWithImages("p1", { take: 1 });
    expect(firstPage).toHaveLength(1);
  });

  it("listByUser includeImages 走关系装载：封面优先、sortIndex 升序", async () => {
    const t = await taskRepository.createQueued(queued);
    await taskRepository.createImages(t.id, [
      {
        localPath: "b.png",
        sortIndex: 1,
        isCover: false,
        mediaType: "image",
        seed: null,
      },
      {
        localPath: "cover.png",
        sortIndex: 5,
        isCover: true,
        mediaType: "image",
        seed: "7",
      },
      {
        localPath: "a.png",
        sortIndex: 0,
        isCover: false,
        mediaType: "image",
        seed: null,
      },
    ]);

    const [row] = await taskRepository.listByUser("u1", {
      includeImages: true,
    });
    expect(row!.images.map((i) => i.localPath)).toEqual(["cover.png", "a.png", "b.png"]);
    // includeImages 也支持 take / skip（relational query API 那条分支，
    // 与上面普通 select 分支是**两套** LIMIT/OFFSET 生成逻辑，得各测一遍）
    expect(
      await taskRepository.listByUser("u1", {
        includeImages: true,
        take: 1,
        skip: 0,
      }),
    ).toHaveLength(1);
    expect(await taskRepository.listByUser("u1", { includeImages: true, skip: 1 })).toHaveLength(0);
  });

  it("findByIdForUser 隔离他人；updateStatusForUser 对他人任务抛 NotFoundError", async () => {
    const t = await taskRepository.createQueued(queued);
    expect(await taskRepository.findByIdForUser("u1", t.id)).not.toBeNull();
    expect(await taskRepository.findByIdForUser("u2", t.id)).toBeNull();

    const updated = await taskRepository.updateStatusForUser("u1", t.id, "RUNNING", {
      progress: 10,
    });
    expect(updated).toMatchObject({ status: "RUNNING", progress: 10 });
    await expect(
      taskRepository.updateStatusForUser("u2", t.id, "CANCELLED"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("findByIdWithImages / findByProjectIdWithImages 装载子表", async () => {
    const t = await taskRepository.createQueued({ ...queued, projectId: "p1" });
    await taskRepository.createImages(t.id, [
      {
        localPath: "x.png",
        sortIndex: 0,
        isCover: true,
        mediaType: "image",
        seed: null,
      },
    ]);

    const withImages = await taskRepository.findByIdWithImages(t.id);
    expect(withImages?.images).toHaveLength(1);
    // 记录**现状**：`db.query.findFirst` 未命中时返回 `undefined`，所以这里
    // 是 undefined 而不是 null（`findById` 那条路才返回 null）。调用方全部用
    // `!x` / `x?.` 兜底，行为安全；类型签名上写的是联合类型，这里钉住当前值，
    // 免得后来者按类型以为能 `=== null` 判空。
    expect(await taskRepository.findByIdWithImages("nope")).toBeUndefined();

    const byProject = await taskRepository.findByProjectIdWithImages("p1");
    expect(byProject.map((r) => r.id)).toEqual([t.id]);
    expect(byProject[0]!.images[0]!.localPath).toBe("x.png");
  });

  it("各投影查询：状态 / 快照 / 执行元信息 / 进度 / promptId", async () => {
    const t = await taskRepository.createQueued({
      ...queued,
      projectId: "p1",
      workflowSnapshot: { nodes: [1] },
      referenceImages: ["r.png"],
    });
    await taskRepository.markRunning(t.id, "pid-1");
    await taskRepository.updateProgress(t.id, 42);

    expect(await taskRepository.findStatusById(t.id)).toEqual({
      status: "RUNNING",
    });
    expect(await taskRepository.findStatusById("nope")).toBeNull();
    expect(await taskRepository.findSnapshotById(t.id)).toEqual({
      userId: "u1",
      workflowSnapshot: { nodes: [1] },
      projectId: "p1",
    });
    expect(await taskRepository.findStatusAndPromptById(t.id)).toEqual({
      status: "RUNNING",
      promptId: "pid-1",
    });

    const meta = await taskRepository.findExecutionMeta(t.id);
    expect(meta).toMatchObject({
      projectId: "p1",
      prompt: "一只猫",
      workflowName: "wf-a",
      referenceImages: ["r.png"],
    });
    expect(meta?.createdAt).toBeInstanceOf(Date);

    expect(await taskRepository.findExecutionProgress(t.id)).toEqual({
      status: "RUNNING",
      progress: 42,
      resultImages: null,
      error: null,
    });
    expect(await taskRepository.findExecutionMeta("nope")).toBeNull();
  });

  it("终态写入：success / failure / cancel / reaper 各自的字段集合", async () => {
    const ok = await taskRepository.createQueued(queued);
    await taskRepository.finalizeSuccess(ok.id, {
      resultImages: ["1.png"],
      params: { steps: 30 },
      workflowSnapshot: { nodes: [2] },
    });
    const okRow = await taskRepository.findById(ok.id);
    expect(okRow).toMatchObject({ status: "SUCCEEDED", progress: 100 });
    expect(okRow?.resultImages).toEqual(["1.png"]);
    expect(okRow?.finishedAt).toBeInstanceOf(Date);

    // workflowSnapshot 未传时不覆盖（对象展开的条件分支）
    const ok2 = await taskRepository.createQueued(queued);
    await taskRepository.finalizeSuccess(ok2.id, {
      resultImages: [],
      params: {},
    });
    expect((await taskRepository.findById(ok2.id))?.workflowSnapshot).toBeNull();

    const bad = await taskRepository.createQueued(queued);
    await taskRepository.finalizeFailure(bad.id, "上游 500", [{ node: 1 }]);
    const badRow = await taskRepository.findById(bad.id);
    expect(badRow).toMatchObject({ status: "FAILED", error: "上游 500" });
    expect(badRow?.validationErrors).toBe(JSON.stringify([{ node: 1 }]));

    // validationErrors 空数组 → 落 null（不是 "[]"）
    const bad2 = await taskRepository.createQueued(queued);
    await taskRepository.finalizeFailure(bad2.id, "x", []);
    expect((await taskRepository.findById(bad2.id))?.validationErrors).toBeNull();

    const c = await taskRepository.createQueued(queued);
    await taskRepository.cancel(c.id);
    expect((await taskRepository.findById(c.id))?.status).toBe("CANCELLED");

    const r = await taskRepository.createQueued(queued);
    await taskRepository.finalizeFromReaper(r.id, "FAILED", "进程没了");
    expect(await taskRepository.findById(r.id)).toMatchObject({
      status: "FAILED",
      error: "进程没了",
    });
  });

  it("replaceLogs 写日志列；listStaleUnownedQueued / listStaleRunning 的判决条件", async () => {
    const t = await taskRepository.createQueued(queued);
    await taskRepository.replaceLogs(t.id, [{ msg: "1" }]);
    expect((await taskRepository.findById(t.id))?.logs).toEqual([{ msg: "1" }]);
    // 写不存在的行被 .catch 吞掉，不抛错
    await expect(taskRepository.replaceLogs("nope", [])).resolves.toBeUndefined();

    const cutoff = new Date(Date.now() + 60_000);
    /* 本刀改掉的判据：cutoff 放到未来也只该捞出「没有任何宿主片会领」的行。
     *  `createQueued` 不写 claimedBy ⇒ NULL 归 inline 片，那是一条健康的等待态行，
     *  不再被扫成死信（ISSUE 1204；正面命中形状在 impl 的契约测里）。 */
    const staleQueued = await taskRepository.listStaleUnownedQueued(cutoff, 10);
    expect(staleQueued).toEqual([]);

    // 有 promptId 的排队任务不算「从未开工」；RUNNING + 有 promptId 才算 stale running
    await taskRepository.markRunning(t.id, "pid-1");
    expect(await taskRepository.listStaleUnownedQueued(cutoff, 10)).toEqual([]);
    expect((await taskRepository.listStaleRunning(cutoff, 10)).map((r) => r.id)).toEqual([t.id]);

    // cutoff 在过去 / take 限制
    expect(await taskRepository.listStaleRunning(new Date(0), 10)).toEqual([]);
    expect(await taskRepository.listStaleRunning(cutoff, 10)).toHaveLength(1);
  });
});
void DrizzleRepository;
void projectRepository;
void workflowTemplateRepository;
void workflowModelTagRepository;
void modelRepository;
void skillRepository;
void decryptLlmKey;
void db;
void SETTINGS_DB_WRITE;
void postRepository;
void armStatementFailure;
void seedRemoteModel;
void seedWorkflowTemplate;
void errorText;

void filmRepository;
void filmShotRepository;
void userRepository;
void llmConfigRepository;
void llmProviderRepository;
void remoteModelRepository;
void saveLlmSettings;
void parseAdaptersDocJson;
