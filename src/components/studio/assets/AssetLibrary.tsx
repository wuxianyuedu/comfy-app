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
import { Button } from "~/components/ui/button";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import { PageHeader } from "~/components/ui/page-header";
import { Skeleton } from "~/components/ui/skeleton";

import { useToast } from "~/components/studio/panels/ToastProvider";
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
import { AssetListErrorBar, AssetListStates, AssetProjectRequiredState } from "./AssetLibraryParts";
import type { AssetRegeneratePrefill } from "~/lib/workshop/asset-regenerate";
import { useModelTestRetryPrefill } from "~/components/studio/ModelTestRetryContext";

export type AssetLibraryProps = {
  /** 空态次入口：去历史页挑结果（由视图栈接线）。 */
  onOpenHistory?: () => void;
  /** 详情「用此参数生成 / 换种子再出一张」→ 工作区测试模型预填通道。 */
  onRegenerateToModelTest?: (payload: AssetRegeneratePrefill) => void;
};

type AssetLibraryController = ReturnType<typeof useAssetLibrary>;
type AssetSelectionState = ReturnType<typeof useAssetSelection>;
type AssetBatchActionsState = ReturnType<typeof useAssetBatchActions>;
type AssetViewState = ReturnType<typeof useAssetLibraryViewState>;

const AssetGridArea = ({
  batchActions,
  controller,
  onOpenHistory,
  onUpload,
  selection,
  view,
}: {
  batchActions: AssetBatchActionsState;
  controller: AssetLibraryController;
  onOpenHistory?: (() => void) | undefined;
  onUpload: () => void;
  selection: AssetSelectionState;
  view: AssetViewState;
}) => (
  <>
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
    {controller.batchReport !== null && <AssetBatchReportBar report={controller.batchReport} />}

    {/* 刷新失败但旧数据仍在：非阻塞错误条 + 重试，不吞错误也不清空屏幕。 */}
    {controller.listError !== null && controller.items.length > 0 && (
      <AssetListErrorBar error={controller.listError} onRetry={controller.retryList} />
    )}

    {controller.projectRequired ? (
      <AssetProjectRequiredState />
    ) : controller.loading ? (
      <div aria-label="加载中" className="grid grid-cols-2 gap-3.5 lg:grid-cols-4" role="status">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton className="aspect-square rounded-xl" key={i} />
        ))}
      </div>
    ) : controller.items.length === 0 ? (
      <AssetListStates
        empty={controller.empty}
        error={controller.listError}
        onOpenHistory={onOpenHistory}
        onRetry={controller.retryList}
        onUpload={onUpload}
      />
    ) : (
      <div className="grid gap-3.5" style={assetGridStyle(controller.size)}>
        {controller.items.map((item) => (
          <AssetCard
            asset={item}
            key={item.id}
            onDragStart={batchActions.dragStart}
            onMove={view.handleMove}
            onOpenDetail={controller.openDetail}
            onRemove={controller.openRemove}
            onToggleSelect={selection.toggle}
            selected={selection.isSelected(item.id)}
          />
        ))}
      </div>
    )}

    {/* 分页：已加载 X / 共 N 份；还有未加载的行时给「加载更多」。 */}
    {!controller.projectRequired && !controller.loading && controller.items.length > 0 && (
      <div className="mt-4 flex items-center justify-center gap-3">
        <span className="text-ink-fainter text-xs" data-testid="asset-pagination-status">
          已加载 {controller.items.length} / 共 {controller.total} 份
        </span>
        {controller.hasMore && (
          <Button
            disabled={controller.loadingMore}
            onClick={controller.loadMore}
            size="xs"
            type="button"
            variant="outline"
          >
            {controller.loadingMore ? "加载中…" : "加载更多"}
          </Button>
        )}
      </div>
    )}
  </>
);
export const AssetLibrary = ({
  onOpenHistory,
  onRegenerateToModelTest,
}: AssetLibraryProps = {}) => {
  const c = useAssetLibrary();
  const toast = useToast();
  const workspaceRetry = useModelTestRetryPrefill();
  const regenerateToModelTest = onRegenerateToModelTest ?? workspaceRetry ?? undefined;
  const [uploadQueue, setUploadQueue] = useState<Array<File>>([]);
  /* 目录树与列表共用同一个防抖后的搜索词（：此前树用未防抖的 c.q，
   * 每按一键就发一次 folderTree 请求）；项目档带项目维度。 */
  const folders = useAssetFolders({
    category: c.category,
    projectId: c.projectId,
    q: c.debouncedQ,
    scope: c.scope,
  });
  /* 选择集跨搜索保留；只有完整列表（已防抖关键词为空 / 无子目录）才按现存行剔除失效 id。 */
  const selection = useAssetSelection(
    c.items,
    `${c.scope}:${c.projectId ?? ""}:${c.category}`,
    c.debouncedQ === "" && c.subdirPath === null && !c.loading,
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
  /* 拖拽只收图片：非图片文件明确点名拒绝，不静默塞进上传队列。 */
  const acceptDroppedFiles = (files: Array<File>) => {
    const images = files.filter((file) => file.type.startsWith("image/"));
    const rejected = files.length - images.length;
    if (rejected > 0) {
      toast.error(`只支持拖入图片文件，已忽略 ${String(rejected)} 个非图片文件`);
    }
    if (images.length > 0) {
      setUploadQueue(images);
    }
  };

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
          onRemoveFromSelection={selection.remove}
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
              acceptDroppedFiles(files);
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
          <AssetGridArea
            batchActions={batchActions}
            controller={c}
            onOpenHistory={onOpenHistory}
            onUpload={uploadPicker.open}
            selection={selection}
            view={view}
          />{" "}
        </section>
      </div>

      {/* 隐藏文件选择框：空态主按钮与工具栏「上传文件」共用同一个入口。 */}
      <FilePicker {...uploadPicker.inputProps} />

      <AssetLibraryDialogs
        batchDeleteOpen={view.batchDeleteOpen}
        controller={c}
        onBatchDeleteClose={view.closeBatchDelete}
        onBatchDeleteConfirm={view.confirmBatchDelete}
        onConfirmRemove={view.confirmRemove}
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
          onConfirm={async (options, targetFiles) => {
            /* 结构化结果交回弹窗：全部成功才清队列关窗，有失败则由弹窗保留失败列表并支持重试。 */
            const result = await c.uploadFiles(targetFiles, options);
            if (result.failed.length === 0) {
              setUploadQueue([]);
            }
            return result;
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
