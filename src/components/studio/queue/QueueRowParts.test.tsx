/* 队列单行（QueueRowLine）的 TIMEOUT 分支：超时行视同失败行，
 * 显示「超时」与原因，并给出单条重试；已取消行不给出单条重试。 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QueueRowLine } from "./QueueRowParts";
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
    ...over,
  };
}

describe("QueueRowLine 超时终态分支", () => {
  it("TIMEOUT 行给出「超时」状态、错误原因与单条重试", async () => {
    const retry = vi.fn();
    const timedOut = makeRow({ id: "t-timeout", status: "TIMEOUT", error: "等待首帧超时" });
    render(
      <QueueRowLine
        isBusy={() => false}
        onCancel={vi.fn()}
        onCopy={vi.fn()}
        onMoveUp={vi.fn()}
        onOpenFolder={vi.fn()}
        onOpenLog={vi.fn()}
        onRetry={retry}
        paramRows={[]}
        paramsExpanded={false}
        paramsLoading={false}
        row={timedOut}
      />,
    );
    expect(screen.getByText("超时")).toBeInTheDocument();
    expect(screen.getByText("等待首帧超时")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /重试这一条失败任务/ }));
    expect(retry).toHaveBeenCalledWith(timedOut);
  });

  it("CANCELLED 行不给出单条重试（与服务端重试判据一致）", () => {
    render(
      <QueueRowLine
        isBusy={() => false}
        onCancel={vi.fn()}
        onCopy={vi.fn()}
        onMoveUp={vi.fn()}
        onOpenFolder={vi.fn()}
        onOpenLog={vi.fn()}
        onRetry={vi.fn()}
        paramRows={[]}
        paramsExpanded={false}
        paramsLoading={false}
        row={makeRow({ id: "t-cancelled", status: "CANCELLED" })}
      />,
    );
    expect(screen.getByText("已取消")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /重试这一条失败任务/ })).toBeNull();
  });
});
