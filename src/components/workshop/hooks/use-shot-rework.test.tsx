import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

import { useShotRework } from "./use-shot-rework";
import type { Shot } from "~/lib/workshop/types";

type BuildResult = {
  input: Record<string, unknown>;
  unmatched: Array<unknown>;
  warnings: Array<string>;
};
const buildMock = vi.fn<(...args: Array<unknown>) => Promise<BuildResult>>();
const startMock = vi.fn<(...args: Array<unknown>) => Promise<string>>();
const prepareMock = vi.fn<(...args: Array<unknown>) => Promise<string>>();

vi.mock("~/lib/workshop/generation-client", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    LOCAL_TASK_TIMEOUT_MS: 1000,
    buildLibraryWorkflowInput: (...args: Array<unknown>): Promise<BuildResult> =>
      buildMock(...args),
    prepareLocalInputImage: (...args: Array<unknown>): Promise<string> => prepareMock(...args),
    startLocalGenerate: (...args: Array<unknown>): Promise<string> => startMock(...args),
    withGenerationAttribution: (input: unknown) => input,
    observeTaskUntilSettled: (handlers: {
      onOutput?: (out: { kind: string; url: string }) => void;
      onSettled: (r: { ok: boolean }) => void;
    }) => {
      handlers.onOutput?.({ kind: "image", url: "/api/generated/new.png" });
      handlers.onSettled({ ok: true });
    },
  };
});

vi.mock("~/lib/workshop/generation-client-workflows", () => ({
  fetchWorkshopWorkflows: vi.fn(() =>
    Promise.resolve([
      {
        category: "image",
        id: "wf-inpaint",
        modes: ["T2I", "Inpaint"],
        name: "重绘",
        source: "disk",
      },
      { category: "image", id: "wf-up", modes: ["T2I", "Upscale"], name: "放大", source: "disk" },
    ]),
  ),
}));

vi.mock("../shot-rework-mask", () => ({
  buildMaskPngDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,mask")),
}));

vi.mock("~/lib/workshop/controlled-rework-store", () => ({
  recordReworkVersion: vi.fn(() => true),
}));

vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    llm: {
      modeContractsGet: {
        query: vi.fn(() =>
          Promise.resolve({
            contracts: [
              {
                customInputs: [{ id: "custom-image-1", kind: "image", label: "蒙版" }],
                inputs: ["prompt", "reference-image", "custom-image-1"],
                mode: "INPAINT",
              },
            ],
          }),
        ),
      },
    },
  },
}));

const shot: Shot = {
  id: "shot-1",
  index: 1,
  sceneId: "scene-1",
  sceneHeading: "场景1",
  shotType: "medium",
  description: "",
  characterIds: [],
  prompt: "原提示词",
  negativePrompt: "",
  params: {},
  status: "done",
  taskId: "task-orig",
  imageUrl: "/api/generated/orig.png",
};

describe("useShotRework", () => {
  beforeEach(() => {
    buildMock.mockReset();
    startMock.mockReset();
    prepareMock.mockReset();
    buildMock.mockResolvedValue({
      input: { workflow: "wf-inpaint", prompt: "改" },
      unmatched: [],
      warnings: [],
    });
    startMock.mockResolvedValue("task-new");
    prepareMock.mockResolvedValueOnce("source-file").mockResolvedValueOnce("mask-file");
  });
  afterEach(() => {
    cleanup();
  });

  it("局部重绘的新任务带 parentId / 蒙版参数，并记录镜头重跑历史", async () => {
    const patches: Array<Partial<Shot>> = [];
    const { result } = renderHook(() =>
      useShotRework({
        patchShot: (_id, patch) => {
          patches.push(patch);
        },
        projectId: "proj-1",
      }),
    );
    await waitFor(() => {
      expect(result.current.workflowsLoading).toBe(false);
    });
    const region = { height: 0.25, width: 0.5, x: 0.1, y: 0.2 };
    const outcome = await result.current.reworkShot(shot, "local-redraw", {
      prompt: "把背景换成夜景",
      region,
    });
    expect(outcome).toEqual({ ok: true, taskId: "task-new" });
    expect(buildMock).toHaveBeenCalledWith(
      "wf-inpaint",
      expect.objectContaining({
        custom: { "custom-image-1": "mask-file" },
        prompt: "把背景换成夜景",
        referenceImages: ["source-file"],
      }),
      "Inpaint",
    );
    const input = startMock.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      mask: "mask-file",
      maskRegion: region,
      parentId: "task-orig",
      prompt: "把背景换成夜景",
      reworkKind: "local-redraw",
      sourceImage: "/api/generated/orig.png",
    });
    const historyPatch = patches.find((patch) => Array.isArray(patch.reworkHistory));
    expect(historyPatch?.reworkHistory?.[0]).toMatchObject({
      kind: "local-redraw",
      mask: "mask-file",
      parentTaskId: "task-orig",
      taskId: "task-new",
    });
    expect(historyPatch?.reworkHistory?.[0]?.upscaleFactor).toBeUndefined();
  });

  it("放大 4× 的新任务带 parentId 与 upscaleFactor，不生成蒙版", async () => {
    buildMock.mockResolvedValue({
      input: { workflow: "wf-up", prompt: "原提示词" },
      unmatched: [],
      warnings: [],
    });
    prepareMock.mockReset();
    prepareMock.mockResolvedValue("source-file");
    const { result } = renderHook(() =>
      useShotRework({ patchShot: () => undefined, projectId: "proj-1" }),
    );
    await waitFor(() => {
      expect(result.current.workflowsLoading).toBe(false);
    });
    const outcome = await result.current.reworkShot(shot, "upscale", { factor: 4 });
    expect(outcome.ok).toBe(true);
    expect(buildMock).toHaveBeenCalledWith(
      "wf-up",
      expect.objectContaining({ referenceImages: ["source-file"] }),
      "Upscale",
    );
    const input = startMock.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      parentId: "task-orig",
      reworkKind: "upscale",
      sourceImage: "/api/generated/orig.png",
      upscaleFactor: 4,
    });
    expect(input).not.toHaveProperty("mask");
  });
});
