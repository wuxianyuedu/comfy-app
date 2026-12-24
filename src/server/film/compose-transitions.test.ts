import { describe, expect, it } from "vitest";
import { groupShotIndexes } from "./compose-assemble";
import {
  DISSOLVE_DURATION_SEC,
  FADE_BLACK_DURATION_SEC,
  buildConcatArgs,
  buildTransitionMergeArgs,
  filmDurationOf,
  mergeTransitionDuration,
  normalizeTransition,
  planBoundaryTransitions,
  shotTimelineStarts,
} from "./compose-transitions";

const shotWith = (params: Record<string, unknown> | null) => ({ params });

describe("normalizeTransition", () => {
  it("只认 cut / dissolve / fade，脏值与缺省回退到 cut", () => {
    expect(normalizeTransition("dissolve")).toBe("dissolve");
    expect(normalizeTransition("fade")).toBe("fade");
    expect(normalizeTransition("cut")).toBe("cut");
    expect(normalizeTransition("zoom")).toBe("cut");
    expect(normalizeTransition(null)).toBe("cut");
    expect(normalizeTransition(undefined)).toBe("cut");
  });
});

describe("planBoundaryTransitions", () => {
  it("缺省每一镜都是硬切，没有强制标记", () => {
    expect(planBoundaryTransitions([shotWith(null), shotWith({}), shotWith({})])).toEqual([
      { effective: "cut", forcedCutByContinuity: false, requested: "cut" },
      { effective: "cut", forcedCutByContinuity: false, requested: "cut" },
    ]);
  });

  it("transition 落在第 i 镜与第 i+1 镜的边界上", () => {
    expect(
      planBoundaryTransitions([
        shotWith({ transition: "dissolve" }),
        shotWith({ transition: "fade" }),
        shotWith({}),
      ]),
    ).toEqual([
      { effective: "dissolve", forcedCutByContinuity: false, requested: "dissolve" },
      { effective: "fade", forcedCutByContinuity: false, requested: "fade" },
    ]);
  });

  it("尾帧接力链上的下一镜强制 cut 并报告强制标记", () => {
    expect(
      planBoundaryTransitions([
        shotWith({ transition: "dissolve" }),
        shotWith({ continuityFromShotId: "shot_prev" }),
      ]),
    ).toEqual([{ effective: "cut", forcedCutByContinuity: true, requested: "dissolve" }]);
    expect(
      planBoundaryTransitions([
        shotWith({ transition: "cut" }),
        shotWith({ continuityFromShotId: "shot_prev" }),
      ]),
    ).toEqual([{ effective: "cut", forcedCutByContinuity: false, requested: "cut" }]);
  });
});

describe("转场时长与时间线起点", () => {
  it("硬切相加、叠化扣 0.5s、黑场转场加 0.4s", () => {
    expect(mergeTransitionDuration(3, 4, "cut")).toBe(7);
    expect(mergeTransitionDuration(3, 4, "dissolve")).toBe(7 - DISSOLVE_DURATION_SEC);
    expect(mergeTransitionDuration(3, 4, "fade")).toBe(7 + FADE_BLACK_DURATION_SEC);
  });

  it("极短镜头的叠化重叠不超过任一侧时长", () => {
    expect(mergeTransitionDuration(0.3, 2, "dissolve")).toBeCloseTo(2, 5);
    expect(mergeTransitionDuration(0, 2, "dissolve")).toBe(2);
  });

  it("整片时长与逐镜起点按同一条时间线算", () => {
    const cutThenDissolve = planBoundaryTransitions([
      shotWith({ transition: "cut" }),
      shotWith({ transition: "dissolve" }),
      shotWith({}),
    ]);
    expect(shotTimelineStarts([3, 3, 3], cutThenDissolve)).toEqual([0, 3, 5.5]);
    expect(filmDurationOf([3, 3, 3], cutThenDissolve)).toBe(8.5);

    const fade = planBoundaryTransitions([shotWith({ transition: "fade" }), shotWith({})]);
    expect(shotTimelineStarts([3, 3], fade)).toEqual([0, 3.4]);
    expect(filmDurationOf([3, 3], fade)).toBe(6.4);
  });

  it("连续叠化在一个组内累计重叠", () => {
    const boundaries = planBoundaryTransitions([
      shotWith({ transition: "dissolve" }),
      shotWith({ transition: "dissolve" }),
      shotWith({}),
    ]);
    expect(shotTimelineStarts([3, 3, 3], boundaries)).toEqual([0, 2.5, 5]);
    expect(filmDurationOf([3, 3, 3], boundaries)).toBe(8);
  });
});

describe("ffmpeg 参数构造", () => {
  it("叠化走 xfade；有音轨时叠 acrossfade，无音轨时只保留视频", () => {
    const withAudio = buildTransitionMergeArgs({
      first: "a.mp4",
      firstDuration: 3,
      out: "out.mp4",
      second: "b.mp4",
      secondDuration: 3,
      transition: "dissolve",
      withAudio: true,
    });
    expect(withAudio.join(" ")).toContain("xfade=transition=fade:duration=0.50:offset=2.50");
    expect(withAudio.join(" ")).toContain("acrossfade=d=0.50");
    expect(withAudio).toContain("[aout]");
    expect(withAudio).toContain("libx264");
    expect(withAudio.join(" ")).toContain("-crf 17 -preset slow -pix_fmt yuv420p");

    const silent = buildTransitionMergeArgs({
      first: "a.mp4",
      firstDuration: 3,
      out: "out.mp4",
      second: "b.mp4",
      secondDuration: 3,
      transition: "dissolve",
      withAudio: false,
    });
    expect(silent.join(" ")).toContain("xfade=transition=fade");
    expect(silent).toContain("-an");
    expect(silent.join(" ")).not.toContain("acrossfade");
  });

  it("黑场转场用淡出 + 0.4s 黑场 + 淡入，音频侧插 0.4s 静音", () => {
    const args = buildTransitionMergeArgs({
      first: "a.mp4",
      firstDuration: 3,
      out: "out.mp4",
      second: "b.mp4",
      secondDuration: 3,
      transition: "fade",
      withAudio: true,
    });
    const graph = args.join(" ");
    expect(graph).toContain("fade=t=out:st=2.80:d=0.20");
    expect(graph).toContain("tpad=stop_mode=add:stop_duration=0.40:color=black");
    expect(graph).toContain("fade=t=in:st=0:d=0.20");
    expect(graph).toContain("anullsrc=r=48000:cl=stereo");
    expect(graph).toContain("[a0][sil][a1]concat=n=3:v=0:a=1[aout]");
  });

  it("concat 全硬切走 copy 快路径，有转场时重编码且按有无音轨切换", () => {
    expect(
      buildConcatArgs({
        listPath: "segs.txt",
        out: "out.mp4",
        transitions: false,
        withAudio: true,
      }),
    ).toEqual(["-y", "-f", "concat", "-safe", "0", "-i", "segs.txt", "-c", "copy", "out.mp4"]);
    const reencodeWithAudio = buildConcatArgs({
      listPath: "segs.txt",
      out: "out.mp4",
      transitions: true,
      withAudio: true,
    });
    expect(reencodeWithAudio).toContain("libx264");
    expect(reencodeWithAudio).toContain("aac");
    expect(reencodeWithAudio.join(" ")).toContain("-crf 17 -preset slow -pix_fmt yuv420p");
    const silent = buildConcatArgs({
      listPath: "segs.txt",
      out: "out.mp4",
      transitions: true,
      withAudio: false,
    });
    expect(silent).toContain("-an");
  });
});

describe("groupShotIndexes", () => {
  it("按生效转场分组，cut 处分组", () => {
    expect(groupShotIndexes(["cut", "cut"])).toEqual([[0], [1], [2]]);
    expect(groupShotIndexes(["dissolve", "cut", "fade"])).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(groupShotIndexes(["dissolve", "cut", "fade", "dissolve"])).toEqual([
      [0, 1],
      [2, 3, 4],
    ]);
    expect(groupShotIndexes([])).toEqual([[0]]);
  });
});
