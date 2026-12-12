/** R5 棘轮纯判据的直接单测（#6511 立，#6601 改判）：锁死「不得增长」这条上限本身。
 *  沙箱集成用例（check-file-structure.test.ts）判的是端到端；这一格判两条纯函数 ——
 *  `ratchetCeiling`（拦不拦）与 `ratchetTarget`（建议收到哪，只出读数）。
 *  走 `import … from "../scripts/gates/file-size-ratchet.cjs"` —— 与 ci-incremental-gates 直接
 *  import `vitest-projects.cjs` 同一形态。 */
import { describe, expect, it } from "vitest";

import { ratchetCeiling, ratchetTarget } from "../scripts/gates/file-size-ratchet.cjs";

const RECOMMENDED = 500;
const STEP = 30;

describe("ratchetCeiling（R5 棘轮的拦合上限，#6511 / #6601）", () => {
  it("基线 ≤ 推荐：不受棘轮（Infinity，可正常增长）", () => {
    expect(ratchetCeiling(400, RECOMMENDED)).toBe(Number.POSITIVE_INFINITY);
    expect(ratchetCeiling(500, RECOMMENDED)).toBe(Number.POSITIVE_INFINITY);
  });

  it("基线超推荐：上限就是基线本身（不得增长，但也不强塞收缩）", () => {
    // #6601 的改判正身：原口径这里返回 max(500, 603−30)=573，把纯触碰也拦下。
    expect(ratchetCeiling(603, RECOMMENDED)).toBe(603);
    expect(ratchetCeiling(520, RECOMMENDED)).toBe(520);
    expect(ratchetCeiling(892, RECOMMENDED)).toBe(892);
  });

  it("棘轮从超线第一行起生效：501 的上限是 501，不是 500", () => {
    // 「不得增长」与「必须降到推荐以下」是两件事 —— 后者正是 #6601 收掉的那条。
    expect(ratchetCeiling(501, RECOMMENDED)).toBe(501);
  });

  it("改大一行即超上限（拦合判据的方向：now > ceiling）", () => {
    const ceiling = ratchetCeiling(600, RECOMMENDED);
    const same = 600;
    const grew = 601;
    expect(same > ceiling).toBe(false);
    expect(grew > ceiling).toBe(true);
  });
});

describe("ratchetTarget（R5 棘轮的收缩建议，只出读数）", () => {
  it("基线 ≤ 推荐：不建议（null）", () => {
    expect(ratchetTarget(400, RECOMMENDED, STEP)).toBeNull();
    expect(ratchetTarget(500, RECOMMENDED, STEP)).toBeNull();
  });

  it("基线远超推荐：建议降一个台阶", () => {
    expect(ratchetTarget(600, RECOMMENDED, STEP)).toBe(570);
    expect(ratchetTarget(892, RECOMMENDED, STEP)).toBe(862);
  });

  it("接近推荐：建议到推荐为止，不逼到推荐以下", () => {
    expect(ratchetTarget(520, RECOMMENDED, STEP)).toBe(500);
    expect(ratchetTarget(530, RECOMMENDED, STEP)).toBe(500);
    expect(ratchetTarget(501, RECOMMENDED, STEP)).toBe(500);
  });
});
