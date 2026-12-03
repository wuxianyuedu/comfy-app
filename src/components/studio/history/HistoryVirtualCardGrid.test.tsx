import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import type { TaskItem } from "./history-types";

/* 大列表不接 FLIP 观察器（trace 里 100 张卡每次轮询触发 342ms Layout 的主因）。
 * 用假的 auto-animate ref 判「有没有把 ref 挂到列表上」，比断言内部结构更贴近行为。 */
const { animateRef } = vi.hoisted(() => ({ animateRef: vi.fn() }));
vi.mock("@formkit/auto-animate/react", () => ({
  useAutoAnimate: () => [animateRef, vi.fn()],
}));

const { HistoryVirtualCardGrid, estimateHistoryRowHeight, HOVER_REVEAL_ROW_Z_CLASS } =
  await import("./HistoryVirtualCardGrid");

afterEach(() => {
  cleanup();
  animateRef.mockClear();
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

function mountedRefCalls(): number {
  return animateRef.mock.calls.filter(([el]) => el !== null).length;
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

describe("HistoryVirtualCardGrid（大列表不挂 FLIP）", () => {
  it("超过 30 张卡时不把 animate ref 挂到列表上", () => {
    renderGrid(40);
    expect(mountedRefCalls()).toBe(0);
  });

  it("小列表仍保留条目级过渡动画", () => {
    renderGrid(3);
    expect(mountedRefCalls()).toBeGreaterThan(0);
  });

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
