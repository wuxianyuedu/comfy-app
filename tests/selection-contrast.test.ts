/**
 * 选中态的形状能不能看见（ISSUE #5405 第三轮反馈 / #5454）。
 *
 * 用户的口径是「选中态用紫色选中框就行了」—— 这条判据守的是**框必须看得见**：
 * `--color-selection-edge` 压在每一个会被它框住的承载面上都要 ≥3:1（WCAG 1.4.11 对
 * **图形对象**的下限：一条 1px 的线是「非文本对比度」，不是文本）。低于它，选中态又
 * 回到 #1291 那个「看不出选中」的形态。
 *
 * 另一半（「底只是『一点点』、不是整块紫」）落在 `tests/selection-tone-tokens.test.ts`：
 * `--color-selection-tone` 是 `color-mix()`、产物里是字面量，比值只能按声明的加数复算。
 *
 * 两条都是**读数**：取值从编译产物真解析（`tests/helpers/theme-tokens.ts`），色值不写进
 * 用例（写死 hex 会随 CSS 各自漂移，而判据该判的是「能不能看见」这个形状，不是某个数）。
 * 承载面取 `--color-surface` / `--color-panel-deep` / `--color-subtle` / `--color-surface-row`
 * —— 仓里会被框住的盒子，都落在这四颗里（卡片 / 侧栏与弹层 / 行 / 卡片内的一行）。
 */
import { beforeAll, describe, expect, it } from "vitest";

import { contrast } from "./helpers/contrast";
import { loadThemeTokens, type ThemeTokens } from "./helpers/theme-tokens";

let light: ThemeTokens;
let dark: ThemeTokens;

beforeAll(async () => {
  ({ light, dark } = await loadThemeTokens());
});

/** 会被选中框框住的承载面（见文件头）。 */
const CARRIERS = [
  "--color-surface",
  "--color-panel",
  "--color-panel-deep",
  "--color-subtle",
  "--color-surface-row",
] as const;

/** 图形对象（一条 1px 的框）对底的最低可读门槛。 */
const MIN_EDGE_VS_CARRIER = 3;

function token(t: ThemeTokens, name: string): string {
  const v = t.get(name);
  expect(v, `${name} 未解析出值（未声明 / 被 tree-shake / var 链断裂）`).toBeTruthy();
  return v!;
}

/** 主题 token 里只有实心档是 6 位 hex；`color-mix()` 会原样留在产物里。 */
function isHex(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

describe("选中态：框看得见、底只是「一点点」（ISSUE #5454）", () => {
  it.for([
    ["浅色", () => light],
    ["深色", () => dark],
  ] as const)("%s：选中框压在每一个承载面上都 ≥3:1", ([, get]) => {
    const t = get();
    const edge = token(t, "--color-selection-edge");
    expect(isHex(edge), `--color-selection-edge 应是解析后的 hex，实际是 ${edge}`).toBe(true);

    const weak = CARRIERS.flatMap((name) => {
      const carrier = token(t, name);
      const ratio = contrast(edge, carrier);
      return ratio >= MIN_EDGE_VS_CARRIER
        ? []
        : [`${name}（${carrier}）：${edge} 压它只有 ${ratio.toFixed(2)}:1`];
    });
    expect(
      weak,
      `选中框在这些承载面上看不见了 —— 选中态又回到「看不出选中」：\n${weak.join("\n")}`,
    ).toEqual([]);
  });

  it.for([
    ["浅色", () => light],
    ["深色", () => dark],
  ] as const)("%s：选中调底的声明形态对（产物是 `color-mix()` 或解析后的 hex）", ([, get]) => {
    const tone = token(get(), "--color-selection-tone");
    /* `color-mix()` 在产物里是**字面量**（Tailwind 不预求值），所以比值这一档在
     * `tests/selection-tone-tokens.test.ts` 里按声明的两个加数复算；这里只判形态没被
     * 改掉 —— 换成一颗实心 hex 就等于绕过了那条复算。 */
    expect(isHex(tone) || tone.startsWith("color-mix("), `意外的取值形态：${tone}`).toBe(true);
  });

  it.for([
    ["浅色", () => light],
    ["深色", () => dark],
  ] as const)("%s：品牌色压在四个承载面上都 ≥3:1（框色是从这一档取的）", ([, get]) => {
    /* 两态的框色各自取自品牌色相里的一档（浅色更深、深色取原色），断言的是
     * **那一档的存在性**：品牌原色 `#8557de` 在深色档的卡片上只有 3.83:1，浅色档的
     * 侧栏底上 4.21:1 —— 都在 3:1 之上，所以「品牌色相仍能当框」这件事本身成立。
     * 框实际所在的那一档的读数由上面第一条判（`--color-selection-edge`）。 */
    const t = get();
    const brand = token(t, "--color-primary");
    const weak = CARRIERS.flatMap((name) => {
      const carrier = token(t, name);
      const ratio = contrast(brand, carrier);
      return ratio >= MIN_EDGE_VS_CARRIER
        ? []
        : [`${name}（${carrier}）：${brand} 压它只有 ${ratio.toFixed(2)}:1`];
    });
    expect(weak, `品牌色在这些承载面上撑不起一道框：\n${weak.join("\n")}`).toEqual([]);
  });
});
