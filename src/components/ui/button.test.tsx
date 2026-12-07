import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Button, buttonVariants } from "./button";

afterEach(cleanup);

/**
 * 语义变体的判据（ISSUE #672 / 规范 16 §16.2.4）：视图里 400 处手写 `<button>` 绝大多数是
 * 「软底状态色」，批量化替换的前提是 `Button` 先有对应的语义变体。这组用例把「有哪些变体、
 * 各自落在哪些 token 上」钉住 —— 变体一旦被删除或改回写死色，这里先失败。
 */
/* SAFETY: 类型断言已复核 */
const SEMANTIC_VARIANTS = [
  "primary",
  "danger",
  "success",
  "warning",
  "info",
  "primary-solid",
  "danger-solid",
  "success-solid",
  "warning-solid",
] as const;

describe("Button 尺寸档的字号在字阶上（ISSUE #6157）", () => {
  it("sm 档用 text-xs（12px），不再写 0.8rem（12.8px）", () => {
    const cls = buttonVariants({ size: "sm" });
    expect(cls).toContain("text-xs");
    expect(cls).not.toContain("text-[0.8rem]");
  });
});

describe("Button 语义变体", () => {
  it.for(SEMANTIC_VARIANTS)("variant=%s 产出的类是语义 token 类名", (variant) => {
    const cls = buttonVariants({ variant });
    expect(cls).toMatch(/\b(?:bg|text|border)-(?:primary|destructive|success|warning|info)/);
  });

  it.for(SEMANTIC_VARIANTS)("variant=%s 不落任何 Tailwind 原生调色板字面量", (variant) => {
    const cls = buttonVariants({ variant });
    // 原生调色板（violet-500 / red-700 / emerald-400 …）一出现就说明
    // 又绕开了语义 token，改品牌色不会生效（§3.6.2）。
    expect(cls).not.toMatch(
      /\b(?:bg|text|border)-(?:violet|red|rose|emerald|amber|cyan|fuchsia|purple|green|blue)-\d/,
    );
  });

  it("软底变体的文字走 -strong 档，不直接复用原色", () => {
    expect(buttonVariants({ variant: "warning" })).toContain("text-warning-strong");
    expect(buttonVariants({ variant: "success" })).toContain("text-success-strong");
    expect(buttonVariants({ variant: "danger" })).toContain("text-danger-strong");
    expect(buttonVariants({ variant: "info" })).toContain("text-info-strong");
  });

  it("渲染时语义变体生效（default 之外确实换了底色）", () => {
    render(
      <Button data-testid="b" variant="danger">
        删除
      </Button>,
    );
    const el = screen.getByTestId("b");
    expect(el.className).toContain("text-danger-strong");
    expect(el.className).not.toBe(buttonVariants({}));
  });

  it("保留既有的六个变体（批量化替换不得顺手改动存量语义）", () => {
    /* SAFETY: 类型断言已复核 */
    const EXISTING = ["default", "outline", "secondary", "ghost", "destructive", "link"] as const;
    for (const v of EXISTING) {
      expect(() => buttonVariants({ variant: v })).not.toThrow();
    }
  });
});

/**
 * 纯图标按钮的「居中」判据（ISSUE #6223）：图标偏心的根因不是 svg 尺寸，而是
 * 文字档 size 里的 `has-data-[icon=inline-start]:pl-*` —— 纯图标按钮一旦沿用
 * `size="sm"` 这类文字档、又给 svg 挂 `data-icon`（P81 要求），左侧就会被塞进
 * 一段补偿文字间距的内边距，右侧没有 ⇒ 图标水平偏移。所以 icon-only 档必须
 * 不带任何 `has-data-[icon…]` 内边距 hook（square 且左右对称）。
 */
describe("Button 纯图标档不得带文字档的 inline-icon 内边距 hook（ISSUE #6223）", () => {
  const ICON_ONLY_SIZES = ["icon", "icon-xs", "icon-sm", "icon-lg"] as const;
  const TEXT_SIZES = ["default", "xs", "sm", "lg"] as const;

  it.for(ICON_ONLY_SIZES)("%s 档没有 has-data-[icon…] 内边距 hook（纯图标天然对称）", (size) => {
    expect(buttonVariants({ size })).not.toContain("has-data-[icon");
  });

  it.for(TEXT_SIZES)(
    "%s 档带 inline-icon 内边距 hook（icon+文字才需要，纯图标不得沿用）",
    (size) => {
      expect(buttonVariants({ size })).toContain("has-data-[icon");
    },
  );
});
