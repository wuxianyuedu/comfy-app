"use client";

/**
 * `AssetLibrary` — 资产库页。
 *
 * 左栏：归属两档（公共 / 项目）+ 目录树——7 个固定分类作根，用户子目录
 * 可多级新建 / 重命名 / 删除（空目录），点节点即按「分类 + 目录前缀」过滤；
 * 右栏：搜索 + 方形缩略图网格 + 大小滑块。目录树的取数与目录管理在
 * `useAssetFolders`，列表 / 详情 / 删除在 `useAssetLibrary`，本文件只做
 * 组合与弹层编排（规范 17 §17.2 第④层，不出现取数与业务规则）。
 */
import { useState } from "react";

import { DocumentFrame } from "~/components/studio/shell/ViewContainer";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import { PageHeader } from "~/components/ui/page-header";
import { Skeleton } from "~/components/ui/skeleton";

import { AssetBatchBar, AssetBatchReportBar } from "./AssetBatchBar";
import { AssetCard } from "./AssetCard";
import { AssetLibrarySidebar } from "./AssetLibrarySidebar";
import { AssetLibraryToolbar } from "./AssetLibraryToolbar";
import { AssetLibraryDialogs } from "./AssetLibraryDialogs";
import { AssetLibraryFolderDialogs } from "./AssetLibraryFolderDialogs";
import { AssetUploadDialog } from "./AssetUploadDialog";
import { useAssetBatchActions } from "./hooks/use-asset-batch-actions";
import { useAssetFolders } from "./hooks/use-asset-folders";
import { useAssetLibrary, assetGridStyle } from "./hooks/use-asset-library";
import { useAssetLibraryViewState } from "./hooks/use-asset-library-view-state";
import { useAssetSelection } from "./hooks/use-asset-selection";
import { AssetListStates } from "./AssetLibraryParts";
import type { AssetRegeneratePrefill } from "~/lib/workshop/asset-regenerate";
import { useModelTestRetryPrefill } from "~/components/studio/ModelTestRetryContext";

export type AssetLibraryProps = {
  /** 空态次入口：去历史页挑结果（由视图栈接线）。 */
  onOpenHistory?: () => void;
  /** 详情「用此参数生成 / 换种子再出一张」→ 工作区测试模型预填通道。 */
  onRegenerateToModelTest?: (payload: AssetRegeneratePrefill) => void;
};

export const AssetLibrary = ({
  onOpenHistory,
  onRegenerateToModelTest,
}: AssetLibraryProps = {}) => {
  const c = useAssetLibrary();
  const workspaceRetry = useModelTestRetryPrefill();
  const regenerateToModelTest = onRegenerateToModelTest ?? workspaceRetry ?? undefined;
  const [uploadQueue, setUploadQueue] = useState<Array<File>>([]);
  const folders = useAssetFolders({ category: c.category, q: c.q, scope: c.scope });
  /* 选择集跨搜索保留；只有完整列表（无关键词 / 无子目录）才按现存行剔除失效 id。 */
  const selection = useAssetSelection(
    c.items,
    `${c.scope}:${c.category}`,
    c.q === "" && c.subdirPath === null && !c.loading,
  );
  const batchActions = useAssetBatchActions(selection);
  const view = useAssetLibraryViewState({ controller: c, folders, selection });
  /* 空态 / 工具栏的「上传文件」入口：先选文件，再由归属弹窗选公共 / 项目与分类。 */
  const uploadPicker = useFilePicker({
    accept: "image/*",
    multiple: true,
    onPick: (_file, files) => {
      if (files.length > 0) {
        setUploadQueue([...files]);
      }
    },
  });

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      /* full 档：目录树要贴齐内容区左边距 —— wide 档的 1200px 居中列在宽屏
       * 左侧留大片空白；full 档不封顶，只留容器自己的 px-* 内边距。 */
      width="full"
    >
      <PageHeader srTitle={pageHeaderTitle("assets")} />

      <div className="flex gap-5">
        {/* ── 左栏：归属两档 + 目录树 ── */}
        <AssetLibrarySidebar
          controller={c}
          folders={folders}
          onClearSelection={selection.clear}
          onCreateFolder={view.openCreateFolder}
          onDeleteFolder={view.openDeleteFolder}
          onRenameFolder={view.openRenameFolder}
        />

        {/* ── 右栏：搜索 + 上传 + 资产网格（方形缩略图；列宽随大小滑块走） ── */}
        <section
          className="min-w-0 flex-1"
          onDragOver={(event) => {
            event.preventDefault();
          }}
          onDrop={(event) => {
            event.preventDefault();
            const files = [...event.dataTransfer.files];
            if (files.length > 0) {
              setUploadQueue(files);
            }
          }}
        >
          <AssetLibraryToolbar
            controller={c}
            onOpenUpload={uploadPicker.open}
            onSelectAll={() => {
              selection.selectAll(c.items);
            }}
          />

          {selection.selectedCount > 0 && (
            <AssetBatchBar
              count={selection.selectedCount}
              onClear={selection.clear}
              onDelete={view.openBatchDelete}
              onDownload={batchActions.download}
              onMove={view.handleBatchMove}
              outsideCount={selection.selectedOutsideCount}
            />
          )}

          {/* 结果条：批量动作逐条点名失败 */}
          {c.batchReport !== null && <AssetBatchReportBar report={c.batchReport} />}

          {c.loading ? (
            <div
              aria-label="加载中"
              className="grid grid-cols-2 gap-3.5 lg:grid-cols-4"
              role="status"
            >
              {[0, 1, 2, 3].map((i) => (
                <Skeleton className="aspect-square rounded-xl" key={i} />
              ))}
            </div>
          ) : c.items.length === 0 ? (
            <AssetListStates
              empty={c.empty}
              error={c.listError}
              onOpenHistory={onOpenHistory}
              onRetry={c.refresh}
              onUpload={uploadPicker.open}
            />
          ) : (
            <div className="grid gap-3.5" style={assetGridStyle(c.size)}>
              {c.items.map((item) => (
                <AssetCard
                  asset={item}
                  key={item.id}
                  onDragStart={batchActions.dragStart}
                  onMove={view.handleMove}
                  onOpenDetail={c.openDetail}
                  onRemove={c.openRemove}
                  onToggleSelect={selection.toggle}
                  selected={selection.isSelected(item.id)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 隐藏文件选择框：空态主按钮与工具栏「上传文件」共用同一个入口。 */}
      <FilePicker {...uploadPicker.inputProps} />

      <AssetLibraryDialogs
        batchDeleteOpen={view.batchDeleteOpen}
        controller={c}
        onBatchDeleteClose={view.closeBatchDelete}
        onBatchDeleteConfirm={view.confirmBatchDelete}
        onRegenerateToModelTest={(payload) => {
          c.closeDetail();
          regenerateToModelTest?.(payload);
        }}
        removeTargetAsset={view.removeTargetAsset}
        selectedCount={selection.selectedCount}
      />

      {uploadQueue.length > 0 && (
        <AssetUploadDialog
          category={c.category}
          files={uploadQueue}
          key={uploadQueue.map((file) => `${file.name}:${String(file.size)}`).join("|")}
          onClose={() => {
            setUploadQueue([]);
          }}
          onConfirm={async (options) => {
            await c.uploadFiles(uploadQueue, options);
            setUploadQueue([]);
          }}
          scope={c.scope}
          subdir={c.subdirPath}
          uploading={c.uploading}
        />
      )}

      <AssetLibraryFolderDialogs
        controller={c}
        folderNameRequest={view.folderNameRequest}
        folders={folders}
        folderToDelete={view.folderToDelete}
        moveTarget={view.moveTarget}
        onCloseFolderDelete={view.closeFolderDelete}
        onCloseFolderName={view.closeFolderName}
        onCloseMove={view.closeMove}
        onConfirmFolderDelete={view.confirmFolderDelete}
        onSubmitFolderName={view.submitFolderName}
        onSubmitMove={view.submitMove}
      />
    </DocumentFrame>
  );
};
