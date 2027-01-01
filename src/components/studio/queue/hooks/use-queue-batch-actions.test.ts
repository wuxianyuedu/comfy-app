import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ItemAction, ItemActionScope } from "~/components/ui/use-item-action";
import type { QueueRow } from "../queue-monitor-config";
import { useQueueBatchActions } from "./use-queue-batch-actions";

afterEach(cleanup);

function row(over: Partial<QueueRow> & Pick<QueueRow, "id" | "status">): QueueRow {
  const { id, status, ...rest } = over;
  return {
    id,
    type: "IMAGE",
    workflowName: `工作流 ${id}`,
    modelName: null,
    status,
    prompt: `提示词 ${id}`,
    createdAt: new Date("2027-01-01T00:00:00Z"),
    finishedAt: new Date("2027-01-01T00:01:00Z"),
    claimedAt: new Date("2027-01-01T00:00:10Z"),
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
    ...rest,
  };
}

async function runImmediate<T>(_id: ItemActionScope, fn: () => Promise<T>): Promise<T | undefined> {
  return fn();
}

function batchProps(
  rows: Array<QueueRow>,
  overrides: {
    report?: ReturnType<typeof vi.fn<(kind: "ok" | "err", detail: string) => void>>;
    retryMutate?: ReturnType<typeof vi.fn<(input: { id: string }) => Promise<unknown>>>;
  } = {},
) {
  const action: ItemAction = {
    anyBusy: false,
    busyId: null,
    clear: vi.fn(),
    isBusy: () => false,
    run: runImmediate,
  };
  const refresh = vi.fn<(showFeedback?: boolean) => void>();
  const report = overrides.report ?? vi.fn<(kind: "ok" | "err", detail: string) => void>();
  const retryMutate =
    overrides.retryMutate ??
    vi.fn((input: { id: string }) => Promise.resolve({ id: input.id, ok: true }));
  return {
    refresh,
    report,
    retryMutate,
    props: {
      action,
      loadedRows: rows,
      refresh,
      reorderM: {
        mutateAsync: vi.fn((_args: { id: string; targetPosition?: number }) => Promise.resolve()),
      },
      report,
      retryM: { mutateAsync: retryMutate },
    },
  };
}

describe("useQueueBatchActions 已重试排除", () => {
  it("批量重试计数与执行都排除已重试过的失败/超时行", async () => {
    const rows = [
      row({
        id: "retried",
        status: "FAILED",
        retriedAt: "2027-01-01T00:00:00.000Z",
        retriedTaskId: "task-new",
      }),
      row({ id: "failed", status: "FAILED" }),
      row({ id: "timeout", status: "TIMEOUT" }),
    ];
    const { props, report, retryMutate, refresh } = batchProps(rows);
    const { result } = renderHook(() => useQueueBatchActions(props));

    act(() => {
      for (const item of rows) {
        result.current.toggleSelect(item.id);
      }
    });

    expect(result.current.selectedSet.size).toBe(3);
    expect(result.current.selectedFailedCount).toBe(2);

    await act(async () => {
      await result.current.batchRetryFailed();
    });

    expect(retryMutate.mock.calls.map((call) => call[0].id).sort()).toEqual(["failed", "timeout"]);
    expect(report).toHaveBeenCalledWith("ok", "批量重试完成：成功 2 条，失败 0 条");
    expect(refresh).toHaveBeenCalled();
  });

  it("只选中已重试行时没有可重试失败任务，不发起重试", async () => {
    const rows = [
      row({
        id: "retried",
        status: "FAILED",
        retriedAt: "2027-01-01T00:00:00.000Z",
        retriedTaskId: "task-new",
      }),
    ];
    const { props, report, retryMutate } = batchProps(rows);
    const { result } = renderHook(() => useQueueBatchActions(props));

    act(() => {
      result.current.toggleSelect("retried");
    });
    expect(result.current.selectedFailedCount).toBe(0);

    await act(async () => {
      await result.current.batchRetryFailed();
    });

    expect(retryMutate).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(
      "err",
      "没有可重试的失败任务（请勾选尚未重试过的失败/超时任务）",
    );
  });
});
