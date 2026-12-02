import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { QueueFloatingPanel } from "./QueueFloatingPanel";
import type { ComfyQueueView } from "../hooks/use-comfy-queue";
import type * as ComfyQueueModule from "../hooks/use-comfy-queue";
import { MAIN_TAB_ID } from "~/lib/shell/shell-tabs-store";

type ShellTabState = { activeTabId: string };

const queueMock = vi.hoisted(() => vi.fn());
const shellTabMock = vi.hoisted(() =>
  vi.fn<(selector: (s: ShellTabState) => unknown) => unknown>(),
);

vi.mock("../hooks/use-comfy-queue", async (importOriginal) => {
  const actual = await importOriginal<typeof ComfyQueueModule>();
  return {
    ...actual,
    useComfyQueue: queueMock,
  };
});

vi.mock("~/lib/shell/shell-tabs-store", () => ({
  MAIN_TAB_ID: "main",
  useShellTabs: (selector: (s: ShellTabState) => unknown) => shellTabMock(selector),
}));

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

function renderPanel(v: ComfyQueueView = view(), activeTabId = MAIN_TAB_ID) {
  queueMock.mockReturnValue(v);
  shellTabMock.mockImplementation((selector: (s: { activeTabId: string }) => unknown) =>
    selector({ activeTabId }),
  );
  return render(<QueueFloatingPanel />);
}

describe("QueueFloatingPanel", () => {
  it("空闲时显示简单状态，点开可看总控详情", async () => {
    const user = userEvent.setup();
    renderPanel(view());

    expect(screen.getByRole("button", { name: "执行总控：空闲" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "执行总控：空闲" }));

    expect(screen.getByText("执行总控")).toBeInTheDocument();
    expect(screen.getByText("当前没有正在执行或排队中的任务。")).toBeInTheDocument();
  });

  it("运行中时按钮显示运行状态与排队数", () => {
    renderPanel(
      view({
        running: {
          taskId: "task-1",
          workflowName: "生图流程",
          model: "flux",
          progress: 42,
          progressMax: 100,
          progressValue: 42,
          nodeType: "KSampler",
          startedAt: 1,
        },
        queued: 2,
        comfy: { running: 1, pending: 1 },
        elapsedMs: 12_000,
      }),
    );

    expect(screen.getByRole("button", { name: "执行总控：运行中 · 排队 3" })).toBeInTheDocument();
  });

  it("非主应用页签时隐藏悬浮入口", () => {
    renderPanel(view(), "comfyui:tab-1");

    expect(screen.queryByRole("button", { name: /执行总控/ })).not.toBeInTheDocument();
  });
});
