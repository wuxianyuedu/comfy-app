/** 整季编排行为测试：按集号落库、跨集接力、缺项目跳过、QA 前置拒绝。 */
import { describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "~/lib/core/logger";

vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
/* 顶层 import 链会带出 ~/server/db → env 校验；测试注入了全部依赖，这里用测试库桩。 */
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});

import { seasonContractSchema } from "~/lib/codefilm/season-contract";
import { renderSeason } from "~/server/codefilm/season-orchestrator";
import { makeCtx } from "./helpers/trpc";
import type { Ctx } from "~/server/api/routers/series-shared";

/** 测试用 ctx：renderSeason 的全部 IO 依赖都已注入，这里只需满足 Ctx 形状。
 *  makeCtx 的 user 允许 null（authedProcedure 兜底语义），此处显式收窄成非空用户。 */
function testCtx(): Ctx {
  const ctx = makeCtx();
  if (ctx.user === null) {
    throw new Error("测试 ctx 需要非空用户");
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- db 是测试库桩，形状差异见 helpers/trpc 文件头
  return ctx as unknown as Ctx;
}

const SEASON = {
  meta: { title: "雨夜", fps: 24 },
  layout: [{ id: "cat", kind: "character", position: { x: 0, y: 0 } }],
  episodes: [
    {
      episodeNumber: 1,
      title: "启程",
      contract: {
        meta: { title: "e1", fps: 24 },
        layout: [],
        shots: [
          {
            id: "e1s1",
            index: 0,
            description: "猫抬头",
            duration: 1,
            characterIds: ["cat"],
          },
        ],
        timeline: {
          totalFrames: 24,
          shots: [{ shotId: "e1s1", startFrame: 0, endFrame: 24 }],
        },
      },
    },
    {
      episodeNumber: 2,
      title: "雨中",
      contract: {
        meta: { title: "e2", fps: 24 },
        layout: [],
        shots: [
          {
            id: "e2s1",
            index: 0,
            description: "猫入雨",
            duration: 1,
            characterIds: ["cat"],
          },
        ],
        timeline: {
          totalFrames: 48,
          shots: [{ shotId: "e2s1", startFrame: 24, endFrame: 48 }],
        },
      },
    },
  ],
  qaRules: { maxShots: 8, maxFrames: 500 },
};

/** 注入依赖：不碰 DB，记录每集落库的 shots 与顺序。 */
function deps(overrides: Partial<Parameters<typeof renderSeason>[1]> = {}) {
  const written: Array<{ projectId: string; shots: Array<unknown> }> = [];
  return {
    written,
    value: {
      assertOwner: vi.fn(() => Promise.resolve()),
      listEpisodes: vi.fn(() =>
        Promise.resolve([
          { episodeNumber: 1, projectId: "proj-1" },
          { episodeNumber: 2, projectId: "proj-2" },
        ]),
      ),
      patchShots: vi.fn((projectId: string, shots: Array<unknown>) => {
        written.push({ projectId, shots });
        return Promise.resolve(true);
      }),
      ...overrides,
    },
  };
}

describe("codefilm / season orchestrator", () => {
  it("按集号落库并返回集数与镜头数", async () => {
    const d = deps();
    const result = await renderSeason(
      { ctx: testCtx(), season: seasonContractSchema.parse(SEASON), seasonId: "season-1" },
      d.value,
    );
    expect(result.episodesWritten).toEqual([1, 2]);
    expect(result.shotsWritten).toBe(2);
    expect(d.written.map((w) => w.projectId)).toEqual(["proj-1", "proj-2"]);
  });

  it("第二集首镜挂上一集末镜的跨集接力", async () => {
    const d = deps();
    await renderSeason(
      { ctx: testCtx(), season: seasonContractSchema.parse(SEASON), seasonId: "season-1" },
      d.value,
    );
    const second = d.written[1]?.shots[0];
    expect(second).toMatchObject({ continuityFromShotId: "e1s1" });
  });

  it("未绑定项目的集跳过，不落库", async () => {
    const d = deps({
      listEpisodes: () =>
        Promise.resolve([
          { episodeNumber: 1, projectId: "proj-1" },
          { episodeNumber: 2, projectId: undefined },
        ]),
    });
    const result = await renderSeason(
      { ctx: testCtx(), season: seasonContractSchema.parse(SEASON), seasonId: "season-1" },
      d.value,
    );
    expect(result.episodesWritten).toEqual([1]);
    expect(d.written).toHaveLength(1);
  });

  it("落库失败抛 NOT_FOUND 并中止后续集", async () => {
    const d = deps({
      patchShots: () => Promise.resolve(false),
    });
    const err = await renderSeason(
      { ctx: testCtx(), season: seasonContractSchema.parse(SEASON), seasonId: "season-1" },
      d.value,
    ).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "NOT_FOUND" });
  });

  it("季合同 QA 不通过时不落库", async () => {
    const raw = structuredClone(SEASON) as {
      episodes: Array<{ contract: { timeline: { shots: Array<{ startFrame: number }> } } }>;
    };
    raw.episodes[1]!.contract.timeline.shots[0]!.startFrame = 20;
    const d = deps();
    const err = await renderSeason(
      { ctx: testCtx(), season: seasonContractSchema.parse(raw), seasonId: "season-1" },
      d.value,
    ).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "BAD_REQUEST" });
    expect(d.written).toHaveLength(0);
  });
});
