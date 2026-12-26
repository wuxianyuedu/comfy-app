/* 历史卡片的显式 TIMEOUT 终态：状态「超时」、错误警示条与单条重试都要在场，
 * 不能仍按未终态处理。独立成文件以遵守历史卡片测试文件的收缩棘轮。 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HistoryTaskCard } from "./HistoryTaskCard";
import type { TaskItem } from "./history-types";

afterEach(cleanup);

const baseTask: TaskItem = {
  id: "t-timeout",
  type: "T2I",
  workflowName: "测试工作流",
  modelName: "minimax_h3",
  status: "TIMEOUT",
  prompt: "一只猫",
  createdAt: "2026-11-26T10:00:00.000Z",
  claimedAt: "2026-11-26T10:00:00.000Z",
  finishedAt: "2026-11-26T10:01:23.000Z",
  cover: null,
  error: "等待首帧超出时限",
};

describe("HistoryTaskCard TIMEOUT 终态", () => {
  it("TIMEOUT 卡按终态失败呈现：状态「超时」、耗时、错误警示条与单条重试都在", async () => {
    const onRetry = vi.fn();
    render(
      <HistoryTaskCard
        busy={false}
        hoverReveal={false}
        onAddToLibrary={vi.fn()}
        onCancel={vi.fn()}
        onCopyForReprint={vi.fn()}
        onOpenDetail={vi.fn()}
        onOpenFolder={vi.fn()}
        onOpenLog={vi.fn()}
        onRemove={vi.fn()}
        onRetry={onRetry}
        onToggleSelected={vi.fn()}
        progress={0}
        retrying={false}
        selected={false}
        task={baseTask}
      />,
    );
    expect(
      screen.getByText("超时", { selector: '[data-slot="history-task-status"]' }),
    ).toBeInTheDocument();
    expect(screen.getByText("耗时 1m23s")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("等待首帧超出时限");
    await userEvent.click(screen.getByRole("button", { name: "↻ 重试" }));
    expect(onRetry).toHaveBeenCalledWith(baseTask);
  });
});
