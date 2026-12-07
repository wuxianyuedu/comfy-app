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
 * 纯图标按钮尺寸档的图标尺寸测试（ISSUE #6223）：
 * icon-sm / icon-lg 档必须显式指定内部图标尺寸，否则图标会偏心（继承默认 size-4 造成比例失调）。
 * icon-xs 档已有正确配置（size-3），此处顺带验证。
 */
describe("Button 纯图标档的图标尺寸（ISSUE #6223）", () => {
  it("icon-xs 档内部图标用 size-3（12px），与 24px 按钮比例协调", () => {
    const cls = buttonVariants({ size: "icon-xs" });
    expect(cls).toContain("size-6");
    expect(cls).toContain("size-3");
  });

  it("icon-sm 档内部图标用 size-3.5（14px），与 28px 按钮比例协调", () => {
    const cls = buttonVariants({ size: "icon-sm" });
    expect(cls).toContain("size-7");
    expect(cls).toContain("size-3.5");
  });

  it("icon-lg 档内部图标用 size-5（20px），与 36px 按钮比例协调", () => {
    const cls = buttonVariants({ size: "icon-lg" });
    expect(cls).toContain("size-9");
    expect(cls).toContain("size-5");
  });

  it("纯图标档有对应的图标尺寸覆盖，不依赖默认 size-4（防止偏心）", () => {
    const expectedIconSizes: Record<string, string> = {
      "icon-xs": "size-3",
      "icon-sm": "size-3.5",
      "icon-lg": "size-5",
    };
    for (const size of ["icon-xs", "icon-sm", "icon-lg"] as const) {
      const cls = buttonVariants({ size });
      expect(cls, `${size} 档应包含对应的图标尺寸`).toContain(expectedIconSizes[size]);
    }
  });
});
