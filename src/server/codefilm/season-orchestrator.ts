/** 整季编排（P2′）：季合同 → 逐集落库 production.shots → 交回 seasonId 入队。
 *
 *  刻意**不在这里重新实现入队**：`seriesGeneration.batchGenerateSeason` 已经是
 *  按 `(projectId, shotId)` 幂等的整季批量入口（断点续跑、逐镜原子守卫、工作流
 *  预检都在那里）。本层只把合同编译成每集镜头并落到对应 episode 的 project，
 *  返回 seasonId 让调用方复用现成入口 —— 这正是规格要求的「复用批量入口」。
 *
 *  依赖注入便于在无 DB 环境验证匹配 / 落库 / 跨集接力。 */
import "server-only";

import { TRPCError } from "@trpc/server";

import { productionRepository } from "~/lib/core/repository-production";
import { contractToShots } from "~/lib/codefilm/contract-to-shots";
import { checkSeason, seasonToEpisodes } from "~/lib/codefilm/season-contract";
import type { SeasonContract } from "~/lib/codefilm/season-contract";
import { assertSeasonOwner } from "~/server/api/routers/series-shared";

/** 整季编排的最小调用上下文（导出以纳入 API 文档，ISSUE #5380）。 */
export type Context = Parameters<typeof assertSeasonOwner>[0];

export type RenderSeasonInput = {
  ctx: Context;
  season: SeasonContract;
  seasonId: string;
};

export type RenderSeasonResult = {
  episodesWritten: Array<number>;
  seasonId: string;
  shotsWritten: number;
};

/** 一次整季落库的最小依赖面（测试可注入假件）。 */
export type RenderSeasonDeps = {
  assertOwner: (ctx: Context, seasonId: string) => Promise<void>;
  listEpisodes: (
    seasonId: string,
  ) => Promise<Array<{ episodeNumber: number; projectId: string | undefined }>>;
  patchShots: (projectId: string, shots: Array<unknown>, userId: string) => Promise<boolean>;
};

/** 季合同 → 逐集落库。集号匹配 episode，缺project 的集跳过；跨集首镜挂上一集末镜接力。 */
export async function renderSeason(
  input: RenderSeasonInput,
  deps?: Partial<RenderSeasonDeps>,
): Promise<RenderSeasonResult> {
  const issues = checkSeason(input.season);
  if (issues.length > 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `季合同未通过静态 QA：${issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("; ")}`,
    });
  }

  const assertOwner = deps?.assertOwner ?? assertSeasonOwner;
  await assertOwner(input.ctx, input.seasonId);

  const listEpisodes =
    deps?.listEpisodes ??
    (async (seasonId: string) => {
      const { episode } = await import("~/server/db/schema-series");
      const { and, eq } = await import("drizzle-orm");
      const rows = await input.ctx.db
        .select({ episodeNumber: episode.episodeNumber, projectId: episode.projectId })
        .from(episode)
        .where(and(eq(episode.seasonId, seasonId)));
      return rows.map((row) => ({
        episodeNumber: row.episodeNumber,
        projectId: row.projectId ?? undefined,
      }));
    });
  const patchShots =
    deps?.patchShots ??
    (async (projectId: string, shots: Array<unknown>, userId: string) =>
      productionRepository.patchContent(userId, projectId, { shots }));

  const episodes = await listEpisodes(input.seasonId);
  const byNumber = new Map(episodes.map((ep) => [ep.episodeNumber, ep]));
  const contracts = seasonToEpisodes(input.season);
  const userId = input.ctx.user.id;

  const episodesWritten: Array<number> = [];
  let shotsWritten = 0;
  let previousLastShotId: string | undefined;

  for (const [i, contract] of contracts.entries()) {
    const episodeNumber = i + 1;
    const ep = byNumber.get(episodeNumber);
    if (ep?.projectId === undefined) {
      /* 未绑定项目的集跳过（不建项目：那属 series.createEpisode 的职责）。 */
      continue;
    }
    const shots = contractToShots(contract, previousLastShotId);
    // oxlint-disable-next-line eslint/no-await-in-loop -- 逐集落库须按集号串行，跨集接力依赖上一集末镜 id
    const written = await patchShots(ep.projectId, shots, userId);
    if (!written) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: `第 ${episodeNumber} 集的项目 ${ep.projectId} 不存在或不属于当前用户`,
      });
    }
    const orderedShots = [...contract.shots].sort((a, b) => a.index - b.index);
    previousLastShotId = orderedShots.at(-1)?.id;
    episodesWritten.push(episodeNumber);
    shotsWritten += shots.length;
  }

  return { episodesWritten, seasonId: input.seasonId, shotsWritten };
}
