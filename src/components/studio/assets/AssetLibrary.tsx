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
import { DocumentFrame } from "~/components/studio/shell/ViewContainer.tsx";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems.tsx";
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
import { useAssetBatchActions } from "./hooks/use-asset-batch-actions";
import { useAssetFolders } from "./hooks/use-asset-folders";
import { useAssetLibrary, assetGridStyle } from "./hooks/use-asset-library";
import { useAssetLibraryViewState } from "./hooks/use-asset-library-view-state";
import { useAssetSelection } from "./hooks/use-asset-selection";
import { AssetListStates } from "./AssetLibraryParts";

export type AssetLibraryProps = {
  /** 空态次入口：去历史页挑结果（由视图栈接线）。 */
  onOpenHistory?: () => void;
};

export const AssetLibrary = ({ onOpenHistory }: AssetLibraryProps = {}) => {
  const c = useAssetLibrary();
  const folders = useAssetFolders({ category: c.category, q: c.q, scope: c.scope });
  /* 选择集跨搜索保留；只有完整列表（无关键词 / 无子目录）才按现存行剔除失效 id。 */
  const selection = useAssetSelection(
    c.items,
    `${c.scope}:${c.category}`,
    c.q === "" && c.subdirPath === null && !c.loading,
  );
  const batchActions = useAssetBatchActions(selection);
  const view = useAssetLibraryViewState({ controller: c, folders, selection });
  /* 空态 / 工具栏的「上传文件」入口：选图读成 data URL 后进当前分类目录。 */
  const uploadPicker = useFilePicker({
    accept: "image/*",
    multiple: true,
    onPick: (_file, files) => {
      void c.uploadFiles([...files]);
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
            if (c.scope === "public") {
              event.preventDefault();
            }
          }}
          onDrop={(event) => {
            if (c.scope !== "public") {
              return;
            }
            event.preventDefault();
            void c.uploadFiles([...event.dataTransfer.files]);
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
              canUpload={c.scope === "public"}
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
        removeTargetAsset={view.removeTargetAsset}
        selectedCount={selection.selectedCount}
      />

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
