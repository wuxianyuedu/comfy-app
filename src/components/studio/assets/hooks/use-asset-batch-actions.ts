"use client";

// 资产库批量动作（#5811）：下载与拖拽载荷。抽成 hook 让 AssetLibrary 主函数
// 不越过 400 行硬闸；动作仍只读选择集，不碰列表 / 目录逻辑。

import { useCallback, type DragEvent } from "react";

import { useToast } from "~/components/studio/panels/ToastProvider.tsx";
import { downloadUrl } from "~/lib/browser-io";

import { setAssetDragPayload } from "../asset-drag";
import type { AssetSelectionController } from "./use-asset-selection";

export function useAssetBatchActions(selection: AssetSelectionController) {
  const toast = useToast();

  const download = useCallback(() => {
    const downloadable = selection.selectedAssets.filter((asset) => asset.localPath !== "");
    for (const asset of downloadable) {
      downloadUrl(asset.localPath, asset.name);
    }
    if (downloadable.length > 0) {
      toast.info(`已开始下载 ${String(downloadable.length)} 份资产`);
    } else {
      toast.error("选中的资产没有可下载的文件");
    }
  }, [selection.selectedAssets, toast]);

  const dragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, id: string) => {
      const ids = selection.isSelected(id) ? selection.selectedIds : [id];
      setAssetDragPayload(event.dataTransfer, ids);
    },
    [selection],
  );

  return { download, dragStart };
}
