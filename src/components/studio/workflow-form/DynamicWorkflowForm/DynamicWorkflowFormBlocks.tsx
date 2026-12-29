"use client";

import type { ReactNode } from "react";
import { GroupedControls } from "~/components/studio/workflow-form/GroupedControlsCompat";
import type { EnrichedWidget } from "~/components/studio/workflow/workflow-io";
import type { DynamicWorkflowFormController } from "./hooks/use-dynamic-workflow-form";

type DragHandlers = NonNullable<DynamicWorkflowFormController["dragHandlers"]>;

export function isDropTargetForKey(
  dragOverKey: string | null,
  targetKey: string,
  draggingKey: string | null,
): boolean {
  return (
    dragOverKey === targetKey &&
    draggingKey !== null &&
    draggingKey !== "" &&
    draggingKey !== targetKey
  );
}

export const DraggableRow = ({
  children,
  draggingKey,
  dragHandlers,
  dragOverKey,
  dropPosition,
  entry,
}: {
  children: ReactNode;
  draggingKey: string | null;
  dragHandlers: DragHandlers | null;
  dragOverKey: string | null;
  dropPosition: "after" | "before";
  entry: EnrichedWidget;
}) => {
  if (dragHandlers === null) {
    return <>{children}</>;
  }
  const isDragging = draggingKey === entry.ioKey;
  const isDropTarget = isDropTargetForKey(dragOverKey, entry.ioKey, draggingKey);
  return (
    <div
      className={`relative ${isDragging ? "opacity-50" : ""}`}
      draggable
      key={entry.ioKey}
      onDragEnd={dragHandlers.onDragEnd}
      onDragOver={dragHandlers.onDragOver(entry.ioKey)}
      onDragStart={dragHandlers.onDragStart(entry.ioKey)}
      onDrop={dragHandlers.onDrop(entry.ioKey)}
    >
      {/* 插入指示线画在**实际插入位置**：指针在目标行上半区 = 行顶、
       * 下半区 = 行底，与 reorderIO 收到的 position 同源 —— 若整段
       * 都画会造成频闪。 */}
      {isDropTarget && (
        <div
          className={`z-base bg-primary pointer-events-none absolute inset-x-0 h-0.5 shadow-[0_0_8px_color-mix(in_srgb,var(--color-primary)_60%,transparent)] ${dropPosition === "before" ? "-top-px" : "-bottom-px"}`}
        />
      )}
      {/* 手柄只是视觉提示（真正可拖来自父层的 draggable，且从输入框 /
       * 下拉上起手会在 dragstart 里被取消）；它自身 pointer-events-none，
       * 点击会落到下面的输入框上。 */}
      <div
        aria-hidden
        className="z-base text-3xs pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 leading-1.5 text-white/30 select-none"
      >
        ⋮⋮
      </div>
      {children}
    </div>
  );
};

export const GroupedBlock = ({
  compact,
  controller,
  disabled,
  groupIsDropTarget,
  mode,
  onRequiredChange,
  onVisibilityChange,
  rowBadge,
  visibilityMode,
  workflowId,
}: {
  compact: boolean;
  controller: DynamicWorkflowFormController;
  disabled: boolean;
  groupIsDropTarget: boolean;
  mode?: string | null | undefined;
  onRequiredChange?: ((ioKey: string, required: boolean) => void) | undefined;
  onVisibilityChange?: ((ioKey: string, visible: boolean) => void) | undefined;
  rowBadge?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  visibilityMode?: string | null | undefined;
  workflowId?: string | undefined;
}) => {
  const {
    dragHandlers,
    draggingKey,
    dropPosition,
    groupAnchorKey,
    groupedDragKeys,
    groups,
    onChange,
    values,
  } = controller;
  const groupedDragging = draggingKey !== null && groupedDragKeys.includes(draggingKey);
  const showHandle = dragHandlers !== null && groupAnchorKey !== null;
  return (
    <div
      className={`relative ${groupedDragging ? "opacity-50" : ""}`}
      data-io-key={dragHandlers === null ? undefined : (groupAnchorKey ?? undefined)}
      draggable={showHandle}
      key="grouped-controls"
      onDragEnd={dragHandlers?.onDragEnd}
      onDragOver={groupAnchorKey === null ? undefined : dragHandlers?.onDragOver(groupAnchorKey)}
      onDragStart={
        groupAnchorKey === null || groupedDragKeys.length === 0
          ? undefined
          : dragHandlers?.onDragStart(groupAnchorKey, groupedDragKeys)
      }
      onDrop={groupAnchorKey === null ? undefined : dragHandlers?.onDrop(groupAnchorKey)}
    >
      {groupIsDropTarget && (
        <div
          className={`z-base bg-primary pointer-events-none absolute inset-x-0 h-0.5 shadow-[0_0_8px_color-mix(in_srgb,var(--color-primary)_60%,transparent)] ${dropPosition === "before" ? "-top-px" : "-bottom-px"}`}
        />
      )}
      {showHandle && (
        /* 组合控件内部几乎全是 input / select / button（dragstart 会在那些
         * 控件上被取消），所以这一枚手柄要自己可命中：用户从它起手拖整块。 */
        <div
          aria-hidden
          className="z-base text-3xs absolute top-0.5 right-0.5 cursor-grab leading-1.5 text-white/30 select-none"
        >
          ⋮⋮
        </div>
      )}
      <GroupedControls
        /* 画布 / 库内把组合控件收窄成一块（宽度按内容走，仍是那块带下拉的
         * 控件）：不再摊成逐行参数清单。宽版表单不收窄 —— 作者在那里要的是
         * 整块录入。 */
        collapseGrouped={compact}
        compact={compact}
        dimension={groups.dimension}
        disabled={disabled}
        mode={mode}
        onChange={onChange}
        onRequiredChange={onRequiredChange}
        onVisibilityChange={onVisibilityChange}
        rowBadge={rowBadge}
        values={values}
        video={groups.video}
        visibilityMode={visibilityMode}
        workflowId={workflowId}
      />
    </div>
  );
};
