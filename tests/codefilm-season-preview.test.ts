/** FR-CF-08 拆集预览形状：逐集集号 / 帧区间 / 引用校验结果（界面拆集表直接消费）。 */
import { describe, expect, it } from "vitest";

import { previewSeasonContract, seasonContractSchema } from "~/lib/codefilm/season-contract";

function episode(episodeNumber: number, id: string, startFrame: number, endFrame: number) {
  return {
    contract: {
      layout: [],
      meta: { fps: 24, title: id },
      shots: [
        {
          characterIds: ["cat"],
          description: "猫走进雨里",
          duration: 1,
          id,
          index: 0,
        },
      ],
      timeline: {
        shots: [{ endFrame, shotId: id, startFrame }],
        totalFrames: endFrame,
      },
    },
    episodeNumber,
    title: `第 ${episodeNumber} 集`,
  };
}

const SEASON = {
  episodes: [episode(1, "e1s1", 0, 24), episode(2, "e2s1", 24, 48)],
  layout: [{ id: "cat", kind: "character", position: { x: 0, y: 0 } }],
  meta: { fps: 24, title: "雨夜" },
  qaRules: { maxFrames: 500, maxShots: 8 },
};

describe("codefilm / season preview", () => {
  it("逐集返回集号、标题、帧区间、镜头数与通过结果", () => {
    const preview = previewSeasonContract(seasonContractSchema.parse(SEASON));
    expect(preview.issues).toEqual([]);
    expect(preview.episodes).toMatchObject([
      {
        endFrame: 24,
        episodeNumber: 1,
        issues: [],
        ok: true,
        shots: 1,
        startFrame: 0,
        title: "雨夜 · 第 1 集",
      },
      {
        endFrame: 48,
        episodeNumber: 2,
        issues: [],
        ok: true,
        shots: 1,
        startFrame: 24,
        title: "雨夜 · 第 2 集",
      },
    ]);
  });

  it("跨集帧时钟断裂时返回全局 issues，并把原因归属到对应集", () => {
    const broken = structuredClone(SEASON);
    broken.episodes[1]!.contract.timeline.shots[0]!.startFrame = 30;
    const preview = previewSeasonContract(seasonContractSchema.parse(broken));

    expect(preview.issues.some((issue) => issue.path.includes("startFrame"))).toBe(true);
    expect(preview.episodes[0]?.ok).toBe(true);
    expect(preview.episodes[1]?.ok).toBe(false);
    expect(preview.episodes[1]?.issues[0]?.message).toContain("跨集帧时钟不接续");
  });
});
