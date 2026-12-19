/** 渲染成本估算：档位判定与单帧单价（不承诺精确，只锁定档位与量级）。 */
import { describe, expect, it } from "vitest";

import { budgetFactorsForLineStyle, estimateShotRenderCost } from "~/lib/codefilm/render-budget";

const base = { durationSec: 4, fps: 24, outlineOpacity: 1, outlineWidth: 2 } as const;

describe("codefilm / 渲染成本估算", () => {
  it("干净档 0.44s/帧 + 6s 固定；Freestyle enhanced / 漫画 / 速写档更贵", () => {
    const clean = estimateShotRenderCost({ ...base, lineQuality: "default" });
    expect(clean.tier).toBe("clean");
    expect(clean.seconds).toBe(Math.round(96 * 0.44 + 6));

    // lineQuality=enhanced 走 Freestyle（+0.29s/帧），显著高于 Sobel 干净档。
    const enhanced = estimateShotRenderCost({ ...base, lineQuality: "enhanced" });
    expect(enhanced.tier).toBe("enhanced");
    expect(enhanced.seconds).toBe(Math.round(96 * 0.73 + 6));

    const sketch = estimateShotRenderCost({ ...base, lineQuality: "default", outlineOpacity: 0.8 });
    expect(sketch.tier).toBe("enhanced");
    expect(sketch.seconds).toBeGreaterThan(clean.seconds);
  });

  it("lineStyle 预设解析进预算因子：manga/sketch 进增强档，缺省与显式覆盖正确", () => {
    const manga = budgetFactorsForLineStyle({ presetRef: "manga_ink" }, 2);
    expect(manga).toEqual({ outlineOpacity: 1, outlineWidth: 3 });
    expect(estimateShotRenderCost({ ...base, ...manga, lineQuality: "default" }).tier).toBe(
      "enhanced",
    );

    const sketch = budgetFactorsForLineStyle({ presetRef: "sketch" }, 2);
    expect(sketch).toEqual({ outlineOpacity: 0.8, outlineWidth: 2 });
    expect(estimateShotRenderCost({ ...base, ...sketch, lineQuality: "default" }).tier).toBe(
      "enhanced",
    );

    expect(budgetFactorsForLineStyle(undefined, 2)).toEqual({
      outlineOpacity: 1,
      outlineWidth: 2,
    });
    expect(
      estimateShotRenderCost({
        ...base,
        ...budgetFactorsForLineStyle(undefined, 2),
        lineQuality: "default",
      }).tier,
    ).toBe("clean");

    expect(
      budgetFactorsForLineStyle({ opacity: 0.9, presetRef: "manga_ink", width: 5 }, 2),
    ).toEqual({ outlineOpacity: 0.9, outlineWidth: 5 });
  });
});
