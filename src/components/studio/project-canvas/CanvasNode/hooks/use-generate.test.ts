/* 画布节点挂载对账的终态收口：陈旧 status="running" 的任务在服务端已 TIMEOUT 时，
 * 节点必须从 running 收口到 error（默认文案「生成超时」），不能永远停在「生成中…」。 */
import { cleanup, renderHook } from "@testing-library/react";
import type { CanvasNodePatch } from "./use-node-patch";
import { afterEach, describe, expect, it, vi } from "vitest";

import { defaultData } from "~/lib/project-canvas/canvas-types";

const detailQueryMock = vi.fn<(args: { id: string }) => Promise<unknown>>();
vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    task: { detail: { query: (args: { id: string }) => detailQueryMock(args) } },
  },
}));

import { useGenerate } from "./use-generate";

afterEach(() => {
  cleanup();
  detailQueryMock.mockReset();
});

function renderReconcile(
  status: "running" | "idle",
  taskId: string,
  patch = vi.fn<(p: CanvasNodePatch) => void>(),
) {
  const data = { ...defaultData("image"), status, taskId };
  const result = renderHook(() =>
    useGenerate({
      d: data,
      getNode: () => undefined,
      id: "node-1",
      patch,
      screenToFlowPosition: (p) => p,
      setEdges: vi.fn(),
      setNodes: vi.fn(),
      wfIO: null,
    }),
  );
  return { ...result, patch };
}

describe("useGenerate 挂载对账（终态收口）", () => {
  it("服务端 TIMEOUT 且没有错误原因时收口为 error，默认文案「生成超时」", async () => {
    detailQueryMock.mockResolvedValue({ status: "TIMEOUT", error: null });
    const { patch } = renderReconcile("running", "task-timeout");

    await expect
      .poll(() => patch.mock.calls.at(0)?.[0])
      .toEqual({
        status: "error",
        error: "生成超时",
        progress: 0,
      });
  });

  it("服务端 TIMEOUT 带错误原因时保留后端原因", async () => {
    detailQueryMock.mockResolvedValue({ status: "TIMEOUT", error: "等待首帧超出 120s" });
    const { patch } = renderReconcile("running", "task-timeout-2");

    await expect
      .poll(() => patch.mock.calls.at(0)?.[0])
      .toEqual({
        status: "error",
        error: "等待首帧超出 120s",
        progress: 0,
      });
  });
});
