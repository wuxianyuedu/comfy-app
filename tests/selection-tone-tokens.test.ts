/**
 * 选中调底「只是一点点」（ISSUE #5405 第三轮反馈 / #5454）。
 *
 * 用户要的是「选中用紫色**框**就行」，所以选中档的底色必须**退到几乎看不见**：
 * 它只负责让「被框起来的那一块」与相邻行再分开一点点，不负责表达品牌色
 * （品牌语义走 `--color-selection-edge` 那一圈框）。
 *
 * ## 为什么单独一个用例复算 `color-mix()`
 *
 * `--color-selection-tone` 声明成 `color-mix(in srgb, <品牌紫> N%, <承载面>)`，而
 * Tailwind 不预求值 —— 编译产物里留的是**字面量**。`tests/helpers/theme-tokens.ts`
 * 只能解 `var()` 链，解不了混色，于是 `contrast(tone, carrier)` 在这种取值上没法算。
 *
 * 出路不是「把用例放宽成不判」，而是**按声明的加数自己算一遍**：解析 `color-mix()`
 * 里的两个颜色与百分比，用与浏览器相同的 sRGB 通道线性插值求出结果，再进
 * `tabler/contrast` 求比值。这样判的仍然是「读者眼睛看到的那个差」，而不是
 * 「CSS 里写着 12%」这个代理量 —— 后者换个承载面就是另一个结果。
 *
 * 上限 1.35:1 的出处：#5405 两轮走下来，选中态的底被反复说成「一片紫」；而「看得出
 * 被圈起来了」这件事由 ≥3:1 的框负责（`tests/selection-contrast.test.ts`）。所以底
 * 只要不到「一层明显色块」即可 —— 1.35 是这条用例给的上限，实测值比它低得多。
 */
import { beforeAll, describe, expect, it } from "vitest";

import { contrast } from "./helpers/contrast";
import { loadThemeTokens, type ThemeTokens } from "./helpers/theme-tokens";

let light: ThemeTokens;
let dark: ThemeTokens;

beforeAll(async () => {
  ({ light, dark } = await loadThemeTokens());
});

/** 会被选中调底铺到的承载面（卡片 / 侧栏底 / 行 / 弹层）。 */
const CARRIERS = [
  "--color-surface",
  "--color-panel",
  "--color-panel-deep",
  "--color-subtle",
  "--color-surface-row",
] as const;

/** 相对承载面的上限：再深就从「一档很淡」变成「一块色块」。 */
const MAX_TONE_VS_CARRIER = 1.35;

function token(t: ThemeTokens, name: string): string {
  const v = t.get(name);
  expect(v, `${name} 未解析出值（未声明 / 被 tree-shake / var 链断裂）`).toBeTruthy();
  return v!;
}

function channels(value: string): Array<number> {
  const m = /^#(?<hex>[0-9a-f]{6})$/i.exec(value.trim());
  expect(m, `期望 6 位 hex，实际是 ${JSON.stringify(value)}`).not.toBeNull();
  const n = Number.parseInt(m?.groups?.["hex"] ?? "", 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `color-mix()` 的两色按比例逐通道插值。 */
function mix(a: string, b: string, ratio: number): Array<number> {
  const ca = channels(a);
  const cb = channels(b);
  return ca.map((v, i) => v * ratio + cb[i]! * (1 - ratio));
}

function toHex(rgb: Array<number>): string {
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

/** 把 `color-mix(in srgb, <色A> <p>%, <色B>)` 求值成 hex（sRGB 通道线性插值）。 */
function resolveColorMix(value: string): string {
  const m =
    /^color-mix\(in srgb,\s*(?<a>#[0-9a-f]{6})\s+(?<p>[\d.]+)%,\s*(?<b>#[0-9a-f]{6})\s*\)$/i.exec(
      value.replaceAll(/\s+/g, " ").trim(),
    );
  expect(
    m,
    `--color-selection-tone 的声明形态变了（本用例按 color-mix 解析）：${value}`,
  ).not.toBeNull();
  const ratio = Number(m?.groups?.["p"] ?? "0") / 100;
  return toHex(mix(m?.groups?.["a"] ?? "#000000", m?.groups?.["b"] ?? "#000000", ratio));
}

describe("选中调底只是一点点（ISSUE #5454）", () => {
  it.for([
    ["浅色", () => light],
    ["深色", () => dark],
  ] as const)("%s：选中调底相对每个承载面都 ≤1.35:1", ([, get]) => {
    const t = get();
    const tone = resolveColorMix(token(t, "--color-selection-tone"));

    const tooStrong = CARRIERS.flatMap((name) => {
      const carrier = token(t, name);
      const ratio = contrast(tone, carrier);
      return ratio <= MAX_TONE_VS_CARRIER
        ? []
        : [`${name}（${carrier}）：${tone} 压它有 ${ratio.toFixed(2)}:1`];
    });
    expect(
      tooStrong,
      `选中调底太重了 —— 用户要的是「一圈框」，不是整块紫：\n${tooStrong.join("\n")}`,
    ).toEqual([]);
  });

  it.for([
    ["浅色", () => light],
    ["深色", () => dark],
  ] as const)("%s：框压在选中的那一档调底上仍然 ≥3:1（框不是白画的）", ([, get]) => {
    const t = get();
    const edge = token(t, "--color-selection-edge");
    const tone = resolveColorMix(token(t, "--color-selection-tone"));
    const ratio = contrast(edge, tone);
    expect(
      ratio,
      `框（${edge}）压在选中调底（${tone}）上只有 ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(3);
  });

  it("负控制：把混色比例调到「一块紫」会当场红（量具不是空转）", () => {
    /* 这条判据量的是「底有多深」，所以拿同一个量具把**声明的 12%** 换成一档明显
     * 发紫的比例（60%）再算一遍：结果必须越线。不替代「旧值」那一档 ——
     * `--color-primary-soft` 深色 `#251d40` 压在卡片上其实只有 1.15:1，用户说的
     * 「一片紫」不只是深度问题，还叠加了面积与色相（口径见规范 03 §3.6.6）。 */
    const carrier = "#151518";
    const strong = toHex(mix("#8557de", carrier, 0.6));
    expect(contrast(strong, carrier)).toBeGreaterThan(MAX_TONE_VS_CARRIER);
    /* 正向：当前声明的 12% 调底落在阈值内。 */
    expect(
      contrast(resolveColorMix(token(dark, "--color-selection-tone")), carrier),
    ).toBeLessThanOrEqual(MAX_TONE_VS_CARRIER);
  });
});
