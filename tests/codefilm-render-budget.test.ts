/** 渲染成本估算：档位判定与单帧单价（不承诺精确，只锁定档位与量级）。 */
import { describe, expect, it } from "vitest";

import { estimateShotRenderCost } from "~/lib/codefilm/render-budget";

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
});
