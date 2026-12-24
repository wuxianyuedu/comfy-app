"use client";

// DynamicWorkflowForm 的行拖拽手势：拖拽状态、起手键 ref 与 HTML5 事件分发。
// 拖拽状态留在组件本地，免得抢走同页另一个表单的拖拽焦点。

import { useCallback, useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";

import type { WorkflowIODropPosition } from "~/components/studio/workflow/workflow-types.ts";
import type { DynamicWorkflowFormProps } from "../dynamic-workflow-form-config";

/** 在这些可编辑控件上起手不发起拖拽：输入框 / 下拉 / 按钮是「用」的地方，
 *  不是「抓」的地方 —— 行级 draggable 会劫持文本选择与下拉交互；且从这些
 *  控件发起的原生拖拽经常根本不触发 drop（只有 dragend），表现成
 *  「拖了但顺序没变」。用户口径：只能从不可编辑区域拖动。 */
const DRAG_CANCEL_SELECTOR = "input, textarea, select, button, [contenteditable]";

/** 指针在行内的上/下半区决定插入点：上半区 = 插到该行之前，下半区 = 之后。
 *  指示线画在实际插入位置，落点即所见。取不到几何信息（测试桩 / 理论上
 *  的分离节点）时退回 before。 */
const positionOf = (event: DragEvent<HTMLDivElement>): WorkflowIODropPosition => {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const rect = event.currentTarget?.getBoundingClientRect?.();
  const rectPresent = Boolean(rect);
  if (!rectPresent || rect.height <= 0) {
    return "before";
  }
  return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
};

/** 每行的 HTML5 拖拽事件包，由 controller 统一生成后下发给行组件。
 *
 *  刻意没有 onDragLeave：指针在同一行的子元素间移动时它同样会触发，据此清除
 *  高亮会频闪 —— 高亮统一由 dragover / drop / dragend 收敛。 */
export type RowDragHandlers = {
  onDragEnd: () => void;
  onDragOver: (ioKey: string) => (event: DragEvent<HTMLDivElement>) => void;
  /** `fromKeys` 只在拖动组合参数块时给出（尺寸 / 视频块压着多个 ioKey），
   *  普通行不传。落点键仍是渲染那一层的锚点 ioKey。 */
  onDragStart: (
    ioKey: string,
    fromKeys?: Array<string>,
  ) => (event: DragEvent<HTMLDivElement>) => void;
  onDrop: (ioKey: string) => (event: DragEvent<HTMLDivElement>) => void;
};

export function useDynamicWorkflowDrag(onReorder: DynamicWorkflowFormProps["onReorder"]): {
  beginPortDrag: (ioKey: string) => void;
  draggingKey: string | null;
  dragHandlers: RowDragHandlers | null;
  dragOverKey: string | null;
  dropPosition: WorkflowIODropPosition;
  endDrag: () => void;
} {
  /* 起手键同时记在 ref：原生拖拽横跨多个 task，drop 闭包可能来自另一次渲染，
   *  ref 于 dragstart 现场写入、drop 一律以它为准。
   *  state 保留用于重渲指示线，drop / dragend 清空。 */
  const dragFromRef = useRef<string | null>(null);
  /* 组合块拖动时整组的 key 也记在 ref：原生拖拽横跨多个 task，drop 闭包可能
   *  来自另一次渲染，与 fromKey 一样必须在起手现场记下。 */
  const dragFromKeysRef = useRef<Array<string> | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<WorkflowIODropPosition>("before");

  const beginDrag = useCallback((ioKey: string, fromKeys?: Array<string>) => {
    dragFromRef.current = ioKey;
    dragFromKeysRef.current = fromKeys ?? null;
    setDraggingKey(ioKey);
    setDragOverKey(ioKey);
  }, []);

  const endDrag = useCallback(() => {
    dragFromRef.current = null;
    dragFromKeysRef.current = null;
    setDraggingKey(null);
    setDragOverKey(null);
    setDropPosition("before");
  }, []);

  /* 事件目标所在的行：`data-io-key` 挂在每一行的行锚点上（参数行与端口行
   *  都带），而原生事件的目标常常是行内的某个子元素（标签按钮、输入框）。 */
  const rowKeyOf = useCallback((target: EventTarget | null): string | null => {
    const el = target instanceof HTMLElement ? target : null;
    return el?.closest<HTMLElement>("[data-io-key]")?.dataset.ioKey ?? null;
  }, []);

  /* 端口行（wire / 数值行）与参数行共用一套拖拽状态：端口行把
   *  dragstart / dragend 上抛，真正被拿起的键与高亮都记在这里。 */
  const beginPortDrag = beginDrag;

  const dragHandlers = useMemo<RowDragHandlers | null>(() => {
    if (!onReorder) {
      return null;
    }
    return {
      onDragStart:
        (ioKey: string, fromKeys?: Array<string>) => (event: DragEvent<HTMLDivElement>) => {
          /* 输入框 / 下拉 / 按钮上起手不拖（用户口径：只能从不可编辑区域拖动）
           *  —— preventDefault 直接取消这次拖拽。 */
          const target = event.target instanceof HTMLElement ? event.target : null;
          if (target?.closest(DRAG_CANCEL_SELECTOR)) {
            event.preventDefault();
            return;
          }
          /* 起手行以**事件目标所在的那一行**为准：行级 draggable 下目标通常是
           *  行内子元素（标签按钮），bind 进来的 ioKey 是渲染时那一次的闭包值，
           *  可能与用户实际抓住的行不一致。取不到才退回 bind 值。 */
          beginDrag(rowKeyOf(event.target) ?? ioKey, fromKeys);
          /* Firefox 不调 dataTransfer.setData 就拒绝开始拖拽。
           * Payload 只给原生拖拽一个「有内容」的凭据 —— 真正的来源键
           * 以上面的 ref 为准（见 dragFromRef 注释）。 */
          try {
            event.dataTransfer.setData("text/plain", ioKey);
            event.dataTransfer.effectAllowed = "move";
          } catch {
            /* catch-ignore: 有些浏览器在用户手势之外调 setData 会抛异常；忽略即可。 */
          }
        },
      onDragOver: (ioKey: string) => (event: DragEvent<HTMLDivElement>) => {
        const fromKey = dragFromRef.current;
        if (fromKey === null || fromKey === "" || fromKey === ioKey) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (dragOverKey !== ioKey) {
          setDragOverKey(ioKey);
        }
        const pos = positionOf(event);
        if (dropPosition !== pos) {
          setDropPosition(pos);
        }
      },
      onDrop: (ioKey: string) => (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        /* 来源一律取**起手那一刻记下的键**（ref）。落点行以事件目标为准，
         *  两者相同即「拖回原地」，不动数据。插入点以松手时指针所在的
         *  半区为准，与指示线一致。 */
        const fromKey = dragFromRef.current;
        const fromKeys = dragFromKeysRef.current;
        const toKey = rowKeyOf(event.target) ?? ioKey;
        const pos = positionOf(event);
        endDrag();
        if (fromKey === null || fromKey === "" || fromKey === toKey) {
          return;
        }
        /* 普通行保持三参调用形状（不塞一个 undefined 第四参），避免让既有
         * 只签三参的回调/判据误以为发生了组合块拖动；整组拖动才带第 4 参。 */
        if (fromKeys === null) {
          onReorder(fromKey, toKey, pos);
        } else {
          onReorder(fromKey, toKey, pos, fromKeys);
        }
      },
      onDragEnd: endDrag,
    };
  }, [onReorder, dragOverKey, dropPosition, endDrag, beginDrag, rowKeyOf]);

  return {
    beginPortDrag,
    dragHandlers,
    draggingKey,
    dragOverKey,
    dropPosition,
    endDrag,
  };
}
