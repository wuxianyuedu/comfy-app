/**
 * 历史列表显示偏好小组件（#5415）：每行列数（滑动条）+ 悬停显示开关。
 * 判的是「控件的选择语义与回调」——列数如何收敛在 `history-list-derive.test.ts`，
 * 悬停怎么作用在 `HistoryTaskCard.test.tsx`。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { HistoryViewControls } from "./HistoryViewControls";

afterEach(cleanup);

function renderControls(overrides: Partial<Parameters<typeof HistoryViewControls>[0]> = {}): {
  onColumnsChange: ReturnType<typeof vi.fn>;
  onHoverRevealChange: ReturnType<typeof vi.fn>;
} {
  const onColumnsChange = vi.fn();
  const onHoverRevealChange = vi.fn();
  render(
    <HistoryViewControls
      columns="auto"
      hoverReveal={false}
      onColumnsChange={onColumnsChange}
      onHoverRevealChange={onHoverRevealChange}
      {...overrides}
    />,
  );
  return { onColumnsChange, onHoverRevealChange };
}

/** 滑块的真正控件是 base-ui 塞在 thumb 里的隐藏 `<input type="range">`（thumb 在无布局的
 *  happy-dom 里带 visibility:hidden，`getByRole("slider")` 会按无障碍树跳过它）—— 直接取它判
 *  aria 与键盘，口径与真浏览器一致。 */
function sliderInput(): HTMLInputElement {
  const el = document.querySelector('input[type="range"]');
  if (!(el instanceof HTMLInputElement)) {
    throw new Error("滑块的 input[type=range] 未渲染");
  }
  return el;
}

describe("每行列数控件（#5415，滑动条）", () => {
  it("是 1..4 的滑块，aria 读数反映当前列数，并挂了可访问名", () => {
    renderControls({ columns: 4 });
    const input = sliderInput();
    /* 原生 range 用 min/max 属性表达范围、aria-valuenow 表达当前值。 */
    expect(input.min).toBe("1");
    expect(input.max).toBe("4");
    expect(input.getAttribute("aria-valuenow")).toBe("4");
    /* 可访问名走 aria-labelledby → 那枚 sr-only 文案。 */
    const labelId = input.getAttribute("aria-labelledby");
    expect(labelId).toBe("history-columns-label");
    expect(document.getElementById(labelId ?? "")?.textContent).toBe("每行显示任务数");
  });

  it("键盘右移一档把新的列数交给上层", () => {
    const { onColumnsChange } = renderControls({ columns: 2 });
    fireEvent.keyDown(sliderInput(), { key: "ArrowRight" });
    expect(onColumnsChange).toHaveBeenCalledWith(3);
  });

  it("「自动」是一枚单选 chip，点击把 auto 交给上层", async () => {
    const { onColumnsChange } = renderControls({ columns: 3 });
    const auto = screen.getByRole("radio", { name: "自动（按窗口宽度）" });
    expect(auto.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(auto);
    expect(onColumnsChange).toHaveBeenCalledWith("auto");
  });

  it("当前是自动时，自动 chip 勾选、滑块停在默认位（两列）", () => {
    renderControls({ columns: "auto" });
    expect(
      screen.getByRole("radio", { name: "自动（按窗口宽度）" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(sliderInput().getAttribute("aria-valuenow")).toBe("2");
  });
});

describe("悬停显示开关（#5415 实验）", () => {
  it("默认关闭；点击后把 true 交给上层", async () => {
    const { onHoverRevealChange } = renderControls();
    const control = screen.getByRole("switch", { name: "悬停时才显示错误与操作按钮（实验）" });
    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/悬停显示错误与按钮（实验，触屏点卡片）/)).toBeInTheDocument();
    await userEvent.click(control);
    expect(onHoverRevealChange).toHaveBeenCalledWith(true);
  });

  it("传入开启态时 aria-checked 为 true", () => {
    renderControls({ hoverReveal: true });
    expect(
      screen
        .getByRole("switch", { name: "悬停时才显示错误与操作按钮（实验）" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});
