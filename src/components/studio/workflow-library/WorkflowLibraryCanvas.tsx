"use client";

/* 工作流库「画布节点」预览的 React Flow 画布（ISSUE #529）：三列各一个节点，
 * 连线是真 edge、端点是真 `<Handle>`，视口与门槛判据（`isValidConnection` /
 * `pinAcceptsEntry`）都交给 React Flow。节点只用 `initialWidth` / `initialHeight`
 * 声明首帧尺寸，端点清单变化时主动重算 handleBounds。关闭
 * `onlyRenderVisibleElements`：三个节点常驻挂载，边才量得到 handleBounds。 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useUpdateNodeInternals,
  type Edge,
  type Node,
  type OnNodeDrag,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { Button } from "~/components/ui/button";
import { useElementBox } from "~/components/ui/use-element-box";
import type { ElementBox } from "~/lib/dom-rect";

import type { WorkflowIOMap } from "~/components/studio/workflow-io";
import type { ParamEntry } from "~/lib/workflow/workflow-param-mapping";
import type { LibraryOutputCards, LibraryParamCards } from "./workflow-library-param-cards";
import {
  buildLibraryNodes,
  handleInventoryOf,
  LAYOUT_SIZING,
  libraryFitViewOptions,
  useLibraryWireFlow,
} from "./hooks/use-library-wire-flow";
import { useRefitOnFirstRealSize } from "./hooks/use-refit-on-first-size";
import {
  findNodeById,
  libraryBackdropSize,
  libraryEdgeOwner,
  LIB_NODE_HOST,
  LIB_NODE_OUTPUTS,
  LIB_NODE_PARAMS,
} from "./workflow-library-wire-graph";
import {
  LibraryBackdropNode,
  LibraryHostContentContext,
  LibraryHostNode,
  LibraryOutputsContentContext,
  LibraryOutputsNode,
  LibraryParamsContentContext,
  LibraryParamsNode,
} from "./WorkflowLibraryCanvasNodes";
import { gridLineColor } from "../canvas/workflow-canvas-grid";

/* 预览画布的网格线强度：库里不做尺寸表与标尺，只给「这是一块画布」的观感，
 * 所以取一个定值 —— 与编辑器画布 `DEFAULT_CANVAS_SETTINGS.gridMajorAlpha`
 * 同档（0.14），色相则完全走同一个 `--color-canvas-grid-line`。 */
const LIBRARY_GRID_LINE_ALPHA = 0.14;

export type WorkflowLibraryCanvasProps = {
  /** 是否允许连线（有模式 + 上层给了落库回调）。 */
  canWire: boolean;
  /** 契约口清单（`modeContractEntries`）—— 卡片头按它取名，与列表行徽标
   *  同一份（ISSUE #596）。缺省时卡片头退回条目自带的 label。 */
  contractEntries?: ReadonlyArray<{ id: string; label: string }>;
  /** 每个契约口的「必填 / 可选 + 落点状态」（#5345）：卡片头挂徽标用，
   *  与列表行 / 模式契约编辑器同一份判据（`useWorkflowEncapsulation`）。
   *  缺省时不挂徽标（只读消费方）。 */
  contractStatusById?: Record<string, { required: boolean; resolved: boolean }>;
  /** 契约条目表 —— 闸门（`isValidConnection`）按它判类型。 */
  entries: ReadonlyArray<ParamEntry>;
  /** 隐藏左右两列（未配置模式，#5658）：没有模式时落点无处归属、不能连线，
   *  两列只是空壳。默认 false —— 只读消费方与既有调用保持三列。 */
  hideSideColumns?: boolean;
  /** 宿主运行卡片（含表单与生成按钮）。 */
  host: React.ReactNode;
  io: WorkflowIOMap | null;
  onConnect?: (entryId: string, ioKey: string) => void;
  onConnectOutput?: (outputIoKey: string, targetIoKey: string) => void;
  /** 删除一条映射线：点选某条线后按 Delete 或点「删除选中线」时调用。
   *  由父层落到 `disconnect`（断开该 entryId / 输出 ioKey 的映射），从而只删
   *  这一条线，而不用卡片头 ↺ 把整张卡（尺寸卡是六条形态线）一起清掉。 */
  onDeleteWire?: (namespace: "param" | "output", entryId: string) => void;
  onResetOutput: (ioKey: string) => void;
  onResetParam: (entryId: string) => void;
  onSelectOutput: (ioKey: string | null) => void;
  onSelectParam: (entryId: string | null) => void;
  onSizeFromReferenceChange?: (enabled: boolean) => void;
  outputCards: LibraryOutputCards;
  paramCards: LibraryParamCards;
  selectedEntryId: string | null;
  selectedOutputId: string | null;
  /** 尺寸来源 = 第一张参考图（编辑对外参数页签的开关）。 */
  sizeFromReference?: boolean;
};

/** 节点类型注册表：**模块级常量**（§2.11 —— 内联会在每次 render 重建整棵 DOM）。 */
const NODE_TYPES = {
  libBackdrop: LibraryBackdropNode,
  libParams: LibraryParamsNode,
  libHost: LibraryHostNode,
  libOutputs: LibraryOutputsNode,
};

/** 三列的布局位置（模块级常量：吸附目标不随渲染重建）。 */
const LAYOUT_NODES = buildLibraryNodes(LAYOUT_SIZING);

/* 非受控画布（#4541）的挂载初值：`defaultEdges` 必须在场（空数组也算）——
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

/** 三列在布局里的位置（`resetNodePositions` 的吸附目标）。 */
function positionOf(nodeId: string): { x: number; y: number } | null {
  const node = LAYOUT_NODES.find((item) => item.id === nodeId);
  return node ? node.position : null;
}

/** 画布容器的可视尺寸 → 背景板尺寸（ISSUE #596）。
 *  背景板要铺满面板，尺寸从真实布局量：React Flow 把 `.react-flow__viewport`
 *  拉伸到容器大小，容器尺寸即视口尺寸。首帧 / SSR / jsdom 量不到尺寸时用
 *  `LAYOUT_SIZING.fillHeight` 兜底（高度取「视口与内容」的较大者，不会偏小）。
 */
function useCanvasBackdropSize(box: ElementBox | null): {
  height: number;
  width: number;
} {
  /* 量测收在 `~/components/ui/use-element-box`（规范 16 §16.2.4.41）：
   * 此前是本文件自持的 `ResizeObserver` + 手写等值判断 —— 与 `LogPanel`
   * 的视口量测各写一遍。**唯一保留在调用处的**是「量不到时用哪个兜底值」：
   * 那是本画布的域判据（下面那段注释解释为什么兜底量级不能更小）。 */
  const viewport = useMemo(
    () =>
      box && box.width > 0 && box.height > 0
        ? { width: box.width, height: box.height }
        : {
            width: LAYOUT_SIZING.paramsWidth + LAYOUT_SIZING.hostWidth + LAYOUT_SIZING.outputsWidth,
            height: LAYOUT_SIZING.fillHeight,
          },
    [box],
  );

  return useMemo(() => libraryBackdropSize(LAYOUT_SIZING, viewport), [viewport]);
}

/** 端点**清单**（哪个节点上有哪些口）—— 变了就主动重算落点。
 *  React Flow 的 handleBounds 只在节点元素尺寸变化时重算；恰好等高的替换
 *  （切模式换掉同高的候选口）不会重算，新端点登记不上且**静默**（连
 *  `onConnectEnd` 都不回调）。清单是拼出来的字符串，纯重渲染不会发重算请求。
 */
function useHandleInventoryRefresh(inventory: string, hideSideColumns: boolean) {
  const updateNodeInternals = useUpdateNodeInternals();
  const applied = useRef(inventory);
  const appliedHidden = useRef(hideSideColumns);
  useEffect(() => {
    if (applied.current === inventory && appliedHidden.current === hideSideColumns) {
      return;
    }
    applied.current = inventory;
    appliedHidden.current = hideSideColumns;
    /* 只对真实挂载的节点重算：隐藏两列时点名不存在的节点会在 React Flow 里
     *  静默丢失更新，宿主端点清单却确实变了（#5658）。 */
    updateNodeInternals(
      hideSideColumns ? [LIB_NODE_HOST] : [LIB_NODE_PARAMS, LIB_NODE_HOST, LIB_NODE_OUTPUTS],
    );
  }, [inventory, hideSideColumns, updateNodeInternals]);
}

const WorkflowLibraryCanvasInner = ({
  io,
  paramCards,
  outputCards,
  entries,
  contractEntries,
  contractStatusById,
  canWire,
  selectedEntryId,
  selectedOutputId,
  onSelectParam,
  onSelectOutput,
  onResetParam,
  onResetOutput,
  onConnect,
  onConnectOutput,
  onDeleteWire,
  hideSideColumns = false,
  host,
  sizeFromReference = false,
  onSizeFromReferenceChange,
}: WorkflowLibraryCanvasProps) => {
  /* 画布容器：量它才知道「铺满」要铺到哪儿（ISSUE #596）。 */
  const containerRef = useRef<HTMLDivElement>(null);
  /* 「画布容器多大」交给唯一出口量（规范 16 §16.2.4.41）：`boxRef` 是它给的
   * 回调 ref，与 `containerRef` 一并挂在同一个节点上（前者给 hook 用、
   * 后者给本文件其余地方读）。 */
  const [boxRef, containerBox] = useElementBox();
  const backdropSize = useCanvasBackdropSize(containerBox);
  /* 端点清单变了就主动重算落点：等元素尺寸变化是等不到的（见
   * `useHandleInventoryRefresh` 的说明）。 */
  const handleInventory = useMemo(
    () => handleInventoryOf(paramCards, outputCards, io, canWire),
    [paramCards, outputCards, io, canWire],
  );
  useHandleInventoryRefresh(handleInventory, hideSideColumns);
  /* 当前在画布上点选中的映射线（用于「删除选中线」按钮与计数提示，并驱动选中
   *  高亮）。挂在 React Flow 之外：由 `onEdgeClick` 写入、点击空白由 `onPaneClick`
   *  清空；透传给 `useLibraryWireFlow`，在派生边时给命中的边注入高亮描边。 */
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  /* 三列的渲染内容各做一层 memo（#4467）：宿主内容（整张表单）keystroke 之间
   * 必然变化，左 / 右两列的内容对象引用保持稳定 —— 配合拆分后的三条 context，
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
      sizeFromReference,
      onSizeFromReferenceChange,
    }),
    [
      paramCards,
      contractEntries,
      contractStatusById,
      canWire,
      selectedEntryId,
      onSelectParam,
      onResetParam,
      sizeFromReference,
      onSizeFromReferenceChange,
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
  const flow = useLibraryWireFlow({
    io,
    paramCards,
    outputWires: outputCards.wires,
    entries,
    paramsNode,
    hostNode,
    hideSideColumns,
    outputsNode,
    connect: onConnect,
    connectOutput: onConnectOutput,
    backdropSize,
    canWire,
    selectedEdgeIds,
  });

  /* 点一条线：记为选中（React Flow 自己对它打 selected，驱动 Delete 删除；同时
   *  `selectedEdgeIds` 给命中的边注入高亮描边，见 `useLibraryWireFlow`）。 */
  const handleEdgeClick = useCallback((_event: React.MouseEvent, edge: Edge) => {
    setSelectedEdgeIds(new Set([edge.id]));
  }, []);

  /* 首帧**定向 fitView**：只按三列内容节点缩放（见 `libraryFitViewOptions`）。
   *  默认 fitView 按全部节点的并集包围盒缩放，背景板在两个方向都大于视口，
   *  三列会被缩成一小团。`fitted` 之前画布不可见：React Flow 在量到容器尺寸
   *  前会按 translate 0,0 scale 1 画一帧；fitView 完成 / 视口首次变化 / 兜底
   *  定时器三条路径都会置 `fitted`，不会永远不显形。 */
  const [fitted, setFitted] = useState(false);
  const markFitted = useCallback(() => {
    setFitted(true);
  }, []);
  const handleInit = useCallback(
    (instance: ReactFlowInstance) => {
      void instance.fitView(libraryFitViewOptions(hideSideColumns)).then(markFitted, markFitted);
    },
    [hideSideColumns, markFitted],
  );
  /* 兜底：`fitView()` 在极少数路径上可能不 resolve（没有 panZoom 实例等）。
   *  定时器只负责「别让画布卡在不可见」，不参与缩放口径。 */
  useEffect(() => {
    const timer = window.setTimeout(markFitted, 600);
    return () => {
      window.clearTimeout(timer);
    };
  }, [markFitted]);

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

  /* 节点与边在挂载时取一次：React Flow 自己持有视口、位置与选中。
   *
   *  节点渲染内容不进 `node.data` —— 否则只能冻在首帧或每帧 setNodes 打循环；
   *  改由 `LibraryNodeContentContext` 下发，节点组件读最新那一份。
   *
   *  非受控画布（#4541，同 #4536）：节点 / 连线状态住 React Flow 自身 store，
   *  派生边同步、背景板尺寸同步与拖后吸附都经 `rf.setNodes` / `rf.setEdges`
   *  下发，不再经组件 state 的 effect 链。这个画布只有三个固定列节点，
   *  拖拽后立即吸附回布局位，本来就不存在拖拽掉帧问题；统一形态是为了一致性。 */
  const rf = useReactFlow();

  /* 首帧 fitView 跑在 0×0 容器上（画布挂载时视图整棵隐藏）会算出退化视口，
   * 且此后没人重算 —— 容器首次量到真实尺寸时补一次（ISSUE #4579）。 */
  useRefitOnFirstRealSize(rf, containerBox, markFitted, hideSideColumns);

  /* 派生出来的边同步进 React Flow：不同步则库内新拖的线永远进不了画布
   * （写入成功，用户却看到「松手线就消失」）。依赖是 `flow.defaultEdges`
   * 的引用（wires 派生），不会每帧触发。 */
  useEffect(() => {
    rf.setEdges(flow.defaultEdges);
  }, [flow.defaultEdges, rf]);

  /* 背景板尺寸随容器变化（窗口缩放 / 左右分栏拖动），而 React Flow 只在挂载时
   * 读 `nodes`（不受控画布）—— 尺寸变了要把新尺寸同步进去，否则画布还停在旧
   * 尺寸上、下方又会露出来（ISSUE #596）。只更新**尺寸**，位置仍由 React Flow
   * 自己的拖动状态持有。 */
  const backdropKey = `${backdropSize.width}x${backdropSize.height}`;
  const lastBackdropKey = useRef(backdropKey);
  useEffect(() => {
    if (lastBackdropKey.current === backdropKey) {
      return;
    }
    lastBackdropKey.current = backdropKey;
    rf.setNodes((current) =>
      current.map((node) => {
        const sized = findNodeById(flow.defaultNodes, node.id);
        if (!sized || node.width === sized.width) {
          return node;
        }
        return { ...node, width: sized.width, height: sized.height };
      }),
    );
  }, [backdropKey, flow.defaultNodes, rf]);

  /* 节点被拖动后回到布局位置：三列是**固定布局**（左列说「要什么」、中间是宿主
   *  卡片、右列说「给什么」），拖散之后读者要自己重新认列 —— 而「可拖」这件事
   *  本身是 React Flow 打开节点命中与指针事件的必要条件（见 nodesDraggable）。
   *  所以手势照收、位置立即吸附回去：既保住了表单交互，也不让三列错位。 */
  const resetNodePositions = useCallback<OnNodeDrag<Node>>(
    (_event, dragged) => {
      const at = positionOf(dragged.id);
      if (!at) {
        return;
      }
      rf.setNodes((current) =>
        current.map((node) => (node.id === dragged.id ? { ...node, position: at } : node)),
      );
    },
    [rf],
  );

  return (
    <div
      /* `bg-canvas` 是画布自己的底色（与项目画布同一 token）—— 面板底色
       *  （`bg-panel-deep`）与画布底色深浅不同，画布但凡没铺到容器底边，那条
       *  缝就会以「下方一块空白却不是画布」的形式被看见（ISSUE #596）。 */
      className={`border-border-subtle bg-canvas relative h-full min-h-115 w-full overflow-hidden rounded-xl border ${fitted ? "" : "invisible"}`}
      /* 首帧是否已按三列内容定好缩放（视图不可见期间为 false）。测试按它断言
       *  「画布不会带着未 fit 的视口显形」。 */
      data-fitted={fitted ? "true" : "false"}
      data-testid="wflib-canvas"
      ref={(el) => {
        containerRef.current = el;
        boxRef(el);
      }}
    >
      {/* 三条 context 各发各的内容（#4467）：左 / 右两列的 value 在 keystroke 间
              引用稳定，宿主内容单独一条（它随表单输入变）。 */}
      <LibraryParamsContentContext.Provider value={flow.nodeContent.params}>
        <LibraryHostContentContext.Provider value={flow.nodeContent.host}>
          <LibraryOutputsContentContext.Provider value={flow.nodeContent.outputs}>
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
              /* 库里三个节点全是卡片与表单：裁剪省不下什么，却要接一份 error#008
               *  过滤（见文件头说明）—— 直接关掉。 */
              onlyRenderVisibleElements={false}
              onMoveStart={markFitted}
              onNodeDragStop={resetNodePositions}
              /* 点空白 = 取消选中（与「点一条线选中它对应的口」互补）。 */
              onPaneClick={() => {
                onSelectParam(null);
                onSelectOutput(null);
                setSelectedEdgeIds(new Set());
              }}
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
          </LibraryOutputsContentContext.Provider>
        </LibraryHostContentContext.Provider>
      </LibraryParamsContentContext.Provider>
      {/* 落点失败的原因：贴在画布左下角，4 秒后自己消失（不只读，可直接重试）。
          上一版由自绘连线层给出，换 React Flow 后由 `onConnectEnd` 补回来 ——
          「拖了没反应」不许是静默的。 */}
      {flow.dropHint !== null && flow.dropHint !== "" && (
        // p71-allow:start workshop 域 amber 装饰色 · 拖线未落定的临时提示、非状态色（对齐 §3.6.1 与「amber 是 workshop 域专有」）
        <div
          className="z-canvas-ui text-2xs pointer-events-none absolute bottom-2 left-2 max-w-105 rounded-lg bg-amber-100 px-2.5 py-1.5 text-amber-800 shadow-sm"
          data-testid="wflib-wire-drop-hint"
        >
          没有连上：{flow.dropHint}
        </div>
        // p71-allow:end
      )}
      {/* 点选一条线后出现的删除条：只断那一条线（而不是卡片头 ↺ 整张清）。
       * 与 Delete / Backspace 删除同一路径（都落到 `disconnect`）。只读时
       * 边不可选、不显示此条。 */}
      {canWire && selectedEdgeIds.size > 0 && (
        <div
          className="border-primary-500/40 bg-primary-500/15 text-primary-strong z-canvas-ui text-2xs absolute bottom-2 left-2 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 shadow-sm"
          data-testid="wflib-edge-delete-hint"
        >
          <span>已选中 {selectedEdgeIds.size} 条线</span>
          <Button
            data-testid="wflib-delete-edge"
            onClick={handleDeleteSelected}
            size="xs"
            type="button"
          >
            删除选中线
          </Button>
          <Button
            aria-label="取消选中"
            className="text-primary-strong hover:bg-primary-500/20"
            onClick={() => {
              setSelectedEdgeIds(new Set());
            }}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            ×
          </Button>
        </div>
      )}
    </div>
  );
};
export const WorkflowLibraryCanvas = (props: WorkflowLibraryCanvasProps) => {
  return (
    <ReactFlowProvider>
      <WorkflowLibraryCanvasInner {...props} />
    </ReactFlowProvider>
  );
};
