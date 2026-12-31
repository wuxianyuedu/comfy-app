/**
 * FR-TM-02 评审包 / 项目包界面动作（hook 层）：导出下载 zip、导入评审意见、
 * 项目整包导出与导入；结果供视图展示，项目包导入后广播刷新项目列表。
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useReviewPackageActions } from "./use-review-package-actions";

type ExportReviewResult = {
  base64: string;
  fileName: string;
  mimeType: string;
  missingAssets: Array<string>;
  size: number;
  summary: { characters: number; frames: number; shots: number };
};
type ImportReviewResult = {
  applied: {
    characterVerdicts: number;
    script: boolean;
    shotRatings: number;
    shotVerdicts: number;
  };
  errors: Array<{ id: string; message: string; section: string }>;
  notes: Array<string>;
  stale: boolean;
  warning: string | null;
};
type ExportProjectResult = {
  assets: number;
  base64: string;
  fileName: string;
  mimeType: string;
  missingAssets: Array<string>;
  size: number;
};
type ImportProjectResult = {
  assetsWritten: number;
  missingAssets: Array<string>;
  name: string;
  projectId: string;
  warnings: Array<string>;
};

const backend = vi.hoisted(() => ({
  exportProject: vi.fn<(input: { projectId: string }) => Promise<ExportProjectResult>>(),
  exportReview: vi.fn<(input: { projectId: string }) => Promise<ExportReviewResult>>(),
  importProject: vi.fn<(input: { zipBase64: string }) => Promise<ImportProjectResult>>(),
  importReview:
    vi.fn<(input: { projectId: string; zipBase64: string }) => Promise<ImportReviewResult>>(),
}));

const io = vi.hoisted(() => ({
  downloadBlob: vi.fn<(blob: Blob, fileName: string) => boolean>(() => true),
  readFileAsDataUrl: vi.fn<(file: File) => Promise<string>>(() =>
    Promise.resolve("data:application/zip;base64,UEsDBA=="),
  ),
}));

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  success: vi.fn(),
}));

const events = vi.hoisted(() => ({ emit: vi.fn() }));

vi.mock("~/components/studio/panels/ToastProvider", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory08(() => toast),
);
vi.mock("~/lib/browser-io", () => ({ downloadBlob: io.downloadBlob }));
vi.mock("~/lib/file-io", () => ({ readFileAsDataUrl: io.readFileAsDataUrl }));
vi.mock("~/lib/app-events", () => ({ emitAppEvent: events.emit }));

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    reviewPackage: {
      exportReviewPackage: {
        mutationOptions: () => ({
          mutationFn: (input: { projectId: string }) => backend.exportReview(input),
        }),
      },
      importReviewPackage: {
        mutationOptions: () => ({
          mutationFn: (input: { projectId: string; zipBase64: string }) =>
            backend.importReview(input),
        }),
      },
      exportProjectPackage: {
        mutationOptions: () => ({
          mutationFn: (input: { projectId: string }) => backend.exportProject(input),
        }),
      },
      importProjectPackage: {
        mutationOptions: () => ({
          mutationFn: (input: { zipBase64: string }) => backend.importProject(input),
        }),
      },
    },
  }),
}));

let queryClient: QueryClient;

function renderActions(projectId = "proj-1") {
  return renderHook(() => useReviewPackageActions(projectId), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  io.downloadBlob.mockReturnValue(true);
  io.downloadBlob.mockClear();
  io.readFileAsDataUrl.mockClear();
  events.emit.mockClear();
  for (const value of Object.values(backend)) {
    value.mockReset();
  }
  toast.error.mockClear();
  toast.info.mockClear();
  toast.success.mockClear();
});

afterEach(cleanup);

describe("useReviewPackageActions", () => {
  it("导出评审包：调用服务端并下载 zip，记录 summary 与缺失产物", async () => {
    const summary = { characters: 2, frames: 3, shots: 5 };
    backend.exportReview.mockResolvedValue({
      base64: "UEsDBA==",
      fileName: "review-proj-1.zip",
      mimeType: "application/zip",
      missingAssets: ["/api/generated/missing.png"],
      size: 12,
      summary,
    });
    const { result } = renderActions();

    await act(async () => {
      await result.current.exportReview();
    });

    expect(backend.exportReview).toHaveBeenCalledWith({ projectId: "proj-1" });
    expect(io.downloadBlob).toHaveBeenCalledTimes(1);
    const downloadCall = io.downloadBlob.mock.calls[0];
    expect(downloadCall?.[0]).toBeInstanceOf(Blob);
    expect(downloadCall?.[1]).toBe("review-proj-1.zip");
    expect(result.current.reviewExport).toEqual({
      fileName: "review-proj-1.zip",
      missingAssets: ["/api/generated/missing.png"],
      size: 12,
      summary,
    });
    expect(result.current.busy).toBe(false);
  });

  it("导入评审意见：上传 zip 并展示 stale 提示、notes 与逐条 errors", async () => {
    backend.importReview.mockResolvedValue({
      applied: { characterVerdicts: 1, script: true, shotRatings: 2, shotVerdicts: 3 },
      errors: [{ id: "shot-9", message: "镜头不存在", section: "shots" }],
      notes: ["剧本评分没有写入通道，已忽略"],
      stale: true,
      warning: "意见对应的是旧版（项目指纹已变化），请核对后再采用",
    });
    const { result } = renderActions();

    await act(async () => {
      await result.current.importReview(new File(["zip"], "review.zip"));
    });

    expect(io.readFileAsDataUrl).toHaveBeenCalledTimes(1);
    expect(backend.importReview).toHaveBeenCalledWith({
      projectId: "proj-1",
      zipBase64: "UEsDBA==",
    });
    expect(result.current.reviewImport).toEqual({
      applied: { characterVerdicts: 1, script: true, shotRatings: 2, shotVerdicts: 3 },
      errors: [{ id: "shot-9", message: "镜头不存在", section: "shots" }],
      notes: ["剧本评分没有写入通道，已忽略"],
      stale: true,
      warning: "意见对应的是旧版（项目指纹已变化），请核对后再采用",
    });
    expect(toast.success).toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it("项目包导出与导入：导入后记录新项目 id 并广播刷新项目列表", async () => {
    backend.exportProject.mockResolvedValue({
      assets: 2,
      base64: "UEsDBA==",
      fileName: "project-proj-1.zip",
      mimeType: "application/zip",
      missingAssets: [],
      size: 16,
    });
    backend.importProject.mockResolvedValue({
      assetsWritten: 2,
      missingAssets: [],
      name: "导入项目",
      projectId: "proj_new123",
      warnings: ["导出时部分产物缺失"],
    });
    const { result } = renderActions();

    await act(async () => {
      await result.current.exportProject();
    });
    expect(io.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "project-proj-1.zip");
    expect(result.current.projectExport).toEqual({
      assets: 2,
      fileName: "project-proj-1.zip",
      missingAssets: [],
      size: 16,
    });

    await act(async () => {
      await result.current.importProject(new File(["zip"], "project.zip"));
    });
    expect(backend.importProject).toHaveBeenCalledWith({ zipBase64: "UEsDBA==" });
    expect(result.current.projectImport).toEqual({
      assetsWritten: 2,
      missingAssets: [],
      name: "导入项目",
      projectId: "proj_new123",
      warnings: ["导出时部分产物缺失"],
    });
    expect(events.emit).toHaveBeenCalledWith("comfyapp:canvas-store-changed", {
      projectId: "proj_new123",
      reason: "hydrate",
    });
  });

  it("下载没有发生时提示错误且不冒充已导出；失败落 toast 并清忙", async () => {
    io.downloadBlob.mockReturnValue(false);
    backend.exportReview.mockResolvedValue({
      base64: "UEsDBA==",
      fileName: "review-proj-1.zip",
      mimeType: "application/zip",
      missingAssets: [],
      size: 1,
      summary: { characters: 0, frames: 0, shots: 0 },
    });
    const { result } = renderActions();

    await act(async () => {
      await result.current.exportReview();
    });
    expect(result.current.reviewExport).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("下载没有开始", "当前环境不支持浏览器下载");

    backend.exportProject.mockRejectedValueOnce(new Error("disk full"));
    await act(async () => {
      await result.current.exportProject();
    });
    expect(toast.error).toHaveBeenCalledWith("导出项目包失败", "导出项目包：disk full");
    expect(result.current.busy).toBe(false);
  });

  it("同步连续调用两次导出只发起一次 mutation（ref 锁）", async () => {
    let resolveExport: ((value: ExportProjectResult) => void) | null = null;
    backend.exportProject.mockReturnValue(
      new Promise((resolve) => {
        resolveExport = resolve;
      }),
    );
    const { result } = renderActions();

    const first = result.current.exportProject();
    const second = result.current.exportProject();
    await act(async () => {
      await Promise.resolve();
    });
    expect(backend.exportProject).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveExport?.({
        assets: 0,
        base64: "UEsDBA==",
        fileName: "project-proj-1.zip",
        mimeType: "application/zip",
        missingAssets: [],
        size: 1,
      });
      await Promise.all([first, second]);
    });
    expect(backend.exportProject).toHaveBeenCalledTimes(1);
  });

  it("同步连续导入两次项目包只读取并提交一次", async () => {
    let resolveRead: ((value: string) => void) | null = null;
    io.readFileAsDataUrl.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRead = resolve;
      }),
    );
    backend.importProject.mockResolvedValue({
      assetsWritten: 0,
      missingAssets: [],
      name: "导入项目",
      projectId: "proj_new123",
      warnings: [],
    });
    const { result } = renderActions();
    const file = new File(["zip"], "project.zip");

    const first = result.current.importProject(file);
    const second = result.current.importProject(file);
    expect(io.readFileAsDataUrl).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRead?.("data:application/zip;base64,UEsDBA==");
      await Promise.all([first, second]);
    });
    expect(backend.importProject).toHaveBeenCalledTimes(1);
  });

  it("结果通知可关闭，发起同类新操作时清掉旧结果", async () => {
    backend.importProject.mockResolvedValue({
      assetsWritten: 0,
      missingAssets: [],
      name: "导入项目",
      projectId: "proj_new123",
      warnings: [],
    });
    const { result } = renderActions();
    await act(async () => {
      await result.current.importProject(new File(["zip"], "project.zip"));
    });
    expect(result.current.projectImport?.projectId).toBe("proj_new123");

    act(() => {
      result.current.clearProjectImport();
    });
    expect(result.current.projectImport).toBeNull();

    backend.exportReview.mockResolvedValue({
      base64: "UEsDBA==",
      fileName: "review-proj-1.zip",
      mimeType: "application/zip",
      missingAssets: [],
      size: 1,
      summary: { characters: 0, frames: 0, shots: 0 },
    });
    await act(async () => {
      await result.current.exportReview();
    });
    expect(result.current.reviewExport).not.toBeNull();
    backend.exportReview.mockResolvedValueOnce({
      base64: "UEsDBA==",
      fileName: "review-proj-1-2.zip",
      mimeType: "application/zip",
      missingAssets: [],
      size: 1,
      summary: { characters: 0, frames: 0, shots: 0 },
    });
    await act(async () => {
      await result.current.exportReview();
    });
    expect(result.current.reviewExport?.fileName).toBe("review-proj-1-2.zip");
  });

  it("没有项目时导出直接提示，不调用服务端", async () => {
    const { result } = renderActions("");
    await act(async () => {
      await result.current.exportReview();
    });
    expect(backend.exportReview).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("导出评审包需要先打开一个项目");
  });
});
