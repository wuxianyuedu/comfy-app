// 成片首帧稳定种子：同角色同场景恒定、换角色或换场景变化、逐镜 seed 优先。
import { describe, expect, it } from "vitest";

import { stableShotSeed } from "./shot-consistency";

describe("stableShotSeed", () => {
  it("同角色同场景两镜种子相同，与角色顺序无关", () => {
    const first = stableShotSeed({ characterIds: ["c1", "c2"], sceneId: "scene-1" });
    const second = stableShotSeed({ characterIds: ["c2", "c1"], sceneId: "scene-1" });
    expect(first).toBe(second);
    expect(Number.isSafeInteger(first)).toBe(true);
    expect(first).toBeGreaterThanOrEqual(0);
  });

  it("换角色或换场景种子变化；退化到 sceneHeading 仍稳定", () => {
    const base = stableShotSeed({ characterIds: ["c1"], sceneId: "scene-1" });
    expect(stableShotSeed({ characterIds: ["c2"], sceneId: "scene-1" })).not.toBe(base);
    expect(stableShotSeed({ characterIds: ["c1"], sceneId: "scene-2" })).not.toBe(base);
    expect(stableShotSeed({ characterIds: ["c1"], sceneHeading: "场景1 · 天台" })).toBe(
      stableShotSeed({ characterIds: ["c1"], sceneHeading: "场景1 · 天台" }),
    );
  });

  it("逐镜显式覆盖 seed 优先", () => {
    expect(stableShotSeed({ characterIds: ["c1"], sceneId: "scene-1", override: 42 })).toBe(42);
  });
});
