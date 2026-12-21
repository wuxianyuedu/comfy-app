import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { ComfyQueueView } from "~/components/studio/hooks/use-comfy-queue";
import type * as ComfyQueueModule from "~/components/studio/hooks/use-comfy-queue";
import type { ComfyRunningTask } from "~/lib/comfyui/queue-status-types";
import type { ExitConfirmRequest } from "~/lib/shell/exit-guard";

const queueMock = vi.hoisted(() => vi.fn<() => ComfyQueueView>());
const reportMock = vi.hoisted(() => vi.fn());
const ackMock = vi.hoisted(() => vi.fn());
const confirmMock = vi.hoisted(() => vi.fn());
const cancelMock = vi.hoisted(() => vi.fn());
const onRequestedMock = vi.hoisted(() => vi.fn());

vi.mock("~/components/studio/hooks/use-comfy-queue", async (importOriginal) => {
  const actual = await importOriginal<typeof ComfyQueueModule>();
  return {
    ...actual,
    useComfyQueue: queueMock,
  };
});

vi.mock("~/lib/shell/desktop-shell-client", () => ({
  isDesktopShell: () => true,
}));

vi.mock("~/lib/shell/exit-guard-client", () => ({
  EXIT_CONFIRM_REQUESTED_EVENT: "shell:exit-confirm-requested",
  reportActiveTaskCount: reportMock,
  ackExitConfirm: ackMock,
  confirmExit: confirmMock,
  cancelExit: cancelMock,
  onExitConfirmRequested: onRequestedMock,
}));

import { ExitConfirmGuard } from "./ExitConfirmGuard";

const RUNNING: ComfyRunningTask = {
  model: "flux",
  nodeType: "KSampler",
  progress: 10,
  progressMax: 20,
  progressValue: 10,
  startedAt: 1,
  taskId: "task-1",
  workflowName: "生图流程",
};

let emit: ((request: ExitConfirmRequest) => void) | undefined;

beforeEach(() => {
  emit = undefined;
  reportMock.mockResolvedValue(true);
  ackMock.mockResolvedValue(true);
  confirmMock.mockResolvedValue(true);
  cancelMock.mockResolvedValue(true);
  onRequestedMock.mockImplementation((handler: (request: ExitConfirmRequest) => void) => {
    emit = handler;
    return Promise.resolve(() => undefined);
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function view(over: Partial<ComfyQueueView> = {}): ComfyQueueView {
  return {
    online: true,
    comfy: { running: 0, pending: 0 },
    running: null,
    queued: 0,
    elapsedMs: null,
    syncedAt: null,
    ...over,
  };
}

function renderGuard(v: ComfyQueueView) {
  queueMock.mockReturnValue(v);
  return render(<ExitConfirmGuard />);
}

async function emitRequest(request: ExitConfirmRequest) {
  await expect.poll(() => onRequestedMock.mock.calls.length).toBeGreaterThan(0);
  act(() => {
    emit?.(request);
  });
}

async function expectReportedCount(expected: number) {
  await expect.poll(() => reportMock.mock.calls.length).toBeGreaterThan(0);
  expect(reportMock).toHaveBeenCalledWith(expected);
}

async function expectDialogClosed() {
  await expect.poll(() => screen.queryByRole("dialog") === null).toBe(true);
}

describe("ExitConfirmGuard", () => {
  it("空闲（在跑 0）时上报 0 且不弹框", async () => {
    renderGuard(view());
    await expectReportedCount(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("有任务在跑时上报在跑任务数（running 1 + queued 2 + comfy.pending 1 = 4）", async () => {
    renderGuard(view({ running: RUNNING, queued: 2, comfy: { running: 1, pending: 1 } }));
    await expectReportedCount(4);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("收到壳的退出确认事件：先回声（ack seq），再弹出带任务数的确认框", async () => {
    renderGuard(view({ running: RUNNING, queued: 1 }));
    await emitRequest({ seq: 5, runningTasks: 2, source: "window-close" });

    expect(await screen.findByText("仍有任务在运行，确定退出？")).toBeInTheDocument();
    expect(
      screen.getByText(/还有 2 个任务正在运行或排队。现在退出会中断正在执行的任务/),
    ).toBeInTheDocument();
    expect(ackMock).toHaveBeenCalledWith(5);
    expect(screen.getByRole("button", { name: "仍然退出" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "继续运行" })).toBeInTheDocument();
  });

  it("点「仍然退出」→ 调 confirmExit 并关掉确认框", async () => {
    const user = userEvent.setup();
    renderGuard(view({ running: RUNNING }));
    await emitRequest({ seq: 1, runningTasks: 1, source: "tray-quit" });

    await user.click(await screen.findByRole("button", { name: "仍然退出" }));

    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(cancelMock).not.toHaveBeenCalled();
    await expectDialogClosed();
  });

  it("点「继续运行」→ 只调 cancelExit（不退出）并关掉确认框", async () => {
    const user = userEvent.setup();
    renderGuard(view({ running: RUNNING }));
    await emitRequest({ seq: 1, runningTasks: 1, source: "window-close" });

    await user.click(await screen.findByRole("button", { name: "继续运行" }));

    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(confirmMock).not.toHaveBeenCalled();
    await expectDialogClosed();
  });

  it("弹框期间任务跑完（在跑数归零）→ 自动收起并撤回壳侧挂起，不调 confirmExit", async () => {
    const { rerender } = renderGuard(view({ running: RUNNING, queued: 1 }));
    await emitRequest({ seq: 9, runningTasks: 2, source: "window-close" });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    queueMock.mockReturnValue(view());
    rerender(<ExitConfirmGuard />);

    await expectDialogClosed();
    expect(cancelMock).toHaveBeenCalled();
    expect(confirmMock).not.toHaveBeenCalled();
  });
});
