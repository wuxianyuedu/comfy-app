/**
 * 文字层级的**用档契约**（ISSUE #6459，承接 #6119 / #4712 的取色与 #6456 的口径）。
 *
 * 一屏里「什么重要」是靠**层级差**读出来的：正文、引导、辅助、装饰四档压在同一个近黑底上，
 * 如果正文也用辅助灰，读者的眼睛就没有落点。本仓此前的形态正是这样 —— `--color-ink-*`
 * 分了 9 档且每档都按承载面调过对比度（#6119），但**组件把正文也写成了
 * `text-muted-foreground`**，于是「标签 / 时间戳 / 正文」全在同一灰度上。
 *
 * 这条用例钉的是**档位本身的下限**（谁该多亮），不是「哪个组件该用哪档」：
 *
 * | 角色 | 档 | 压每个承载面的下限 | 实测最低 |
 * | ---- | -- | ------------------ | -------- |
 * | 主文字 / 标题 | `ink-bright` / `ink-strong` / `ink-subtle` | **7:1**（WCAG AAA 正文） | 8.29（light·surface-2） |
 * | 阅读性正文 | `ink-soft` | **6:1** | 6.14（light·surface-2） |
 * | 辅助（计数 / 时间戳 / 次要标签） | `ink-muted` / `ink-faint` / `ink-fainter` | **4.5:1**（WCAG AA） | 4.57（dark·surface-2） |
 * | 装饰（分隔符 / 极弱提示） | `ink-faintest` | **< 3:1**（反向：它读不了，别放阅读信息） | 2.57（light·surface-2） |
 *
 * 另钉一条容易被「改好了错觉」骗过的事实：`--muted-foreground` 与 `--color-ink-muted`
 * **逐字同值**（`globals.css` 的别名链 `--muted-foreground → --color-ink-muted`），
 * 所以「改别名」不产生任何亮度变化 —— 提亮只有一条路：**换用档**。
 *
 * 取值一律从编译产物真解析（`tests/helpers/theme-tokens.ts`），对比度算法只有一处口径
 * （`tests/helpers/contrast.ts`）；别改回 `getComputedStyle`（jsdom 不解析 `var()`）。
 */
import { beforeAll, describe, expect, it } from "vitest";

import { contrast } from "./helpers/contrast";
import { loadThemeTokens, type ThemeTokens } from "./helpers/theme-tokens";

let light: ThemeTokens;
let dark: ThemeTokens;

beforeAll(async () => {
  ({ light, dark } = await loadThemeTokens());
});

/** 承载面：文字可能压在上面的每一层（页面底 / 卡片 / 卡片内一行 / 最深调面）。 */
const SURFACES = [
  "--color-bg",
  "--color-surface-0",
  "--color-surface-1",
  "--color-surface-2",
  "--color-card",
];

/** 主文字 / 标题档：正文尺寸下的 AAA 门槛。 */
const HEADING_TIERS = ["--color-ink-bright", "--color-ink-strong", "--color-ink-subtle"];

/** 阅读性正文档：本仓的「次级正文」，六级之上但不到 AAA。 */
const BODY_TIERS = ["--color-ink-soft"];

/** 辅助档：只许承载「不看也不影响理解」的信息。 */
const AUX_TIERS = ["--color-ink-muted", "--color-ink-faint", "--color-ink-fainter"];

/** 装饰档：本仓用它画分隔与极弱提示，**不该**放需要读的字。 */
const DECOR_TIER = "--color-ink-faintest";

/**
 * 取某个 token 在某一态下的色值（读不到就红 —— 那说明 token 被改名或删了，
 * 而这条用例的判据正是「档还在、档还够亮」）。
 */
function token(t: ThemeTokens, name: string): string {
  const value = t.get(name);
  if (value === undefined) {
    throw new Error(`主题里没有 ${name}（档被改名/删掉了？）`);
  }
  return value;
}

/** 逐档 × 逐承载面算比值，返回最差的那一对（判红时直接点名是哪一对）。 */
function worstRatio(
  t: ThemeTokens,
  tiers: Array<string>,
): { ratio: number; surface: string; tier: string } {
  let worst = { ratio: Number.POSITIVE_INFINITY, surface: "", tier: "" };
  for (const tier of tiers) {
    for (const surface of SURFACES) {
      const ratio = contrast(token(t, tier), token(t, surface));
      if (ratio < worst.ratio) {
        worst = { ratio, surface, tier };
      }
    }
  }
  return worst;
}

/* 两态各一组：**不用 `describe.each` / `it.each`** —— 本仓把它们当受管站点（规范 §11.15，
 * 参数化要走 `it.for`），而这里只是「同一组断言跑两遍」，顶层 `for` + 普通 `describe` 就够，
 * 不新增站点、也不引入第二个 API。 */
const THEME_CASES: Array<[string, () => ThemeTokens]> = [
  ["dark", () => dark],
  ["light", () => light],
];

for (const [themeName, getTheme] of THEME_CASES) {
  describe(`${themeName} 态：四档的可读性下限（ISSUE #6459）`, () => {
    it("主文字 / 标题档压每个承载面 ≥ 7:1（AAA 正文）", () => {
      const worst = worstRatio(getTheme(), HEADING_TIERS);
      expect(
        worst.ratio,
        `${themeName}：${worst.tier} 压在 ${worst.surface} 只有 ${worst.ratio.toFixed(2)}:1 —— 标题/主文字不该这么暗`,
      ).toBeGreaterThanOrEqual(7);
    });

    it("阅读性正文档 ≥ 6:1（比辅助档亮得出差）", () => {
      const worst = worstRatio(getTheme(), BODY_TIERS);
      expect(
        worst.ratio,
        `${themeName}：${worst.tier} 压在 ${worst.surface} 只有 ${worst.ratio.toFixed(2)}:1 —— 正文与辅助会糊成同一级`,
      ).toBeGreaterThanOrEqual(6);
    });

    it("辅助档 ≥ 4.5:1（AA；灰可以弱，但不许看不清）", () => {
      const worst = worstRatio(getTheme(), AUX_TIERS);
      expect(
        worst.ratio,
        `${themeName}：${worst.tier} 压在 ${worst.surface} 只有 ${worst.ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(4.5);
    });

    it("装饰档 < 3:1 —— 反向钉住「它读不了，别放阅读信息」", () => {
      /* 上界断言不是笔误：这一档的价值是「几乎看不见」，一旦有人把它调亮到能读，
       * `text-ink-faintest` 就会变成第二个「正文用灰」的入口 —— 那正是本单要收的口子。 */
      const ratio = contrast(token(getTheme(), DECOR_TIER), token(getTheme(), "--color-surface-2"));
      expect(
        ratio,
        `${themeName}：${DECOR_TIER} 压在 surface-2 已经 ${ratio.toFixed(2)}:1 —— 它能读了，就不再是装饰档`,
      ).toBeLessThan(3);
    });

    it("`--muted-foreground` 与 `--color-ink-muted` 同值（改别名不产生亮度变化）", () => {
      /* 现场：`globals.css` 里 `--muted-foreground: var(--color-ink-muted)`，于是
       * `text-muted-foreground` 与 `text-ink-muted` 渲染出**同一个灰度**。这一条钉住它，
       * 免得下一次又有人以为「把正文换到 ink-muted 就提亮了」。 */
      expect(token(getTheme(), "--muted-foreground")).toBe(token(getTheme(), "--color-ink-muted"));
      expect(token(getTheme(), "--color-muted-foreground")).toBe(
        token(getTheme(), "--color-ink-muted"),
      );
    });
  });
}

describe("正文档与辅助档之间必须有层级差（ISSUE #6459 的诉求本身）", () => {
  for (const [themeName, getTheme] of THEME_CASES) {
    it(`${themeName}：ink-soft 压卡片明显亮于 ink-muted（≥ 1.15×）`, () => {
      /* 阈值取 1.15× 而不是「差多少 1:1」：两档的绝对值都随承载面变，
       * 用**比值之比**才与主题无关。实测 dark 1.69× / light 1.17× —— 1.15 是「已经发生
       * 实测背书的下限」，写成 1.5 会在 light 上误红。 */
      const body = contrast(
        token(getTheme(), "--color-ink-soft"),
        token(getTheme(), "--color-card"),
      );
      const aux = contrast(
        token(getTheme(), "--color-ink-muted"),
        token(getTheme(), "--color-card"),
      );
      expect(
        body / aux,
        `${themeName}：正文 ${body.toFixed(2)}:1 与辅助 ${aux.toFixed(2)}:1 只差 ${(body / aux).toFixed(2)}× —— 读者分不出主次`,
      ).toBeGreaterThanOrEqual(1.15);
    });
  }
});
