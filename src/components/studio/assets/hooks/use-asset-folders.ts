"use client";
/* sequential-await: 逐条移动要按任务汇总成败，不能并发吞错 */

// ── 资产库目录树：逻辑层（规范 17 §17.2 第②层）──────────────────────────
// 目录树的取数（asset.folderTree 分组计数）、空目录声明（localStorage）、
// 新建 / 重命名 / 删除目录与移动资产的动作都在这里；AssetLibrary 视图只消费
// 本 hook 返回的 controller。目录本身不落库：树 = 资产 subdir 前缀 ∪ 声明的
// 空目录（桌包对已有库没有增量建表机制，见诉求单 #4943 的约束说明）。

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { normalizeNeedle } from "~/lib/list-filter";
import {
  FOLDER_DECLARATIONS_KEY,
  folderDeclarationKey,
  readDeclaredPaths,
  removeDeclaredPath,
  type FolderDeclarations,
  type FolderNode,
} from "~/lib/media/asset-folders";

import { useToast } from "../../panels/ToastProvider";
import { useReentrancyLock } from "~/components/ui/use-reentrancy-lock";
import { errorText } from "~/lib/error-message";
import { useTRPC } from "~/trpc/react";
import {
  buildFolderTreeSummary,
  createFolderAction,
  moveAssetsAction,
  moveSingleAsset,
  renameFolderAction,
} from "./asset-folder-ops";
import type { AssetCategoryKey } from "../asset-categories";
import type { FolderTreeEntryRow } from "./asset-folder-ops";

const EMPTY_FOLDER_ENTRIES: ReadonlyArray<FolderTreeEntryRow> = [];

/** 目录树控制器的形状（视图层只认这份契约）。 */
export type AssetFoldersController = {
  /** 各分类的资产总数（分类根角标 = 根级资产 + 全部子目录资产）。 */
  categoryTotals: Record<string, number>;
  /** 新建子目录（挂在 `parentPath` 下；根级传 null）。成功返回新路径。纯本地动作，无需等待。 */
  createFolder: (parentPath: string | null, name: string) => string | null;
  /** 删除空目录（有资产或还有子目录时拒绝并提示）。纯本地动作，无需等待。 */
  deleteFolder: (node: FolderNode) => boolean;
  /** 目录计数读取失败的可读原因（#6068 同族：读失败 ≠ 七个分类都 0、子目录都没建）。 */
  error: string | null;
  /** 目录计数查询进行中（树骨架）。 */
  loading: boolean;
  /** 把一条资产移动到目录（根级传空串）。 */
  moveAsset: (assetId: string, targetPath: string) => Promise<boolean>;
  /** 批量移动：逐条改 subdir，汇总一条成功 / 失败提示；返回成功移动的 id。 */
  moveAssets: (
    assetIds: ReadonlyArray<string>,
    targetPath: string,
  ) => Promise<{ failed: number; moved: ReadonlyArray<string> }>;
  /** 任一目录写操作进行中（按钮禁用）。 */
  pending: boolean;
  /** 重命名目录（目录内资产的 subdir 前缀由服务端一并改写）。 */
  renameFolder: (oldPath: string, newName: string) => Promise<string | null>;
  /** 重试读取目录计数（#6096 错误态出口）。 */
  retry: () => void;
  /** 各分类的目录树（键 = 分类键；count = 目录及其全部后代的资产数）。 */
  treesByCategory: Record<string, Array<FolderNode>>;
};

/**
 * 目录树逻辑。`scope` / `projectId` / `category` / `q` 由页面（useAssetLibrary 的
 * controller）传入：树角标与列表同口径（同 scope、同项目、同关键词过滤）。
 * 项目档必须带 `projectId` 才查（未选项目不出任何项目的树，）。
 */
export function useAssetFolders(input: {
  category: AssetCategoryKey;
  projectId: string | null;
  q: string;
  scope: "public" | "project";
}): AssetFoldersController {
  const { category, projectId, scope } = input;
  /* 搜索词归一化走唯一出口（P13）：去空白 + 折小写，树角标与列表同口径。 */
  const q = normalizeNeedle(input.q);
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const scopedProjectId = scope === "project" ? projectId : null;
  const hasScopedProject = scope !== "project" || scopedProjectId !== null;

  const treeQ = useQuery(
    trpc.asset.folderTree.queryOptions(
      {
        scope,
        ...(scopedProjectId === null ? {} : { projectId: scopedProjectId }),
        ...(q === "" ? {} : { q }),
      },
      { enabled: hasScopedProject },
    ),
  );

  /* 空目录声明从 localStorage 恢复（SSR / 隐私模式回落空表）。 */
  const [declarations, setDeclarations] = useState<FolderDeclarations>({});
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- 本地记忆 hydrate（与网格尺寸档同族）
    setDeclarations(readStorageJson<FolderDeclarations>(FOLDER_DECLARATIONS_KEY, {}));
  }, []);

  const persistDeclarations = useCallback((next: FolderDeclarations) => {
    setDeclarations(next);
    writeStorageJson(FOLDER_DECLARATIONS_KEY, next);
  }, []);

  const renameMutation = useMutation(trpc.asset.renameFolder.mutationOptions());
  const moveMutation = useMutation(trpc.asset.updateSubdir.mutationOptions());

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: trpc.asset.folderTree.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
  }, [queryClient, trpc]);

  const declarationKey = folderDeclarationKey(scope, category, scopedProjectId);
  const entries = treeQ.data?.entries ?? EMPTY_FOLDER_ENTRIES;
  const { treesByCategory, categoryTotals } = useMemo(
    () =>
      buildFolderTreeSummary({
        declarations,
        entries,
        hasScopedProject,
        scope,
        scopedProjectId,
      }),
    [declarations, entries, hasScopedProject, scope, scopedProjectId],
  );

  const createFolder = useCallback(
    (parentPath: string | null, name: string): string | null =>
      createFolderAction({
        category,
        declarationKey,
        declarations,
        entries,
        hasScopedProject,
        name,
        parentPath,
        persistDeclarations,
        toast,
        treesByCategory,
      }),
    [
      category,
      declarationKey,
      declarations,
      entries,
      hasScopedProject,
      persistDeclarations,
      toast,
      treesByCategory,
    ],
  );

  const renameFolder = useCallback(
    (oldPath: string, newName: string) =>
      renameFolderAction({
        category,
        declarationKey,
        declarations,
        invalidate,
        newName,
        oldPath,
        persistDeclarations,
        renameMutation,
        scope,
        scopedProjectId,
        toast,
      }),
    [
      category,
      declarationKey,
      declarations,
      invalidate,
      persistDeclarations,
      renameMutation,
      scope,
      scopedProjectId,
      toast,
    ],
  );

  const deleteFolder = useCallback(
    (node: FolderNode): boolean => {
      if (node.count > 0) {
        toast.error("目录里还有资产，先移走再删除");
        return false;
      }
      if (node.children.length > 0) {
        toast.error("先删除空的下级目录");
        return false;
      }
      const declared = readDeclaredPaths(declarations, declarationKey);
      persistDeclarations({
        ...declarations,
        [declarationKey]: removeDeclaredPath(declared, node.path),
      });
      toast.info("已删除目录");
      return true;
    },
    [declarationKey, declarations, persistDeclarations, toast],
  );

  const moveAsset = useCallback(
    (assetId: string, targetPath: string): Promise<boolean> =>
      moveSingleAsset({ assetId, invalidate, moveMutation, targetPath, toast }),
    [invalidate, moveMutation, toast],
  );

  const moveLock = useReentrancyLock();
  const moveAssets = useCallback(
    async (
      assetIds: ReadonlyArray<string>,
      targetPath: string,
    ): Promise<{ failed: number; moved: ReadonlyArray<string> }> => {
      // #6061：在飞期间重入 no-op（弹层不能重复提交）
      if (moveLock.isLocked() || !moveLock.tryEnter()) {
        return { failed: 0, moved: [] };
      }
      try {
        return await moveAssetsAction({ assetIds, invalidate, moveMutation, targetPath, toast });
      } finally {
        moveLock.exit();
      }
    },
    [invalidate, moveLock, moveMutation, toast],
  );

  return {
    categoryTotals,
    createFolder,
    deleteFolder,
    error: treeQ.isError ? errorText(treeQ.error, "目录计数读取失败") : null,
    loading: treeQ.isPending,
    moveAsset,
    moveAssets,
    pending: renameMutation.isPending || moveMutation.isPending || moveLock.isLocked(),
    renameFolder,
    retry: () => {
      void treeQ.refetch();
    },
    treesByCategory,
  };
}
