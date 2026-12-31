/**
 * 分镜写侧字段联动校验（ISSUE #5333）：形状合法但字段不自洽时给可读提示，不阻断。
 */
import { describe, expect, it } from "vitest";

import { shotInputSchema } from "./write-input";
import { storyboardFieldWarnings, type StoryboardFieldShot } from "./storyboard-field-warnings";

const shot = (patch: Partial<StoryboardFieldShot> = {}): StoryboardFieldShot => ({
  id: "s1",
  index: 1,
  ...patch,
});

describe("storyboardFieldWarnings", () => {
  it("字段自洽时无声", () => {
    expect(
      storyboardFieldWarnings([
        shot({
          referenceImages: ["a.png"],
          referenceRoles: ["identity"],
          segments: [{ start: 0, end: 2 }],
        }),
      ]),
    ).toEqual([]);
  });

  it("选段终点≤起点时指出哪一镜", () => {
    const warnings = storyboardFieldWarnings([shot({ segments: [{ start: 2, end: 1 }] })]);
    expect(warnings.join(" ")).toContain("第 1 镜 segments");
    expect(warnings.join(" ")).toContain("终点须大于起点");
  });

  it("职责数超图片数时指出哪一镜", () => {
    const warnings = storyboardFieldWarnings([
      shot({ referenceImages: ["a.png"], referenceRoles: ["identity", "prop"] }),
    ]);
    expect(warnings.join(" ")).toContain("第 1 镜 referenceRoles");
    expect(warnings.join(" ")).toContain("多余职责被截断");
  });

  it("覆盖来源不在本片或排在本镜之后时提示", () => {
    const warnings = storyboardFieldWarnings([
      shot({ index: 1, coverageFromShotId: "s2" }),
      shot({ id: "s2", index: 2 }),
    ]);
    expect(warnings.join(" ")).toContain("排在本镜之后");
    expect(storyboardFieldWarnings([shot({ coverageFromShotId: "ghost" })])[0]).toContain(
      "不在本片",
    );
  });
});

describe("shotInputSchema 新字段 describe（ISSUE #5333）", () => {
  it("新字段在 JSON Schema 上带可读说明，且无 z.any 真空口", () => {
    const shape = shotInputSchema.in.shape;
    for (const key of [
      "referenceRoles",
      "segments",
      "anchors",
      "cameraAngle",
      "coverageFromShotId",
      "coveragePreset",
      "screenDirection",
      "axisSide",
    ] as const) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      expect(shape[key]?.description).toBeTruthy();
    }
  });
});
