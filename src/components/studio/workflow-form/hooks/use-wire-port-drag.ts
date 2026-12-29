"use client";

import { useState } from "react";
import type React from "react";
import type { WorkflowIODropPosition } from "../../workflow/workflow-types";

/** 端口行与 widget 行同一守卫：可编辑控件（输入框 / 下拉 / 按钮）上起手
 * 不发起拖拽 —— 行级 draggable 会劫持文本选择，且从这些控件发起的原生
 * 拖拽经常不触发 drop（只有 dragend），表现成「拖了但顺序没变」。 */
const DRAG_CANCEL_SELECTOR = "input, textarea, select, button, [contenteditable]";

export function useWirePortDrag({
  draggingKey,
  onPortDragEnd,
  onPortDragStart,
  onReorder,
}: {
  draggingKey?: string | null | undefined;
  onPortDragEnd?: (() => void) | undefined;
  onPortDragStart?: ((ioKey: string) => void) | undefined;
  onReorder?:
    | ((fromKey: string, targetKey: string | null, position: WorkflowIODropPosition) => void)
    | undefined;
}) {
  const [portDropPosition, setPortDropPosition] = useState<WorkflowIODropPosition>("before");
  const positionOf = (e: React.DragEvent<HTMLDivElement>): WorkflowIODropPosition => {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const rect = e.currentTarget?.getBoundingClientRect?.();
    const rectPresent = Boolean(rect);
    if (!rectPresent || rect.height <= 0) {
      return "before";
    }
    return e.clientY < rect.top + rect.height / 2 ? "before" : "after";
  };
  const portDrag = (ioKey: string) => {
    if (!onReorder) {
      return {};
    }
    return {
      draggable: true,
      onDragStart: (e: React.DragEvent<HTMLDivElement>) => {
        /* 输入框 / 下拉 / 按钮上起手不拖（与 widget 行同守卫）。 */
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.closest(DRAG_CANCEL_SELECTOR)) {
          e.preventDefault();
          return;
        }
        try {
          e.dataTransfer.setData("text/plain", ioKey);
          e.dataTransfer.effectAllowed = "move";
        } catch {
          /* catch-ignore: 有些浏览器在用户手势之外调 setData 会抛异常；忽略即可。 */
        }
        onPortDragStart?.(ioKey);
      },
      onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
        if (
          draggingKey === undefined ||
          draggingKey === null ||
          draggingKey === "" ||
          draggingKey === ioKey
        ) {
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const pos = positionOf(e);
        if (portDropPosition !== pos) {
          setPortDropPosition(pos);
        }
      },
      onDrop: (e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        if (
          draggingKey === undefined ||
          draggingKey === null ||
          draggingKey === "" ||
          draggingKey === ioKey
        ) {
          return;
        }
        const pos = positionOf(e);
        setPortDropPosition("before");
        onReorder(draggingKey, ioKey, pos);
      },
      onDragEnd: () => {
        setPortDropPosition("before");
        onPortDragEnd?.();
      },
    };
  };
  return { portDrag, portDropPosition };
}
