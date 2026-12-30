/**
 * 模态遮罩（scrim）可见性判据（ISSUE #1742）：`DialogContent` 曾只铺 Portal + Popup，基元注入的 `InternalBackdrop` 是透明层
 * （`role="presentation"`，只判外部点击），弹窗背后又亮又像能点；色值全来自 token、命名也对，tsc/eslint 看不见，错的是
 * 遮罩压上去后的**对比**，故须真量且量在编译产物（Tailwind 会 tree-shake 未引用 `@theme`）；取值走 `theme-tokens`（`bg-scrim` 已 pin）。
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadThemeTokens, type ThemeTokens } from "./helpers/theme-tokens";

let light: ThemeTokens;
let dark: ThemeTokens;
let css: string;

beforeAll(async () => {
  ({ light, dark, css } = await loadThemeTokens());
});

/** 解析 `rgb(r g b / a)` 或 `#rrggbb`（本仓 token 的两种写法）。 */
function parseColor(value: string): { a: number; rgb: [number, number, number] } {
  const v = value.trim();
  const hex = /^#(?<hex>[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const n = Number.parseInt(hex.groups?.["hex"] ?? "", 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], a: 1 };
  }
  const m = /^rgb\(\s*(?<r>\d+)\s+(?<g>\d+)\s+(?<b>\d+)\s*(?:\/\s*(?<alpha>[\d.]+)\s*)?\)$/.exec(v);
  if (!m) {
    throw new Error(`期望 rgb(r g b / a) 或 #rrggbb，实际是 ${JSON.stringify(value)}`);
  }
  return {
    rgb: [Number(m.groups?.["r"] ?? 0), Number(m.groups?.["g"] ?? 0), Number(m.groups?.["b"] ?? 0)],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    a: m.groups?.["alpha"] === undefined ? 1 : Number(m.groups?.["alpha"]),
  };
}

/** WCAG 相对亮度（0~1）。 */
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  /* 逐分量显式写出（B5 清账）：不再对 map 的返回断言成三元组。 */
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 对比度，1:1 ~ 21:1。 */
function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [x, y] = [luminance(a), luminance(b)];
  const [hi, lo] = x > y ? [x, y] : [y, x];
  return (hi + 0.05) / (lo + 0.05);
}

/** 把半透明遮罩 `src`（α）合成到底色 `bg` 上，返回合成后的 sRGB。 */
function over(
  src: { a: number; rgb: [number, number, number] },
  bg: [number, number, number],
): [number, number, number] {
  /* 逐分量显式写出（B5 清账）：不再对 map 的返回断言成三元组。 */
  return [
    Math.round(src.rgb[0] * src.a + bg[0] * (1 - src.a)),
    Math.round(src.rgb[1] * src.a + bg[1] * (1 - src.a)),
    Math.round(src.rgb[2] * src.a + bg[2] * (1 - src.a)),
  ];
}

/** 某态下某 token 的解析值；未定义即失败（给出比 `!` 更好的报错）。 */
function token(t: ThemeTokens, name: string): string {
  const v = t.get(name);
  expect(v, `${name} 未解析出值（未声明 / 被 tree-shake / var 链断裂）`).toBeTruthy();
  return v!;
}

/* 「遮罩压暗了多少」的下限。1.35 对应「肉眼明确看出背后被压下去了」——
   此前完全没有遮罩时是 1.00:1（亮着一点没变），这就是那条 ISSUE 的现场。
   量的对象是**这一态里最亮的那个常见表面**（下面 `SURFACES` 里取最亮的一颗）：
   「压暗」这件事对纯黑底本来就没有意义（黑压黑只是更黑），判据要问的是
   「弹窗背后用户真看得见的那层（面板 / 卡片 / 输入框底）有没有被压下去」。 */
const MIN_DIM = 1.35;

/** 弹窗会盖住的常见表面（取最亮的那个做判据，避免挑一个最暗的凑合过）。 */
/* SAFETY: 类型断言已复核 */
const SURFACES = [
  "--color-bg",
  "--color-canvas",
  "--color-panel",
  "--color-surface-1",
  "--color-surface-2",
  "--color-node",
] as const;

describe("模态遮罩在真编译产物里足够可见（ISSUE #1742）", () => {
  it("bg-scrim 这条 utility 真的进了产物（而不是只在源码里写了）", () => {
    expect(
      /\.bg-scrim\s*\{/.test(css),
      "产物里没有 .bg-scrim —— 要么 utility 名写错，要么没登记进 theme-tokens 的固定类名",
    ).toBe(true);
  });

  /* SAFETY: 类型断言已复核 */
  it.for([
    ["浅色", () => light],
    ["深色", () => dark],
  ] as const)("%s：遮罩把应用背景压暗到能分辨", ([, get]) => {
    const t = get();
    const scrim = parseColor(token(t, "--color-scrim"));
    /* 取这一态里**最亮**的常见表面：它是最容易「亮着、像能点」的那块，
       遮罩若连它都压不下去，弹窗背后就还是亮的。 */
    const candidates = SURFACES.map(
      /* SAFETY: 类型断言已复核 */
      (name) => [name, parseColor(token(t, name)).rgb] as const,
    );
    const [name, bg] = candidates.reduce((a, b) => (luminance(a[1]) >= luminance(b[1]) ? a : b));

    const dimmed = over(scrim, bg);
    expect(
      contrast(bg, dimmed),
      `遮罩压暗不足（最亮表面 ${name} ${bg.join(",")} → ${dimmed.join(",")}，要求 ≥ ${MIN_DIM}:1）`,
    ).toBeGreaterThanOrEqual(MIN_DIM);
  });

  it("两态各自取值（不是一个值复印两份）", () => {
    expect(token(light, "--color-scrim")).not.toBe(token(dark, "--color-scrim"));
  });

  it("dialogBackdropClass() 走的是 bg-scrim 这条语义 token，且让出标题行", async () => {
    const { dialogBackdropClass } = await import("~/components/ui/dialog-overlay");
    const cls = dialogBackdropClass();
    expect(cls).toContain("bg-scrim");
    // 标题行让位的硬规则（ISSUE #310）：判据 `check-title-bar-clearance.cjs` 的同源形态。
    expect(cls).toContain("top-title-bar");
  });
});
