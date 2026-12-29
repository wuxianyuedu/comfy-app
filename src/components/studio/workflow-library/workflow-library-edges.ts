"use client";

/* ── 工作流库画布预览的**边派生 + 类型闸门**（纯函数，规范 §17.2 第①层）──
 * 从 `hooks/use-library-wire-flow` 抽出自包含的边构造与连线判据：两侧都只依赖纯数据，
 * 不碰 React / 不碰 React Flow 实例。抽出后编排层只留 hook 本身，本层可脱离渲染直测。
 *
 * 键空间必须分清（ioKey vs handle id）：库内三列端口一一对应，输入侧 handle id = 条目 id、
 * 输出侧 handle id = 输出口 ioKey，宿主行那一侧的 handle 才是 ioKey。 */

import type { Connection, Edge } from "@xyflow/react";

import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { pinAcceptsEntry, type ParamEntry } from "~/lib/workflow/workflow-param-mapping";
import {
  LIB_NODE_HOST,
  LIB_NODE_OUTPUTS,
  LIB_NODE_PARAMS,
  LIBRARY_EDGE_STYLE,
  SELECTED_STROKE,
  libraryEdgeId,
} from "./workflow-library-wire-graph";
import type { ParamCardWire, WiringKind } from "./workflow-library-param-cards";

/** 库内一次连接的形状（闸门只看这四个字段）。
 *
 *  React Flow 交给闸门的 connection 已经**归一化成 source → target**（从 target
 *  端起手也一样），所以「反着拖」与「正着拖」在这里是同一件事，闸门不必分两套。 */
export type LibraryConnection = Pick<
  Connection | Edge,
  "source" | "target" | "sourceHandle" | "targetHandle"
>;

/** 闸门需要的上下文：IO 表（端口分类） + 契约条目表。 */
export type LibraryGateContext = {
  entries: ReadonlyArray<ParamEntry>;
  io: WorkflowIOMap | null | undefined;
};

/** 卡片圆点的 handle id → 契约条目。
 *
 *  handle id 就是**条目 id**：一个口一颗点（见 `paramOutputPorts`），条目 id 在
 *  同一个画布节点内天然唯一（尺寸卡的六行各是子口 id，普通卡就是契约口 id）。 */
function entryForHandle(entries: ReadonlyArray<ParamEntry>, handleId: string): ParamEntry | null {
  return entries.find((item) => item.id === handleId) ?? null;
}

/** 库内连线的**类型闸门**（纯函数，可单测）。判据与自动落点**同一份**
 *  （`pinAcceptsEntry`）：条目接受的端口分类里必须包含该端口自己的分类，否则会连出
 *  「提示词 → 宽高比」这种运行期取不到值的假线（ISSUE #529 把这件事从手势层收进纯
 *  函数）。只允许两段：左列卡片圆点（source）→ 宿主行（target）、宿主输出行
 *  （source）→ 右列卡片圆点（target）。 */
export function libraryConnectionAllowed(
  connection: LibraryConnection,
  ctx: LibraryGateContext,
): boolean {
  return libraryConnectionRefusal(connection, ctx) === null;
}

/** 一次落点**被拒的原因**（人类可读）；允许则 `null`。
 *
 *  与 `libraryConnectionAllowed` 是同一判据的两面（`null ⇔ 放行`）：闸门拿它出
 *  提示，免得「能不能连」与「为什么连不上」各写一套、互相打架（用户报的「连不上
 *  也没有提示」里，一半就是提示说错了方向）。 */
export function libraryConnectionRefusal(
  connection: LibraryConnection,
  ctx: LibraryGateContext,
): string | null {
  const { source, target, sourceHandle, targetHandle } = connection;
  if (!source || !target || source === target) {
    return "一条线要跨两列（同一列里的口不能相连）";
  }
  if (
    sourceHandle === undefined ||
    sourceHandle === null ||
    sourceHandle === "" ||
    targetHandle === undefined ||
    targetHandle === null ||
    targetHandle === ""
  ) {
    return "松手的位置不是端点（对准圆点再松手）";
  }
  if (source === LIB_NODE_PARAMS && target === LIB_NODE_HOST) {
    const entry = entryForHandle(ctx.entries, sourceHandle);
    if (!entry) {
      return "这个口不在当前模式的契约里（换模式后重试，或重做一次 IO 整理）";
    }
    return pinAcceptsEntry(entry.cls, ctx.io?.[targetHandle])
      ? null
      : "这一行不接受这个口子（类型不同：契约口与端口分类要匹配）";
  }
  if (source === LIB_NODE_HOST && target === LIB_NODE_OUTPUTS) {
    /* 输出侧只需要起手那一行是**真实存在的输出行**：`targetHandle` 是卡片圆点
     * 自己的 handle id（端口名，不是 ioKey 键空间），合法性不由它决定 ——
     * 方向已在 handle 的 source / target 类型上收窄。 */
    return ctx.io?.[sourceHandle] === undefined
      ? "起手的那一行不是这份工作流的输出行（输出行才能连到右列卡片）"
      : null;
  }
  return "只能「对外参数 → 宿主卡片」或「宿主输出行 → 对外输出参数」";
}

/** `onConnectEnd` 交回来的两端（只取还原连接需要的字段）。 */
type DropHandle = { id?: string | null; nodeId?: string; type?: string } | null | undefined;

/** 从松手现场还原这次连接的形状（`null` = 有一端没落在端点上）。
 *
 *  React Flow 只把「起手 / 松手的两个 handle」交出来，connection 自己留着 ——
 *  而「为什么被拒」得按**同一道闸门**算才准，所以按它的口径在这里还原一次：
 *  哪一端是 target，另一端就是 source。 */
export function connectionFromDrop(state: {
  fromHandle?: DropHandle;
  toHandle?: DropHandle;
}): LibraryConnection | null {
  const { fromHandle: from, toHandle: to } = state;
  if (
    from?.nodeId === undefined ||
    from.nodeId === "" ||
    to?.nodeId === undefined ||
    to.nodeId === ""
  ) {
    return null;
  }
  const fromIsTarget = from.type === "target";
  return {
    source: fromIsTarget ? to.nodeId : from.nodeId,
    sourceHandle: (fromIsTarget ? to.id : from.id) ?? "",
    target: fromIsTarget ? from.nodeId : to.nodeId,
    targetHandle: (fromIsTarget ? from.id : to.id) ?? "",
  };
}

/** 对比态：一条线按它与目标的差异档染色（增 / 删 / 改），缺省走默认作者线色。
 *  取语义色 token（随主题两态），不写死十六进制。 */
function diffEdgeStroke(kind: WiringKind | undefined): string {
  if (kind === "added") {
    return "var(--color-success)";
  }
  if (kind === "removed") {
    return "var(--color-destructive)";
  }
  if (kind === "changed") {
    return "var(--color-warning)";
  }
  return LIBRARY_EDGE_STYLE.stroke;
}

/** 一条边的描边样式：选中态最优先（加粗 + 亮紫），否则按差异档染色；目标新落点线走虚线。 */
function edgeStyle(wire: ParamCardWire, selected: boolean): Edge["style"] {
  if (selected) {
    return { ...LIBRARY_EDGE_STYLE, stroke: SELECTED_STROKE, strokeWidth: 4 };
  }
  const base = { ...LIBRARY_EDGE_STYLE, stroke: diffEdgeStroke(wire.diffKind) };
  return wire.dashed === true ? { ...base, strokeDasharray: "6 4" } : base;
}

/** 两条 wire 列表 → 库内的边集合（纯函数，可单测）。
 *  输入侧与输出侧共用同一个 id 形状（`libraryEdgeId`），但两端与 handle 取值刚好
 *  相反。`interactive` 控制边是否可单独点选/删除（只读时不可，避免误删）；
 *  `selectedIds` 命中的边在 `style` 里直接注入高亮（内联 style 优先级确定）。
 */
export function deriveLibraryEdges(
  inputWires: ReadonlyArray<ParamCardWire>,
  outputWires: ReadonlyArray<ParamCardWire>,
  interactive: boolean,
  selectedIds?: ReadonlySet<string>,
): Array<Edge> {
  const sel = selectedIds ?? new Set<string>();
  const out: Array<Edge> = [];
  for (const wire of inputWires) {
    out.push(
      buildInputEdge(
        wire,
        interactive,
        sel.has(libraryEdgeId("param", wire.entryId, wire.handleId)),
      ),
    );
  }
  for (const wire of outputWires) {
    out.push(
      buildOutputEdge(
        wire,
        interactive,
        sel.has(libraryEdgeId("output", wire.entryId, wire.handleId)),
      ),
    );
  }
  return out;
}

/** 输入侧一条边：左列卡片圆点 → 宿主卡片的落点行。
 *  边**可被单独点选/删除**（`selectable` / `deletable` 受 `canWire` 控制）：连错
 *  一条不必用卡片头 ↺ 清掉整张卡，点线按 Delete 只断这一条。只读（无模式 / 无
 *  落库回调）时不可交互，避免误删。
 */
export function buildInputEdge(wire: ParamCardWire, interactive: boolean, selected = false): Edge {
  /* 混合态里同一个卡片圆点可能画两条线（self 的旧落点 + target 的新落点）：sourceHandle
   * 仍是那颗圆点（handleId），但边 id 要按 variant 区分，否则 React Flow 撞 id 丢线。 */
  const idSuffix = wire.variant === "target" ? "~target" : "";
  const style = edgeStyle(wire, selected);
  return {
    id: libraryEdgeId("param", wire.entryId, wire.handleId + idSuffix),
    source: LIB_NODE_PARAMS,
    target: LIB_NODE_HOST,
    /* 圆点按端口名打锚点（一个候选一颗），边必须从**被落到的那一颗**出发。 */
    sourceHandle: wire.handleId,
    targetHandle: wire.targetIoKey,
    ...(style === undefined ? {} : { style }),
    selectable: interactive,
    deletable: interactive,
    focusable: false,
  };
}

/** 输出侧一条边：宿主卡片的输出行圆点 → 右列卡片圆点。 */
export function buildOutputEdge(wire: ParamCardWire, interactive: boolean, selected = false): Edge {
  const style = edgeStyle(wire, selected);
  return {
    id: libraryEdgeId("output", wire.entryId, wire.handleId),
    source: LIB_NODE_HOST,
    target: LIB_NODE_OUTPUTS,
    sourceHandle: wire.targetIoKey,
    targetHandle: wire.handleId,
    ...(style === undefined ? {} : { style }),
    selectable: interactive,
    deletable: interactive,
    focusable: false,
  };
}
