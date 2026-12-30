"use client";

/**
 * `AssetFolderTree` — 资产库左侧的目录树（ISSUE #4943）。
 *
 * 7 个固定分类作为根节点（不可增删改名，点击 = 选中该分类）；分类下挂用户
 * 自建的多级子目录，点击目录 = 选中（过滤右侧网格）并展开/收起。目录行的
 * 悬停动作：新建子目录 / 重命名 / 删除（删除只对「空且无下级」的目录开放，
 * 判据由逻辑层把关，这里只负责把不该点的藏起来）。分类根同样有 hover 才露出
 * 的「新建目录」动作；当前选中的分类 / 目录底部另有一条有形入口（触屏 / 窄屏
 * 没有 hover，靠选中把它显出来），整棵树最多一条（#5915）。
 *
 * 折叠交互与 a11y 走 `Disclosure`、缩进与引导线走 `TreeChildren`
 * （树形三基元复用，与 workshop 的模型树同款手法）；本文件只管渲染与回调
 * （规范 17 §17.2 第③层：不出现取数与业务规则）。
 */
import { Folder, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useState, type DragEvent } from "react";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Skeleton } from "~/components/ui/skeleton";
import { TreeChildren } from "~/components/ui/tree-rows";
import { TruncatedText } from "~/components/ui/truncated-text";
import { useExpansionSet } from "~/components/ui/expansion-set";
import { cn } from "~/lib/utils";
import type { FolderNode } from "~/lib/media/asset-folders";

import { ASSET_DRAG_MIME, readAssetDragIds } from "./asset-drag";
import { ASSET_CATEGORIES, assetCategoryLabel } from "./asset-categories";

export type AssetFolderTreeProps = {
  /** 当前选中的分类键。 */
  category: string;
  /** 各分类的资产总数（根节点角标）。 */
  categoryTotals: Record<string, number>;
  /** 目录计数读取失败的可读原因（#6096：读失败 ≠ 七个分类都 0、子目录整棵消失）。 */
  error?: string | null;
  loading: boolean;
  /** 打开「新建子目录」弹窗（parentPath = null 表示挂在分类根下）。 */
  onCreateFolder: (parentPath: string | null) => void;
  /** 打开「删除目录」确认。 */
  onDeleteFolder: (node: FolderNode) => void;
  /** 把拖进来的资产移动到目录（路径空串 = 分类根，#5811）。 */
  onDropAssets?: (assetIds: Array<string>, targetPath: string) => void;
  /** 打开「重命名目录」弹窗。 */
  onRenameFolder: (path: string, name: string) => void;
  /** 重试读取目录计数（error 档的出口）。 */
  onRetry?: () => void;
  onSelectCategory: (category: string) => void;
  onSelectFolder: (path: string | null) => void;
  /** 当前选中的目录路径（null = 分类根）。 */
  subdirPath: string | null;
  /** 各分类的目录树（键 = 分类键，来自逻辑层）。 */
  treesByCategory: Record<string, Array<FolderNode>>;
};

type DropHandlers = {
  onDragLeave: () => void;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
};

type FolderTreeContext = {
  dropHandlers: (targetPath: string) => DropHandlers;
  dropTarget: string | null;
  expansion: ReturnType<typeof useExpansionSet>;
  onCreateFolder: (parentPath: string | null) => void;
  onDeleteFolder: (node: FolderNode) => void;
  onRenameFolder: (path: string, name: string) => void;
  onSelectCategory: (category: string) => void;
  onSelectFolder: (path: string | null) => void;
  subdirPath: string | null;
};

/** 计数角标（与旧分类 chip 的角标同款形态）。 */
const CountBadge = ({ count }: { count: number }) => {
  return (
    <span className="text-3xs shrink-0 rounded-full bg-current/8 px-1.5 py-0.5 font-bold tabular-nums">
      {count}
    </span>
  );
};

/** 选中节点底部的「新建子目录」行（#5915）：整棵树最多一条，触屏靠选中把它显出来。 */
const CreateFolderRow = ({
  onCreate,
  parentLabel,
}: {
  onCreate: () => void;
  parentLabel: string;
}) => {
  return (
    <Button
      aria-label={`在 ${parentLabel} 下新建子目录`}
      className="text-ink-fainter hover:border-primary-500/40 hover:text-primary-strong w-full justify-center gap-1 rounded-md border border-dashed border-transparent px-2"
      onClick={onCreate}
      size="xs"
      variant="ghost"
    >
      <FolderPlus aria-hidden className="size-4" data-icon="inline-start" />
      新建子目录
    </Button>
  );
};

/** 选中目录的常驻操作区：触屏 / 窄屏没有 hover，同一处常驻给出
 *  新建子目录、重命名与删除空目录入口。 */
const SelectedFolderActions = ({
  node,
  onCreateFolder,
  onDeleteFolder,
  onRenameFolder,
}: {
  node: FolderNode;
  onCreateFolder: (parentPath: string | null) => void;
  onDeleteFolder: (node: FolderNode) => void;
  onRenameFolder: (path: string, name: string) => void;
}) => {
  const deletable = node.count === 0 && node.children.length === 0;
  return (
    <div className="flex flex-col gap-0.5">
      <CreateFolderRow
        onCreate={() => {
          onCreateFolder(node.path);
        }}
        parentLabel={node.name}
      />
      <div className="flex items-center gap-1 px-1">
        <Button
          className="text-ink-faint hover:text-primary-strong flex-1 justify-center gap-1"
          onClick={() => {
            onRenameFolder(node.path, node.name);
          }}
          size="xs"
          variant="ghost"
        >
          <Pencil aria-hidden className="size-4" data-icon="inline-start" />
          重命名
        </Button>
        {deletable ? (
          <Button
            className="text-ink-faint hover:text-danger-strong flex-1 justify-center gap-1"
            onClick={() => {
              onDeleteFolder(node);
            }}
            size="xs"
            variant="ghost"
          >
            <Trash2 aria-hidden className="size-4" data-icon="inline-start" />
            删除空目录
          </Button>
        ) : null}
      </div>
    </div>
  );
};

/** 目录行（递归）：点击整行 = 选中该目录并切换展开。 */
const FolderRow = ({
  ctx,
  depth,
  node,
}: {
  ctx: FolderTreeContext;
  depth: number;
  node: FolderNode;
}) => {
  const { expansion, subdirPath } = ctx;
  const open = expansion.map[node.path] ?? true;
  const selected = subdirPath === node.path;
  const deletable = node.count === 0 && node.children.length === 0;
  return (
    <div
      className={cn("rounded-md", ctx.dropTarget === node.path && "ring-primary/40 ring-2")}
      data-drop-path={node.path}
      {...ctx.dropHandlers(node.path)}
    >
      <Disclosure
        className={cn(
          "rounded-md pr-1 text-xs font-medium",
          /* 选中态 = 一圈品牌色框：目录树是密集列表，
             每行铺一层品牌浅底读起来就是「一片紫」，而它只需要说清「当前选的是哪个目录」。 */
          selected ? "u-selection text-ink" : "text-ink-muted hover:bg-subtle hover:text-ink",
        )}
        marker="chevron"
        onOpenChange={(nextOpen) => {
          ctx.onSelectFolder(node.path);
          expansion.set(node.path, nextOpen);
        }}
        open={open}
        rootClassName="group/folder-row flex items-center gap-1"
        trailing={
          <span
            aria-label={`${node.name} 的目录操作`}
            className={cn(
              "flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity",
              "group-focus-within/folder-row:opacity-100 group-hover/folder-row:opacity-100",
              /* 触屏 / 窄屏没有 hover：行内操作常驻可见。 */
              "max-md:opacity-100 [@media(hover:none)]:opacity-100",
            )}
            role="group"
          >
            {selected ? null : (
              <Button
                aria-label={`在 ${node.name} 下新建子目录`}
                className="text-ink-faint hover:text-primary-strong size-6 rounded-md"
                onClick={() => {
                  ctx.onCreateFolder(node.path);
                }}
                size="icon-xs"
                variant="ghost"
              >
                <FolderPlus aria-hidden className="size-4" data-icon="inline-start" />
              </Button>
            )}
            <Button
              aria-label={`重命名目录 ${node.name}`}
              className="text-ink-faint hover:text-primary-strong size-6 rounded-md"
              onClick={() => {
                ctx.onRenameFolder(node.path, node.name);
              }}
              size="icon-xs"
              variant="ghost"
            >
              <Pencil aria-hidden className="size-4" data-icon="inline-start" />
            </Button>
            {deletable && (
              <Button
                aria-label={`删除空目录 ${node.name}`}
                className="text-ink-faint hover:text-danger-strong size-6 rounded-md"
                onClick={() => {
                  ctx.onDeleteFolder(node);
                }}
                size="icon-xs"
                variant="ghost"
              >
                <Trash2 aria-hidden className="size-4" data-icon="inline-start" />
              </Button>
            )}
          </span>
        }
        trigger={
          <span className="flex min-w-0 flex-1 items-center gap-1.5" data-folder-path={node.path}>
            <Folder aria-hidden className="size-4 shrink-0" />
            <TruncatedText className="min-w-0 flex-1 truncate text-left">{node.name}</TruncatedText>
            <CountBadge count={node.count} />
          </span>
        }
      >
        <TreeChildren className="flex flex-col gap-0.5" depth={depth + 1}>
          {node.children.map((child) => (
            <FolderRow ctx={ctx} depth={depth + 1} key={child.path} node={child} />
          ))}
          {/* 选中目录才露出常驻操作区：触屏 / 窄屏没有 hover，
             新建子目录之外同一处常驻给出重命名与删除空目录入口。 */}
          {selected ? (
            <SelectedFolderActions
              node={node}
              onCreateFolder={ctx.onCreateFolder}
              onDeleteFolder={ctx.onDeleteFolder}
              onRenameFolder={ctx.onRenameFolder}
            />
          ) : null}
        </TreeChildren>
      </Disclosure>
    </div>
  );
};

/** 分类根节点（固定 7 项）及其子目录树。 */
const CategoryRow = ({
  categoryKey,
  ctx,
  folders,
  selected,
  total,
}: {
  categoryKey: string;
  ctx: FolderTreeContext;
  folders: Array<FolderNode>;
  selected: boolean;
  total: number;
}) => {
  const label = assetCategoryLabel(categoryKey);
  return (
    <div
      className={cn(ctx.dropTarget === "" && "ring-primary/40 rounded-md ring-2")}
      {...ctx.dropHandlers("")}
    >
      {/* 分类根：固定节点，点击 = 选中该分类（回到它的根目录）。
          新建入口收在行尾（hover / focus 露出），未选中时是图标，
          选中后由下方那一条有形入口承担。 */}
      <div className="group/category-row flex items-center gap-1">
        <Button
          aria-current={selected ? "true" : undefined}
          className={cn(
            "h-auto min-w-0 flex-1 justify-start gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-semibold",
            selected ? "u-selection text-ink" : "text-ink hover:bg-subtle",
          )}
          data-category={categoryKey}
          onClick={() => {
            ctx.onSelectCategory(categoryKey);
          }}
          variant="ghost"
        >
          <Folder aria-hidden className="size-4 shrink-0" data-icon="inline-start" />
          <TruncatedText className="min-w-0 flex-1 truncate">{label}</TruncatedText>
          <CountBadge count={total} />
        </Button>
        {selected ? null : (
          <span
            aria-label={`${label} 的分类操作`}
            className={cn(
              "flex shrink-0 items-center opacity-0 transition-opacity",
              "group-focus-within/category-row:opacity-100 group-hover/category-row:opacity-100",
              "max-md:opacity-100 [@media(hover:none)]:opacity-100",
            )}
            role="group"
          >
            <Button
              aria-label={`在 ${label} 分类下新建目录`}
              className="text-ink-faint hover:text-primary-strong size-6 rounded-md"
              onClick={() => {
                ctx.onCreateFolder(null);
              }}
              size="icon-xs"
              variant="ghost"
            >
              <FolderPlus aria-hidden className="size-4" data-icon="inline-start" />
            </Button>
          </span>
        )}
      </div>
      <TreeChildren className="flex flex-col gap-0.5" depth={1}>
        {folders.map((node) => (
          <FolderRow ctx={ctx} depth={1} key={node.path} node={node} />
        ))}
        {selected ? (
          <CreateFolderRow
            onCreate={() => {
              ctx.onCreateFolder(null);
            }}
            parentLabel={label}
          />
        ) : null}
      </TreeChildren>
    </div>
  );
};

export const AssetFolderTree = (props: AssetFolderTreeProps) => {
  const {
    category,
    categoryTotals,
    error = null,
    loading,
    onDeleteFolder,
    onDropAssets,
    onCreateFolder,
    onRenameFolder,
    onRetry,
    onSelectCategory,
    onSelectFolder,
    subdirPath,
    treesByCategory,
  } = props;
  /* 展开表态（键 = 目录路径）。缺键默认展开：折叠是「先看别的」的临时动作。 */
  const expansion = useExpansionSet();
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const dropHandlers = (targetPath: string): DropHandlers => ({
    onDragLeave: () => {
      setDropTarget((current) => (current === targetPath ? null : current));
    },
    onDragOver: (event) => {
      if (onDropAssets === undefined || !event.dataTransfer.types.includes(ASSET_DRAG_MIME)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setDropTarget(targetPath);
    },
    onDrop: (event) => {
      if (onDropAssets === undefined) {
        return;
      }
      const assetIds = readAssetDragIds(event.dataTransfer);
      setDropTarget(null);
      if (assetIds.length === 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onDropAssets(assetIds, targetPath);
    },
  });

  const ctx: FolderTreeContext = {
    dropHandlers,
    dropTarget,
    expansion,
    onCreateFolder,
    onDeleteFolder,
    onRenameFolder,
    onSelectCategory,
    onSelectFolder,
    subdirPath,
  };

  return (
    <nav aria-label="资产目录树" className="flex flex-col gap-1">
      {/* 计数读失败 ≠ 七个分类都是 0、子目录都没建（#6096）：树根照常列（分类是固定的），
          但顶部挂一条错误提示 + 重试，别把故障静默成「你的目录是空的」。 */}
      {error !== null && !loading ? (
        <div
          className="border-destructive/30 bg-subtle text-ink-muted text-2xs flex items-center gap-2 rounded-md border px-2 py-1.5"
          role="alert"
        >
          <span className="min-w-0 flex-1">{error}</span>
          {onRetry === undefined ? null : (
            <Button onClick={onRetry} size="xs" variant="ghost">
              重试
            </Button>
          )}
        </div>
      ) : null}
      {loading
        ? null
        : ASSET_CATEGORIES.map((cat) => (
            <CategoryRow
              categoryKey={cat.key}
              ctx={ctx}
              folders={treesByCategory[cat.key] ?? []}
              key={cat.key}
              selected={category === cat.key && subdirPath === null}
              total={categoryTotals[cat.key] ?? 0}
            />
          ))}
      {loading && (
        <div aria-label="目录加载中" className="flex flex-col gap-2 px-2 py-1" role="status">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton className="h-5 w-full rounded-md" key={i} />
          ))}
        </div>
      )}
    </nav>
  );
};
