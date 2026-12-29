/**
 * 景别阶梯与 180° 轴线检查（ISSUE #5308）：景别分档、相邻同档与越轴提示的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { shotAxisFindings, shotAxisIssues, shotScaleOf } from "./shot-axis";

describe("shotScaleOf", () => {
  it("远/中/近分档，机位类不参与阶梯", () => {
    expect(shotScaleOf("extreme_wide")).toBe("far");
    expect(shotScaleOf("wide")).toBe("far");
    expect(shotScaleOf("medium")).toBe("mid");
    expect(shotScaleOf("close")).toBe("near");
    expect(shotScaleOf("extreme_close")).toBe("near");
    expect(shotScaleOf("poi")).toBeNull();
    expect(shotScaleOf(undefined)).toBeNull();
  });
});

describe("shotAxisIssues", () => {
  it("相邻镜景别有落差时无声", () => {
    expect(shotAxisIssues([{ shotType: "wide" }, { shotType: "close" }])).toEqual([]);
  });

  it("相邻同档给温和提示，机位类不误报", () => {
    const same = shotAxisIssues([{ shotType: "medium" }, { shotType: "medium" }]);
    expect(same.join(" ")).toContain("景别同档");
    expect(same.join(" ")).toContain("跳帧");
    expect(shotAxisIssues([{ shotType: "poi" }, { shotType: "poi" }])).toEqual([]);
  });

  it("画面方向相反给越轴提示", () => {
    const issues = shotAxisIssues([
      { screenDirection: "toward-right" },
      { screenDirection: "toward-left" },
    ]);
    expect(issues.join(" ")).toContain("方向相反");
    expect(issues.join(" ")).toContain("180° 轴线");
  });

  it("结构化 findings 区分景别同档与越轴，缺字段不发声", () => {
    expect(shotAxisFindings([{ shotType: "wide" }, { shotType: "close" }])).toEqual([]);
    expect(
      shotAxisFindings([{ shotType: "medium" }, { shotType: "medium" }]).map((f) => f.kind),
    ).toEqual(["shot-scale-flat"]);
    expect(
      shotAxisFindings([{ axisSide: "left" }, { axisSide: "right" }]).map((f) => f.kind),
    ).toEqual(["axis-violation"]);
    expect(shotAxisFindings([{ axisSide: "left" }, {}])).toEqual([]);
  });
});
