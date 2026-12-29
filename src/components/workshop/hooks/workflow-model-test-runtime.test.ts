import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskWatchHandlers, WorkshopWorkflowOption } from "~/lib/workshop/generation-client";
import { runWorkflowModelTest } from "./workflow-model-test";

const buildLibraryWorkflowInputMock = vi.fn<(...args: Array<unknown>) => Promise<unknown>>();
const cancelLocalTaskMock = vi.fn<(taskId: string) => Promise<void>>();
const fetchTaskSnapshotMock =
  vi.fn<(...args: Array<unknown>) => Promise<{ seed?: string } | null>>();
const prepareLocalInputImageMock = vi.fn<(url: string) => Promise<string>>();
const startLocalGenerateMock = vi.fn<(input: unknown) => Promise<string>>();
const watchTaskMock = vi.fn<(taskId: string, handlers: TaskWatchHandlers) => () => void>();

vi.mock("~/lib/workshop/generation-client", () => ({
  buildLibraryWorkflowInput: (...args: Array<unknown>) => buildLibraryWorkflowInputMock(...args),
  cancelLocalTask: (taskId: string) => cancelLocalTaskMock(taskId),
  fetchTaskSnapshot: (...args: Array<unknown>) => fetchTaskSnapshotMock(...args),
  LOCAL_TASK_TIMEOUT_MS: 30 * 60 * 1000,
  prepareLocalInputImage: (url: string) => prepareLocalInputImageMock(url),
  startLocalGenerate: (input: unknown) => startLocalGenerateMock(input),
  watchTask: (taskId: string, handlers: TaskWatchHandlers) => watchTaskMock(taskId, handlers),
}));

const IMAGE_WORKFLOW: WorkshopWorkflowOption = {
  category: "image",
  encapsulationReady: true,
  id: "wf-image",
  modelTags: ["Workflow Image"],
  modes: ["T2I"],
  name: "图片工作流",
  source: "disk",
  taskType: "T2I",
};

const VIDEO_WORKFLOW: WorkshopWorkflowOption = {
  category: "video",
  encapsulationReady: true,
  id: "wf-video",
  modelTags: ["Workflow Video"],
  modes: ["T2V"],
  name: "视频工作流",
  source: "disk",
  taskType: "T2V",
};

function builtInput() {
  return {
    input: { workflow: "wf-image", workflowInputs: [] },
    mode: "T2I",
    modes: ["T2I"],
    unmatched: [],
    usesFirstFrame: false,
    usesLastFrame: false,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  buildLibraryWorkflowInputMock.mockReset().mockResolvedValue(builtInput());
  cancelLocalTaskMock.mockReset().mockResolvedValue(undefined);
  fetchTaskSnapshotMock.mockReset().mockResolvedValue(null);
  prepareLocalInputImageMock.mockReset();
  startLocalGenerateMock.mockReset().mockResolvedValue("task-ok");
  watchTaskMock.mockReset().mockImplementation(() => () => undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runWorkflowModelTest：超时与上传失败", () => {
  it("30 分钟超时后退订并取消服务端任务，不把任务留在队列里", async () => {
    const closer = vi.fn();
    watchTaskMock.mockImplementation(() => closer);
    const signal = new AbortController().signal;
    const promise = runWorkflowModelTest({
      kind: "image",
      mode: "T2I",
      onDebug: vi.fn(),
      referenceImages: [],
      signal,
      values: { prompt: "超时测试" },
      workflow: IMAGE_WORKFLOW,
    });
    const settled = promise.then(
      () => "resolved" as const,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(startLocalGenerateMock).toHaveBeenCalledTimes(1);
    expect(watchTaskMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30 * 60 * 1000 + 10);
    const error = await settled;
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) {
      throw new Error("expected rejection with Error");
    }
    expect(error.message).toContain("超时");
    expect(closer).toHaveBeenCalledTimes(1);
    expect(cancelLocalTaskMock).toHaveBeenCalledWith("task-ok");
  });

  it("首帧上传失败时立即中止，不组装输入也不发起任务", async () => {
    prepareLocalInputImageMock.mockRejectedValue(new Error("read failed"));
    const signal = new AbortController().signal;
    await expect(
      runWorkflowModelTest({
        firstFrameDataUrl: "data:image/png;base64,frame",
        kind: "video",
        mode: "T2V",
        onDebug: vi.fn(),
        referenceImages: [],
        signal,
        values: { prompt: "首帧测试" },
        workflow: VIDEO_WORKFLOW,
      }),
    ).rejects.toThrow("首帧图上传失败");
    expect(buildLibraryWorkflowInputMock).not.toHaveBeenCalled();
    expect(startLocalGenerateMock).not.toHaveBeenCalled();
  });

  it("必填参考图上传失败时中止，不发起任务并点名失败张数", async () => {
    prepareLocalInputImageMock
      .mockResolvedValueOnce("ok-1.png")
      .mockRejectedValueOnce(new Error("upload failed"));
    const signal = new AbortController().signal;
    await expect(
      runWorkflowModelTest({
        kind: "image",
        mode: "T2I",
        onDebug: vi.fn(),
        referenceImages: ["data:image/png;base64,one", "data:image/png;base64,two"],
        requiredInputKeys: ["image"],
        signal,
        values: { prompt: "必填参考图" },
        workflow: IMAGE_WORKFLOW,
      }),
    ).rejects.toThrow("必填参考图上传失败（第 2 张）");
    expect(buildLibraryWorkflowInputMock).not.toHaveBeenCalled();
    expect(startLocalGenerateMock).not.toHaveBeenCalled();
  });

  it("非必填参考图上传失败时给出显眼提示，并用已上传的图片继续生成", async () => {
    prepareLocalInputImageMock
      .mockRejectedValueOnce(new Error("upload failed"))
      .mockResolvedValueOnce("ok-2.png");
    const onNotice = vi.fn();
    startLocalGenerateMock.mockResolvedValue("task-partial");
    watchTaskMock.mockImplementation((_taskId, handlers) => {
      handlers.onOutput?.({ kind: "image", url: "https://img.example/partial.png" });
      handlers.onSettled({ ok: true });
      return () => undefined;
    });
    const signal = new AbortController().signal;
    const result = await runWorkflowModelTest({
      kind: "image",
      mode: "T2I",
      onDebug: vi.fn(),
      onNotice,
      referenceImages: ["data:image/png;base64,bad", "data:image/png;base64,good"],
      signal,
      values: { prompt: "可选参考图" },
      workflow: IMAGE_WORKFLOW,
    });
    expect(result).toEqual({ kind: "image", url: "https://img.example/partial.png" });
    expect(buildLibraryWorkflowInputMock).toHaveBeenCalledWith(
      "wf-image",
      expect.objectContaining({ referenceImages: ["ok-2.png"] }),
      "T2I",
      undefined,
    );
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("第 1 张"));
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("结果可能与预期不符"));
  });
});
