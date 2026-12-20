"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

/**
 * `AssetLibrary` — 资产库页（ISSUE #4868 建页；#4943 改为目录树版式）。
 *
 * 左栏：归属两档（公共 / 项目）+ 目录树——7 个固定分类作根，用户子目录
 * 可多级新建 / 重命名 / 删除（空目录），点节点即按「分类 + 目录前缀」过滤；
 * 右栏：搜索 + 方形缩略图网格 + 大小滑块。目录树的取数与目录管理在
 * `useAssetFolders`，列表 / 详情 / 删除在 `useAssetLibrary`，本文件只做
 * 组合与弹层编排（规范 17 §17.2 第④层，不出现取数与业务规则）。
 */
import { useCallback, useState } from "react";
import { History, Search, Upload } from "lucide-react";

import { DocumentFrame } from "~/components/studio/ViewContainer";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { EmptyState } from "~/components/ui/empty-state";
import { ReadErrorState } from "~/components/ui/read-error-state";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import { Input } from "~/components/ui/input";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { PageHeader } from "~/components/ui/page-header";
import { SelectChip } from "~/components/ui/select-chip";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import { isPathInFolder, rewritePathPrefix, type FolderNode } from "~/lib/media/asset-folders";

import { AssetBatchBar, AssetBatchReportBar } from "./AssetBatchBar";
import { AssetCard } from "./AssetCard";
import { AssetDetailModal } from "./AssetDetailModal";
import { AssetFolderNameDialog } from "./AssetFolderNameDialog";
import { AssetFolderPickerDialog } from "./AssetFolderPickerDialog";
import { AssetFolderTree } from "./AssetFolderTree";
import { AssetSizeSlider } from "./AssetSizeSlider";
import { useAssetBatchActions } from "./hooks/use-asset-batch-actions";
import { useAssetFolders } from "./hooks/use-asset-folders";
import { useAssetLibrary, assetGridStyle } from "./hooks/use-asset-library";
import { useAssetSelection } from "./hooks/use-asset-selection";

/** 归属两档（「全部」档随目录树改版移除：目录按归属分棵，跨档合并会让目录归属产生歧义）。 */
const SCOPES = [
  { key: "public", label: "公共资产" },
  { key: "project", label: "项目资产" },
] as const;

/** 目录命名弹窗的请求（新建 / 重命名共用一个弹窗）。 */
type FolderNameRequest =
  | { mode: "create"; parentPath: string | null }
  | { mode: "rename"; name: string; path: string };

/** 移动弹窗的请求：单卡与多选批量共用（ids 长度 1 = 单卡）。 */
type MoveRequest = {
  count: number;
  currentPath: string | null;
  ids: Array<string>;
  label: string;
};

export type AssetLibraryProps = {
  /** 空态次入口：去历史页挑结果（由视图栈接线）。 */
  onOpenHistory?: () => void;
};

/** 资产列表读取失败的整屏错误态（#6096）：抽出来让 `AssetLibrary` 主体保持在 400 行硬闸内。 */
const AssetListErrorState = ({ error, onRetry }: { error: string; onRetry: () => void }) => {
  return (
    <ReadErrorState
      description={error}
      minHeightClass="min-h-75"
      onRetry={onRetry}
      title="资产列表读取失败"
    />
  );
};

/** 资产列表「无数据」那一格的两档（#6096）：错误优先，回落到既有空态。 */
const AssetListStates = ({
  canUpload,
  empty,
  error,
  onOpenHistory,
  onRetry,
  onUpload,
}: {
  canUpload: boolean;
  empty: { hint: string; title: string };
  error: string | null;
  onOpenHistory?: () => void;
  onRetry: () => void;
  onUpload: () => void;
}) => {
  if (error !== null) {
    return <AssetListErrorState error={error} onRetry={onRetry} />;
  }
  return (
    <EmptyState
      action={
        <div className="flex flex-wrap items-center justify-center gap-2">
          {canUpload && (
            <Button onClick={onUpload} size="sm" type="button">
              <Upload className="size-4" data-icon="inline-start" />
              上传文件
            </Button>
          )}
          {onOpenHistory !== undefined && (
            <Button onClick={onOpenHistory} size="sm" type="button" variant="outline">
              去历史页挑结果
            </Button>
          )}
        </div>
      }
      description={empty.hint}
      icon={<History className="size-8" />}
      minHeightClass="min-h-75"
      title={empty.title}
    />
  );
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
  /* 空态 / 工具栏的「上传文件」入口（#5810）：选图读成 data URL 后进当前分类目录。 */
  const uploadPicker = useFilePicker({
    accept: "image/*",
    multiple: true,
    onPick: (_file, files) => {
      void c.uploadFiles([...files]);
    },
  });

  /* 删除确认的目标行（ConfirmDialog 文案要名字）。 */
  const removeTargetAsset = c.items.find((item) => item.id === c.removeTarget) ?? null;

  /* 目录弹层状态：命名（新建 / 重命名）、删除确认、移动资产。 */
  const [folderNameRequest, setFolderNameRequest] = useState<FolderNameRequest | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<FolderNode | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveRequest | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);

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

  /* memo 卡片的 onMove：setter 本身稳定，用 useCallback 固定引用（规范 14 C7）。 */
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

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      /* #5002：目录树要贴齐内容区左边距 —— wide 档的 1200px 居中列在宽屏
       * 左侧留大片空白；full 档不封顶，只留容器自己的 px-* 内边距。 */
      width="full"
    >
      <PageHeader srTitle={pageHeaderTitle("assets")} />

      <div className="flex gap-5">
        {/* ── 左栏：归属两档 + 目录树 ── */}
        <aside className="w-56 shrink-0">
          <div aria-label="按归属筛选" className="mb-3 flex flex-wrap gap-2" role="radiogroup">
            {SCOPES.map((scopeOption) => (
              <SelectChip
                key={scopeOption.key}
                onClick={() => {
                  selection.clear();
                  c.setScope(scopeOption.key);
                }}
                selected={c.scope === scopeOption.key}
                shape="pill"
              >
                <span>{scopeOption.label}</span>
              </SelectChip>
            ))}
          </div>
          {/* 目录树的滚动上限走共享档（design-md 契约：浮层/内嵌滚动高度不写vh字面量）。 */}
          <div
            className={cn("custom-scrollbar overflow-y-auto pr-1 pb-2", EMBEDDED_SCROLL_MAX_HEIGHT)}
          >
            <AssetFolderTree
              category={c.category}
              categoryTotals={folders.categoryTotals}
              error={folders.error}
              loading={folders.loading}
              onCreateFolder={(parentPath) => {
                setFolderNameRequest({ mode: "create", parentPath });
              }}
              onDeleteFolder={setFolderToDelete}
              onDropAssets={(ids, path) => {
                void folders.moveAssets(ids, path).then((ok) => {
                  if (ok) {
                    selection.clear();
                  }
                });
              }}
              onRenameFolder={(path, name) => {
                setFolderNameRequest({ mode: "rename", name, path });
              }}
              onRetry={folders.retry}
              onSelectCategory={(category) => {
                selection.clear();
                c.switchCategory(category);
              }}
              onSelectFolder={c.selectFolder}
              subdirPath={c.subdirPath}
              treesByCategory={folders.treesByCategory}
            />
          </div>
        </aside>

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
          <div className="mb-4 flex flex-wrap items-center gap-2" data-asset-toolbar="true">
            <div className="relative w-56 max-w-full">
              <Search
                aria-hidden
                className="text-ink-fainter pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
              />
              <Input
                aria-label="搜索资产"
                className="h-8 pl-8 text-xs"
                onChange={(event) => {
                  c.setQ(event.target.value);
                }}
                placeholder="搜索名称、提示词…"
                value={c.q}
              />
            </div>
            {c.scope === "public" ? (
              <Button
                disabled={c.uploading}
                onClick={uploadPicker.open}
                size="xs"
                type="button"
                variant="outline"
              >
                <Upload className="size-4" data-icon="inline-start" />
                {c.uploading ? "上传中…" : "上传文件"}
              </Button>
            ) : (
              <span className="text-ink-fainter text-2xs">项目资产请从历史页加入</span>
            )}
            {/* 拖拽区在右上角留一句提示，空态另有主按钮（同一入口）。 */}
            {c.scope === "public" && (
              <span className="text-ink-fainter text-2xs">也可把图片拖进本页</span>
            )}
            {/* 大小滑块跟着工具栏走（#5914）：它不再浮在右下角与执行总控抢位置，
                窄屏换行时仍靠 ml-auto 贴右。 */}
            {/* 「选择已加载的 N 份」而非「全选当前筛选」（ISSUE #6068）：c.items 是
                本页已加载的一份（take 封顶 200 / 默认 120、无继续加载），N 即按钮上
                那个数；跨搜索累加由批量条「其中 M 份不在当前列表」披露。 */}
            {!c.loading && c.items.length > 0 && (
              <Button
                onClick={() => {
                  selection.selectAll(c.items);
                }}
                size="xs"
                variant="ghost"
              >
                选择已加载的 {c.items.length} 份
              </Button>
            )}
            <AssetSizeSlider className="ml-auto" onChange={c.setSize} size={c.size} />
          </div>

          {selection.selectedCount > 0 && (
            <AssetBatchBar
              count={selection.selectedCount}
              onClear={selection.clear}
              onDelete={() => {
                setBatchDeleteOpen(true);
              }}
              onDownload={batchActions.download}
              onMove={handleBatchMove}
              outsideCount={selection.selectedOutsideCount}
            />
          )}

          {/* #6061 结果条：批量动作逐条点名失败 */}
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
                  onMove={handleMove}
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

      {/* ── 详情弹窗（完整生成参数） ── */}
      <AssetDetailModal
        asset={c.detail}
        detailError={c.detailError}
        onClose={c.closeDetail}
        onRetry={c.retryDetail}
        open={c.detailId !== null}
      />

      {/* ── 资产删除确认（非阻塞，与历史页同一纪律） ── */}
      <ConfirmDialog
        confirmLabel="删除"
        danger
        description={
          removeTargetAsset === null
            ? ""
            : `即将删除「${removeTargetAsset.name}」。资产文件将一并从磁盘清除；原任务的产物不受影响。`
        }
        onClose={c.cancelRemove}
        onConfirm={c.confirmRemove}
        open={c.removeTarget !== null}
        title="删除这份资产？"
      />

      {/* ── 多选批量删除确认（列出数量与磁盘影响，#5811） ── */}
      <ConfirmDialog
        confirmLabel="批量删除"
        danger
        description={`即将删除选中的 ${String(selection.selectedCount)} 份资产。资产文件将一并从磁盘清除；原任务的产物不受影响。`}
        onClose={() => {
          setBatchDeleteOpen(false);
        }}
        onConfirm={() => {
          // #6060：在飞期间 no-op（`confirmRemoveMany` 自带单飞闸门）+ `pending` 禁用两钮；
          // 弹窗等动作 settle 之后才关，不在飞期间重复下发
          if (c.removingMany) {
            return;
          }
          const ids = [...selection.selectedIds];
          void c.confirmRemoveMany(ids).then(() => {
            selection.clear();
            setBatchDeleteOpen(false);
          });
        }}
        open={batchDeleteOpen}
        pending={c.removingMany}
        title="删除选中的资产？"
      />

      {/* ── 目录删除确认（只对空目录开放，判据在逻辑层） ── */}
      <ConfirmDialog
        confirmLabel="删除"
        danger
        description={
          folderToDelete === null
            ? ""
            : `即将删除空目录「${folderToDelete.name}」。目录里没有资产，删除不影响任何文件。`
        }
        onClose={() => {
          setFolderToDelete(null);
        }}
        onConfirm={() => {
          if (folderToDelete === null) {
            return;
          }
          const ok = folders.deleteFolder(folderToDelete);
          if (ok && c.subdirPath === folderToDelete.path) {
            c.selectFolder(null);
          }
          setFolderToDelete(null);
        }}
        open={folderToDelete !== null}
        title="删除这个目录？"
      />

      {/* ── 新建 / 重命名目录命名弹窗（条件挂载：每次打开都是新表单） ── */}
      {folderNameRequest !== null && (
        <AssetFolderNameDialog
          initialName={folderNameRequest.mode === "rename" ? folderNameRequest.name : ""}
          onClose={() => {
            setFolderNameRequest(null);
          }}
          onSubmit={submitFolderName}
          pending={folders.pending}
          title={folderNameRequest.mode === "rename" ? "重命名目录" : "新建子目录"}
        />
      )}

      {/* ── 移动资产到目录的选择弹窗（单卡 / 多选批量共用） ── */}
      <AssetFolderPickerDialog
        assetCount={moveTarget?.count ?? 1}
        assetName={moveTarget?.label ?? ""}
        currentPath={moveTarget?.currentPath ?? null}
        onClose={() => {
          setMoveTarget(null);
        }}
        onSelect={async (path) => {
          if (moveTarget === null) {
            return false;
          }
          const ok =
            moveTarget.ids.length === 1
              ? await folders.moveAsset(moveTarget.ids[0] ?? "", path)
              : await folders.moveAssets(moveTarget.ids, path);
          if (ok) {
            selection.clear();
          }
          return ok;
        }}
        open={moveTarget !== null}
        pending={folders.pending}
        tree={folders.treesByCategory[c.category] ?? []}
      />
    </DocumentFrame>
  );
};
