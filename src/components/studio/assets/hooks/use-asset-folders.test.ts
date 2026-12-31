// @vitest-environment happy-dom
/**
 * useAssetFolders —— 新建目录查重 / 上级校验与项目档空目录声明隔离
 * 的行为契约。
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FolderEntry = { category: string; count: number; subdir: string | null };

let treeEntries: Array<FolderEntry> = [];
const storage = new Map<string, unknown>();
const toast = { error: vi.fn(), info: vi.fn() };

vi.mock("~/lib/browser-storage", () => ({
  readStorageJson: (key: string, fallback: unknown) => storage.get(key) ?? fallback,
  writeStorageJson: (key: string, value: unknown) => {
    storage.set(key, value);
  },
}));
vi.mock("../../panels/ToastProvider", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory08(() => toast),
);

const trpcStub = {
  asset: {
    folderTree: {
      queryKey: () => ["asset", "folderTree"],
      queryOptions: () => ({ queryKey: ["asset", "folderTree"] }),
    },
    list: { queryKey: () => ["asset", "list"] },
    renameFolder: { mutationOptions: () => ({ mutationKey: ["asset", "renameFolder"] }) },
    updateSubdir: { mutationOptions: () => ({ mutationKey: ["asset", "updateSubdir"] }) },
  },
};
vi.mock("~/trpc/react", () => ({ useTRPC: () => trpcStub }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: { entries: treeEntries }, isPending: false }),
  useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

import { flattenFolderTree } from "~/lib/media/asset-folders";

import { useAssetFolders } from "./use-asset-folders";

beforeEach(() => {
  treeEntries = [];
  storage.clear();
  vi.clearAllMocks();
});
afterEach(cleanup);

function renderFolders(projectId: string | null) {
  return renderHook(
    ({ pid }: { pid: string | null }) =>
      useAssetFolders({
        category: "character",
        projectId: pid,
        q: "",
        scope: pid === null ? "public" : "project",
      }),
    { initialProps: { pid: projectId } },
  );
}

describe("useAssetFolders — 新建目录查重与父目录校验", () => {
  it("新建同名目录（含仅作为隐式祖先存在的路径）拒绝并提示", () => {
    treeEntries = [{ category: "character", count: 1, subdir: "少女/活泼" }];
    const { result } = renderFolders(null);
    let created: string | null = "sentinel";
    act(() => {
      created = result.current.createFolder(null, "少女");
    });
    expect(created).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("同名目录已存在");
    act(() => {
      created = result.current.createFolder(null, "少女/活泼");
    });
    expect(created).toBeNull();
  });

  it("上级目录不存在时拒绝；父目录已存在时可建子目录并进树", () => {
    const { result } = renderFolders(null);
    act(() => {
      result.current.createFolder("不存在的父目录", "子目录");
    });
    expect(toast.error).toHaveBeenCalledWith("上级目录不存在，请先创建上级目录");

    act(() => {
      result.current.createFolder(null, "少女");
    });
    let child: string | null = null;
    act(() => {
      child = result.current.createFolder("少女", "活泼");
    });
    expect(child).toBe("少女/活泼");
    const paths = flattenFolderTree(result.current.treesByCategory["character"] ?? []).map(
      (node) => node.path,
    );
    expect(paths).toContain("少女");
    expect(paths).toContain("少女/活泼");
  });
});

describe("useAssetFolders — 项目档空目录声明按项目隔离", () => {
  it("proj-1 声明的空目录不出现在 proj-2 的树里，切回 proj-1 仍在", () => {
    const { result, rerender } = renderFolders("proj-1");
    act(() => {
      result.current.createFolder(null, "草稿");
    });
    expect(result.current.treesByCategory["character"]?.some((n) => n.path === "草稿")).toBe(true);

    rerender({ pid: "proj-2" });
    expect(result.current.treesByCategory["character"]?.some((n) => n.path === "草稿")).toBe(false);

    rerender({ pid: "proj-1" });
    expect(result.current.treesByCategory["character"]?.some((n) => n.path === "草稿")).toBe(true);
  });
});
