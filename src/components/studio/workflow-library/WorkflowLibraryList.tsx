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
import { AlertTriangle, Download, LayoutGrid, List, Pin, Search, Star, X } from "lucide-react";
import {
  deriveFormatFlags,
  deriveSyncFlags,
  formatStorageUsage,
  formatStorageUsageDetail,
  isTechnicalName,
  sourceOf,
  storageUsageByLocation,
  type PendingRow,
  type StorageUsage,
  type WorkflowRow,
} from "./workflow-library-config";
import { Hint } from "~/components/ui/hint";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { Button } from "~/components/ui/button";

import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { TruncatedText } from "~/components/ui/truncated-text";
import { stickyTreeHeaderClass } from "~/components/ui/tree-rows";

import { useWorkflowEncapsulation } from "./hooks/use-workflow-encapsulation";
import { SourceTag } from "~/components/ui/source-tag";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import type { DataLocationId } from "~/lib/data-location/data-locations";
import { EmptyState } from "~/components/ui/empty-state";
import { StatusDot } from "~/components/ui/status-dot";
import { ListBadge } from "~/components/ui/list-badge";
import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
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
  pendingLoading?: Record<string, boolean>;
  pendingRows?: Array<PendingRow>;
  search: string;
  selectedId?: string | null;
  stalled?: boolean;
  workflows: Array<WorkflowRow>;
};

/**
 * 左侧工作流列表（#5394）：搜索 + **树形清单**（按来源 / 按用途 / 按模型，与
 * 测试模型页同款交互），选中项高亮，右侧详情联动。三态必须可区分（规范 10.5）：
 * 加载中 → 骨架；拉取超时 → 提示「仍在加载」；确实没有 → 引导导入或配置目录。
 */
export function WorkflowLibraryList({
  workflows,
  pendingRows = [],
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
  const [layout, setLayoutState] = useState<WorkflowTreeLayoutId>(readStoredLayout);
  const [viewMode, setViewMode] = useState<"list" | "grid">(() => {
    const raw = readStorageItem("workflow-library-view-mode:v1");
    return raw === "grid" ? "grid" : "list";
  });
  const FAVORITES_KEY = "workflow-library-favorites:v1";
  const PINNED_KEY = "workflow-library-pinned:v1";
  const RECENTS_KEY = "workflow-library-recents:v1";
  const [favorites, setFavorites] = useState<Record<string, true>>(() => {
    try {
      const raw = readStorageItem(FAVORITES_KEY);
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
  });
  const [pinned, setPinned] = useState<Record<string, true>>(() => {
    try {
      const raw = readStorageItem(PINNED_KEY);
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
  });
  const [recents, setRecents] = useState<Array<string>>(() => {
    try {
      const raw = readStorageItem(RECENTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const toggleFavorite = (id: string) => {
    setFavorites((prev) => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        next[id] = true;
      }
      writeStorageItem(FAVORITES_KEY, JSON.stringify(Object.keys(next)));
      return next;
    });
  };
  const togglePin = (id: string) => {
    setPinned((prev) => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        next[id] = true;
      }
      writeStorageItem(PINNED_KEY, JSON.stringify(Object.keys(next)));
      return next;
    });
  };
  const markRecent = (id: string) => {
    setRecents((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)].slice(0, 20);
      writeStorageItem(RECENTS_KEY, JSON.stringify(next));
      return next;
    });
  };
  /* 展开表态（键 = 节点 key）。缺键默认展开：折叠是「先看别的」的临时动作。 */
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const tree = useMemo(() => buildWorkflowTree(layout, workflows), [layout, workflows]);
  /* 两个落点各自装了什么（#5686）：徽标旁那两行简述的数据来源。 */
  const usage = useMemo(() => storageUsageByLocation(workflows), [workflows]);
  const sameNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of workflows) {
      const key = row.name.trim().toLowerCase();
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
          walk(node.children, depth + 1);
        }
      }
    };
    walk(tree, 0);
    return rows;
  }, [expanded, tree]);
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
    const active = document.activeElement as HTMLElement | null;
    if (!active || !root.contains(active)) return;
    const first = root.querySelector<HTMLElement>('[role="treeitem"]');
    first?.focus();
  }, [search]);
  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const root = treeRef.current;
    if (!root) {
      return;
    }
    const items = [
      ...root.querySelectorAll<HTMLElement>('[role="treeitem"], button[aria-expanded]'),
    ];
    const current = document.activeElement as HTMLElement | null;
    const index = current ? items.indexOf(current) : -1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length === 0) return;
      const nextIndex =
        event.key === "ArrowDown"
          ? index < 0
            ? 0
            : Math.min(items.length - 1, index + 1)
          : index < 0
            ? items.length - 1
            : Math.max(0, index - 1);
      items[nextIndex]?.focus();
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      items.at(0)?.focus();
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      items.at(-1)?.focus();
      return;
    }
    if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && current) {
      const expandedAttr = current.getAttribute("aria-expanded");
      if (expandedAttr !== null) {
        event.preventDefault();
        const shouldOpen = event.key === "ArrowRight";
        const isOpen = expandedAttr === "true";
        if (shouldOpen !== isOpen) {
          current.click();
        }
      }
    }
  };

  const setLayout = (next: WorkflowTreeLayoutId) => {
    setLayoutState(next);
    /* 换布局 = 换键空间，旧表态不作数。写失败（隐私模式 / 配额）只当本次会话内有效。 */
    setExpanded({});
    writeStorageItem(LAYOUT_STORAGE_KEY, next);
  };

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

      {/* 布局切换：三种布局共用同一份行（#5394），就地挂在树上方。 */}
      {!empty && (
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
              className="h-7 w-7 p-0"
              onClick={() => {
                setViewMode("list");
                writeStorageItem("workflow-library-view-mode:v1", "list");
              }}
              size="sm"
              variant={viewMode === "list" ? "secondary" : "ghost"}
            >
              <List size={14} />
            </Button>
            <Button
              aria-label="网格视图"
              className="h-7 w-7 p-0"
              onClick={() => {
                setViewMode("grid");
                writeStorageItem("workflow-library-view-mode:v1", "grid");
              }}
              size="sm"
              variant={viewMode === "grid" ? "secondary" : "ghost"}
            >
              <LayoutGrid size={14} />
            </Button>
          </div>
        </div>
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
          <div className="grid grid-cols-2 gap-2">
            {workflows.map((workflow) => {
              const { usable } = deriveFormatFlags(workflow);
              const sameName = (sameNameCounts.get(workflow.name.trim().toLowerCase()) ?? 1) > 1;
              return (
                <button
                  className={cn(
                    "border-border bg-subtle hover:bg-subtle-hover flex flex-col gap-1.5 rounded-lg border p-2 text-left",
                    selectedId === workflow.id && "border-primary/40 bg-primary/5",
                  )}
                  key={workflow.id}
                  onClick={() => {
                    markRecent(workflow.id);
                    onSelect(workflow.id);
                  }}
                  type="button"
                >
                  <div className="bg-panel-deep text-ink-faint flex h-20 items-center justify-center rounded-md text-[11px]">
                    {workflow.taskType ?? "工作流"}
                  </div>
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">
                      {workflow.name}
                    </span>
                    {sameName && <span className="text-warning text-[10px]">同名</span>}
                  </div>
                  <div className="text-ink-faint flex flex-wrap items-center gap-1 text-[11px]">
                    <span>{sourceOf(workflow)}</span>
                    <span>·</span>
                    <span>{workflow.taskType ?? "未分类"}</span>
                    {!usable && <span className="text-destructive">· 无可执行内容</span>}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {(pinnedRows.length > 0 || favoriteRows.length > 0 || recentRows.length > 0) && (
              <div className="flex flex-col gap-2">
                {pinnedRows.length > 0 && (
                  <section className="flex flex-col gap-1">
                    <p className="text-ink-faint px-1 text-[11px] font-medium">置顶</p>
                    {pinnedRows.map((row) => (
                      <WorkflowListItem
                        favorite={!!favorites[row.id]}
                        key={`pin:${row.id}`}
                        level={1}
                        onClick={() => {
                          markRecent(row.id);
                          onSelect(row.id);
                        }}
                        onToggleFavorite={() => {
                          toggleFavorite(row.id);
                        }}
                        onTogglePin={() => {
                          togglePin(row.id);
                        }}
                        pinned
                        sameNameCount={sameNameCounts.get(row.name.trim().toLowerCase()) ?? 1}
                        selected={selectedId === row.id}
                        tabIndex={-1}
                        workflow={row}
                      />
                    ))}
                  </section>
                )}
                {favoriteRows.length > 0 && (
                  <section className="flex flex-col gap-1">
                    <p className="text-ink-faint px-1 text-[11px] font-medium">收藏</p>
                    {favoriteRows.map((row) => (
                      <WorkflowListItem
                        favorite
                        key={`fav:${row.id}`}
                        level={1}
                        onClick={() => {
                          markRecent(row.id);
                          onSelect(row.id);
                        }}
                        onToggleFavorite={() => {
                          toggleFavorite(row.id);
                        }}
                        onTogglePin={() => {
                          togglePin(row.id);
                        }}
                        pinned={!!pinned[row.id]}
                        sameNameCount={sameNameCounts.get(row.name.trim().toLowerCase()) ?? 1}
                        selected={selectedId === row.id}
                        tabIndex={-1}
                        workflow={row}
                      />
                    ))}
                  </section>
                )}
                {recentRows.length > 0 && (
                  <section className="flex flex-col gap-1">
                    <p className="text-ink-faint px-1 text-[11px] font-medium">最近使用</p>
                    {recentRows.map((row) => (
                      <WorkflowListItem
                        favorite={!!favorites[row.id]}
                        key={`recent:${row.id}`}
                        level={1}
                        onClick={() => {
                          markRecent(row.id);
                          onSelect(row.id);
                        }}
                        onToggleFavorite={() => {
                          toggleFavorite(row.id);
                        }}
                        onTogglePin={() => {
                          togglePin(row.id);
                        }}
                        pinned={!!pinned[row.id]}
                        sameNameCount={sameNameCounts.get(row.name.trim().toLowerCase()) ?? 1}
                        selected={selectedId === row.id}
                        tabIndex={-1}
                        workflow={row}
                      />
                    ))}
                  </section>
                )}
              </div>
            )}
            <div
              aria-label="工作流树"
              className="outline-none"
              onKeyDown={onTreeKeyDown}
              ref={treeRef}
              role="tree"
              tabIndex={0}
            >
              {(() => {
                const virtualItems = virtualizer.getVirtualItems();
                const renderLeaf = (row: {
                  depth: number;
                  kind: "leaf";
                  node: WorkflowTreeNode;
                  workflow: WorkflowRow;
                }) => {
                  const workflow = row.workflow;
                  return (
                    <WorkflowListItem
                      favorite={!!favorites[workflow.id]}
                      level={row.depth + 1}
                      onClick={() => {
                        markRecent(workflow.id);
                        onSelect(workflow.id);
                      }}
                      onToggleFavorite={() => {
                        toggleFavorite(workflow.id);
                      }}
                      onTogglePin={() => {
                        togglePin(workflow.id);
                      }}
                      pinned={!!pinned[workflow.id]}
                      sameNameCount={sameNameCounts.get(workflow.name.trim().toLowerCase()) ?? 1}
                      selected={selectedId === workflow.id}
                      tabIndex={-1}
                      workflow={workflow}
                    />
                  );
                };
                const renderBranchRow = (row: {
                  depth: number;
                  kind: "branch";
                  node: WorkflowTreeNode;
                }) => {
                  const open = expanded[row.node.key] ?? true;
                  return (
                    <button
                      aria-expanded={open}
                      aria-level={row.depth + 1}
                      className={cn(
                        stickyTreeHeaderClass(row.depth, "bg-panel-deep"),
                        "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left hover:bg-subtle",
                        row.depth === 0
                          ? "text-ink text-xs font-semibold"
                          : "text-ink-muted text-xs font-medium",
                      )}
                      data-slot="disclosure-trigger"
                      onClick={() => {
                        setExpanded((prev) => ({ ...prev, [row.node.key]: !open }));
                      }}
                      role="treeitem"
                      tabIndex={-1}
                      type="button"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "text-muted-foreground inline-block transition-transform",
                          open ? "rotate-90" : "",
                        )}
                      >
                        ›
                      </span>
                      <TruncatedText className="min-w-0 flex-1 truncate text-left">
                        {row.node.label}
                      </TruncatedText>
                      <span className="text-muted-foreground text-2xs shrink-0 tabular-nums">
                        {leafCount(row.node)}
                      </span>
                    </button>
                  );
                };

                if (virtualItems.length === 0 && flatRows.length > 0) {
                  return (
                    <div className="flex flex-col gap-0.5">
                      {flatRows.map((row) => (
                        <div key={row.node.key}>
                          {row.kind === "leaf" ? renderLeaf(row) : renderBranchRow(row)}
                        </div>
                      ))}
                    </div>
                  );
                }

                return (
                  <div
                    className="relative w-full"
                    style={{ height: `${virtualizer.getTotalSize()}px` }}
                  >
                    {virtualItems.map((virtualRow) => {
                      const row = flatRows[virtualRow.index];
                      if (!row) {
                        return null;
                      }
                      return (
                        <div
                          className="absolute top-0 left-0 w-full pb-0.5"
                          data-index={virtualRow.index}
                          key={row.node.key}
                          ref={virtualizer.measureElement}
                          style={{ transform: `translateY(${virtualRow.start}px)` }}
                        >
                          {row.kind === "leaf" ? renderLeaf(row) : renderBranchRow(row)}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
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

/**
 * 树叶子行：名称 + 类型 + 状态徽标 + 来源，全部同一行。徽标一律 `shrink-0`，
 * 名称占剩余宽度（`flex-1` + `min-w-0` + `truncate`）。
 */
function shortPathLabel(sourcePath: string | null | undefined): string | null {
  if (typeof sourcePath !== "string" || sourcePath.trim() === "") {
    return null;
  }
  const normalized = sourcePath.replaceAll("\\", "/");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 2) {
    return normalized;
  }
  return `…/${parts.slice(-2).join("/")}`;
}

function mtimeLabel(sec: number | null | undefined): string | null {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) {
    return null;
  }
  const date = new Date(sec * 1000);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toLocaleString();
}

function WorkflowListItem({
  workflow,
  selected,
  onClick,
  sameNameCount,
  tabIndex = -1,
  level = 1,
  favorite = false,
  onToggleFavorite,
  pinned = false,
  onTogglePin,
}: {
  favorite?: boolean;
  level?: number;
  onClick: () => void;
  onToggleFavorite?: () => void;
  onTogglePin?: () => void;
  pinned?: boolean;
  sameNameCount: number;
  selected: boolean;
  tabIndex?: number;
  workflow: WorkflowRow;
}) {
  const { usable } = deriveFormatFlags(workflow);
  const { missing, canResync } = deriveSyncFlags(workflow);
  const isTech = isTechnicalName(workflow.name);
  const { status: encapsulation } = useWorkflowEncapsulation({
    io: workflow.workflowIO ?? null,
    paramMap: workflow.paramMap ?? null,
    mode: workflow.defaultMode ?? workflow.taskType ?? null,
  });
  const shortPath = shortPathLabel(workflow.sourcePath);
  const modified = mtimeLabel(workflow.diskMtimeSec ?? workflow.sourceMtimeSec);
  const disambiguate = sameNameCount > 1;
  const detailTitle = [
    workflow.sourcePath ? `路径：${workflow.sourcePath}` : null,
    modified ? `修改时间：${modified}` : null,
    `ID：${workflow.id.slice(0, 8)}`,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div
      aria-level={level}
      aria-selected={selected}
      className={cn(
        "flex h-auto w-full min-w-0 cursor-pointer flex-col rounded-lg border px-2 py-1.5 text-left font-normal",
        selected
          ? "border-primary/40 from-primary/15 to-accent/10 bg-linear-to-br"
          : "bg-subtle hover:border-border hover:bg-subtle border-transparent",
      )}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      role="treeitem"
      tabIndex={tabIndex}
      title={detailTitle}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {onTogglePin && (
            <button
              aria-label={pinned ? `取消置顶 ${workflow.name}` : `置顶 ${workflow.name}`}
              className={cn(
                "shrink-0 rounded p-0.5",
                pinned ? "text-primary" : "text-ink-faint hover:text-ink",
              )}
              onClick={(e) => {
                e.stopPropagation();
                onTogglePin();
              }}
              type="button"
            >
              <Pin aria-hidden="true" className={pinned ? "fill-current" : ""} size={12} />
            </button>
          )}
          {onToggleFavorite && (
            <button
              aria-label={favorite ? `取消收藏 ${workflow.name}` : `收藏 ${workflow.name}`}
              className={cn(
                "shrink-0 rounded p-0.5",
                favorite ? "text-warning" : "text-ink-faint hover:text-ink",
              )}
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite();
              }}
              type="button"
            >
              <Star aria-hidden="true" className={favorite ? "fill-current" : ""} size={12} />
            </button>
          )}
          <Hint label={workflow.name}>
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-xs leading-tight font-medium",
                isTech ? "text-ink-strong font-mono" : "text-ink-bright",
              )}
            >
              {workflow.name}
            </span>
          </Hint>
          {disambiguate && (
            <ListBadge title={`同名 ${sameNameCount} 份，可通过路径或时间区分`} tone="warning">
              同名 {sameNameCount}
            </ListBadge>
          )}
          {workflow.taskType && (
            <span className="shrink-0">
              <TaskTypeChip taskType={workflow.taskType} />
            </span>
          )}
          {!usable && (
            <ListBadge title="没有工作流(RAW)原件 —— 没有可执行内容" tone="danger">
              无可执行内容
            </ListBadge>
          )}
          {usable && (
            <ListBadge
              className={encapsulation.ready ? "" : "text-encap-pending bg-warning/12"}
              title={
                encapsulation.ready
                  ? `对外参数已配置（${encapsulation.resolvedCount}/${encapsulation.entries.length}）`
                  : `对外参数未配置：${encapsulation.missingLabels.join("、") || "提示词口未落到端口"}`
              }
              tone={encapsulation.ready ? "success" : "warning"}
            >
              {encapsulation.ready ? "✓" : "！"}
            </ListBadge>
          )}
          {canResync && (
            <ListBadge title={missing ? "本地文件已丢失" : "本地文件有更新"} tone="warning">
              {missing ? "已丢失" : "有更新"}
            </ListBadge>
          )}
          <SourceTag source={workflow.source} />
        </div>
        {disambiguate && (shortPath !== null || modified !== null) && (
          <div className="text-ink-faint flex min-w-0 items-center gap-2 text-[11px]">
            {shortPath !== null && <span className="truncate">{shortPath}</span>}
            {modified !== null && <span className="shrink-0 tabular-nums">{modified}</span>}
            <span className="shrink-0 font-mono">{workflow.id.slice(0, 8)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
