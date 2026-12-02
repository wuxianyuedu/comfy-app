"use client";

import { useMemo, useState, type DragEventHandler, type ReactNode } from "react";
import { textHandler } from "~/lib/form-props";
import { AlertTriangle, Download, Search, X } from "lucide-react";
import {
  deriveFormatFlags,
  deriveSyncFlags,
  formatStorageUsage,
  formatStorageUsageDetail,
  isTechnicalName,
  storageUsageByLocation,
  type PendingRow,
  type StorageUsage,
  type WorkflowRow,
} from "./workflow-library-config";
import { Hint } from "~/components/ui/hint";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { TruncatedText } from "~/components/ui/truncated-text";
import { stickyTreeHeaderClass, TreeChildren } from "~/components/ui/tree-rows";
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
  /* 展开表态（键 = 节点 key）。缺键默认展开：折叠是「先看别的」的临时动作。 */
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const tree = useMemo(() => buildWorkflowTree(layout, workflows), [layout, workflows]);
  /* 两个落点各自装了什么（#5686）：徽标旁那两行简述的数据来源。 */
  const usage = useMemo(() => storageUsageByLocation(workflows), [workflows]);

  const setLayout = (next: WorkflowTreeLayoutId) => {
    setLayoutState(next);
    /* 换布局 = 换键空间，旧表态不作数。写失败（隐私模式 / 配额）只当本次会话内有效。 */
    setExpanded({});
    writeStorageItem(LAYOUT_STORAGE_KEY, next);
  };

  const renderBranch = (node: WorkflowTreeNode, depth: number): ReactNode => {
    const workflow = node.workflow;
    if (workflow !== undefined) {
      return (
        <WorkflowListItem
          key={node.key}
          onClick={() => {
            onSelect(workflow.id);
          }}
          selected={selectedId === workflow.id}
          workflow={workflow}
        />
      );
    }
    const open = expanded[node.key] ?? true;
    return (
      <Disclosure
        className={cn(
          /* 分组头吸顶（ISSUE #5622）：来源 / 用途分组下的工作流一多，滚下去之后
             仍看得出这一片属于哪一组。底色取侧栏底（`bg-panel-deep`），否则滚过去
             的行会从标签下面透出来。 */
          stickyTreeHeaderClass(depth, "bg-panel-deep"),
          "rounded-md px-2 py-1.5 hover:bg-subtle",
          depth === 0 ? "text-ink text-xs font-semibold" : "text-ink-muted text-xs font-medium",
        )}
        key={node.key}
        marker="chevron"
        onOpenChange={() => {
          setExpanded((prev) => ({ ...prev, [node.key]: !open }));
        }}
        open={open}
        panelClassName="mb-1"
        trigger={
          <span className="flex min-w-0 flex-1 items-center gap-1.5" data-tree-key={node.key}>
            <TruncatedText className="min-w-0 flex-1 truncate text-left">
              {node.label}
            </TruncatedText>
            <span className="text-muted-foreground text-2xs shrink-0 tabular-nums">
              {leafCount(node)}
            </span>
          </span>
        }
      >
        <TreeChildren className="flex flex-col gap-0.5" depth={depth + 1}>
          {node.children.map((child) => renderBranch(child, depth + 1))}
        </TreeChildren>
      </Disclosure>
    );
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
            placeholder="搜索工作流名称…"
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
        <p className="border-info/30 bg-info/10 text-info-strong text-2xs border-b px-3 py-1.5 text-center">
          松开即可读取该工作流 JSON
        </p>
      )}
      {fileErr !== null && fileErr !== undefined && fileErr !== "" && (
        <p className="border-destructive/25 bg-destructive/8 text-destructive text-2xs border-b px-3 py-1.5">
          ⚠ {fileErr}
        </p>
      )}

      {/* 布局切换：三种布局共用同一份行（#5394），就地挂在树上方。 */}
      {!empty && (
        <div
          aria-label="切换工作流树布局"
          className="border-border-subtle flex shrink-0 flex-wrap gap-1.5 border-b px-2 py-2"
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
      )}

      <div className="flex-1 overflow-y-auto px-1.5 py-1.5">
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
        ) : (
          <div aria-label="工作流树" className="flex flex-col gap-0.5" role="tree">
            {tree.map((node) => renderBranch(node, 0))}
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
function WorkflowListItem({
  workflow,
  selected,
  onClick,
}: {
  onClick: () => void;
  selected: boolean;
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

  return (
    <Button
      className={cn(
        "h-auto w-full min-w-0 rounded-lg border px-2 py-1.5 text-left font-normal hover:bg-transparent",
        selected
          ? "border-primary/40 from-primary/15 to-accent/10 bg-linear-to-br"
          : "bg-subtle hover:border-border hover:bg-subtle border-transparent",
      )}
      onClick={onClick}
      role="treeitem"
      variant="ghost"
    >
      <div className="flex min-w-0 items-center gap-1.5">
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
    </Button>
  );
}
