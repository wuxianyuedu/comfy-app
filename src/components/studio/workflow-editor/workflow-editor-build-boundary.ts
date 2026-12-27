/* 纯函数：接收派生上下文对象，返回 React Flow 节点数组。无 hook / 无组件状态，
 * useMemo 由调用方持有（见 wf-editor-inner.tsx 中的 buildInitialNodes 用法）。 */
import type { Node } from "@xyflow/react";
/* 画布节点内部的层级不是视口刻度（规范 16 §16.2.5 第 3 条）：它们只在 React Flow
 * 的层叠上下文里互相比较。数值取自 Z.base（局部叠层下限），相对关系保持在
 * 本模块的常量里 —— 见下面 NODE_Z / SUBGRAPH_Z / NOTE_Z / GROUP_Z 的说明。 */
import { Z } from "~/lib/shell/overlay-z";
import type { WorkflowDetail, WorkflowNodeData } from "../workflow/workflow-types";
import type { RawNodeMeta } from "./workflow-editor-derived";
import {
  IO_PORT_WIDTH,
  IO_PORT_HEIGHT,
  PORT_ROW_GAP,
  GROUP_PAD_X,
  GROUP_TITLE_BAR,
  GROUP_PAD_Y_BOTTOM,
  GROUP_RAIL_COLOR,
} from "./WorkflowEditorNodes";

/**
 * 画布节点内部的相对层级（**不是**视口刻度），只在本容器层叠上下文里比较：
 * 便签 / 组底板（常被节点压住的背景板）< 普通节点 < 子图卡片（紫色描边要读得出）
 * < 宿主内部的暴露口（必须浮在宿主卡片描边之上）。起点取 `Z.base`，逐档 +1。
 */

export const GROUP_Z = Z.base;
export const NOTE_Z = Z.base + 5;
export const NODE_Z = Z.base;
export const SUBGRAPH_Z = Z.base + 1;
export const IO_PORT_Z = Z.base + 1;

/** `WorkflowDetail.graph` 的一个条目（从工作流原件派生的节点条目）。shared 的
 *  detail 类型把它声明成 `graph: Record<string, ApiWorkflowNode>`；这里在不改共享类型的
 * 前提下，把本文件这两处取用收窄。 */
export type GraphEntry = { inputs?: WorkflowNodeData["inputs"] };
/** `detail.boundaryPins.inputs / .outputs` 里的一个边界 pin ——
 *  两个数组的元素形状相同。 */
export type BoundaryPin = NonNullable<WorkflowDetail["boundaryPins"]>["inputs"][number];

export type BuildInitialNodesCtx = {
  detail: WorkflowDetail | null;
  /** 当前视图的宿主（外层封装）节点 id —— 仅当视图是「下钻后的子工作流内部」
   *  时传入。本层节点都是子图内部节点，勾选时把它一并带上，运行期据此还原
   *  comfy-cli 展开后的 `host:inner` 拼接 id（见 IoRef.hostNodeId）。 */
  hostNodeId?: string | undefined;
  onEnterSubgraph?: (
    id: string,
    classType: string,
    title: string,
    /** 本层视图的宿主链，嵌套下钻时与当前节点的 id 拼成新的宿主链。 */
    parentHostId?: string,
  ) => void;
  outSlotNameById: Record<string, Array<string>>;
  paramMap: Record<string, unknown>;
  rawMetaById: Record<string, RawNodeMeta>;
  scopeDetail: WorkflowDetail | null;
};

/** 边界 pin → wfGroup(wfIoPort …) 栏杆布局（从 `buildInitialNodes` 拆出，§12.13）
 * 每条栏杆各包一个紫色可拖拽 wfGroup（draggable + pointerEvents:auto + cursor:move），子节点带
 * parentId / extent:"parent" / draggable:false 随分组移动；间距 PORT_ROW_GAP(4px)、行高
 * IO_PORT_HEIGHT(22px)；位置经 `detail.positions["grp:bpin:…"]` 落库，已保存覆盖优先于包围盒兜底。
 */
/* IO 端口节点的尺寸是文件顶部的模块级常量（IO_PORT_HEIGHT /
 *  PORT_ROW_GAP / GROUP_*）—— 下面的布局过程与 WfIoPortNode 渲染器

/* ── 边界 pin → wfGroup(wfIoPort …) ──
 * 位置必须落在分组 `grp:bpin:*` 上：早先「一个 pin 一张卡片」把位置写进 positionsById
 *（空操作），于是每次刷新都退回包围盒锚定。
 */
export const buildBoundaryPinNode = (
  pin: BoundaryPin,
  kind: "input" | "output",
  parentId: string,
  relY: number,
  relX: number,
): Node => ({
  id: `bpin:${pin.id}`,
  type: "wfIoPort",
  parentId,
  extent: "parent",
  position: { x: relX, y: relY },
  zIndex: IO_PORT_Z,
  draggable: false,
  selectable: true,
  connectable: false,
  style: { width: IO_PORT_WIDTH, height: IO_PORT_HEIGHT },
  data: {
    /* 显示名链路：边界 pin 的 `label`（作者业务名）**优先**，取不到回落 `localized`
     *（ComfyUI 的 i18n），最后兜底 `name` —— 标题永不为空；与 WfSubgraphNode.outputs.display
     * 同链路，两层渲染同一字符串，`name === type` 时 tooltip 补上解析出的类型以便区分。 */
    title: pin.label ?? pin.localized ?? pin.name,
    type: pin.type,
    direction: kind,
    parentNodeId: null,
    parentNodeTitle: "",
    connectsTo: null,
    connectsFrom: null,
  },
});
/* wfIoPort 在所属栏杆分组里的 X 锚点：输入标签在端口右侧、输出在左侧（镜像），各从
 * wfGroup 的**右上 / 左上角**锚定、而非同一条左边缘。早先输入侧贴死右边框
 *（`relX = 2 * GROUP_PAD_X`），`right:-4` 的 handle 露在框外（绿点溢出 Inputs 框）；
 * 故输入 relX = wfGroupWidth - IO_PORT_WIDTH - GROUP_PAD_X、输出 relX = GROUP_PAD_X，
 * handle（∓4）均落在框内 6px 处。 */

const wfGroupWidth = IO_PORT_WIDTH + 2 * GROUP_PAD_X;
const inputRelX = wfGroupWidth - IO_PORT_WIDTH - GROUP_PAD_X;
const outputRelX = GROUP_PAD_X;
/* 为整条栏杆建一个 wfGroup 节点。`draggable: true` 把 WfGroupNode 翻到
 *  交互模式（pointerEvents: auto、cursor: move），React Flow 会自动带上
 *  声明了 extent:"parent" 的子节点。高度这里**直接给** ——
 *  下面各行 pin 的纵向偏移是变化的，套不进早先那个
 *  `pinCount * IO_PORT_HEIGHT + (n-1)*PORT_ROW_GAP` 公式。 */
export const buildBoundaryGroup = (
  id: string,
  title: string,
  pos: { x: number; y: number },
  height: number,
): Node | null => {
  if (height <= 0) {
    return null;
  }
  return {
    id,
    type: "wfGroup",
    position: pos,
    zIndex: GROUP_Z,
    draggable: true,
    selectable: true,
    connectable: false,
    data: { title, color: GROUP_RAIL_COLOR, draggable: true },
    style: { width: IO_PORT_WIDTH + 2 * GROUP_PAD_X, height },
  };
};
/* 算栏杆锚点，必要时回落到包围盒默认值；会话里已保存的分组位置优先尊重。
 * 两条栏杆不硬凑成包围盒对齐的一列，而是按 ComfyUI `boundaryPins.inputs[i].pos` /
 * `outputs[i].pos` 的原始坐标给每个分组锚定 —— 即未改动工作流里对应内部槽位端口的绝对
 * 位置（screenshot #2 所指）；仅当原始位置缺失或全 0 才回落包围盒（较旧 / 手搓的工作流）。
 * pin 的 y 按 `rawPinY - groupY` 推导，保住各行纵向间距。 */

export function layoutBoundaryPins(
  detail: WorkflowDetail,
  middlePos: Record<string, { x: number; y: number }>,
): Array<Node> {
  if (!detail.boundaryPins) {
    return [];
  }
  const mIds = Object.keys(middlePos);
  if (mIds.length === 0) {
    return [];
  }
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity;
  for (const id of mIds) {
    const p = middlePos[id];
    if (!p) {
      continue;
    }
    if (p.x < minX) {
      minX = p.x;
    }
    if (p.x > maxX) {
      maxX = p.x;
    }
    if (p.y < minY) {
      minY = p.y;
    }
  }
  /* 参考布局：┃ 左输入列 ┃ 中间画布列 ┃ 右输出列 ┃。
   *  每条栏杆与中间包围盒之间的空隙必须 ≥ 一个中间节点的宽度（约 280px）
   *  再加上一点呼吸余量，否则 wfIoPort 的标签会被埋进中间的 WfNode 卡片里。
   *  工作流带真实 pin.pos 坐标时（常见路径）**优先**走下面的原始 pin 锚定；
   *  这个 360px 的包围盒兜底只在所有 pin.pos 都缺失或为 0 时才生效。 */
  const RAIL_GAP = 360;
  const leftRailX = minX - RAIL_GAP;
  const rightRailX = maxX + RAIL_GAP;

  const rawPosOf = (pin: BoundaryPin): [number, number] | null => {
    if (Array.isArray(pin.pos)) {
      const x = Number(pin.pos[0]) || 0;
      const y = Number(pin.pos[1]) || 0;
      /* (0,0) 一律当作「没提供」—— 原件里没有该 pin 的位置时就是这个形态。
       *  回落到按包围盒锚定的栏杆，
       *  总好过把所有 pin 都堆在画布原点。 */
      if (x !== 0 || y !== 0) {
        return [x, y];
      }
    }
    return null;
  };
  const inputsRaw = detail.boundaryPins.inputs.map(rawPosOf);
  const outputsRaw = detail.boundaryPins.outputs.map(rawPosOf);
  /* 分组的默认锚点：取所有带真实原始位置的 pin 里最小的 x
   *  （输入取最左、输出取最右）与最小的 y，然后把分组原点往左上挪，
   *  让最上面那个 pin 落在标题栏 + 约 GROUP_PAD_X 之内。
   *  输入与输出是「朝内」的，所以左侧取 minX、右侧取 maxX。 */
  const computeGroupDefault = (
    list: Array<[number, number] | null>,
    side: "left" | "right",
  ): { x: number; y: number } | null => {
    let anchorX = side === "left" ? Infinity : -Infinity;
    let minRy = Infinity;
    let any = false;
    for (const p of list) {
      if (!p) {
        continue;
      }
      any = true;
      if (side === "left" ? p[0] < anchorX : p[0] > anchorX) {
        anchorX = p[0];
      }
      if (p[1] < minRy) {
        minRy = p[1];
      }
    }
    if (!any) {
      return null;
    }
    return {
      x: anchorX - GROUP_PAD_X,
      y: minRy - GROUP_TITLE_BAR - GROUP_PAD_X,
    };
  };
  const inputsDefault = computeGroupDefault(inputsRaw, "left");
  const outputsDefault = computeGroupDefault(outputsRaw, "right");

  const positionsById = detail.positions ?? {};
  const savedIn: [number, number] | undefined = positionsById["grp:bpin:inputs"];
  const savedOut: [number, number] | undefined = positionsById["grp:bpin:outputs"];

  const inputsGroupPos = savedIn
    ? { x: savedIn[0], y: savedIn[1] }
    : (inputsDefault ?? {
        x: leftRailX - GROUP_PAD_X,
        y: minY - GROUP_TITLE_BAR,
      });
  const outputsGroupPos = savedOut
    ? { x: savedOut[0], y: savedOut[1] }
    : (outputsDefault ?? {
        x: rightRailX - GROUP_PAD_X,
        y: minY - GROUP_TITLE_BAR,
      });

  const stackRel = (i: number) => GROUP_TITLE_BAR + i * (IO_PORT_HEIGHT + PORT_ROW_GAP);
  const inputsRelYs = detail.boundaryPins.inputs.map((_p, i) => {
    const r = inputsRaw[i];
    return r ? r[1] - inputsGroupPos.y : stackRel(i);
  });
  const outputsRelYs = detail.boundaryPins.outputs.map((_p, i) => {
    const r = outputsRaw[i];
    return r ? r[1] - outputsGroupPos.y : stackRel(i);
  });
  const minHeight = GROUP_TITLE_BAR + GROUP_PAD_Y_BOTTOM;
  const computedHeight = (relYs: Array<number>): number => {
    if (relYs.length === 0) {
      return 0;
    }
    return Math.max(minHeight, Math.max(...relYs) + IO_PORT_HEIGHT + GROUP_PAD_Y_BOTTOM);
  };

  const out: Array<Node> = [];

  const inputsGroup = buildBoundaryGroup(
    "grp:bpin:inputs",
    "Inputs",
    inputsGroupPos,
    computedHeight(inputsRelYs),
  );
  if (inputsGroup) {
    out.push(inputsGroup);
    /* `inputs` 与 `inputsRelYs` 是两个按位置配对的数组（前者是 pin 清单、
     * 后者是算出来的 y）。配对项缺席就跳过：`[i]!` 会把 `undefined` 冒充成
     * `number` 传给 `buildBoundaryPinNode`，坏的是一张画布。 */
    detail.boundaryPins.inputs.forEach((pin, i) => {
      const relY = inputsRelYs.at(i);
      if (relY === undefined) {
        return;
      }
      out.push(buildBoundaryPinNode(pin, "input", "grp:bpin:inputs", relY, inputRelX));
    });
  }

  const outputsGroup = buildBoundaryGroup(
    "grp:bpin:outputs",
    "Outputs",
    outputsGroupPos,
    computedHeight(outputsRelYs),
  );
  if (outputsGroup) {
    out.push(outputsGroup);
    detail.boundaryPins.outputs.forEach((pin, i) => {
      const relY = outputsRelYs.at(i);
      if (relY === undefined) {
        return;
      }
      out.push(buildBoundaryPinNode(pin, "output", "grp:bpin:outputs", relY, outputRelX));
    });
  }

  return out;
}
