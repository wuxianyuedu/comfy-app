/**
 * 历史列表显示偏好小组件（#5415）：每行列数 + 悬停显示开关。
 * 判的是「控件的选择语义与回调」——列数如何收敛在 `history-list-derive.test.ts`，
 * 悬停怎么作用在 `HistoryTaskCard.test.tsx`。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { HISTORY_COLUMN_OPTIONS } from "./history-types";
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

describe("每行列数控件（#5415）", () => {
  it("五档单选，当前档以 aria-checked 表达", () => {
    renderControls();
    const group = screen.getByRole("radiogroup", { name: "每行显示任务数" });
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(HISTORY_COLUMN_OPTIONS.length);
    const checked = radios.filter((el) => el.getAttribute("aria-checked") === "true");
    expect(checked).toHaveLength(1);
    expect(checked[0]?.getAttribute("aria-label")).toBe("自动（按窗口宽度）");
    expect(group).toBeTruthy();
  });

  it("点固定档把数字偏好交给上层", async () => {
    const { onColumnsChange } = renderControls();
    await userEvent.click(screen.getByRole("radio", { name: "每行 3 个" }));
    expect(onColumnsChange).toHaveBeenCalledWith(3);
  });
});

describe("悬停显示开关（#5415 实验）", () => {
  it("默认关闭；点击后把 true 交给上层", async () => {
    const { onHoverRevealChange } = renderControls();
    const control = screen.getByRole("switch", { name: "悬停时才显示错误与操作按钮（实验）" });
    expect(control.getAttribute("aria-checked")).toBe("false");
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
