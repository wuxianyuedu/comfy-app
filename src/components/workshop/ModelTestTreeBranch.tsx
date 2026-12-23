"use client";

// 测试模型树的分支渲染（从 ModelTestTree 抽出的递归渲染块）：分组节点走
// Disclosure，叶子走可选按钮。普通函数递归，避免内联组件每轮重挂；状态与
// 事件回调全部由上层通过 ctx 传入，这里只负责渲染。

import type { KeyboardEvent, ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { stickyTreeHeaderClass, TreeChildren } from "~/components/ui/tree-rows";
import { TruncatedText } from "~/components/ui/truncated-text";
import { isKeyIn } from "~/lib/keyboard";
import { cn } from "~/lib/utils";

import type { ModelTestKind } from "./model-test-config";
import {
  modelTreeCountOf,
  type ModelTreeEntry,
  type ModelTreeLayoutId,
  type ModelTreeNode,
} from "./model-test-tree";
import { generatingCount, GeneratingBadge, SourceBadge } from "./ModelTestTreeParts";

type ModelTreeBranchContext = {
  currentKind: ModelTestKind;
  currentMode: string;
  expanded: Record<string, boolean>;
  generatingModels: ReadonlySet<string>;
  layout: ModelTreeLayoutId;
  /** 本次渲染的叶子顺序（DOM 顺序）：方向键据此从当前叶子推进到下一片。 */
  leavesInOrder: Array<ModelTreeEntry>;
  onLeafClick: (entry: ModelTreeEntry) => void;
  onLeafKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onToggleExpand: (key: string, open: boolean) => void;
  selectedValue: string;
  selectedVisible: boolean;
};

/** 单选组方向键（APG radio group）：四向 + Home / End 在**可见叶子**之间移动并
 *  同时选中（选择跟随焦点）。分组展开 / 折叠按钮不在 `[role=radio]` 集合里，仍按
 *  Tab 顺序可达；方向键不抢它们的焦点。 */
export const moveModelTreeLeafFocus = (
  event: KeyboardEvent<HTMLButtonElement>,
  group: HTMLElement | null,
  leavesInOrder: Array<ModelTreeEntry>,
  onSelect: (kind: ModelTestKind, mode: string, value: string) => void,
): void => {
  const handledKeys = ["ArrowDown", "ArrowLeft", "ArrowRight", "ArrowUp", "Home", "End"];
  if (!isKeyIn(event.key, handledKeys)) {
    return;
  }
  if (group === null) {
    return;
  }
  const radios = [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
  const index = radios.indexOf(event.currentTarget);
  if (index === -1) {
    return;
  }
  event.preventDefault();
  let nextIndex: number;
  if (isKeyIn(event.key, ["Home"])) {
    nextIndex = 0;
  } else if (isKeyIn(event.key, ["End"])) {
    nextIndex = radios.length - 1;
  } else if (isKeyIn(event.key, ["ArrowDown", "ArrowRight"])) {
    nextIndex = (index + 1) % radios.length;
  } else {
    nextIndex = (index - 1 + radios.length) % radios.length;
  }
  const nextEntry = leavesInOrder[nextIndex];
  const nextRadio = radios[nextIndex];
  if (nextEntry === undefined || nextRadio === undefined) {
    return;
  }
  nextRadio.focus();
  /* 方向键只回填三态，不改写「最近使用」：它在每次选择后会把该模型提到置顶组，
   * 树随即重排、刚聚焦的叶子被卸载（焦点跟随契约当场断掉）。「最近使用」
   * 记录的是点选（handleLeafClick 里的那一路）。 */
  onSelect(nextEntry.kind, nextEntry.mode, nextEntry.value);
};

function isLeafSelected(
  entry: ModelTreeEntry,
  ctx: Pick<ModelTreeBranchContext, "currentKind" | "currentMode" | "selectedValue">,
): boolean {
  return (
    entry.value === ctx.selectedValue &&
    entry.kind === ctx.currentKind &&
    entry.mode === ctx.currentMode
  );
}

function leafTabIndex(
  selected: boolean,
  selectedVisible: boolean,
  leavesInOrderLength: number,
): number {
  return selected || (!selectedVisible && leavesInOrderLength === 1) ? 0 : -1;
}

function leafShowsSourceBadge(node: ModelTreeNode, layout: ModelTreeLayoutId): boolean {
  return node.labelIsSource !== true && layout !== "source";
}

function branchExpanded(expanded: Record<string, boolean>, key: string): boolean {
  return expanded[key] ?? true;
}

function groupDepthClass(depth: number): string {
  return depth === 0 ? "text-ink text-xs font-semibold" : "text-ink-muted text-xs font-medium";
}

function groupShowsSource(
  node: ModelTreeNode,
  layout: ModelTreeLayoutId,
): node is ModelTreeNode & { source: NonNullable<ModelTreeNode["source"]> } {
  return node.source !== undefined && layout !== "source";
}

function isModelNameNode(node: ModelTreeNode): boolean {
  return node.modelName !== undefined && node.mode === undefined;
}

/** 递归渲染：分组节点 = Disclosure（chevron + 计数），叶子 = 可选按钮。 */
export const renderModelTreeBranch = (
  node: ModelTreeNode,
  depth: number,
  ctx: ModelTreeBranchContext,
): ReactNode => {
  const {
    expanded,
    generatingModels,
    layout,
    leavesInOrder,
    onLeafClick,
    onLeafKeyDown,
    onToggleExpand,
    selectedVisible,
  } = ctx;
  const entry = node.entry;
  if (entry !== undefined) {
    /* 同一取值会挂多片叶子（多模式 / 多工作流）：只亮「当前用途 + 模式」
       那一片，与页面的会话格对得上。 */
    const selected = isLeafSelected(entry, ctx);
    leavesInOrder.push(entry);
    /* roving tabindex：选中叶子是唯一 Tab 停点；没有可见选中时
     * 第一片可见叶子兜底，保证 Tab 能一次进入树。 */
    const tabIndex = leafTabIndex(selected, selectedVisible, leavesInOrder.length);
    /* 叶子标签本身就是来源名（asLeaf 折叠）、或来源已由顶层分组承担
       （按来源布局）时，不再重复挂同一枚来源徽标；其余（对话列的远端 / 本地）
       来源未被任何祖先分组表达，保留徽标便于扫读。 */
    const showSourceBadge = leafShowsSourceBadge(node, layout);
    /* 叶子是密集列表行：用 11px 具名档（text-2xs），否则长模型名（如
     * MiniMax H3 Image）在侧栏里会被截成省略号。 */
    return (
      <Button
        aria-checked={selected}
        className={cn(
          "h-auto w-full justify-start gap-1.5 rounded-md px-2 py-1.5 font-normal",
          /* 选中态 = 一圈品牌色框：树是密集列表，
             整行品牌浅底读起来就是「一片紫」。 */
          selected ? "u-selection text-ink" : "text-ink-muted hover:bg-subtle hover:text-ink",
        )}
        data-model-value={entry.value}
        data-tree-key={node.key}
        key={node.key}
        onClick={() => {
          onLeafClick(entry);
        }}
        onKeyDown={onLeafKeyDown}
        role="radio"
        tabIndex={tabIndex}
        variant="ghost"
      >
        <TruncatedText className="text-2xs min-w-0 flex-1 truncate text-left">
          {node.label}
        </TruncatedText>
        {generatingModels.has(entry.value) && <GeneratingBadge />}
        {showSourceBadge ? <SourceBadge source={entry.source} /> : null}
      </Button>
    );
  }
  const open = branchExpanded(expanded, node.key);
  const running = generatingCount(node, generatingModels);
  /* 计数口径按节点角色分开：模型 / 模式 / 用途组数**不同模型名**，
   * 来源组数工作流变体 —— 同一模型挂磁盘 / 官方 / 云端三条工作流时，模型组
   * 显示 1，来源组显示各自的 1 工作流，不再把来源副本当成多个模型。 */
  const nodeCount = modelTreeCountOf(node);
  /* 模型名级（聚合同名候选的那一层，label 就是模型名）不再显示「N 模型」计数：
   * 它本就代表一个模型，计数冗余，且模型名占的空间有限，让位给名字。
   * 用途 / 模式 / 来源级仍按不同模型名口径计数。 */
  const isModelNameGroup = isModelNameNode(node);
  return (
    <Disclosure
      className={cn(
        /* 分组头吸顶：一级钉在显示区顶、二级叠在一级下沿 ——
           长分组滚下去之后仍读得出这一片项目属于哪个用途 / 模式。底色取卡片底
           （本件的外壳恒为 `SectionCard`），否则滚过去的行会从标签下面透出来。 */
        stickyTreeHeaderClass(depth, "bg-surface"),
        "rounded-md px-2 py-1.5 hover:bg-subtle",
        groupDepthClass(depth),
      )}
      key={node.key}
      marker="chevron"
      onOpenChange={() => {
        onToggleExpand(node.key, open);
      }}
      open={open}
      panelClassName="mb-1"
      trigger={
        <span className="flex min-w-0 flex-1 items-center gap-1.5" data-tree-key={node.key}>
          <TruncatedText className="min-w-0 flex-1 truncate text-left">{node.label}</TruncatedText>
          {running > 0 && <GeneratingBadge count={running} />}
          {/* 单来源已收起来源层的模型组（多工作流）：徽标提到组头，子叶不再重复。 */}
          {groupShowsSource(node, layout) && <SourceBadge source={node.source} />}
          {!isModelNameGroup && (
            <span className="text-ink-muted text-2xs shrink-0 tabular-nums">
              {nodeCount.count} {nodeCount.unit}
            </span>
          )}
        </span>
      }
    >
      <TreeChildren className="flex flex-col gap-0.5" depth={depth + 1}>
        {node.children.map((child) => renderModelTreeBranch(child, depth + 1, ctx))}
      </TreeChildren>
    </Disclosure>
  );
};
