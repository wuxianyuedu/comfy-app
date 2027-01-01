/* 最近结果表格的显式 TIMEOUT 终态：超时行显示「超时」与原因，并给出单条重试；
 * 已取消行不给出单条重试。独立成文件以遵守容器测试的收缩棘轮。 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RecentResultsTable } from "./RecentResultsTable";
import type { QueueRow } from "./queue-monitor-config";

afterEach(cleanup);

function makeRow(over: Partial<QueueRow> & Pick<QueueRow, "id" | "status">): QueueRow {
  return {
    type: "IMAGE",
    workflowName: `工作流 ${over.id}`,
    modelName: null,
    prompt: `提示词 ${over.id}`,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    finishedAt: new Date("2026-01-01T00:01:00Z"),
    claimedAt: new Date("2026-01-01T00:00:10Z"),
    queuePosition: null,
    cover: null,
    coverHeight: null,
    coverWidth: null,
    outputCount: 1,
    checkpoint: null,
    referenceImages: [],
    sizeText: null,
    durationText: null,
    videoPath: null,
    mediaType: "image",
    projectId: null,
    progress: 100,
    error: null,
    retriedAt: null,
    retriedTaskId: null,
    ...over,
  };
}

describe("RecentResultsTable TIMEOUT 终态", () => {
  it("TIMEOUT 行视同失败：显示超时状态与原因，单条重试直连 onRetry", async () => {
    const retry = vi.fn();
    const timedOut = makeRow({ id: "t-timeout", status: "TIMEOUT", error: "等待首帧超出时限" });
    render(
      <RecentResultsTable
        expandedId={null}
        isBusy={() => false}
        onCancel={vi.fn()}
        onCopy={vi.fn()}
        onOpenFolder={vi.fn()}
        onOpenLog={vi.fn()}
        onRetry={retry}
        paramRows={[]}
        paramsLoading={false}
        rows={[timedOut]}
        selectedIds={new Set()}
      />,
    );
    expect(screen.getByText("超时")).toBeInTheDocument();
    expect(screen.getByText("等待首帧超出时限")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /重试这一条失败任务/ }));
    expect(retry).toHaveBeenCalledWith(timedOut);
  });

  it("CANCELLED 行不给出单条重试", () => {
    render(
      <RecentResultsTable
        expandedId={null}
        isBusy={() => false}
        onCancel={vi.fn()}
        onCopy={vi.fn()}
        onOpenFolder={vi.fn()}
        onOpenLog={vi.fn()}
        onRetry={vi.fn()}
        paramRows={[]}
        paramsLoading={false}
        rows={[makeRow({ id: "t-cancelled", status: "CANCELLED" })]}
        selectedIds={new Set()}
      />,
    );
    expect(screen.getByText("已取消")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /重试这一条失败任务/ })).toBeNull();
  });

  it("已重试行禁用单条重试，并可打开关联新任务", async () => {
    const retry = vi.fn();
    const openLog = vi.fn();
    render(
      <RecentResultsTable
        expandedId={null}
        isBusy={() => false}
        onCancel={vi.fn()}
        onCopy={vi.fn()}
        onOpenFolder={vi.fn()}
        onOpenLog={openLog}
        onRetry={retry}
        paramRows={[]}
        paramsLoading={false}
        rows={[
          makeRow({
            id: "t-retried",
            status: "FAILED",
            retriedAt: "2027-01-01T00:00:00.000Z",
            retriedTaskId: "t-new",
          }),
        ]}
        selectedIds={new Set()}
      />,
    );
    const retryButton = screen.getByRole("button", { name: "该任务已重试过" });
    expect(retryButton).toHaveProperty("disabled", true);
    await userEvent.click(retryButton);
    expect(retry).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "已重试，查看新任务 t-new" }));
    expect(openLog).toHaveBeenCalledWith({
      id: "t-new",
      status: "QUEUED",
      workflowName: "工作流 t-retried",
    });
  });
});
