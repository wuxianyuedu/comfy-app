import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { HeaderHelp } from "./header-help";

/* 「说明」按钮的形态（ISSUE #5694）：图标是 `Info`（ⓘ）而不是问号 —— 这里给的是
 * 「这屏是什么」的说明，不是待答的问题；问号字形内部留白大，在小字档里只剩一个细圈。
 * 图标是装饰性的（aria-hidden），可访问名由按钮自己的 `aria-label="说明"` 承担。 */
describe("HeaderHelp 说明按钮（ISSUE #5694）", () => {
  afterEach(cleanup);

  it("图标是 info 字形、装饰性 aria-hidden，按钮可访问名仍是「说明」", () => {
    render(<HeaderHelp text="这屏是什么" />);

    const button = screen.getByRole("button", { name: "说明" });
    const icon = button.querySelector("svg");

    expect(icon).not.toBeNull();
    expect(icon).toHaveClass("lucide-info");
    expect(icon).not.toHaveClass("lucide-circle-help");
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("图标比标题字号大一档（size-4 = 16px），不再落回 14px 档", () => {
    render(<HeaderHelp text="这屏是什么" />);

    const icon = screen.getByRole("button", { name: "说明" }).querySelector("svg");

    expect(icon).toHaveClass("size-4");
    expect(icon).not.toHaveClass("size-3.5");
  });
});
