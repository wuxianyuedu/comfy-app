import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HistoryTaskCard } from "./HistoryTaskCard";
import type { TaskItem } from "./history-types";

afterEach(cleanup);

const task: TaskItem = {
  id: "t-1",
  type: "T2I",
  workflowName: "测试工作流",
  modelName: "minimax_h3",
  status: "SUCCEEDED",
  prompt: "一只猫",
  createdAt: new Date().toISOString(),
  cover: null,
};

function renderCard(overrides: Partial<Parameters<typeof HistoryTaskCard>[0]> = {}) {
  const onOpenDetail = vi.fn();
  render(
    <HistoryTaskCard
      busy={false}
      hoverReveal={false}
      onAddToLibrary={vi.fn()}
      onCancel={vi.fn()}
      onCopyForReprint={vi.fn()}
      onOpenDetail={onOpenDetail}
      onOpenFolder={vi.fn()}
      onOpenLog={vi.fn()}
      onRemove={vi.fn()}
      onRetry={vi.fn()}
      onToggleSelected={vi.fn()}
      progress={0}
      retrying={false}
      selected={false}
      task={task}
      {...overrides}
    />,
  );
  return { onOpenDetail };
}

describe("HistoryTaskCard 悬停显示错误与操作", () => {
  const failedTask: TaskItem = {
    ...task,
    status: "FAILED",
    error: "这条应当失败",
  };

  it("开关关闭时两组信息在卡片流内，始终可见", () => {
    renderCard({ task: failedTask });
    expect(document.querySelector('[data-hover-reveal="true"]')).toBeNull();
    expect(document.querySelector('[data-hover-panel="true"]')).toBeNull();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /详情：查看这一条的任务/ })).toBeInTheDocument();
  });

  it("开关开启后错误条与动作排都收进覆盖面板，卡片正文只留状态与内容", () => {
    renderCard({ task: failedTask, hoverReveal: true });
    const root = document.querySelector<HTMLElement>('[data-hover-reveal="true"]');
    const panel = document.querySelector<HTMLElement>('[data-hover-panel="true"]');
    expect(panel).not.toBeNull();
    // 错误条不再留在卡片正文流里，而是跟着动作排一起收进悬停面板。
    expect(root?.querySelector(':scope > [role="alert"]')).toBeNull();
    expect(panel?.querySelector('[role="alert"]')).not.toBeNull();
    // 动作仍在面板 DOM 中（hover/focus/点按后可见）。
    expect(panel?.querySelector('[aria-label="更多操作"]')).not.toBeNull();
    // 常驻的「显示操作」按钮也一起收起，不再额外撑高卡片。
    expect(screen.queryByRole("button", { name: "显示操作按钮" })).toBeNull();
  });

  it("触屏 / 无 hover 时点卡片固定展开，再点收起；点交互元素不切换", async () => {
    renderCard({ task: failedTask, hoverReveal: true });
    const root = document.querySelector<HTMLElement>('[data-hover-reveal="true"]');
    expect(root).not.toBeNull();
    if (!root) {
      throw new Error("缺少悬停档卡片根节点");
    }
    expect(root.dataset["hoverPinned"]).toBeUndefined();
    await userEvent.click(root);
    expect(root.dataset["hoverPinned"]).toBe("true");
    await userEvent.click(root);
    expect(root.dataset["hoverPinned"]).toBeUndefined();
    await userEvent.click(screen.getByRole("checkbox", { name: "选择任务 测试工作流" }));
    expect(root.dataset["hoverPinned"]).toBeUndefined();
    root.focus();
    await userEvent.keyboard("{Enter}");
    expect(root.dataset["hoverPinned"]).toBe("true");
  });
});

describe("HistoryTaskCard 悬停覆盖层", () => {
  it("悬停档把错误条与动作排收进绝对定位面板，卡片占位不随悬停变化", () => {
    renderCard({ hoverReveal: true });
    const root = document.querySelector<HTMLElement>('[data-hover-reveal="true"]');
    expect(root?.className).not.toContain("grid-rows-[0fr]");
    expect(root?.className).toContain("overflow-visible");

    const panel = document.querySelector<HTMLElement>('[data-hover-panel="true"]');
    expect(panel?.className).toContain("absolute");
    expect(panel?.className).toContain("top-full");
    expect(panel?.className).toContain("opacity-0");
    expect(panel?.className).toContain("group-hover:opacity-100");
    expect(screen.getByRole("button", { name: /详情：查看这一条的任务/ })).toBeTruthy();
    // 错误条与动作排同处一张绝对定位面板，卡片正文高度不再被二者撑开。
    expect(panel?.querySelector('[aria-label="详情：查看这一条的任务"]')).not.toBeNull();
    expect(root?.querySelector(":scope > div:last-child")).toBe(panel);
  });

  it("悬停档展开面板与卡片拼成完整圆角矩形，且背景/边框连续（用户反馈：层级遮挡 + 圆角割裂）", () => {
    renderCard({ hoverReveal: true });
    const root = document.querySelector<HTMLElement>('[data-hover-reveal="true"]');
    const rootClasses = root?.className.split(" ") ?? [];
    /* 卡片 hover 时去掉底部圆角与底边框，面板才接得上——否则上半圆角、下半直角。 */
    expect(rootClasses).toContain("hover:rounded-b-none");
    expect(rootClasses).toContain("focus-within:rounded-b-none");
    expect(rootClasses).toContain("hover:border-b-0");
    expect(rootClasses).toContain("focus-within:border-b-0");
    /* 悬停/焦点时紫色边框高亮，面板同色衔接。 */
    expect(rootClasses).toContain("hover:border-primary");
    expect(rootClasses).toContain("focus-within:border-primary");

    const panel = document.querySelector<HTMLElement>('[data-hover-panel="true"]');
    /* 面板补左右/下三边边框（顶部由 actionBar 的 border-t 分隔），外扩 1px 与卡片
     * 边框对齐；背景跟随 group hover，避免上半 subtle、下半 card 的色差。 */
    const panelClasses = panel?.className.split(" ") ?? [];
    expect(panelClasses).toContain("border-x");
    expect(panelClasses).toContain("border-b");
    expect(panelClasses).toContain("-inset-x-px");
    expect(panelClasses).toContain("group-hover:bg-subtle");
    expect(panelClasses).toContain("group-focus-within:bg-subtle");
    expect(panelClasses).toContain("group-hover:border-primary");
    expect(panelClasses).toContain("group-focus-within:border-primary");
    expect(panelClasses).not.toContain("border-t");
  });

  it("常规档不挂覆盖层，动作排仍在卡片流内", () => {
    renderCard({ hoverReveal: false });
    expect(document.querySelector('[data-hover-panel="true"]')).toBeNull();
  });
});
