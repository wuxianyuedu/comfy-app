/** P2′ 行为测试：季合同拆分、跨集帧时钟 / 引用校验、跨集接力、落库提示词。 */
import { describe, expect, it } from "vitest";

import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import {
  checkSeason,
  seasonContractSchema,
  seasonToEpisodes,
} from "~/lib/codefilm/season-contract";
import { contractToShots } from "~/lib/codefilm/contract-to-shots";

/** 测试用的可变合同形状：各字段本身就是 Record，便于构造变体而无需窄化断言。 */
type MutableContract = {
  layout: Array<Record<string, unknown>>;
  meta: Record<string, unknown>;
  shots: Array<Record<string, unknown>>;
  timeline: { shots: Array<Record<string, unknown>>; totalFrames: number };
};
type MutableEpisode = {
  contract: MutableContract;
  episodeNumber: number;
  title: string;
};
type MutableSeason = {
  episodes: Array<MutableEpisode>;
  layout: Array<Record<string, unknown>>;
  meta: Record<string, unknown>;
  qaRules: Record<string, unknown>;
};

/** 单集合同工厂：一镜一角色，帧区间 [start, end)。 */
function makeContract(id: string, start: number, end: number, actor = "cat"): MutableContract {
  return {
    meta: { title: id, fps: 24 },
    layout: [],
    shots: [
      {
        id,
        index: 0,
        description: "猫走进雨里",
        duration: 1,
        characterIds: [actor],
        actionBeats: [{ t: 0, actorId: actor, action: "行走" }],
      },
    ],
    timeline: {
      totalFrames: end,
      shots: [{ shotId: id, startFrame: start, endFrame: end }],
    },
  };
}

/** 两集季合同：帧时钟跨集接续（0-24 / 24-48），共享地图里有 cat。 */
function season(): MutableSeason {
  return {
    meta: { title: "雨夜", fps: 24 },
    layout: [{ id: "cat", kind: "character", position: { x: 0, y: 0 } }],
    episodes: [
      { episodeNumber: 1, title: "启程", contract: makeContract("e1s1", 0, 24) },
      { episodeNumber: 2, title: "雨中", contract: makeContract("e2s1", 24, 48) },
    ],
    qaRules: { maxShots: 8, maxFrames: 500 },
  };
}

describe("codefilm / season-contract", () => {
  it("合法季合同零问题，拆成两集且继承共享 layout", () => {
    const parsed = seasonContractSchema.parse(season());
    expect(checkSeason(parsed)).toEqual([]);
    const episodes = seasonToEpisodes(parsed);
    expect(episodes).toHaveLength(2);
    expect(episodes[0]?.layout).toEqual(parsed.layout);
    expect(episodes[0]?.meta.title).toBe("雨夜 · 启程");
  });

  it("跨集帧时钟断裂被拒，带字段路径", () => {
    const raw = season();
    raw.episodes[1]!.contract.timeline.shots[0]!["startFrame"] = 30;
    const issues = checkSeason(seasonContractSchema.parse(raw));
    expect(issues.some((i) => i.path.includes("startFrame"))).toBe(true);
  });

  it("集号不连续被拒", () => {
    const raw = season();
    raw.episodes[1]!.episodeNumber = 3;
    expect(
      checkSeason(seasonContractSchema.parse(raw)).some((i) => i.path.includes("episodeNumber")),
    ).toBe(true);
  });

  it("引用季级地图之外的角色被拒", () => {
    const raw = season();
    raw.episodes[0]!.contract.shots[0]!["characterIds"] = ["ghost"];
    expect(
      checkSeason(seasonContractSchema.parse(raw)).some((i) => i.path.includes("characterIds")),
    ).toBe(true);
  });
});

describe("codefilm / 批量入参兼容", () => {
  it("Shot 带非空 prompt，batchGenerateSeason 不会用空提示词", () => {
    const contract = codeFilmContractSchema.parse(season().episodes[0]!.contract);
    const shots = contractToShots(contract);
    expect(shots[0]?.prompt).toContain("猫走进雨里");
    expect(shots[0]?.negativePrompt).toBeTruthy();
  });

  it("跨集接力只挂在集首镜，提示词与单镜入队同源", () => {
    const contract = codeFilmContractSchema.parse(season().episodes[1]!.contract);
    const shots = contractToShots(contract, "e1s1");
    expect(shots[0]?.continuityFromShotId).toBe("e1s1");
  });
});
