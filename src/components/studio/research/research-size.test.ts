import { describe, expect, it } from "vitest";

import {
  RESEARCH_ASPECT_KEY,
  RESEARCH_DEFAULT_ASPECT,
  RESEARCH_DEFAULT_RESOLUTION,
  RESEARCH_RESOLUTION_KEY,
  readResearchSize,
  researchLocalSize,
  researchRemoteSize,
} from "./research-size";

describe("research-size 尺寸口径（维度 A · Stage 1）", () => {
  it("readResearchSize：缺省键读成空串", () => {
    expect(readResearchSize({})).toEqual({ aspectRatio: "", resolution: "" });
  });

  it("researchRemoteSize：没选就不带字段（保持「没选 = 与以前一样」）", () => {
    expect(researchRemoteSize({})).toEqual({});
  });

  it("researchRemoteSize：选了哪个带哪个，值即工坊表单口径", () => {
    expect(
      researchRemoteSize({ [RESEARCH_ASPECT_KEY]: "16:9 横屏", [RESEARCH_RESOLUTION_KEY]: "2k" }),
    ).toEqual({ aspectRatio: "16:9 横屏", resolution: "2k" });
    expect(researchRemoteSize({ [RESEARCH_ASPECT_KEY]: "1:1 正方" })).toEqual({
      aspectRatio: "1:1 正方",
    });
  });

  it("researchLocalSize：没选比例 → 不带尺寸", () => {
    expect(researchLocalSize({})).toBeUndefined();
    expect(researchLocalSize({ [RESEARCH_RESOLUTION_KEY]: "4k" })).toBeUndefined();
  });

  it("researchLocalSize：比例是尺寸表行键，分辨率缺省取首档", () => {
    const onlyRatio = researchLocalSize({ [RESEARCH_ASPECT_KEY]: RESEARCH_DEFAULT_ASPECT });
    expect(onlyRatio).toEqual({
      clarity: RESEARCH_DEFAULT_RESOLUTION,
      multiple: 64,
      ratio: "3:4",
    });
    expect(
      researchLocalSize({ [RESEARCH_ASPECT_KEY]: "9:16 竖屏", [RESEARCH_RESOLUTION_KEY]: "1k" })
        ?.ratio,
    ).toBe("9:16 竖屏");
  });
});
