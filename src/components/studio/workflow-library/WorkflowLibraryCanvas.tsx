"use client";

/* 工作流库「画布节点」预览的 React Flow 画布（ISSUE #529）：三列各一个节点，
 * 连线是真 edge、端点是真 `<Handle>`，视口与门槛判据（`isValidConnection` /
 * `pinAcceptsEntry`）都交给 React Flow。节点只用 `initialWidth` / `initialHeight`
 * 声明首帧尺寸，端点清单变化时主动重算 handleBounds。关闭
 * `onlyRenderVisibleElements`：三个节点常驻挂载，边才量得到 handleBounds。 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlowProvider,
  useReactFlow,
  useUpdateNodeInternals,
  type Node,
  type OnNodeDrag,
  type ReactFlowInstance,
} from "./workflow-library-reactflow-compat";
import "@xyflow/react/dist/style.css";

import { useElementBox } from "~/components/ui/use-element-box";
import type { ElementBox } from "~/lib/dom-rect";

import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import type { ParamEntry } from "~/lib/workflow/workflow-param-mapping";
import type { LibraryOutputCards, LibraryParamCards } from "./workflow-library-param-cards";
import {
  buildLibraryNodes,
  handleInventoryOf,
  LAYOUT_SIZING,
  libraryFitViewOptions,
  useLibraryWireFlow,
} from "./hooks/use-library-wire-flow";
import {
  useWorkflowLibraryCanvasNodeContent,
  useWorkflowLibraryCanvasSelection,
} from "./hooks/use-workflow-library-canvas-state";
import { useRefitOnFirstRealSize } from "./hooks/use-refit-on-first-size";
import {
  findNodeById,
  libraryBackdropSize,
  LIB_NODE_HOST,
  LIB_NODE_OUTPUTS,
  LIB_NODE_PARAMS,
} from "./workflow-library-wire-graph";
import {
  LibraryHostContentContext,
  LibraryOutputsContentContext,
  LibraryParamsContentContext,
} from "./WorkflowLibraryCanvasNodes";
import {
  WorkflowLibraryCanvasFlow,
  WorkflowLibraryCanvasOverlays,
} from "./WorkflowLibraryCanvasParts";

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
  onSizeSourceChange?: (enabled: boolean) => void;
  outputCards: LibraryOutputCards;
  paramCards: LibraryParamCards;
  selectedEntryId: string | null;
  selectedOutputId: string | null;
  /** 生效的尺寸来源（编辑对外参数页签的开关；null = 尺寸由外部传入）。 */
  sizeSource?: SizeSource | null;
};

/** 三列的布局位置（模块级常量：吸附目标不随渲染重建）。 */
const LAYOUT_NODES = buildLibraryNodes(LAYOUT_SIZING);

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

/** 首帧定向 fitView（`libraryFitViewOptions`）+ 兜底定时器：`fitted` 之前画布不可见。
 *  从 `WorkflowLibraryCanvasInner` 抽出（视图热点 ≤200 行的上限）。 */
function useLibraryCanvasFitView(hideSideColumns: boolean): {
  fitted: boolean;
  handleInit: (instance: ReactFlowInstance) => void;
  markFitted: () => void;
} {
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
  return { fitted, handleInit, markFitted };
}

/** 派生边与背景板尺寸同步进 React Flow 的非受控 store（`setEdges` / `setNodes`）。 */
function useLibraryCanvasStoreSync(args: {
  backdropSize: { height: number; width: number };
  flow: ReturnType<typeof useLibraryWireFlow>;
}): void {
  const { backdropSize, flow } = args;
  const rf = useReactFlow();
  /* 派生出来的边同步进 React Flow：不同步则库内新拖的线永远进不了画布
   * （写入成功，用户却看到「松手线就消失」）。依赖是 `defaultEdges`
   * 的引用（wires 派生），不会每帧触发。 */
  useEffect(() => {
    rf.setEdges(flow.defaultEdges);
  }, [flow.defaultEdges, rf]);
  /* 背景板尺寸随容器变化（窗口缩放 / 左右分栏拖动），而 React Flow 只在挂载时
   * 读 `nodes`（不受控画布）—— 尺寸变了要把新尺寸同步进去，否则画布还停在旧
   * 尺寸上、下方又会露出来。只更新**尺寸**，位置仍由 React Flow 自己的拖动
   * 状态持有。 */
  const backdropKey = `${backdropSize.width}x${backdropSize.height}`;
  const lastBackdropKey = useRef(backdropKey);
  const defaultNodes = flow.defaultNodes;
  useEffect(() => {
    if (lastBackdropKey.current === backdropKey) {
      return;
    }
    lastBackdropKey.current = backdropKey;
    rf.setNodes((current) =>
      current.map((node) => {
        const sized = findNodeById(defaultNodes, node.id);
        if (!sized || node.width === sized.width) {
          return node;
        }
        return { ...node, width: sized.width, height: sized.height };
      }),
    );
  }, [backdropKey, defaultNodes, rf]);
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

const WorkflowLibraryCanvasInner = (props: WorkflowLibraryCanvasProps) => {
  const {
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
    sizeSource = null,
    onSizeSourceChange,
  } = props;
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
  /* 选中线状态与交互回调收在同域 hook 里，行为与原内联实现一致。 */
  const {
    handleDeleteSelected,
    handleEdgeClick,
    handleEdgesDelete,
    selectedEdgeIds,
    setSelectedEdgeIds,
  } = useWorkflowLibraryCanvasSelection(onDeleteWire);
  const { hostNode, outputsNode, paramsNode } = useWorkflowLibraryCanvasNodeContent({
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
  });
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

  /* 首帧 fitView（定向缩放 + 兜底定时器）与 React Flow store 的两条同步（边 /
   *  背景板尺寸）收进同域 hook：内联在组件里会把主函数顶过视图热点上限。 */
  const { fitted, handleInit, markFitted } = useLibraryCanvasFitView(hideSideColumns);
  const rf = useReactFlow();
  /* 首帧 fitView 跑在 0×0 容器上（画布挂载时视图整棵隐藏）会算出退化视口，
   * 且此后没人重算 —— 容器首次量到真实尺寸时补一次（ISSUE #4579）。 */
  useRefitOnFirstRealSize(rf, containerBox, markFitted, hideSideColumns);
  useLibraryCanvasStoreSync({ backdropSize, flow });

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
            <WorkflowLibraryCanvasFlow
              canWire={canWire}
              flow={flow}
              handleEdgeClick={handleEdgeClick}
              handleEdgesDelete={handleEdgesDelete}
              handleInit={handleInit}
              markFitted={markFitted}
              onPaneClick={() => {
                onSelectParam(null);
                onSelectOutput(null);
                setSelectedEdgeIds(new Set());
              }}
              resetNodePositions={resetNodePositions}
            />
          </LibraryOutputsContentContext.Provider>
        </LibraryHostContentContext.Provider>
      </LibraryParamsContentContext.Provider>
      <WorkflowLibraryCanvasOverlays
        canWire={canWire}
        dropHint={flow.dropHint}
        onClearSelection={() => {
          setSelectedEdgeIds(new Set());
        }}
        onDeleteSelected={handleDeleteSelected}
        selectedCount={selectedEdgeIds.size}
      />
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
