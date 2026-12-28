import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { QueueFloatingPanel } from "./QueueFloatingPanel";
import type { ComfyQueueView } from "../hooks/use-comfy-queue";
import type * as ComfyQueueModule from "../hooks/use-comfy-queue";
import type { ComfyStatusViewModel } from "~/components/studio/hooks/use-comfy-readiness";
import { COMFYUI_SHELL_TAB_ID } from "~/lib/shell/comfyui-view-switch";
import { MAIN_TAB_ID } from "~/lib/shell/shell-tabs-store";

type ShellTabState = { activeTabId: string };

const queueMock = vi.hoisted(() => vi.fn());
const readinessMock = vi.hoisted(() => vi.fn());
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

vi.mock("~/components/studio/hooks/use-comfy-readiness", () => ({
  useComfyReadiness: readinessMock,
}));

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

const GIB = 1024 * 1024 * 1024;

function resources(over: Partial<ComfyStatusViewModel> = {}): ComfyStatusViewModel {
  return {
    connecting: false,
    cpuPct: 32,
    cudaVram: { pct: 25, total: 8 * GIB, used: 2 * GIB },
    degradedNote: null,
    online: true,
    ram: { pct: 50, total: 32 * GIB, used: 16 * GIB },
    smiVram: null,
    stale: false,
    stats: null,
    ...over,
  };
}

function renderPanel(
  v: ComfyQueueView = view(),
  activeTabId = MAIN_TAB_ID,
  resourceView: ComfyStatusViewModel = resources(),
) {
  queueMock.mockReturnValue(v);
  readinessMock.mockReturnValue(resourceView);
  shellTabMock.mockImplementation((selector: (s: { activeTabId: string }) => unknown) =>
    selector({ activeTabId }),
  );
  return render(<QueueFloatingPanel />);
}

describe("QueueFloatingPanel", () => {
  it("空闲时显示简单状态，点开可看总控详情", async () => {
    const user = userEvent.setup();
    renderPanel(view());

    expect(screen.getByRole("button", { name: "执行总控：空闲 CPU 32%" })).toBeInTheDocument();
    expect(screen.getByText("CPU 32%")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "执行总控：空闲 CPU 32%" }));

    expect(screen.getByText("执行总控")).toBeInTheDocument();
    expect(screen.getByText("系统资源")).toBeInTheDocument();
    expect(screen.getAllByText("CPU 32%")).toHaveLength(2);
    expect(screen.getByText(/显存·ComfyUI/)).toBeInTheDocument();
    expect(screen.getByText(/内存/)).toBeInTheDocument();
    expect(screen.getByText("当前没有正在执行或排队中的任务。")).toBeInTheDocument();
  });

  it("CPU 不可采样时显示占位符而不是伪造 0%", () => {
    renderPanel(view(), MAIN_TAB_ID, resources({ cpuPct: null }));
    expect(screen.getByText("CPU —")).toBeInTheDocument();
  });

  it("ComfyUI 里只有外部任务时：按钮与胶囊提示，长说明改为悬停显示不常驻", async () => {
    const user = userEvent.setup();
    renderPanel(
      view({
        comfy: { running: 1, pending: 0 },
        external: 1,
      }),
    );

    const button = screen.getByRole("button", { name: "执行总控：外部任务 1 CPU 32%" });
    await user.click(button);
    const badge = screen.getAllByText("外部任务 1").at(-1)!;
    /* 长说明不再常驻占浮窗空间 */
    expect(screen.queryByText(/ComfyUI 里有外部任务/)).not.toBeInTheDocument();
    /* 悬停「外部任务 1」胶囊才展开完整说明 */
    await user.hover(badge);
    expect(await screen.findByText(/ComfyUI 里有外部任务/)).toBeInTheDocument();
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

    expect(
      screen.getByRole("button", { name: "执行总控：运行中 · 排队 3 CPU 32%" }),
    ).toBeInTheDocument();
  });

  it("ComfyUI 网页页签时仍显示执行总控", () => {
    renderPanel(view(), COMFYUI_SHELL_TAB_ID);

    expect(screen.getByRole("button", { name: "执行总控：空闲 CPU 32%" })).toBeInTheDocument();
  });

  it("其它非主应用页签时隐藏悬浮入口", () => {
    renderPanel(view(), "other:tab-1");

    expect(screen.queryByRole("button", { name: /执行总控/ })).not.toBeInTheDocument();
  });

  it("入口停在页面 chrome 档，低于模态与 Toast（#5914）", () => {
    const { container } = renderPanel(view());
    const root = container.firstElementChild;
    expect(root?.className).toContain("z-canvas-max");
    expect(root?.className).not.toContain("z-toast");
  });

  it("入口可拖动摆位（#6290）：根节点带拖动手柄形态", () => {
    const { container } = renderPanel(view());
    const root = container.firstElementChild;
    // useDraggablePosition 的落点走内联 style（right/bottom），不再写死 right-4 bottom-10。
    expect(root?.className).toContain("cursor-grab");
    expect(root?.className).toContain("touch-none");
    expect(root?.className).toContain("fixed");
    expect(container.innerHTML).not.toContain("right-4");
    expect(container.innerHTML).not.toContain("bottom-10");
  });
});
