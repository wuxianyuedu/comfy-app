"use client";

import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import type { FolderNode } from "~/lib/media/asset-folders";

import { AssetFolderNameDialog } from "./AssetFolderNameDialog";
import { AssetFolderPickerDialog } from "./AssetFolderPickerDialog";
import type { MoveRequest } from "./AssetLibraryParts";
import type { AssetFoldersController } from "./hooks/use-asset-folders";
import type { AssetLibraryController } from "./hooks/use-asset-library";
import type { FolderNameRequest } from "./hooks/use-asset-library-view-state";

export type AssetLibraryFolderDialogsProps = {
  controller: AssetLibraryController;
  folderNameRequest: FolderNameRequest | null;
  folders: AssetFoldersController;
  folderToDelete: FolderNode | null;
  moveTarget: MoveRequest | null;
  onCloseFolderDelete: () => void;
  onCloseFolderName: () => void;
  onCloseMove: () => void;
  onConfirmFolderDelete: () => void;
  onSubmitFolderName: (name: string) => Promise<boolean>;
  onSubmitMove: (path: string) => Promise<boolean>;
};

/** 资产库的目录弹层：目录删除确认、新建 / 重命名命名弹窗、移动资产选择弹窗。 */
export const AssetLibraryFolderDialogs = ({
  controller: c,
  folderNameRequest,
  folderToDelete,
  folders,
  moveTarget,
  onCloseFolderDelete,
  onCloseFolderName,
  onCloseMove,
  onConfirmFolderDelete,
  onSubmitFolderName,
  onSubmitMove,
}: AssetLibraryFolderDialogsProps) => {
  return (
    <>
      {/* ── 目录删除确认（只对空目录开放，判据在逻辑层） ── */}
      <ConfirmDialog
        confirmLabel="删除"
        danger
        description={
          folderToDelete === null
            ? ""
            : `即将删除空目录「${folderToDelete.name}」。目录里没有资产，删除不影响任何文件。`
        }
        onClose={onCloseFolderDelete}
        onConfirm={onConfirmFolderDelete}
        open={folderToDelete !== null}
        title="删除这个目录？"
      />

      {/* ── 新建 / 重命名目录命名弹窗（条件挂载：每次打开都是新表单） ── */}
      {folderNameRequest !== null && (
        <AssetFolderNameDialog
          initialName={folderNameRequest.mode === "rename" ? folderNameRequest.name : ""}
          onClose={onCloseFolderName}
          onSubmit={onSubmitFolderName}
          pending={folders.pending}
          title={folderNameRequest.mode === "rename" ? "重命名目录" : "新建子目录"}
        />
      )}

      {/* ── 移动资产到目录的选择弹窗（单卡 / 多选批量共用） ── */}
      <AssetFolderPickerDialog
        assetCount={moveTarget?.count ?? 1}
        assetName={moveTarget?.label ?? ""}
        currentPath={moveTarget?.currentPath ?? null}
        onClose={onCloseMove}
        onSelect={onSubmitMove}
        open={moveTarget !== null}
        pending={folders.pending}
        tree={folders.treesByCategory[c.category] ?? []}
      />
    </>
  );
};
