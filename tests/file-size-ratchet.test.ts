/** R5 收缩棘轮纯判据的直接单测（#6511）：锁死 `max(推荐, 基线 − 台阶)` 的算术与边界。
 *  沙箱集成用例（check-file-structure.test.ts）判的是端到端；这一格判的是那条允许上限本身。
 *  走 `import … from "../scripts/gates/file-size-ratchet.cjs"` —— 与 ci-incremental-gates 直接
 *  import `vitest-projects.cjs` 同一形态。 */
import { describe, expect, it } from "vitest";

import { ratchetCeiling } from "../scripts/gates/file-size-ratchet.cjs";

const RECOMMENDED = 500;
const STEP = 30;

describe("ratchetCeiling（R5 收缩棘轮，#6511）", () => {
  it("基线 ≤ 推荐：不受棘轮（Infinity，可正常增长）", () => {
    expect(ratchetCeiling(400, RECOMMENDED, STEP)).toBe(Number.POSITIVE_INFINITY);
    expect(ratchetCeiling(500, RECOMMENDED, STEP)).toBe(Number.POSITIVE_INFINITY);
  });

  it("基线略超推荐：降到推荐即可（不必再往下）", () => {
    // 基线 520：max(500, 490) = 500 → 必须 ≤500。
    expect(ratchetCeiling(520, RECOMMENDED, STEP)).toBe(500);
  });

  it("基线远超推荐：至少降一个台阶", () => {
    // 基线 600：max(500, 570) = 570 → 至少降 30。
    expect(ratchetCeiling(600, RECOMMENDED, STEP)).toBe(570);
    // 基线 892：max(500, 862) = 862。
    expect(ratchetCeiling(892, RECOMMENDED, STEP)).toBe(862);
  });

  it("边界：基线 = 推荐 + 台阶 恰好等于推荐", () => {
    // 基线 530：max(500, 500) = 500。
    expect(ratchetCeiling(530, RECOMMENDED, STEP)).toBe(500);
  });

  it("推荐 + 1 的基线：仍要求降到推荐（棘轮从超线第一行起生效）", () => {
    expect(ratchetCeiling(501, RECOMMENDED, STEP)).toBe(500);
  });
});
