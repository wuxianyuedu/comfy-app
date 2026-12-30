"use client";

import { useCallback, useState } from "react";
import { isPathInFolder, rewritePathPrefix, type FolderNode } from "~/lib/media/asset-folders";

import type { MoveRequest } from "../AssetLibraryParts";
import type { AssetFoldersController } from "./use-asset-folders";
import type { AssetLibraryController } from "./use-asset-library";
import type { AssetSelectionController } from "./use-asset-selection";

/** 目录命名弹窗的请求（新建 / 重命名共用一个弹窗）。 */
export type FolderNameRequest =
  | { mode: "create"; parentPath: string | null }
  | { mode: "rename"; name: string; path: string };

/**
 * 资产库页面层的弹层状态与动作：目录命名 / 删除 / 移动、批量删除确认、
 * 单卡与批量移动的请求构造及提交。取数与业务规则仍在三个 controller hook 里。
 */
export function useAssetLibraryViewState(input: {
  controller: AssetLibraryController;
  folders: AssetFoldersController;
  selection: AssetSelectionController;
}) {
  const { controller: c, folders, selection } = input;
  const [folderNameRequest, setFolderNameRequest] = useState<FolderNameRequest | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<FolderNode | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveRequest | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);

  /* 删除确认的目标行（ConfirmDialog 文案要名字）。 */
  const removeTargetAsset = c.items.find((item) => item.id === c.removeTarget) ?? null;

  /** 单删确认：成功才把该 id 从选择集剔除（失败保留，）。 */
  const confirmRemove = async (): Promise<void> => {
    const removedId = await c.confirmRemove();
    if (removedId !== null) {
      selection.remove([removedId]);
    }
  };

  /** 命名弹窗提交：新建 / 重命名各走逻辑层的对应动作；成功即关弹窗。 */
  const submitFolderName = async (name: string): Promise<boolean> => {
    if (folderNameRequest === null) {
      return false;
    }
    if (folderNameRequest.mode === "create") {
      return folders.createFolder(folderNameRequest.parentPath, name) !== null;
    }
    const newPath = await folders.renameFolder(folderNameRequest.path, name);
    /* 当前选中的目录若在改名子树里，选中态跟随新路径，避免「选中项凭空消失」。 */
    if (
      newPath !== null &&
      c.subdirPath !== null &&
      isPathInFolder(c.subdirPath, folderNameRequest.path)
    ) {
      c.selectFolder(rewritePathPrefix(c.subdirPath, folderNameRequest.path, newPath));
    }
    return newPath !== null;
  };

  /* memo 卡片的 onMove：setter 本身稳定，用 useCallback 固定引用。 */
  const handleMove = useCallback(
    (id: string) => {
      const asset = c.items.find((item) => item.id === id);
      if (asset === undefined) {
        return;
      }
      setMoveTarget({
        count: 1,
        currentPath: asset.subdir,
        ids: [asset.id],
        label: asset.name,
      });
    },
    [c.items],
  );
  const handleBatchMove = useCallback(() => {
    const assets = selection.selectedAssets;
    const first = assets[0];
    if (first === undefined) {
      return;
    }
    const sameFolder = assets.every((asset) => asset.subdir === first.subdir);
    setMoveTarget({
      count: assets.length,
      /* 多选且目录不一致时不把任何目录标成「当前」（根目录也可作为目标）。 */
      currentPath: sameFolder ? first.subdir : null,
      ids: assets.map((asset) => asset.id),
      label: `${String(assets.length)} 份资产`,
    });
  }, [selection.selectedAssets]);

  const confirmBatchDelete = () => {
    /* 在飞期间 no-op（`confirmRemoveMany` 自带单飞闸门）+ `pending` 禁用两钮；
     * 弹窗等动作 settle 之后才关，不在飞期间重复下发。只移除成功删掉的 id，
     * 失败项留在选择集里。 */
    if (c.removingMany) {
      return;
    }
    const ids = [...selection.selectedIds];
    void c.confirmRemoveMany(ids).then((removed) => {
      selection.remove(removed);
      setBatchDeleteOpen(false);
    });
  };

  const confirmFolderDelete = () => {
    if (folderToDelete === null) {
      return;
    }
    const ok = folders.deleteFolder(folderToDelete);
    if (ok && c.subdirPath === folderToDelete.path) {
      c.selectFolder(null);
    }
    setFolderToDelete(null);
  };

  const submitMove = async (path: string): Promise<boolean> => {
    if (moveTarget === null) {
      return false;
    }
    if (moveTarget.ids.length === 1) {
      const id = moveTarget.ids[0] ?? "";
      const ok = await folders.moveAsset(id, path);
      if (ok) {
        selection.remove([id]);
      }
      return ok;
    }
    const result = await folders.moveAssets(moveTarget.ids, path);
    /* 只移除成功移动的 id，失败项留在选择集里。 */
    selection.remove(result.moved);
    return result.failed === 0;
  };

  return {
    batchDeleteOpen,
    closeBatchDelete: () => {
      setBatchDeleteOpen(false);
    },
    closeFolderDelete: () => {
      setFolderToDelete(null);
    },
    closeFolderName: () => {
      setFolderNameRequest(null);
    },
    closeMove: () => {
      setMoveTarget(null);
    },
    confirmBatchDelete,
    confirmFolderDelete,
    confirmRemove,
    folderNameRequest,
    folderToDelete,
    handleBatchMove,
    handleMove,
    moveTarget,
    openBatchDelete: () => {
      setBatchDeleteOpen(true);
    },
    openCreateFolder: (parentPath: string | null) => {
      setFolderNameRequest({ mode: "create", parentPath });
    },
    openDeleteFolder: (node: FolderNode) => {
      setFolderToDelete(node);
    },
    openRenameFolder: (path: string, name: string) => {
      setFolderNameRequest({ mode: "rename", name, path });
    },
    removeTargetAsset,
    submitFolderName,
    submitMove,
  };
}
