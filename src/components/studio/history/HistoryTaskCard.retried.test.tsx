import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HistoryTaskCard } from "./HistoryTaskCard";
import type { TaskItem } from "./history-types";

afterEach(cleanup);

const retriedTask: TaskItem = {
  id: "t-old",
  type: "T2I",
  workflowName: "测试工作流",
  modelName: "minimax_h3",
  status: "FAILED",
  prompt: "一只猫",
  createdAt: "2027-01-01T00:00:00.000Z",
  cover: null,
  error: "失败",
  retriedAt: "2027-01-01T00:01:00.000Z",
  retriedTaskId: "t-new",
};

describe("HistoryTaskCard 已重试状态", () => {
  it("显示关联新任务入口、可打开新任务详情，并禁用再次重试", async () => {
    const onOpenDetail = vi.fn();
    const onRetry = vi.fn();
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
        onRetry={onRetry}
        onToggleSelected={vi.fn()}
        progress={0}
        retrying={false}
        selected={false}
        task={retriedTask}
      />,
    );

    const retryButton = screen.getByRole("button", { name: "↻ 重试" });
    expect(retryButton).toHaveProperty("disabled", true);
    await userEvent.click(retryButton);
    expect(onRetry).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "已重试，查看新任务 t-new" }));
    expect(onOpenDetail).toHaveBeenCalledWith("t-new");
  });
});
