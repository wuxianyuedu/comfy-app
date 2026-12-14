/** 季合同（P2′）：一季 = 共享世界地图 + 多个单集合同。
 *
 * P0–P2 的合同描述**一集**。剧集级连续需要两个额外约束：
 *  ① 同一角色跨集必须同一个 layout id（否则每集各建一套角色，跨集接力断）；
 *  ② 全局帧时钟跨集接续：上一集末帧 = 下一集首帧，不重叠不留洞。
 *
 * 这一层是纯函数（无 IO、无 server-only）：拆集与衔接都可在编译器 / QA 前验证。 */
import { z } from "zod";

import { codeFilmContractSchema, type CodeFilmContract } from "./contract-schema";

/** 一集在季合同里的形态：集号 + 该集自己的合同。 */
export const seasonEpisodeSchema = z
  .object({
    /** 集号，从 1 递增；与 episode.episodeNumber 对齐。 */
    episodeNumber: z.number().int().positive(),
    title: z.string().default(""),
    contract: codeFilmContractSchema,
  })
  .strict();

/** 季合同：共享 layout 是唯一真相源，每集合同引用它的实体 id。 */
export const seasonContractSchema = z
  .object({
    meta: z
      .object({
        title: z.string().min(1),
        fps: z.number().int().positive().default(24),
        tone: z.string().default(""),
      })
      .strict(),
    /** 季级共享地图：角色 / 场景 / 道具，跨集 id 唯一。 */
    layout: codeFilmContractSchema.shape.layout,
    episodes: z.array(seasonEpisodeSchema).min(1),
    qaRules: codeFilmContractSchema.shape.qaRules,
  })
  .strict();

export type SeasonContract = z.output<typeof seasonContractSchema>;
export type SeasonEpisode = z.output<typeof seasonEpisodeSchema>;

/** 拆季异常：带可下钻的字段路径，供 QA 重试与前端提示。 */
export type SeasonIssue = { message: string; path: string };

/** 季级静态校验：布局 id 唯一、集号连续、每集只引用共享布局、帧时钟跨集接续。 */
export function checkSeason(season: SeasonContract): Array<SeasonIssue> {
  const issues: Array<SeasonIssue> = [];
  const layoutIds = new Set(season.layout.map((entity) => entity.id));
  if (layoutIds.size !== season.layout.length) {
    issues.push({ path: "layout", message: "季级共享地图有重复 id" });
  }

  const ordered = [...season.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber);
  ordered.forEach((ep, i) => {
    if (ep.episodeNumber !== i + 1) {
      issues.push({
        path: `episodes[${i}].episodeNumber`,
        message: `集号必须从 1 连续递增（期望 ${i + 1}，实际 ${ep.episodeNumber}）`,
      });
    }
    for (const [si, shot] of ep.contract.shots.entries()) {
      for (const [ci, id] of shot.characterIds.entries()) {
        if (!layoutIds.has(id)) {
          issues.push({
            path: `episodes[${i}].contract.shots[${si}].characterIds[${ci}]`,
            message: `角色 ${id} 不在季级共享地图中`,
          });
        }
      }
    }
  });

  let prevEndFrame = 0;
  ordered.forEach((ep, i) => {
    const slices = ep.contract.timeline.shots;
    const first = slices[0];
    const last = slices.at(-1);
    if (first !== undefined && first.startFrame !== prevEndFrame) {
      issues.push({
        path: `episodes[${i}].contract.timeline.shots[0].startFrame`,
        message: `跨集帧时钟不接续：应从 ${prevEndFrame} 开始，实际 ${first.startFrame}`,
      });
    }
    if (last !== undefined) {
      prevEndFrame = last.endFrame;
    }
  });
  return issues;
}

/** 季合同 → 逐集合同（按集号排序），把季级 layout / qaRules / fps 注入每集。
 *
 *  这正是「一 map、一 clock」在剧集级的延伸：每集合同自带完整世界，
 *  但这些世界都从同一份季级 layout 派生的同一份数据。 */
export function seasonToEpisodes(season: SeasonContract): Array<CodeFilmContract> {
  return [...season.episodes]
    .sort((a, b) => a.episodeNumber - b.episodeNumber)
    .map((ep) => ({
      meta: {
        ...ep.contract.meta,
        fps: ep.contract.meta.fps ?? season.meta.fps,
        title: ep.title === "" ? season.meta.title : `${season.meta.title} · ${ep.title}`,
      },
      layout: season.layout,
      qaRules: season.qaRules,
      renderBackend: ep.contract.renderBackend,
      shots: ep.contract.shots,
      timeline: ep.contract.timeline,
      /* 季合同目前只承载镜头层：程序化场景件与道具（P4-A 的 sets / props）还没有季级形态，
       * 先给空数组让逐集合同保持完整形状；要做「一部剧共用一个程序化场景」时在这里注入。 */
      characters: [],
      props: [],
      sets: [],
    }));
}
