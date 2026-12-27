"use client";

// 工作流库左栏的**呈现件**（#6471 从 WorkflowLibraryList 拆出，过 `max-lines` 硬口径）：
// 视图切换工具栏、网格视图、树的分支行、树的键盘导航。入口组件只负责把它们拼起来。

import type { KeyboardEvent } from "react";
import { useEffect } from "react";

import { LayoutGrid, List, RefreshCw } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { SelectChip } from "~/components/ui/select-chip";
import { Spinner } from "~/components/ui/spinner";
import { TruncatedText } from "~/components/ui/truncated-text";
import { stickyTreeHeaderClass } from "~/components/ui/tree-rows";

import { isKeyIn } from "~/lib/keyboard";
import { cn } from "~/lib/utils";
import { deriveFormatFlags, sourceOf, type WorkflowRow } from "./workflow-library-config";
import {
  leafCount,
  WORKFLOW_TREE_LAYOUTS,
  type WorkflowTreeLayoutId,
  type WorkflowTreeNode,
} from "./workflow-tree";
import type { WorkflowTreeViewId } from "./workflow-library-views";

/** 树扁平化后的一行（分支 / 空类占位 / 叶子）。 */
export type FlatRow =
  | { depth: number; kind: "branch"; node: WorkflowTreeNode }
  | { depth: number; kind: "empty"; node: WorkflowTreeNode }
  | { depth: number; kind: "leaf"; node: WorkflowTreeNode; workflow: WorkflowRow };

/** 按展开态把树前序展平成可虚拟滚动的行序列（从列表组件抽出，降其圈复杂度）。 */
export function buildFlatRows(
  tree: Array<WorkflowTreeNode>,
  expanded: Record<string, boolean>,
): Array<FlatRow> {
  const rows: Array<FlatRow> = [];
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
          /* 按来源的三大类恒定渲染：空类给一行占位，而不是一个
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
}

/** 搜索态下把焦点移进树里第一个 treeitem（从列表组件抽出，降其圈复杂度）。 */
export function useTreeFocusOnSearch(
  treeRef: { current: HTMLDivElement | null },
  search: string,
): void {
  useEffect(() => {
    if (!search) {
      return;
    }
    const root = treeRef.current;
    if (!root) {
      return;
    }
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!active || !root.contains(active)) {
      return;
    }
    const first = root.querySelector<HTMLElement>('[role="treeitem"]');
    first?.focus();
  }, [search, treeRef]);
}

export const WorkflowListToolbar = ({
  layout,
  onRefresh,
  refreshing = false,
  setLayout,
  setViewMode,
  view,
  viewMode,
}: {
  layout: WorkflowTreeLayoutId;
  onRefresh?: (() => void) | undefined;
  /** 刷新在飞：↻ 换成持续转圈的 Spinner 并禁用，直到本次拉取落地。 */
  refreshing?: boolean | undefined;
  setLayout: (layout: WorkflowTreeLayoutId) => void;
  setViewMode: (mode: "list" | "grid") => void;
  view: WorkflowTreeViewId;
  viewMode: "list" | "grid";
}) => {
  return (
    <div className="border-border-subtle flex shrink-0 items-center justify-between gap-2 border-b px-2 py-2">
      {viewMode === "list" && view === "all" ? (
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
        <span className="text-ink-faint text-xs">
          {viewMode === "grid" ? "网格视图" : "平铺视图"}
        </span>
      )}
      <div className="flex shrink-0 items-center gap-1">
        {onRefresh ? (
          <Hint label={refreshing ? "正在刷新工作流列表…" : "刷新列表（重新检查磁盘文件更新）"}>
            <Button
              aria-label="刷新工作流列表"
              disabled={refreshing}
              onClick={onRefresh}
              size="icon-sm"
              variant="ghost"
            >
              {refreshing ? (
                <Spinner className="size-3.5" data-icon="inline-start" />
              ) : (
                <RefreshCw className="size-3.5" data-icon="inline-start" size={14} />
              )}
            </Button>
          </Hint>
        ) : null}
        <Button
          aria-label="列表视图"
          onClick={() => {
            setViewMode("list");
          }}
          size="icon-sm"
          variant={viewMode === "list" ? "secondary" : "ghost"}
        >
          <List className="size-3.5" data-icon="inline-start" size={14} />
        </Button>
        <Button
          aria-label="网格视图"
          onClick={() => {
            setViewMode("grid");
          }}
          size="icon-sm"
          variant={viewMode === "grid" ? "secondary" : "ghost"}
        >
          <LayoutGrid className="size-3.5" data-icon="inline-start" size={14} />
        </Button>
      </div>
    </div>
  );
};

export const WorkflowGridView = ({
  onSelect,
  markRecent,
  selectedId,
  workflows,
}: {
  markRecent: (id: string) => void;
  onSelect: (id: string) => void;
  selectedId?: string | null | undefined;
  selectionMode?: boolean;
  workflows: Array<WorkflowRow>;
}) => {
  return (
    <div className="grid grid-cols-2 gap-2">
      {workflows.map((workflow) => {
        const { usable } = deriveFormatFlags(workflow);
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
              {workflow.taskType}
            </div>
            <div className="flex min-w-0 items-center gap-1">
              <TruncatedText className="min-w-0 flex-1 truncate text-xs font-medium">
                {workflow.name}
              </TruncatedText>
            </div>
            <div className="text-ink-faint text-2xs flex flex-wrap items-center gap-1">
              <span>{sourceOf(workflow)}</span>
              <span>·</span>
              <span>{workflow.taskType}</span>
              {!usable && <span className="text-destructive">· 无可执行内容</span>}
            </div>
          </Button>
        );
      })}
    </div>
  );
};

export const WorkflowTreeBranchRow = ({
  depth,
  expanded,
  node,
  onToggle,
}: {
  depth: number;
  expanded: boolean;
  node: WorkflowTreeNode;
  onToggle: () => void;
}) => {
  /* 一级是「分区头」、二级是「子分类」，两级的**层级关系只由缩进表达**
   * （#6221）：字号、行内 padding、行右侧那颗计数（底色 + 内距 + 字号）
   * 两级完全一致 —— 此前二级少了背景、字号小一档、左右内距各自一套，
   * 于是同一棵树里「一级有胶囊计数、二级只有一个裸数字」，而且两级数字的
   * 右侧落点差 4px（一级 `px-2` = 8px、二级 `pr-1` = 4px），看着像没对齐。
   * 计数要不要胶囊应该跟「它是不是这一组的数量」走，不跟层级走。
   * 剩下的差别只有三样：字色（同名 token 的强弱两档）、字重（semibold /
   * medium）、以及二级多一档左内距。仍不引入品牌色当背景面（§3.6.1）。 */
  const isTop = depth === 0;
  return (
    <Button
      aria-expanded={expanded}
      aria-level={depth + 1}
      className={cn(
        stickyTreeHeaderClass(depth, "bg-panel-deep"),
        "flex h-auto w-full items-center justify-start gap-2 rounded-md px-2 py-1.5 text-left font-normal hover:bg-subtle",
        isTop
          ? "border-border-subtle text-ink-bright border text-xs font-semibold"
          : /* 二级的右移用 **padding 表达**，不能用 `ml-*`：这颗按钮是 `w-full`
               （= width:100%），外边距不计入其中，`ml-2` 会让它的右边界比父容器
               多出 8px —— 行尾被推出可视区、滚动区多出一条横向滚动条（#6221）。
               缩进仍要读得出来，所以左内距加一档、右内距与一级同档。 */
            "text-ink-muted pl-4 text-xs font-medium",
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
          isTop ? "text-ink-soft" : "text-ink-muted",
          expanded ? "rotate-90" : "",
        )}
      >
        ›
      </span>
      <TruncatedText className="min-w-0 flex-1 truncate text-left">{node.label}</TruncatedText>
      {/* 计数两级同形（#6221）：它是「这一组里有多少个工作流」，与层级无关 ——
          一级给胶囊、二级给裸数字会让同一列数字有两种读法。字色仍分层级。 */}
      <span
        className={cn(
          "text-2xs shrink-0 rounded-full px-1.5 py-px tabular-nums",
          isTop ? "bg-surface-2 text-ink-soft" : "bg-surface-2/60 text-ink-muted",
        )}
      >
        {leafCount(node)}
      </span>
    </Button>
  );
};

export function handleTreeKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  root: HTMLDivElement | null,
) {
  if (!root) {
    return;
  }
  const items = [...root.querySelectorAll<HTMLElement>('[role="treeitem"], button[aria-expanded]')];
  const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const index = current ? items.indexOf(current) : -1;
  if (isKeyIn(event.key, ["ArrowDown", "ArrowUp"])) {
    event.preventDefault();
    if (items.length === 0) {
      return;
    }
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
      if (shouldOpen !== isOpen) {
        current.click();
      }
    }
  }
}
