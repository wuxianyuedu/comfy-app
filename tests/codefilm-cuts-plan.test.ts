/** L3 剪辑节奏 → 合成转场计划（纯）：offset = 累计时长 - 已用转场时长。 */
import { describe, expect, it } from "vitest";

import { planCodeFilmCompose, planComposeTransitions } from "~/lib/codefilm/compose-plan";
import { twoShotBlenderContract } from "./helpers/codefilm-contract-fixture";

describe("codefilm / 转场计划", () => {
  it("无 cuts = 全硬切（duration 0）；叠化扣掉前面的转场时长", () => {
    const contract = twoShotBlenderContract();
    const plan = planCodeFilmCompose(contract, [
      { outputUrl: "/api/generated/films/a.mp4", renderId: "r1", shotId: "s1" },
      { outputUrl: "/api/generated/films/b.mp4", renderId: "r2", shotId: "s2" },
    ]).plan;
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    expect(planComposeTransitions(plan, [], contract.meta.fps)).toEqual([
      { duration: 0, kind: "hard", offset: 1 },
    ]);
    expect(
      planComposeTransitions(plan, [{ atFrame: 24, duration: 0.2, kind: "dissolve" }], 24),
    ).toEqual([{ duration: 0.2, kind: "dissolve", offset: 0.8 }]);
    expect(
      planComposeTransitions(plan, [{ atFrame: 24, duration: 0.3, kind: "fade_white" }], 24),
    ).toEqual([{ duration: 0.3, kind: "fade_white", offset: 0.7 }]);
    expect(
      planComposeTransitions(plan, [{ atFrame: 24, duration: 0.4, kind: "wipe" }], 24),
    ).toEqual([{ duration: 0.4, kind: "wipe", offset: 0.6 }]);
  });
});
