/**
 * `repository-production.ts` 的集成测试（Phase 3b）。
 *
 * 走 `tests/helpers/test-db.ts` 的内存 SQLite + 真 Drizzle：生产仓储的正确性全在
 * 「SQL 怎么写 + JSON 列的序列化/还原 + upsert 的新建 vs 更新分支 + 归属过滤」上，
 * mock 断言调用次数测不到这些。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});

import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun } from "~/lib/production/run-types";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();

beforeEach(() => {
  tdb.$reset();
});

describe("ProductionRepository", () => {
  it("upsert 新建后 getForUser 读回，JSON 列还原为对象", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await productionRepository.upsertForUser("u1", {
      id: "proj_1",
      title: "我的短剧",
      shots: [{ id: "s1", index: 1, prompt: "p" }],
      progress: { stage: "storyboard", rendered: false },
    });
    const got = await productionRepository.getForUser("u1", "proj_1");
    expect(got).not.toBeNull();
    expect(got?.title).toBe("我的短剧");
    expect(got?.shots).toEqual([{ id: "s1", index: 1, prompt: "p" }]);
    expect(got?.progress).toEqual({ stage: "storyboard", rendered: false });
  });

  it("同 id 二次 upsert 走更新分支（title 变、不新增行）", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await productionRepository.upsertForUser("u1", {
      id: "proj_1",
      title: "v1",
      shots: [],
    });
    await productionRepository.upsertForUser("u1", {
      id: "proj_1",
      title: "v2",
      shots: [{ id: "s9" }],
    });
    const got = await productionRepository.getForUser("u1", "proj_1");
    expect(got?.title).toBe("v2");
    expect(got?.shots).toEqual([{ id: "s9" }]);
  });

  it("跨用户读不到（getForUser 带 userId 过滤）", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedUser(tdb, { id: "u2", email: "u2@test.dev" });
    await productionRepository.upsertForUser("u1", {
      id: "proj_1",
      title: "u1 的",
    });
    expect(await productionRepository.getForUser("u2", "proj_1")).toBeNull();
    expect(await productionRepository.getForUser("u1", "proj_1")).not.toBeNull();
  });

  it("跨用户 upsert 不得覆盖他人生产数据", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedUser(tdb, { id: "u2", email: "u2@test.dev" });
    await productionRepository.upsertForUser("u1", {
      id: "proj_1",
      title: "u1 的",
      shots: [{ id: "s1" }],
    });
    await expect(
      productionRepository.upsertForUser("u2", {
        id: "proj_1",
        title: "u2 篡改",
        shots: [{ id: "bad" }],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const got = await productionRepository.getForUser("u1", "proj_1");
    expect(got?.title).toBe("u1 的");
    expect(got?.shots).toEqual([{ id: "s1" }]);
  });

  it("patchContent 支持 scriptReview（FR-QA-07）：JSON 列序列化落库且还原为对象", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await productionRepository.upsertForUser("u1", { id: "proj_1" });
    const state = {
      review: { pass: true, issues: [], suggestion: "", scoredAt: "t" },
      history: [],
    };
    expect(
      await productionRepository.patchContent("u1", "proj_1", {
        scriptReview: state,
      }),
    ).toBe(true);
    const got = await productionRepository.getForUser("u1", "proj_1");
    expect(got?.scriptReview).toEqual(state);
  });

  it("clearFilmStart 仅清空 filmStartedAt，保留 run 的其他并发字段", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await productionRepository.upsertForUser("u1", { id: "proj_1" });
    const claimed = await productionRepository.claimFilmStart(
      "u1",
      "proj_1",
      "2026-01-01T00:00:00.000Z",
    );
    expect(claimed).toBe(true);
    // 模拟认领后、补偿前的其他写者推进了 run 字段（pause/steps 等）。
    expect(
      await productionRepository.updateRun(
        "u1",
        "proj_1",
        normalizeProductionRun({
          status: "paused",
          stage: "render",
          log: [{ ts: "t", kind: "stage_start", ok: true, detail: "m" }],
          filmStartedAt: "2026-01-01T00:00:00.000Z",
        }),
      ),
    ).toBe(true);

    await productionRepository.clearFilmStart("u1", "proj_1");

    const got = await productionRepository.getForUser("u1", "proj_1");
    const run = normalizeProductionRun(got?.run);
    expect(run.filmStartedAt).toBe("");
    expect(run.status).toBe("paused");
    expect(run.stage).toBe("render");
    expect(run.log).toHaveLength(1);
  });

  it("读侧按登记 schema 校验：库中坏形状带列名与行标识抛出（不回落默认值）", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await productionRepository.upsertForUser("u1", { id: "proj_bad_read" });
    /* 绕过写侧校验直接把坏形状写进库（历史 / 手工 / 迁移留下的那一类）。 */
    await tdb.run(
      sql`UPDATE production SET scenes = '{"not":"array"}' WHERE id = ${"proj_bad_read"}`,
    );
    const failure = await productionRepository.getForUser("u1", "proj_bad_read").then(
      () => null,
      (error: unknown) => error,
    );
    const cause = failure instanceof Error ? failure.cause : undefined;
    const causeMessage = cause instanceof Error ? cause.message : String(failure);
    expect(causeMessage).toMatch(/production\.scenes.*proj_bad_read/);
  });

  it("写入不合 schema 形状的 JSON 列会被数据访问层拒绝并点名列", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await expect(
      productionRepository.upsertForUser("u1", {
        id: "proj_bad",
        title: "bad",
        progress: "不是对象",
      }),
    ).rejects.toThrow(/production\.progress/);
    expect(await productionRepository.getForUser("u1", "proj_bad")).toBeNull();
  });

  it("clearFilmStart 对缺失行或已清空状态无副作用", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await expect(productionRepository.clearFilmStart("u1", "missing")).resolves.toBeUndefined();
    await productionRepository.upsertForUser("u1", { id: "proj_1" });
    await expect(productionRepository.clearFilmStart("u1", "proj_1")).resolves.toBeUndefined();
  });

  it("mutateRun 在事务内重读并原子应用控制写/识别 no-op 与缺失行", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await productionRepository.upsertForUser("u1", { id: "proj_1" });
    await productionRepository.updateRun(
      "u1",
      "proj_1",
      normalizeProductionRun({
        status: "running",
        stage: "shots",
        log: [{ ts: "t", kind: "render_images", ok: true, detail: "x" }],
        processedShotRev: { s1: 2 },
      }),
    );

    const wrote = await productionRepository.mutateRun("u1", "proj_1", (current) => ({
      meta: "paused" as const,
      next: { ...current, status: "paused", updatedAt: "2026-01-02T00:00:00.000Z" },
    }));
    expect(wrote?.wrote).toBe(true);
    expect(wrote?.next.status).toBe("paused");
    expect(wrote?.next.stage).toBe("shots");
    expect(wrote?.next.log).toHaveLength(1);

    const noop = await productionRepository.mutateRun("u1", "proj_1", () => null);
    expect(noop?.wrote).toBe(false);
    expect(noop?.current.status).toBe("paused");

    expect(
      await productionRepository.mutateRun("u1", "missing", (c) => ({ meta: 1, next: c })),
    ).toBeNull();
  });
});
