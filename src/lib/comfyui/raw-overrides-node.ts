/* ── 节点定位与 `widgets_values` 槽位（`raw-overrides` 的拆分件）──
 *
 * 本份装「在 RAW 图里找一个节点、再找它的某个控件落在第几格」这一层：
 * `resolveRawNode`（顶层 id / `宿主:内部` 链 / 旧数据的裸内部 id 三种形态）、
 * 具名控件的槽位换算（含 seed 的 `control_after_generate` 哨兵多占一格）、
 * 以及读侧的图内默认值。
 *
 * 槽位口径写侧与读侧共用一个（#4550）：两处各算各的迟早错位一格。
 */

import { isRecord } from "~/lib/is-record";

import {
  type JsonRecord,
  type RawUiNode,
  UiNodeIdentitySchema,
  subgraphDefs,
} from "./raw-overrides-shapes";

export function resolveRawNode(raw: JsonRecord, nodeId: string): RawUiNode | null {
  const findInNodes = (nodes: unknown, id: string): RawUiNode | null => {
    if (!Array.isArray(nodes)) {
      return null;
    }
    for (const x of nodes) {
      const parsed = UiNodeIdentitySchema.safeParse(x);
      if (!parsed.success) {
        continue;
      }
      if (String(parsed.data.id) === id) {
        return parsed.data;
      }
    }
    return null;
  };

  if (!nodeId.includes(":")) {
    const top = findInNodes(raw["nodes"], nodeId);
    if (top) {
      return top;
    }
    /* 存量兜底：入库时还不知道「宿主 id」的旧数据，内部节点只存了裸 id
     *  （`1670`）。新数据一律带宿主 id 走上方确定性下钻；这里仅为已在库的
     *  旧行保留「在子图定义里找同名内部节点」的最后兜底，找不到就是找不到
     *  —— 顶层确实没有这个 id 时返回 null 好过误写到别处。 */
    for (const sub of subgraphDefs(raw).values()) {
      const found = findInNodes(sub.nodes, nodeId);
      if (found) {
        return found;
      }
    }
    return null;
  }

  const segments = nodeId.split(":").filter((seg) => seg !== "");
  if (segments.length < 2) {
    return null;
  }

  const defsByUid = subgraphDefs(raw);
  let currentNodes: unknown = raw["nodes"];
  let node: RawUiNode | null = null;
  for (const [i, segment] of segments.entries()) {
    node = findInNodes(currentNodes, segment);
    if (!node) {
      return null;
    }
    if (i === segments.length - 1) {
      return node;
    }
    /* 还有下一段 ⇒ 本节点必须是子图 wrapper：用它的 `type`（子图 UUID）定位
     *  子图定义，下一段在该定义的 nodes 里继续找。 */
    const classType = typeof node.type === "string" ? node.type : undefined;
    const sub = classType !== undefined && classType !== "" ? defsByUid.get(classType) : undefined;
    if (!sub || !Array.isArray(sub.nodes)) {
      return null;
    }
    currentNodes = sub.nodes;
  }
  return node;
}
/** 认 RAW（UI 格式）图里某个节点的类名（`nodes[].type`；子图内部节点按宿主链下钻）。
 *
 *  这个出口只为一件事存在：让「WS 帧回来的节点 id → 类名」与「画布覆盖注入找到那个
 *  节点」用的是**同一条定位逻辑**（`resolveRawNode`），两处各算各的迟早会给出不同的
 *  节点（消费方见 `graph-node-class.ts`，ISSUE #1202）。 */
export function rawUiNodeType(raw: unknown, nodeId: string): string | undefined {
  if (!isRecord(raw) || !nodeId) {
    return undefined;
  }
  const type = resolveRawNode(raw, nodeId)?.type;
  return typeof type === "string" && type ? type : undefined;
}
/** 控件槽位读取的节点最小视图：只要 inputs（每项带 name / widget 真值）与
 *  widgets_values。`RawUiNode` 与读侧（`workflow-io-groups` 的图内默认尺寸
 *  直读，#4550）构造的轻量视图都按结构兼容。 */
export type RawNodeSlotView = {
  inputs?: ReadonlyArray<{ name?: unknown; widget?: unknown } | undefined>;
  widgets_values?: ReadonlyArray<unknown>;
};

/** 具名控件输入在 UI 节点 `widgets_values` 数组里的下标。
 *  读侧复用（#4550）与写侧同一口径：槽位序 = 带 `widget` 标记的输入序。 */
export function widgetSlot(node: RawNodeSlotView, name: string): number {
  const inputs = node.inputs ?? [];
  let slot = 0;
  for (const inp of inputs) {
    if (inp?.widget) {
      if (inp.name === name) {
        return slot;
      }
      slot++;
    }
  }
  return -1;
}

/** 读 RAW（UI 格式）图里某个节点具名控件的**图内值**（历史详情默认值用，#5041）。
 *
 *  与写侧（`applyRawOverrides`）同一套定位与槽位口径：节点按 `resolveRawNode`
 *  定位（顶层 id / `宿主:内部` 链 / 旧数据的裸内部 id 都认），槽位按带 `widget`
 *  标记的输入序（`widgetSlot`）；节点带 seed 哨兵槽（`control_after_generate`）
 *  时，seed 之后的槽位在 `widgets_values` 里右移一位，读侧同样右移对齐。
 *
 *  连线喂入的槽（`link` 非空）不读：它的值来自上游节点，widget 里存的只是
 *  旧值，当「图内默认值」展示会误导。找不到节点 / 控件或值缺失返回 `undefined`
 *  （调用方如实回落，不编造）。
 *
 *  @param raw 整张 RAW 图（`{ nodes, links, definitions, … }`）
 *  @param nodeId 节点 id；子图内部节点传运行期展开形态 `宿主id:内部id`
 */
export function rawGraphWidgetValue(raw: JsonRecord, nodeId: string, name: string): unknown {
  const node = resolveRawNode(raw, nodeId);
  if (node === null) {
    return undefined;
  }
  const slotInput = (node.inputs ?? []).find((inp) => inp.name === name);
  if (slotInput === undefined) {
    return undefined;
  }
  /* 连线喂入的槽没有「图内默认值」可言。 */
  if (slotInput.link !== undefined && slotInput.link !== null) {
    return undefined;
  }
  /* 部分序列化形态把控件值直接挂在输入槽上：先认它。 */
  if (slotInput.value !== undefined && slotInput.value !== null && slotInput.value !== "") {
    return slotInput.value;
  }
  const slot = widgetSlot(node, name);
  if (slot < 0 || !Array.isArray(node.widgets_values)) {
    return undefined;
  }
  const seedSlot = seedWidgetSlot(node);
  const adjusted = hasSeedControlSlot(node) && seedSlot >= 0 && slot > seedSlot ? slot + 1 : slot;
  return node.widgets_values[adjusted];
}
/** seed 类控件在 UI 节点 `widgets_values` 数组里的下标。
 *  节点上没有 seed 类控件时返回 -1。 */
export function seedWidgetSlot(node: RawUiNode): number {
  const inputs = node.inputs ?? [];
  let slot = 0;
  for (const inp of inputs) {
    if (!inp.widget) {
      continue;
    }
    const w = inp.widget;
    const wname = typeof w === "string" ? w : isRecord(w) ? (w["name"] ?? inp.name) : inp.name;
    if (typeof wname === "string" && /seed|noise_seed/i.test(wname)) {
      return slot;
    }
    slot++;
  }
  return -1;
}
/** UI 节点上 seed 类控件输入的名字（没有则为 null）。 */
export function seedWidgetName(node: RawUiNode): string | null {
  const inputs = node.inputs ?? [];
  for (const inp of inputs) {
    if (!inp.widget) {
      continue;
    }
    const w = inp.widget;
    const wname = typeof w === "string" ? w : isRecord(w) ? (w["name"] ?? inp.name) : inp.name;
    if (typeof wname === "string" && /seed|noise_seed/i.test(wname)) {
      return typeof inp.name === "string" ? inp.name : String(wname);
    }
  }
  return null;
}
/** 带控件的输入个数（每个各占 `widgets_values` 里的一个槽 ——
 *  除非 seed 的 `control_after_generate` 哨兵额外多占一个，
 *  见 {@link hasSeedControlSlot}）。 */
function widgetInputCount(node: RawUiNode): number {
  const inputs = node.inputs ?? [];
  let count = 0;
  for (const inp of inputs) {
    if (inp.widget) {
      count++;
    }
  }
  return count;
}
/** 该 UI 节点是否在 seed 控件之后序列化了一个 `control_after_generate` 哨兵槽。
 *  ComfyUI 只在这个 seed 是**真正的** INT 控件、且所在节点带随机化能力
 *  （KSampler 等）时才发那一个槽。
 *  仅仅「暴露」内部 seed 的子图 wrapper 节点，自己的 `widgets_values` 里并不保留
 *  这个控制槽 —— 那里 seed 之后的槽属于下一个被暴露的控件（比如模型 COMBO），
 *  写 `seedSlot + 1` 会把它覆盖掉。被暴露 seed 的随机化被隔离时
 *  （ComfyUI 的 `proxyWidgetErrorQuarantine`），更不能写。 */
export function hasSeedControlSlot(node: RawUiNode): boolean {
  if (!Array.isArray(node.widgets_values)) {
    return false;
  }
  /* 只有当 `widgets_values` 比带控件的输入多出一项时，哨兵槽才存在
   *（更早的 ComfyUI 不序列化哨兵，长度相等说明 seed+1 也是真控件）。 */
  return node.widgets_values.length > widgetInputCount(node);
}

/**
 * 把内层节点的**输入槽位下标**换算成 `widgets_values` 下标。
 * 只有带 `widget` 标记的入参才占 `widgets_values` 的格子，且 seed / noise_seed
 * 会多占一格（`control_after_generate` 哨兵），与
 * {@link seedWidgetSlot} / {@link widgetSlot} 的计数规则一致。
 */
export function mapInputSlotToWidgetSlot(node: RawUiNode, inputIndex: number): number {
  const inputs = node.inputs ?? [];
  let slot = 0;
  for (let i = 0; i < inputs.length; i++) {
    const inp = inputs[i];
    if (!inp?.widget) {
      continue;
    }
    // 目标槽位的值格就是当前游标；seed 的 control 哨兵只把它**之后**的
    // 控件整体推后一格，所以哨兵的额外 +1 必须在返回游标之后才累加。
    if (i === inputIndex) {
      return slot;
    }
    slot++;
    const wname =
      typeof inp.widget === "string"
        ? inp.widget
        : isRecord(inp.widget)
          ? (inp.widget["name"] ?? inp.name)
          : inp.name;
    if (typeof wname === "string" && /seed|noise_seed/i.test(wname)) {
      slot++;
    }
  }
  return -1;
}
