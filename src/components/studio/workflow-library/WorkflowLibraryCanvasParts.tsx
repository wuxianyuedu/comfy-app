"use client";

/** `WorkflowLibraryCanvas` 的拆分展示件：React Flow 画布本体与底部浮层
 *  （落点失败提示、选中线删除条）。只吃 props 与回调，不持有取数逻辑。 */

import {
  Background,
  BackgroundVariant,
  ReactFlow,
  type Edge,
  type Node,
  type OnNodeDrag,
  type ReactFlowInstance,
} from "@xyflow/react";
import type { MouseEvent } from "react";

import { Button } from "~/components/ui/button";
import { gridLineColor } from "../canvas/workflow-canvas-grid";
import {
  LibraryBackdropNode,
  LibraryHostNode,
  LibraryOutputsNode,
  LibraryParamsNode,
} from "./WorkflowLibraryCanvasNodes";
import type { useLibraryWireFlow } from "./hooks/use-library-wire-flow";

/* 预览画布的网格线强度：库里不做尺寸表与标尺，只给「这是一块画布」的观感，
 * 所以取一个定值 —— 与编辑器画布 `DEFAULT_CANVAS_SETTINGS.gridMajorAlpha`
 * 同档（0.14），色相则完全走同一个 `--color-canvas-grid-line`。 */
const LIBRARY_GRID_LINE_ALPHA = 0.14;

/** 节点类型注册表：**模块级常量**（内联会在每次 render 重建整棵 DOM）。 */
const NODE_TYPES = {
  libBackdrop: LibraryBackdropNode,
  libParams: LibraryParamsNode,
  libHost: LibraryHostNode,
  libOutputs: LibraryOutputsNode,
};

/* 非受控画布的挂载初值：`defaultEdges` 必须在场（空数组也算）——
 * React Flow 的 `rf.setEdges` 只在 `hasDefaultEdges` 为真时才写 store，否则
 * 把更新丢进队列后只回调受控模式的 `onEdgesChange`（本画布没有）⇒ 库内
 * 新拖的线永远进不了画布。模块级常量保持引用稳定。 */
const INITIAL_EDGES: Array<Edge> = [];

/** 边的渲染参数：线本身要能点选（选中后按 ⌫ / Delete 断开，或点「删除选中线」）。
 *  `deletable` 由派生时按 `canWire` 逐边设（只读预览不可删）；这里的默认值只作兜底。 */
/* SAFETY: 类型断言已复核 */
const DEFAULT_EDGE_OPTIONS = {
  type: "default",
  selectable: true,
  deletable: false,
  reconnectable: false,
} as const;

type LibraryCanvasWireFlow = ReturnType<typeof useLibraryWireFlow>;

export const WorkflowLibraryCanvasFlow = ({
  canWire,
  flow,
  handleEdgeClick,
  handleEdgesDelete,
  handleInit,
  markFitted,
  onPaneClick,
  resetNodePositions,
}: {
  canWire: boolean;
  flow: LibraryCanvasWireFlow;
  handleEdgeClick: (event: MouseEvent, edge: Edge) => void;
  handleEdgesDelete: (deleted: Array<Edge>) => void;
  handleInit: (instance: ReactFlowInstance) => void;
  markFitted: () => void;
  onPaneClick: () => void;
  resetNodePositions: OnNodeDrag<Node>;
}) => {
  return (
    <ReactFlow
      className="wflib-canvas-flow"
      data-testid="wflib-canvas-flow"
      defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
      defaultEdges={INITIAL_EDGES}
      defaultNodes={flow.defaultNodes}
      deleteKeyCode={["Backspace", "Delete"]}
      isValidConnection={flow.isValidConnection}
      maxZoom={2}
      minZoom={0.2}
      nodeDragThreshold={6}
      nodesConnectable={canWire}
      /* 节点**可拖**：关掉它，列与宿主卡片整块变成 pointer-events: none，
       *  输入、圆点、按钮全部点不动。`nodeDragThreshold` 6px 过滤误拖；
       *  拖完吸附回布局位置（见 onNodeDragStop）。节点不可选中/不可删：
       *  选中会挂蓝框、Delete 可能误删整列；连线的选中/删除只针对 edge。 */
      nodesDraggable
      nodeTypes={NODE_TYPES}
      onConnect={flow.onConnect}
      onConnectEnd={flow.onConnectEnd}
      /* 点一条线选中它（驱动高亮 + Delete 删除）；按 Delete / Backspace 删除
       *  选中线时经 `onEdgesDelete` 落到数据源断开那一条（只读时边不可删）。
       *  节点不在 `elementsSelectable` 范围里——它们各自 `selectable:false`，
       *  这里只负责让边可点选。 */
      onEdgeClick={handleEdgeClick}
      onEdgesDelete={handleEdgesDelete}
      /* 首帧定向 fitView 由 `onInit` 发起（只按三列内容节点，见 `handleInit`）；
       *  这里**不开** `fitView` prop —— 它按全部节点（含背景板）缩放，与定向
       *  fitView 是两次口径不同的缩放，第一帧的错缩放就是这么来的。 */
      onInit={handleInit}
      /* 库里三个节点全是卡片与表单：裁剪省不下什么，却要接一份 error 008
       *  过滤（见文件头说明）—— 直接关掉。 */
      onlyRenderVisibleElements={false}
      onMoveStart={markFitted}
      onNodeDragStop={resetNodePositions}
      /* 点空白 = 取消选中（与「点一条线选中它对应的口」互补）。 */
      onPaneClick={onPaneClick}
      panOnDrag
      proOptions={{ hideAttribution: true }}
      zoomOnScroll
    >
      {/* 网格背景与编辑器画布同一套（色相同一个 token，α 现取）——
          此前这里写的是 `var(--color-canvas-grid-line, rgba(148,163,184,0.14))`，
          而那颗 token 从未定义过：永远走兜底，读代码的人会以为它随主题，实际不随。 */}
      <Background
        color={gridLineColor(LIBRARY_GRID_LINE_ALPHA)}
        gap={20}
        size={1}
        variant={BackgroundVariant.Lines}
      />
    </ReactFlow>
  );
};

export const WorkflowLibraryCanvasOverlays = ({
  canWire,
  dropHint,
  onClearSelection,
  onDeleteSelected,
  selectedCount,
}: {
  canWire: boolean;
  dropHint: string | null;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
  selectedCount: number;
}) => {
  return (
    <>
      {/* 落点失败的原因：贴在画布左下角，4 秒后自己消失（不只读，可直接重试）。
          上一版由自绘连线层给出，换 React Flow 后由 `onConnectEnd` 补回来 ——
          「拖了没反应」不许是静默的。 */}
      {dropHint !== null && dropHint !== "" && (
        // p71-allow:start workshop 域 amber 装饰色 · 拖线未落定的临时提示、非状态色（对齐 §3.6.1 与「amber 是 workshop 域专有」）
        <div
          className="z-canvas-ui text-2xs pointer-events-none absolute bottom-2 left-2 max-w-105 rounded-lg bg-amber-100 px-2.5 py-1.5 text-amber-800 shadow-sm"
          data-testid="wflib-wire-drop-hint"
        >
          没有连上：{dropHint}
        </div>
        // p71-allow:end
      )}
      {/* 点选一条线后出现的删除条：只断那一条线（而不是卡片头 ↺ 整张清）。
       * 与 Delete / Backspace 删除同一路径（都落到 `disconnect`）。只读时
       * 边不可选、不显示此条。 */}
      {canWire && selectedCount > 0 && (
        <div
          className="border-primary-500/40 bg-primary-500/15 text-primary-strong z-canvas-ui text-2xs absolute bottom-2 left-2 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 shadow-sm"
          data-testid="wflib-edge-delete-hint"
        >
          <span>已选中 {selectedCount} 条线</span>
          <Button
            data-testid="wflib-delete-edge"
            onClick={onDeleteSelected}
            size="xs"
            type="button"
          >
            删除选中线
          </Button>
          <Button
            aria-label="取消选中"
            className="text-primary-strong hover:bg-primary-500/20"
            onClick={onClearSelection}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            ×
          </Button>
        </div>
      )}
    </>
  );
};
