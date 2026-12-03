"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEventHandler,
  type KeyboardEvent,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { textHandler } from "~/lib/form-props";
import { AlertTriangle, Download, LayoutGrid, List, Search, X } from "lucide-react";
import {
  deriveFormatFlags,
  formatStorageUsage,
  formatStorageUsageDetail,
  sourceOf,
  storageUsageByLocation,
  type PendingRow,
  type StorageUsage,
  type WorkflowRow,
} from "./workflow-library-config";
import { Hint } from "~/components/ui/hint";
import { Button } from "~/components/ui/button";

import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { TruncatedText } from "~/components/ui/truncated-text";
import { stickyTreeHeaderClass } from "~/components/ui/tree-rows";

import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import type { DataLocationId } from "~/lib/data-location/data-locations";
import { EmptyState } from "~/components/ui/empty-state";
import { StatusDot } from "~/components/ui/status-dot";
import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { isKeyIn } from "~/lib/keyboard";
import { normalizeNeedle } from "~/lib/list-filter";
import { WorkflowListItem } from "./WorkflowListItem";
import { WorkflowBatchBar, WorkflowBatchToggle } from "./WorkflowBatchBar";
import type { WorkflowBatchController } from "./hooks/use-workflow-batch";
import { cn } from "~/lib/utils";
import {
  buildWorkflowTree,
  leafCount,
  WORKFLOW_TREE_LAYOUTS,
  type WorkflowTreeLayoutId,
  type WorkflowTreeNode,
} from "./workflow-tree";

/** 布局偏好的本地持久化键（写不进就退化为会话内记忆，不致命）。 */
const LAYOUT_STORAGE_KEY = "comfyapp:workflow-library:tree-layout";

/** 批量模式点行 = 勾选；普通模式 = 打开详情（#5733）。 */
function pickWorkflowItem(
  id: string,
  batch: WorkflowBatchController | undefined,
  selectionMode: boolean,
  onSelect: (id: string) => void,
): void {
  if (selectionMode && batch !== undefined) {
    batch.toggleSelected(id);
    return;
  }
  onSelect(id);
}

function readStoredLayout(): WorkflowTreeLayoutId {
  const raw = readStorageItem(LAYOUT_STORAGE_KEY);
  return WORKFLOW_TREE_LAYOUTS.find((layout) => layout.id === raw)?.id ?? "source";
}

/**
 * 一枚「数据存放位置」徽标 + 一行「里面是什么」的简述（#5686）。
 *
 * 徽标的悬浮说明给的是**落点**（目录 / 表名），这一行给的是**内容概况**
 * （共几个、按用途怎么分）—— 两句合起来才是「我该往哪边找」。一行放不下时
 * 文字截断，完整明细走悬浮提示（用 `ui/hint`，不写原生 title）。
 */
function StorageUsageLine({ id, usage }: { id: DataLocationId; usage: StorageUsage }) {
  const summary = formatStorageUsage(usage);
  return (
    <p className="flex min-w-0 items-center gap-1.5">
      <DataLocationBadge id={id} />
      <Hint label={formatStorageUsageDetail(usage)}>
        <TruncatedText className="text-muted-foreground text-2xs min-w-0 flex-1 truncate">
          {summary}
        </TruncatedText>
      </Hint>
    </p>
  );
}

type WorkflowLibraryListProps = {
  batch?: WorkflowBatchController;
  batchTags?: ReadonlyArray<string>;
  dragActive?: boolean;
  fileErr?: string | null;
  loadError?: string | null;
  loading?: boolean;
  localRootsHint?: string | null;
  onDragEnter?: DragEventHandler<HTMLDivElement>;
  onDragLeave?: DragEventHandler<HTMLDivElement>;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
  onLoadPending?: (pending: PendingRow) => void;
  onRefresh?: () => void;
  onSearchChange: (value: string) => void;
  onSelect: (id: string) => void;
  onToggleSelectionMode?: () => void;
  pendingLoading?: Record<string, boolean>;
  pendingRows?: Array<PendingRow>;
  search: string;
  selectedId?: string | null;
  selectionMode?: boolean;
  stalled?: boolean;
  workflows: Array<WorkflowRow>;
};

const FAVORITES_KEY = "workflow-library-favorites:v1";
const PINNED_KEY = "workflow-library-pinned:v1";
const RECENTS_KEY = "workflow-library-recents:v1";
const VIEW_MODE_KEY = "workflow-library-view-mode:v1";

function readIdMap(key: string): Record<string, true> {
  try {
    const raw = readStorageItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return {};
    const out: Record<string, true> = {};
    for (const id of parsed) {
      if (typeof id === "string" && id) out[id] = true;
    }
    return out;
  } catch {
    return {};
  }
}

function readRecents(): Array<string> {
  try {
    const raw = readStorageItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function WorkflowListToolbar({
  layout,
  setLayout,
  setViewMode,
  viewMode,
}: {
  layout: WorkflowTreeLayoutId;
  setLayout: (layout: WorkflowTreeLayoutId) => void;
  setViewMode: (mode: "list" | "grid") => void;
  viewMode: "list" | "grid";
}) {
  return (
    <div className="border-border-subtle flex shrink-0 items-center justify-between gap-2 border-b px-2 py-2">
      {viewMode === "list" ? (
        <div
          aria-label="切换工作流树布局"
          className="flex min-w-0 flex-wrap gap-1.5"
          role="radiogroup"
        >
          {WORKFLOW_TREE_LAYOUTS.map((option) => (
            <SelectChip
              key={option.id}
              onClick={() => {
                setLayout(option.id);
              }}
              selected={layout === option.id}
              shape="pill"
            >
              {option.label}
            </SelectChip>
          ))}
        </div>
      ) : (
        <span className="text-ink-faint text-xs">网格视图</span>
      )}
      <div className="flex shrink-0 items-center gap-1">
        <Button
          aria-label="列表视图"
          className="size-7 p-0"
          onClick={() => {
            setViewMode("list");
          }}
          size="sm"
          variant={viewMode === "list" ? "secondary" : "ghost"}
        >
          <List data-icon="inline-start" size={14} />
        </Button>
        <Button
          aria-label="网格视图"
          className="size-7 p-0"
          onClick={() => {
            setViewMode("grid");
          }}
          size="sm"
          variant={viewMode === "grid" ? "secondary" : "ghost"}
        >
          <LayoutGrid data-icon="inline-start" size={14} />
        </Button>
      </div>
    </div>
  );
}

function WorkflowGridView({
  onSelect,
  markRecent,
  sameNameCounts,
  selectedId,
  workflows,
}: {
  markRecent: (id: string) => void;
  onSelect: (id: string) => void;
  sameNameCounts: Map<string, number>;
  selectedId?: string | null;
  selectionMode?: boolean;
  workflows: Array<WorkflowRow>;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {workflows.map((workflow) => {
        const { usable } = deriveFormatFlags(workflow);
        const sameName = (sameNameCounts.get(normalizeNeedle(workflow.name)) ?? 1) > 1;
        return (
          <Button
            className={cn(
              "border-border bg-subtle hover:bg-subtle-hover flex h-auto flex-col items-stretch gap-1.5 rounded-lg border p-2 text-left font-normal",
              selectedId === workflow.id && "border-selection-edge bg-selection-tone",
            )}
            key={workflow.id}
            onClick={() => {
              markRecent(workflow.id);
              onSelect(workflow.id);
            }}
            type="button"
            variant="ghost"
          >
            <div className="bg-panel-deep text-ink-faint text-2xs flex h-20 items-center justify-center rounded-md">
              {workflow.taskType ?? "工作流"}
            </div>
            <div className="flex min-w-0 items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{workflow.name}</span>
              {sameName && <span className="text-warning text-3xs">同名</span>}
            </div>
            <div className="text-ink-faint text-2xs flex flex-wrap items-center gap-1">
              <span>{sourceOf(workflow)}</span>
              <span>·</span>
              <span>{workflow.taskType ?? "未分类"}</span>
              {!usable && <span className="text-destructive">· 无可执行内容</span>}
            </div>
          </Button>
        );
      })}
    </div>
  );
}

function WorkflowQuickAccess({
  batch,
  favoriteRows,
  favorites,
  markRecent,
  onSelect,
  pinned,
  pinnedRows,
  recentRows,
  sameNameCounts,
  selectedId,
  selectionMode = false,
  toggleFavorite,
  togglePin,
}: {
  batch?: WorkflowBatchController;
  favoriteRows: Array<WorkflowRow>;
  favorites: Record<string, true>;
  markRecent: (id: string) => void;
  onSelect: (id: string) => void;
  pinned: Record<string, true>;
  pinnedRows: Array<WorkflowRow>;
  recentRows: Array<WorkflowRow>;
  sameNameCounts: Map<string, number>;
  selectedId?: string | null;
  selectionMode?: boolean;
  toggleFavorite: (id: string) => void;
  togglePin: (id: string) => void;
}) {
  const groups: Array<{ key: string; label: string; rows: Array<WorkflowRow> }> = [
    { key: "pin", label: "置顶", rows: pinnedRows },
    { key: "fav", label: "收藏", rows: favoriteRows },
    { key: "recent", label: "最近使用", rows: recentRows },
  ].filter((g) => g.rows.length > 0);
  if (groups.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2">
      {groups.map((group) => (
        <section className="flex flex-col gap-1" key={group.key}>
          <p className="text-ink-faint text-2xs px-1 font-medium">{group.label}</p>
          {group.rows.map((row) => (
            <WorkflowListItem
              batchSelected={batch?.selectedIds.has(row.id) ?? false}
              favorite={!!favorites[row.id]}
              key={`${group.key}:${row.id}`}
              level={1}
              onClick={() => {
                markRecent(row.id);
                pickWorkflowItem(row.id, batch, selectionMode, onSelect);
              }}
              onToggleBatch={() => {
                batch?.toggleSelected(row.id);
              }}
              onToggleFavorite={() => {
                toggleFavorite(row.id);
              }}
              onTogglePin={() => {
                togglePin(row.id);
              }}
              pinned={!!pinned[row.id]}
              sameNameCount={sameNameCounts.get(normalizeNeedle(row.name)) ?? 1}
              selected={selectedId === row.id}
              selectionMode={selectionMode}
              tabIndex={-1}
              workflow={row}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function WorkflowTreeBranchRow({
  depth,
  expanded,
  node,
  onToggle,
}: {
  depth: number;
  expanded: boolean;
  node: WorkflowTreeNode;
  onToggle: () => void;
}) {
  /* 一级是「分区头」、二级是「子分类」，两级要有明显层级差（#5869）：
   * 一级给浅底 + 更亮的字 + 胶囊计数，二级只留轻量文字并向右缩进 ——
   * 此前两级共用同一套 class，只差一档字重，读起来像同一层。这里只动视觉
   * token（surface/ink），不引入品牌色当背景面（§3.6.1）。 */
  const isTop = depth === 0;
  return (
    <Button
      aria-expanded={expanded}
      aria-level={depth + 1}
      className={cn(
        stickyTreeHeaderClass(depth, "bg-panel-deep"),
        "flex h-auto w-full items-center justify-start rounded-md py-1.5 text-left font-normal hover:bg-subtle",
        isTop
          ? "border-border-subtle text-ink-bright gap-2 border px-2 text-xs font-semibold"
          : "text-ink-muted ml-2 gap-1.5 pl-2 pr-1 text-xs font-medium",
      )}
      data-slot="disclosure-trigger"
      onClick={onToggle}
      role="treeitem"
      tabIndex={-1}
      type="button"
      variant="ghost"
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-block transition-transform",
          isTop ? "text-ink-soft" : "text-muted-foreground",
          expanded ? "rotate-90" : "",
        )}
      >
        ›
      </span>
      <TruncatedText className="min-w-0 flex-1 truncate text-left">{node.label}</TruncatedText>
      <span
        className={cn(
          "shrink-0 tabular-nums",
          isTop
            ? "bg-surface-2 text-ink-soft rounded-full px-1.5 py-px text-2xs"
            : "text-muted-foreground text-2xs",
        )}
      >
        {leafCount(node)}
      </span>
    </Button>
  );
}

function handleTreeKeyDown(event: KeyboardEvent<HTMLDivElement>, root: HTMLDivElement | null) {
  if (!root) return;
  const items = [...root.querySelectorAll<HTMLElement>('[role="treeitem"], button[aria-expanded]')];
  const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const index = current ? items.indexOf(current) : -1;
  if (isKeyIn(event.key, ["ArrowDown", "ArrowUp"])) {
    event.preventDefault();
    if (items.length === 0) return;
    const nextIndex = isKeyIn(event.key, ["ArrowDown"])
      ? index < 0
        ? 0
        : Math.min(items.length - 1, index + 1)
      : index < 0
        ? items.length - 1
        : Math.max(0, index - 1);
    items[nextIndex]?.focus();
    return;
  }
  if (isKeyIn(event.key, ["Home"])) {
    event.preventDefault();
    items.at(0)?.focus();
    return;
  }
  if (isKeyIn(event.key, ["End"])) {
    event.preventDefault();
    items.at(-1)?.focus();
    return;
  }
  if (isKeyIn(event.key, ["ArrowRight", "ArrowLeft"]) && current) {
    const expandedAttr = current.getAttribute("aria-expanded");
    if (expandedAttr !== null) {
      event.preventDefault();
      const shouldOpen = isKeyIn(event.key, ["ArrowRight"]);
      const isOpen = expandedAttr === "true";
      if (shouldOpen !== isOpen) current.click();
    }
  }
}

function useWorkflowListUiState() {
  const [layout, setLayoutState] = useState<WorkflowTreeLayoutId>(readStoredLayout);
  const [viewMode, setViewMode] = useState<"list" | "grid">(() => {
    const raw = readStorageItem(VIEW_MODE_KEY);
    return raw === "grid" ? "grid" : "list";
  });
  const [favorites, setFavorites] = useState<Record<string, true>>(() => readIdMap(FAVORITES_KEY));
  const [pinned, setPinned] = useState<Record<string, true>>(() => readIdMap(PINNED_KEY));
  const [recents, setRecents] = useState<Array<string>>(readRecents);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const toggleFavorite = (id: string) => {
    const next = { ...favorites };
    if (next[id]) {
      delete next[id];
    } else {
      next[id] = true;
    }
    writeStorageItem(FAVORITES_KEY, JSON.stringify(Object.keys(next)));
    setFavorites(next);
  };
  const togglePin = (id: string) => {
    const next = { ...pinned };
    if (next[id]) {
      delete next[id];
    } else {
      next[id] = true;
    }
    writeStorageItem(PINNED_KEY, JSON.stringify(Object.keys(next)));
    setPinned(next);
  };
  const markRecent = (id: string) => {
    const next = [id, ...recents.filter((x) => x !== id)].slice(0, 20);
    writeStorageItem(RECENTS_KEY, JSON.stringify(next));
    setRecents(next);
  };
  const setLayout = (next: WorkflowTreeLayoutId) => {
    setLayoutState(next);
    setExpanded({});
    writeStorageItem(LAYOUT_STORAGE_KEY, next);
  };
  const toggleViewMode = () => {
    const next = viewMode === "list" ? "grid" : "list";
    setViewMode(next);
    writeStorageItem(VIEW_MODE_KEY, next);
  };

  const setViewModeAndStore = (next: "list" | "grid") => {
    setViewMode(next);
    writeStorageItem(VIEW_MODE_KEY, next);
  };

  return {
    expanded,
    favorites,
    layout,
    markRecent,
    pinned,
    recents,
    setExpanded,
    setLayout,
    setViewMode: setViewModeAndStore,
    toggleFavorite,
    togglePin,
    toggleViewMode,
    viewMode,
  };
}

/**
 * 左侧工作流列表（#5394）：搜索 + **树形清单**（按来源 / 按用途 / 按模型，与
 * 测试模型页同款交互），选中项高亮，右侧详情联动。三态必须可区分（规范 10.5）：
 * 加载中 → 骨架；拉取超时 → 提示「仍在加载」；确实没有 → 引导导入或配置目录。
 */
export function WorkflowLibraryList({
  workflows,
  pendingRows = [],
  batch,
  batchTags = [],
  selectionMode = false,
  onToggleSelectionMode,
  selectedId,
  search,
  onSearchChange,
  onSelect,
  onLoadPending,
  loading = false,
  stalled = false,
  onRefresh,
  localRootsHint = null,
  loadError = null,
  dragActive = false,
  onDragOver,
  onDragEnter,
  onDragLeave,
  onDrop,
  fileErr = null,
  pendingLoading = {},
}: WorkflowLibraryListProps) {
  const empty = workflows.length === 0 && pendingRows.length === 0;
  const {
    expanded,
    favorites,
    layout,
    markRecent,
    pinned,
    recents,
    setExpanded,
    setLayout,
    setViewMode,
    toggleFavorite,
    togglePin,
    viewMode,
  } = useWorkflowListUiState();
  const tree = useMemo(() => buildWorkflowTree(layout, workflows), [layout, workflows]);
  /* 两个落点各自装了什么（#5686）：徽标旁那两行简述的数据来源。 */
  const usage = useMemo(() => storageUsageByLocation(workflows), [workflows]);
  const sameNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of workflows) {
      const key = normalizeNeedle(row.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [workflows]);
  const favoriteRows = useMemo(
    () => workflows.filter((row) => favorites[row.id]),
    [favorites, workflows],
  );
  const pinnedRows = useMemo(() => workflows.filter((row) => pinned[row.id]), [pinned, workflows]);
  const recentRows = useMemo(() => {
    const byId = new Map(workflows.map((row) => [row.id, row]));
    return recents
      .map((id) => byId.get(id))
      .filter((row): row is WorkflowRow => !!row)
      .slice(0, 8);
  }, [recents, workflows]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const flatRows = useMemo(() => {
    const rows: Array<
      | { depth: number; kind: "branch"; node: WorkflowTreeNode }
      | { depth: number; kind: "empty"; node: WorkflowTreeNode }
      | { depth: number; kind: "leaf"; node: WorkflowTreeNode; workflow: WorkflowRow }
    > = [];
    const walk = (nodes: Array<WorkflowTreeNode>, depth: number) => {
      for (const node of nodes) {
        const workflow = node.workflow;
        if (workflow !== undefined) {
          rows.push({ depth, kind: "leaf", node, workflow });
          continue;
        }
        const open = expanded[node.key] ?? true;
        rows.push({ depth, kind: "branch", node });
        if (open) {
          if (node.children.length === 0) {
            /* 按来源的三大类恒定渲染（#5869）：空类给一行占位，而不是一个
             * 展开后啥都没有的标题 —— 那会被读成「折叠坏了」。 */
            rows.push({ depth: depth + 1, kind: "empty", node });
          } else {
            walk(node.children, depth + 1);
          }
        }
      }
    };
    walk(tree, 0);
    return rows;
  }, [expanded, tree]);
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual useVirtualizer 为已知不兼容 React Compiler 的滚动测量
  const virtualizer = useVirtualizer({
    count: flatRows.length,
    estimateSize: (index) => (flatRows[index]?.kind === "branch" ? 36 : 56),
    getScrollElement: () => scrollRef.current,
    overscan: 8,
  });
  const treeRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!search) return;
    const root = treeRef.current;
    if (!root) return;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!active || !root.contains(active)) return;
    const first = root.querySelector<HTMLElement>('[role="treeitem"]');
    first?.focus();
  }, [search]);
  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    handleTreeKeyDown(event, treeRef.current);
  };
  const renderTreeRow = (row: (typeof flatRows)[number]) =>
    row.kind === "empty" ? (
      <div
        className="text-ink-faint text-2xs py-1.5 pl-7"
        data-slot="tree-empty"
        key={`${row.node.key}:empty`}
      >
        暂无工作流
      </div>
    ) : row.kind === "leaf" ? (
      <WorkflowListItem
        batchSelected={batch?.selectedIds.has(row.workflow.id) ?? false}
        favorite={!!favorites[row.workflow.id]}
        level={row.depth + 1}
        onClick={() => {
          markRecent(row.workflow.id);
          pickWorkflowItem(row.workflow.id, batch, selectionMode, onSelect);
        }}
        onToggleBatch={() => {
          batch?.toggleSelected(row.workflow.id);
        }}
        onToggleFavorite={() => {
          toggleFavorite(row.workflow.id);
        }}
        onTogglePin={() => {
          togglePin(row.workflow.id);
        }}
        pinned={!!pinned[row.workflow.id]}
        sameNameCount={sameNameCounts.get(normalizeNeedle(row.workflow.name)) ?? 1}
        selected={selectedId === row.workflow.id}
        selectionMode={selectionMode}
        tabIndex={-1}
        workflow={row.workflow}
      />
    ) : (
      <WorkflowTreeBranchRow
        depth={row.depth}
        expanded={expanded[row.node.key] ?? true}
        node={row.node}
        onToggle={() => {
          setExpanded((prev) => ({ ...prev, [row.node.key]: !(prev[row.node.key] ?? true) }));
        }}
      />
    );

  return (
    <div
      className={[
        "border-border-subtle bg-panel-deep flex h-full w-full min-w-0 flex-col border-r",
        dragActive ? "outline-info/60 outline-2 -outline-offset-2" : "",
      ].join("")}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="border-border-subtle shrink-0 border-b p-3">
        <div className="relative">
          <Search className="text-ink-fainter pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
          <Input
            className="border-border bg-subtle text-ink-bright placeholder:text-ink-fainter focus-visible:border-primary-500/40 h-8 w-full rounded-lg border pr-8 pl-8 text-xs"
            onChange={textHandler(onSearchChange)}
            placeholder="搜索名称、模型、路径、模式…"
            type="text"
            value={search}
          />
          {search !== "" && (
            <Button
              aria-label="清空搜索"
              className="text-ink-fainter hover:text-ink-bright absolute top-1/2 right-1.5 size-6 -translate-y-1/2 rounded-md p-0"
              onClick={() => {
                onSearchChange("");
              }}
              size="icon-xs"
              variant="ghost"
            >
              <X className="size-3.5" data-icon="inline-start" />
            </Button>
          )}
        </div>
        {/* 两枚「数据存放位置」徽标各带一行简述（#5686）：徽标只答「存在哪儿」，
            这一行答「里面是什么」—— 每个落点里的工作流按用途分堆后的条数，
            用户据此判断该往哪边找，不必先扫一遍整棵树。 */}
        <div className="mt-2 flex flex-col gap-1">
          <StorageUsageLine id="workflow-library-disk" usage={usage.disk} />
          <StorageUsageLine id="workflow-library-db" usage={usage.database} />
        </div>
        {!empty && onToggleSelectionMode !== undefined && (
          <WorkflowBatchToggle onToggle={onToggleSelectionMode} selectionMode={selectionMode} />
        )}
      </div>
      {dragActive && (
        <p
          className="border-info/30 bg-info/10 text-info-strong text-2xs border-b px-3 py-1.5 text-center"
          role="status"
        >
          松开即可读取该工作流 JSON
        </p>
      )}
      {fileErr !== null && fileErr !== undefined && fileErr !== "" && (
        <p
          className="border-destructive/25 bg-destructive/8 text-destructive text-2xs border-b px-3 py-1.5"
          role="alert"
        >
          ⚠ {fileErr}
        </p>
      )}
      {selectionMode && batch !== undefined && !empty && (
        <WorkflowBatchBar
          batch={batch}
          currentIds={workflows.map((row) => row.id)}
          onExit={onToggleSelectionMode ?? (() => undefined)}
          tags={batchTags}
        />
      )}

      {!empty && (
        <WorkflowListToolbar
          layout={layout}
          setLayout={setLayout}
          setViewMode={setViewMode}
          viewMode={viewMode}
        />
      )}
      <div className="flex-1 overflow-y-auto px-1.5 py-1.5" ref={scrollRef}>
        {/* 未载入的磁盘工作流放在树**上方**（#5634）：它此前挂在树尾，工作流一多
            就滚出视野，用户会以为「本地工作流没了」。放在首屏可见处，与树同滚动。 */}
        {pendingRows.length > 0 && (
          <div className="border-info/25 bg-info/4 mb-2 rounded-xl border border-dashed p-2.5">
            <p className="text-info-strong text-3xs mb-2 flex items-center gap-1.5 font-medium">
              <StatusDot sizeClass="size-1.5" state="probing" />
              未载入的磁盘工作流（{pendingRows.length}）
            </p>
            <ul className="flex flex-col gap-1">
              {pendingRows.map((pending) => {
                const loadingPending = pendingLoading[pending.id] === true;
                return (
                  <li key={pending.id}>
                    <div className="border-border-subtle bg-subtle flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2">
                      <Hint label={pending.name}>
                        <span className="text-ink-strong text-2xs truncate">{pending.name}</span>
                      </Hint>
                      <Hint label={`载入「${pending.name}」`} wrap>
                        <Button
                          className="text-3xs h-auto shrink-0 gap-1 rounded-md px-2 py-1 whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={loadingPending}
                          onClick={() => onLoadPending?.(pending)}
                          variant="info"
                        >
                          <Download className="size-3" data-icon="inline-start" />
                          {loadingPending ? "载入中…" : "载入"}
                        </Button>
                      </Hint>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {empty && loading ? (
          <ul aria-label="正在加载工作流列表" className="flex flex-col gap-1">
            {[1, 2, 3, 4, 5, 6, 7].map((row) => (
              <li
                className="border-border-subtle bg-subtle rounded-lg border px-2 py-2"
                key={`skeleton-${row}`}
              >
                <div className="bg-border-strong h-3 w-2/3 rounded" />
                <div className="bg-border mt-1.5 h-2.5 w-1/3 rounded" />
              </li>
            ))}
          </ul>
        ) : empty && stalled ? (
          <EmptyState
            action={
              <Button
                className="border-border text-muted-foreground hover:bg-subtle text-2xs h-auto rounded-lg px-3 py-1"
                onClick={onRefresh}
                size="sm"
                variant="outline"
              >
                重试
              </Button>
            }
            description={
              <>
                应用服务可能在编译或重启。可稍候重试；若持续如此，按
                <kbd className="border-border rounded border px-1 font-mono">Ctrl+Shift+L</kbd>
                打开日志面板查看具体原因。
              </>
            }
            icon={AlertTriangle}
            minHeightClass="min-h-40"
            role="alert"
            title="工作流列表还没返回"
            variant="error"
          />
        ) : empty && loadError ? (
          <EmptyState
            action={
              <Button
                className="border-border text-muted-foreground hover:bg-subtle text-2xs h-auto rounded-lg px-3 py-1"
                onClick={onRefresh}
                size="sm"
                variant="outline"
              >
                重试
              </Button>
            }
            description={loadError}
            icon={AlertTriangle}
            minHeightClass="min-h-40"
            role="alert"
            title="工作流列表加载失败"
            variant="error"
          />
        ) : empty ? (
          <EmptyState
            description={
              search
                ? "换个关键词，或清空搜索框看全部。"
                : (localRootsHint ??
                  "点右上角「导入工作流」粘贴 JSON，或在设置里配置本地工作流目录后自动扫描。")
            }
            minHeightClass="min-h-40"
            title={search ? "未找到匹配的工作流" : "还没有工作流"}
          />
        ) : viewMode === "grid" ? (
          <WorkflowGridView
            markRecent={markRecent}
            onSelect={onSelect}
            sameNameCounts={sameNameCounts}
            selectedId={selectedId}
            workflows={workflows}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <WorkflowQuickAccess
              batch={batch}
              favoriteRows={favoriteRows}
              favorites={favorites}
              markRecent={markRecent}
              onSelect={onSelect}
              pinned={pinned}
              pinnedRows={pinnedRows}
              recentRows={recentRows}
              sameNameCounts={sameNameCounts}
              selectedId={selectedId}
              selectionMode={selectionMode}
              toggleFavorite={toggleFavorite}
              togglePin={togglePin}
            />
            <div
              aria-label="工作流树"
              className="outline-none"
              onKeyDown={onTreeKeyDown}
              ref={treeRef}
              role="tree"
              tabIndex={0}
            >
              {virtualizer.getVirtualItems().length === 0 && flatRows.length > 0 ? (
                <div className="flex flex-col gap-0.5">
                  {flatRows.map((row) => (
                    <div key={`${row.kind}:${row.node.key}`}>{renderTreeRow(row)}</div>
                  ))}
                </div>
              ) : (
                <div
                  className="relative w-full"
                  style={{ height: `${virtualizer.getTotalSize()}px` }}
                >
                  {virtualizer.getVirtualItems().map((virtualRow) => {
                    const row = flatRows[virtualRow.index];
                    if (!row) return null;
                    return (
                      <div
                        className="absolute top-0 left-0 w-full pb-0.5"
                        data-index={virtualRow.index}
                        key={`${row.kind}:${row.node.key}`}
                        ref={virtualizer.measureElement}
                        style={{ transform: `translateY(${virtualRow.start}px)` }}
                      >
                        {renderTreeRow(row)}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="border-border-subtle text-ink-fainter text-3xs shrink-0 border-t px-3 py-2">
        共 {workflows.length + pendingRows.length} 个工作流
        {pendingRows.length > 0 ? `（${pendingRows.length} 个未载入）` : ""}
      </div>
    </div>
  );
}
