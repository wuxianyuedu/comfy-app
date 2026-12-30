"use client";

/** `WorkflowLibraryCanvas` 的几段本组件状态：节点内容 memo、选中线交互、
 *  首帧 fit 状态。从主组件拆出以控制函数长度，调用顺序与原内联实现一致。 */

import { useCallback, useMemo, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { Edge } from "@xyflow/react";

import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import type { LibraryOutputCards, LibraryParamCards } from "../workflow-library-param-cards";
import { libraryEdgeOwner } from "../workflow-library-wire-graph";

export type WorkflowLibraryCanvasNodeContentArgs = {
  canWire: boolean;
  contractEntries?: ReadonlyArray<{ id: string; label: string }> | undefined;
  contractStatusById?: Record<string, { required: boolean; resolved: boolean }> | undefined;
  host: ReactNode;
  onResetOutput: (ioKey: string) => void;
  onResetParam: (entryId: string) => void;
  onSelectOutput: (ioKey: string | null) => void;
  onSelectParam: (entryId: string | null) => void;
  onSizeSourceChange?: ((from: SizeSource | null) => void) | undefined;
  outputCards: LibraryOutputCards;
  paramCards: LibraryParamCards;
  selectedEntryId: string | null;
  selectedOutputId: string | null;
  sizeSource: SizeSource | null;
  sizeSourceToggleLabel?: string | undefined;
};

export function useWorkflowLibraryCanvasNodeContent({
  canWire,
  contractEntries,
  contractStatusById,
  host,
  onResetOutput,
  onResetParam,
  onSelectOutput,
  onSelectParam,
  onSizeSourceChange,
  outputCards,
  paramCards,
  selectedEntryId,
  selectedOutputId,
  sizeSource,
  sizeSourceToggleLabel,
}: WorkflowLibraryCanvasNodeContentArgs) {
  /* 三列的渲染内容各做一层 memo：宿主内容（整张表单）keystroke 之间必然变化，
   * 左 / 右两列的内容对象引用保持稳定 —— 配合拆分后的三条 context，
   * 宿主表单每敲一个字不再把左 / 右两列整棵拖着重渲。 */
  const paramsNode = useMemo(
    () => ({
      cards: paramCards,
      contractEntries: contractEntries ?? [],
      contractStatusById,
      canWire,
      selectedEntryId,
      onSelect: onSelectParam,
      onReset: onResetParam,
      sizeSource,
      sizeSourceToggleLabel,
      onSizeSourceChange,
    }),
    [
      paramCards,
      contractEntries,
      contractStatusById,
      canWire,
      selectedEntryId,
      onSelectParam,
      onResetParam,
      sizeSource,
      sizeSourceToggleLabel,
      onSizeSourceChange,
    ],
  );
  const hostNode = useMemo(() => ({ host }), [host]);
  const outputsNode = useMemo(
    () => ({
      cards: outputCards,
      canWire,
      selectedOutputId,
      onSelect: onSelectOutput,
      onReset: onResetOutput,
    }),
    [outputCards, canWire, selectedOutputId, onSelectOutput, onResetOutput],
  );
  return { paramsNode, hostNode, outputsNode };
}

export function useWorkflowLibraryCanvasSelection(
  onDeleteWire?: (namespace: "param" | "output", entryId: string) => void,
) {
  /* 当前在画布上点选中的映射线（用于「删除选中线」按钮与计数提示，并驱动选中
   *  高亮）。挂在 React Flow 之外：由 `onEdgeClick` 写入、点击空白由 `onPaneClick`
   *  清空；透传给 `useLibraryWireFlow`，在派生边时给命中的边注入高亮描边。 */
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );

  /* 点一条线：记为选中（React Flow 自己对它打 selected，驱动 Delete 删除；同时
   *  `selectedEdgeIds` 给命中的边注入高亮描边，见 `useLibraryWireFlow`）。 */
  const handleEdgeClick = useCallback((_event: MouseEvent, edge: Edge) => {
    setSelectedEdgeIds(new Set([edge.id]));
  }, []);

  /* React Flow 通过 Delete / Backspace 删除选中线时回调：解析出每条线对应的
   * 对外参数（输入侧 entryId / 输出侧 ioKey），落到 `disconnect` 只断那一条。 */
  const handleEdgesDelete = useCallback(
    (deleted: Array<Edge>) => {
      for (const edge of deleted) {
        const owner = libraryEdgeOwner(edge.id);
        if (owner && onDeleteWire) {
          onDeleteWire(owner.namespace, owner.entryId);
        }
      }
      setSelectedEdgeIds(new Set());
    },
    [onDeleteWire],
  );

  /* 「删除选中线」按钮：与 Delete 键同一条断开路径。 */
  const handleDeleteSelected = useCallback(() => {
    for (const id of selectedEdgeIds) {
      const owner = libraryEdgeOwner(id);
      if (owner && onDeleteWire) {
        onDeleteWire(owner.namespace, owner.entryId);
      }
    }
    setSelectedEdgeIds(new Set());
  }, [selectedEdgeIds, onDeleteWire]);

  return {
    handleDeleteSelected,
    handleEdgeClick,
    handleEdgesDelete,
    selectedEdgeIds,
    setSelectedEdgeIds,
  };
}
