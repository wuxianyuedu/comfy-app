/**
 * #6060 / #6061 批量删除：在飞重入 no-op + 串行逐条 + 不重复下发。
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";

const deleteAsync = vi.fn((_input: { id: string }) => Promise.resolve({}));
const uploadAsync = vi.fn((_input: Record<string, unknown>) => Promise.resolve({}));
const toast = { error: vi.fn(), info: vi.fn(), success: vi.fn() };

const trpcMock = {
  asset: {
    list: {
      queryOptions: () => ({
        queryKey: ["asset", "list"],
        queryFn: () => Promise.resolve({ items: [] }),
      }),
      queryKey: () => ["asset", "list"],
    },
    detail: {
      queryOptions: () => ({ queryKey: ["asset", "detail"], queryFn: () => Promise.resolve(null) }),
    },
    regeneratePlan: {
      queryOptions: () => ({
        queryKey: ["asset", "regeneratePlan"],
        queryFn: () => Promise.resolve(null),
      }),
    },
    delete: {
      mutationOptions: () => ({ mutationFn: (input: { id: string }) => deleteAsync(input) }),
    },
    createFromUpload: {
      mutationOptions: () => ({
        mutationFn: (input: Record<string, unknown>) => uploadAsync(input),
      }),
    },
    createFromTask: {
      mutationOptions: () => ({
        mutationFn: () => Promise.resolve({ created: 1, duplicated: 0, skipped: 0 }),
      }),
    },
    createFromUrl: { mutationOptions: () => ({ mutationFn: () => Promise.resolve({}) }) },
  },
};

vi.mock("~/trpc/react", () => ({ useTRPC: () => trpcMock }));
vi.mock("~/components/studio/panels/ToastProvider", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory55(() => toast),
);
vi.mock("~/lib/file-io", () => ({
  readFileAsDataUrl: () => Promise.resolve("data:image/png;base64,AAA"),
}));

import { useAssetLibrary } from "./use-asset-library";

const makeWrapper = () => {
  const qc = new QueryClient();
  const Wrapper = ({ children }: { children: ReactNode }) => {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
  Wrapper.displayName = "Wrapper";
  return Wrapper;
};

beforeEach(() => {
  deleteAsync.mockClear();
  uploadAsync.mockClear();
  vi.clearAllMocks();
});

describe("useAssetLibrary.confirmRemoveMany", () => {
  it("#6060 在飞期间第二次调用 no-op；#6061 串行逐条、只下发一批", async () => {
    const { result } = renderHook(() => useAssetLibrary(), { wrapper: makeWrapper() });
    await act(async () => {
      await Promise.all([
        result.current.confirmRemoveMany(["a", "b"]),
        result.current.confirmRemoveMany(["a", "b"]), // 在飞期间重入
      ]);
    });
    // 串行逐条一批：每个 id 一次，且没有第二批
    expect(deleteAsync.mock.calls.map((c) => c[0].id)).toEqual(["a", "b"]);
    expect(deleteAsync).toHaveBeenCalledTimes(2);
    // removingMany 已复位
    expect(result.current.removingMany).toBe(false);
  });

  it("串行：第二条在第一条 settle 之后才发", async () => {
    const order: Array<string> = [];
    deleteAsync.mockImplementation(async (input: { id: string }) => {
      order.push(`start:${input.id}`);
      await Promise.resolve();
      order.push(`end:${input.id}`);
      return {};
    });
    const { result } = renderHook(() => useAssetLibrary(), { wrapper: makeWrapper() });
    await act(async () => {
      await result.current.confirmRemoveMany(["a", "b"]);
    });
    expect(order).toEqual(["start:a", "end:a", "start:b", "end:b"]);
  });

  it("逐条点名失败 + 结果条：单条失败不挡其余，batchReport 给名", async () => {
    deleteAsync.mockImplementation((input: { id: string }) =>
      input.id === "b" ? Promise.reject(new Error("磁盘忙")) : Promise.resolve({}),
    );
    const { result } = renderHook(() => useAssetLibrary(), { wrapper: makeWrapper() });
    await act(async () => {
      await result.current.confirmRemoveMany(["a", "b", "c"]);
    });
    expect(deleteAsync).toHaveBeenCalledTimes(3);
    expect(result.current.batchReport?.ok).toBe(2);
    expect(result.current.batchReport?.failed).toEqual([
      { id: "b", message: "删除失败：磁盘忙", name: "b" },
    ]);
  });
});

describe("useAssetLibrary.uploadFiles — 项目档归属（FR-AL-04）", () => {
  it("项目档上传把 scope / projectId / 分类 / 子目录交给 createFromUpload", async () => {
    const { result } = renderHook(() => useAssetLibrary(), { wrapper: makeWrapper() });
    const file = new File(["x"], "项目图.png", { type: "image/png" });
    await act(async () => {
      await result.current.uploadFiles([file], {
        category: "character",
        projectId: "proj-a",
        scope: "project",
        subdir: "主角",
      });
    });
    expect(uploadAsync).toHaveBeenCalledWith({
      category: "character",
      dataUrl: "data:image/png;base64,AAA",
      fileName: "项目图.png",
      projectId: "proj-a",
      scope: "project",
      subdir: "主角",
    });
    expect(toast.info).toHaveBeenCalledWith("已上传 1 个文件到项目「角色」");
  });

  it("项目档缺 projectId 时拒绝上传并提示", async () => {
    const { result } = renderHook(() => useAssetLibrary(), { wrapper: makeWrapper() });
    const file = new File(["x"], "项目图.png", { type: "image/png" });
    await act(async () => {
      await result.current.uploadFiles([file], { scope: "project" });
    });
    expect(uploadAsync).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("项目资产上传需要先选择所属项目");
  });
});
