/**
 * 深色表面必须是中性族（ISSUE #5406）：#5405 里用户判「正文一片偏紫、看不清」——
 * 深色档的表面阶梯此前取自品牌紫 260° 那一族，R−B 偏移从页面底 −5 一路到控件 −12，
 * 与系统原生标题栏（中性 #141414）不同族。品牌紫只允许留在 primary / accent / 选中态。
 *
 * 取值从编译产物真解析（tests/helpers/theme-tokens.ts），口径与阶梯对比度用例一致：
 * 写死 hex 到用例里会随 CSS 各自漂移；这里的判据是**色偏的形状**（R−B 的绝对值），
 * 不是某个具体值，所以调整明度档不会误伤，重新染回蓝紫才会红。
 */
import { beforeAll, describe, expect, it } from "vitest";

import { channels } from "./helpers/contrast";
import { loadThemeTokens, type ThemeTokens } from "./helpers/theme-tokens";

let dark: ThemeTokens;

beforeAll(async () => {
  ({ dark } = await loadThemeTokens());
});

/** 允许的最大 R−B 绝对值：中性灰为 0，≤3 肉眼已读不出色相（旧值控件是 −12）。 */
const MAX_RB_SKEW = 3;

/** 深色档的所有结构性表面 token（不含品牌/状态色、文字色、类型色）。 */
const SURFACE_TOKENS = [
  "--color-bg",
  "--color-surface",
  "--color-surface-0",
  "--color-surface-1",
  "--color-surface-2",
  "--color-surface-row",
  "--color-subtle",
  "--color-canvas",
  "--color-canvas-deep",
  "--color-panel",
  "--color-panel-deep",
  "--color-nav-hover",
  "--color-nav-selected",
  "--color-card",
  "--color-node",
] as const;

/** R−B：负数表示蓝多于红（偏蓝紫），正数为偏暖；中性灰为 0。 */
function redMinusBlue(hex: string): number {
  const [r, , b] = channels(hex);
  return r - b;
}

describe("深色表面阶梯是中性族（ISSUE #5406）", () => {
  it("每一档表面色的 R−B 绝对值都 ≤3", () => {
    const skewed = SURFACE_TOKENS.flatMap((name) => {
      const value = dark.get(name);
      expect(value, `${name} 未解析出值`).toBeTruthy();
      const skew = redMinusBlue(value!);
      return Math.abs(skew) <= MAX_RB_SKEW ? [] : [`${name}（${value}）R−B=${skew}`];
    });
    expect(
      skewed,
      `深色表面又染回蓝紫了 —— 品牌色只许留在 primary / accent / 选中态：\n${skewed.join("\n")}`,
    ).toEqual([]);
  });

  it("负控制：旧值会被这条判据抓住（防止量具空转）", () => {
    /* 修复前的三档实测：页面底 #0a0a0f（−5）、卡片 #16161c（−6）、控件 #2e2e3a（−12）。 */
    for (const old of ["#0a0a0f", "#16161c", "#2e2e3a"]) {
      expect(Math.abs(redMinusBlue(old))).toBeGreaterThan(MAX_RB_SKEW);
    }
    /* 正向：新值确实落在阈值内。 */
    expect(Math.abs(redMinusBlue("#151518"))).toBeLessThanOrEqual(MAX_RB_SKEW);
  });
});
