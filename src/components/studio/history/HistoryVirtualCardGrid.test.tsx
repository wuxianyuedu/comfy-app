import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import type { TaskItem } from "./history-types";

const { HistoryVirtualCardGrid, estimateHistoryRowHeight, HOVER_REVEAL_ROW_Z_CLASS } =
  await import("./HistoryVirtualCardGrid");

afterEach(() => {
  cleanup();
});

function tasks(count: number): Array<TaskItem> {
  return Array.from({ length: count }, (_, index) => ({
    id: `task-${index}`,
    cover: null,
    createdAt: "2026-01-01T00:00:00Z",
    prompt: "一只猫",
    status: "SUCCEEDED",
    type: "image",
    workflowName: "t2i",
  }));
}

function renderGrid(
  count: number,
  overrides: Partial<Parameters<typeof HistoryVirtualCardGrid>[0]> = {},
) {
  const noop = vi.fn();
  return render(
    <HistoryVirtualCardGrid
      columns="auto"
      hoverReveal={false}
      isRetrying={() => false}
      isRowBusy={() => false}
      isSelected={() => false}
      items={tasks(count)}
      onAddToLibrary={noop}
      onCancel={noop}
      onCopyForReprint={noop}
      onOpenDetail={noop}
      onOpenFolder={noop}
      onOpenLog={noop}
      onRemove={noop}
      onRetry={noop}
      onToggleSelected={noop}
      progressMap={{}}
      {...overrides}
    />,
  );
}

describe("estimateHistoryRowHeight（#5605）", () => {
  it("按悬停档取实测行高，不再用 210px 估计在 4 列悬停档每行多算 59px", () => {
    expect(estimateHistoryRowHeight(true)).toBe(151);
    expect(estimateHistoryRowHeight(false)).toBe(242);
  });
});

describe("悬停档的行级提层（用户反馈：展开面板被下一行盖住）", () => {
  it("提层落在行 div 而非只落在卡片——transform 创建层叠上下文，卡片 z-index 跨不过兄弟行", () => {
    const classes = HOVER_REVEAL_ROW_Z_CLASS.split(" ");
    expect(classes).toContain("hover:z-base");
    expect(classes).toContain("focus-within:z-base");
    /* 用刻度类名，不写裸数字（规范 16 §16.2.5 浮层层级硬闸）。 */
    expect(HOVER_REVEAL_ROW_Z_CLASS).not.toMatch(/z-\d/);
  });
});

describe("HistoryVirtualCardGrid（虚拟化列表不接 FLIP）", () => {
  it("未量测时（jsdom 尺寸为 0）全量渲染兜底，不把列表渲染成空白", () => {
    const view = renderGrid(12);
    expect(view.container.querySelectorAll('[class*="grid-cols"]').length).toBeGreaterThan(0);
  });

  it("固定列数档在未量测时也按偏好铺列（#5415）", () => {
    const view = renderGrid(3, { columns: 3 });
    const grid = view.container.querySelector<HTMLElement>("[style*='grid-template-columns']");
    expect(grid?.style.gridTemplateColumns).toBe("repeat(3, minmax(0, 1fr))");
  });
});
