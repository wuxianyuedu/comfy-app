/** L3 剪辑节奏：切点边界 / 递增 / 转场时长。 */
import { describe, expect, it } from "vitest";

import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";

function withCuts(cuts: Array<Record<string, unknown>>) {
  const raw = starterCodeFilmContractRaw();
  raw.timeline = { ...raw.timeline, cuts };
  return codeFilmContractSchema.parse(raw);
}

describe("codefilm / 剪辑节奏", () => {
  it("切点落在切片边界：硬切零时长，软切正时长", () => {
    expect(checkContract(withCuts([{ atFrame: 24, kind: "hard" }])).ok).toBe(true);
    expect(checkContract(withCuts([{ atFrame: 24, kind: "dissolve", duration: 0.2 }])).ok).toBe(
      true,
    );
    expect(checkContract(withCuts([{ atFrame: 24, kind: "fade_white", duration: 0.2 }])).ok).toBe(
      true,
    );
    expect(checkContract(withCuts([{ atFrame: 24, kind: "wipe", duration: 0.3 }])).ok).toBe(true);
  });

  it("非边界 / 片尾 / 逆序 / 时长非法都拒绝", () => {
    const paths = (cuts: Array<Record<string, unknown>>) =>
      checkContract(withCuts(cuts)).issues.map((issue) => issue.path);

    expect(paths([{ atFrame: 10, kind: "hard" }])).toContain("timeline.cuts[0].atFrame");
    expect(paths([{ atFrame: 48, kind: "hard" }])).toContain("timeline.cuts[0].atFrame");
    expect(paths([{ atFrame: 24, kind: "hard", duration: 0.3 }])).toContain(
      "timeline.cuts[0].duration",
    );
    expect(paths([{ atFrame: 24, kind: "fade_black" }])).toContain("timeline.cuts[0].duration");
    expect(
      paths([
        { atFrame: 24, kind: "hard" },
        { atFrame: 24, kind: "hard" },
      ]),
    ).toContain("timeline.cuts[1].atFrame");
  });
});
