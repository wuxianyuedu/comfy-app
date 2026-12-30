/* ── 子图 wrapper 的覆盖同步（`raw-overrides` 的拆分件）──
 *
 * 本份装子图那一半：把落在 wrapper 上的覆盖项同步到内层节点的
 * `widgets_values`，再把 comfy-cli 提升控件回写造成的宿主数组漂移抵消掉。
 *
 * 只改 wrapper 不改内层，在「转换器不回写宿主值」的 comfy-cli 版本上覆盖会被
 * 内层默认值整段盖掉（提示词 / 种子等入参全部失效）。映射规则见
 * {@link collectSubgraphTargets} 的注释。
 */

import { isRecord } from "~/lib/is-record";

import { mapInputSlotToWidgetSlot } from "./raw-overrides-node";
import {
  type JsonRecord,
  type RawSubgraph,
  type RawUiNode,
  type SubgraphLink,
  type SubgraphPin,
  SUBGRAPH_INPUT_NODE_ID,
  UiNodeIdentitySchema,
  subgraphDefs,
} from "./raw-overrides-shapes";

type SubgraphTargets = {
  /** 定义里声明的输入引脚（**按声明顺序**）。 */
  defInputs: Array<SubgraphPin>;
  /** 定义内部节点（按 id）。 */
  innerById: Map<string, RawUiNode>;
  /** 子图定义本体（用于继续下钻嵌套实例）。 */
  sub: RawSubgraph;
  /** 提升引脚名 → 内层节点 id 与其**入参下标**（首条 origin=-10 的边界连线）。 */
  targetByName: Map<string, { nodeId: string; slot: number }>;
};

/**
 * 解析一个子图 wrapper 的提升输入映射（宿主值 → 内层节点的落点）。
 *
 * 规则与 ComfyUI 前端一致（`SubgraphNode._resolveInputWidget`）：定义的
 * `inputs[i]` 取其 `linkIds` 中第一条「起点是 `-10`（输入轨）」的边界连线，
 * 该连线的 `target_id` / `target_slot` 即内层节点与其入参槽位。
 */
function collectInnerNodes(sub: RawSubgraph): Map<string, RawUiNode> {
  const innerById = new Map<string, RawUiNode>();
  for (const n of Array.isArray(sub.nodes) ? sub.nodes : []) {
    const parsed = UiNodeIdentitySchema.safeParse(n);
    if (!parsed.success) {
      continue;
    }
    innerById.set(String(parsed.data.id), parsed.data);
  }
  return innerById;
}

function collectSubgraphLinks(sub: RawSubgraph): Map<string, SubgraphLink> {
  const linksById = new Map<string, SubgraphLink>();
  for (const l of Array.isArray(sub.links) ? sub.links : []) {
    if (!isRecord(l)) {
      continue;
    }
    if (typeof l["id"] !== "string" && typeof l["id"] !== "number") {
      continue;
    }
    linksById.set(String(l["id"]), {
      id: l["id"],
      origin_id: l["origin_id"],
      target_id: l["target_id"],
      target_slot: l["target_slot"],
    });
  }
  return linksById;
}

function collectSubgraphInputs(sub: RawSubgraph): Array<SubgraphPin> {
  const defInputs: Array<SubgraphPin> = [];
  for (const i of Array.isArray(sub.inputs) ? sub.inputs : []) {
    if (!isRecord(i)) {
      continue;
    }
    defInputs.push({ linkIds: i["linkIds"], name: i["name"] });
  }
  return defInputs;
}

function resolveInputTarget(
  pin: SubgraphPin,
  linksById: Map<string, SubgraphLink>,
  innerById: Map<string, RawUiNode>,
): { nodeId: string; slot: number } | undefined {
  for (const lid of Array.isArray(pin.linkIds) ? pin.linkIds : []) {
    if (typeof lid !== "string" && typeof lid !== "number") {
      continue;
    }
    const link = linksById.get(String(lid));
    if (!link || Number(link.origin_id) !== SUBGRAPH_INPUT_NODE_ID) {
      continue;
    }
    if (typeof link.target_id !== "string" && typeof link.target_id !== "number") {
      continue;
    }
    const nodeId = String(link.target_id);
    const slot = Number(link.target_slot);
    if (!innerById.has(nodeId) || !Number.isFinite(slot)) {
      continue;
    }
    return { nodeId, slot: Math.trunc(slot) };
  }
  return undefined;
}

function collectSubgraphTargets(raw: JsonRecord, wrapper: RawUiNode): SubgraphTargets | null {
  const classType = typeof wrapper.type === "string" ? wrapper.type : undefined;
  if (classType === undefined || classType === "") {
    return null;
  }
  const sub = subgraphDefs(raw).get(classType);
  if (!sub) {
    return null;
  }

  const innerById = collectInnerNodes(sub);
  const linksById = collectSubgraphLinks(sub);
  const defInputs = collectSubgraphInputs(sub);
  const targetByName = new Map<string, { nodeId: string; slot: number }>();
  for (const pin of defInputs) {
    if (typeof pin.name !== "string") {
      continue;
    }
    const target = resolveInputTarget(pin, linksById, innerById);
    if (target) {
      targetByName.set(pin.name, target);
    }
  }
  return { sub, innerById, targetByName, defInputs };
}

/** 宿主 inputs[] 里「控件型提升输入名 → widgets_values 下标」（**我们的判据**）。
 *
 *  与 ComfyUI 序列化同口径：数组长度正好等于这类输入的个数（实测 35/35）。 */
function hostWidgetIndexes(wrapper: RawUiNode): Map<string, number> {
  const out = new Map<string, number>();
  let i = 0;
  for (const inp of wrapper.inputs ?? []) {
    if (!inp.widget) {
      continue;
    }
    if (typeof inp.name === "string") {
      out.set(inp.name, i);
    }
    i += 1;
  }
  return out;
}

export function applySubgraphInteriorOverrides(
  raw: JsonRecord,
  wrapper: RawUiNode,
  entries: Array<{ name: string; value: unknown }>,
): void {
  const t = collectSubgraphTargets(raw, wrapper);
  if (!t) {
    return;
  }
  const defNames = new Set<string>();
  for (const pin of t.defInputs) {
    if (typeof pin.name === "string") {
      defNames.add(pin.name);
    }
  }

  for (const { name, value } of entries) {
    if (!defNames.has(name)) {
      continue;
    }
    const target = t.targetByName.get(name);
    if (!target) {
      continue;
    }
    const inner = t.innerById.get(target.nodeId);
    if (!inner) {
      continue;
    }
    const slot = mapInputSlotToWidgetSlot(inner, target.slot);
    if (slot < 0) {
      continue;
    }
    if (!Array.isArray(inner.widgets_values)) {
      continue;
    }
    inner.widgets_values[slot] = value;
  }
}

/**
 * 抵消 comfy-cli 提升控件回写的**槽位漂移**（只在该漂移确实存在时动手）。
 *
 * 现场与判据：comfy-cli 的 `promoted_inputs` 只按「边界连线的**内层目标**带不带
 * widget 标记」判定「这个提升输入占不占宿主 widgets_values 的槽」，而 ComfyUI 前端
 * 用的是**宿主自己** `inputs[].widget`。两者在某些引脚上不一致 —— 例如被转成输入
 * 插槽的引脚：宿主 `widget` 是 `null`（不占槽），但内层目标仍是控件，comfy-cli 就
 * 多算一个。于是它按 `widgets_values[i + 漂移]` 读值：给 `clip_name` 读到 `5`、
 * 给 `shift` 读到 `true`、给 `steps_total` 读到 `'euler'`，再把这些垃圾以「宿主优先」
 * **覆盖**掉内层节点上的正确值 —— 表现就是一批 `shape_mismatch`（本次 17 处）。
 *
 * 该缺陷在 **1.20.0 与 GitHub 主干 `5cd4b77` 上同样存在**（已用 comfy-cli 自带的
 * `promoted` 模块在这份载荷上实测：两侧下标不一致的引脚 35 个，漂移 +3）。
 *
 * 修法不是去迎合它那个下标（那会把载荷绑死在有缺陷的规则上，它一修好我们反而错），
 * 而是**让载荷的正确性只依赖内层值**（那正是 ComfyUI 的真实语义：宿主值只是被提升
 * 出去的镜像）：
 *   1. 把宿主上**所有**控件型提升输入的值，按我们（与序列化一致）的下标折进内层；
 *   2. 清空该实例的 `widgets_values` —— comfy-cli 的 `host_value` 因
 *      `value_index < len(values)` 不成立而一律返回 UNSET，回写整段跳过。
 *
 * 只改深拷贝出来的载荷，库里的工作流不受影响。
 */
/** comfy-cli 的判据（复刻自 `comfy_cli.cql.promoted.promoted_inputs`）。 */
function cliWidgetIndexes(t: SubgraphTargets): Map<string, number> {
  const out = new Map<string, number>();
  let idx = 0;
  for (const pin of t.defInputs) {
    if (typeof pin.name !== "string") {
      continue;
    }
    const target = t.targetByName.get(pin.name);
    if (!target) {
      continue;
    }
    const inner = t.innerById.get(target.nodeId);
    if (!inner?.inputs?.[target.slot]?.widget) {
      continue;
    }
    out.set(pin.name, idx);
    idx += 1;
  }
  return out;
}

function hasHostDrift(cli: Map<string, number>, ours: Map<string, number>): boolean {
  if (cli.size !== ours.size) {
    return true;
  }
  for (const [name, idx] of ours) {
    if (cli.get(name) !== idx) {
      return true;
    }
  }
  return false;
}

function readHostWidgetValues(node: RawUiNode): Array<unknown> {
  /* zod 解析出的副本上 `widgets_values` 是 `any[]`：这里显式收成 `unknown[]`，
   * 逐项取出的值才不会把 `any` 带进「写回内层」的那一步。 */
  return Array.isArray(node["widgets_values"]) ? node["widgets_values"] : [];
}

function writeHostValuesToInner(
  t: SubgraphTargets,
  ours: Map<string, number>,
  host: Array<unknown>,
): void {
  for (const [name, idx] of ours) {
    const value = host[idx];
    if (value === undefined) {
      continue;
    }
    const target = t.targetByName.get(name);
    const inner = target ? t.innerById.get(target.nodeId) : undefined;
    if (!target || !inner) {
      continue;
    }
    const slot = mapInputSlotToWidgetSlot(inner, target.slot);
    if (slot < 0 || !Array.isArray(inner.widgets_values)) {
      continue;
    }
    inner.widgets_values[slot] = value;
  }
}

function clearHostWidgetValues(node: RawUiNode): void {
  /* **就地**清空，不能重新赋值：`UiNodeIdentitySchema.safeParse` 给出的
   * `node` 是解析出的副本，给它换一个数组不会反映到载荷上；清空**同一份**
   * 数组才会（本模块其它写入同理，都只改数组元素）。 */
  if (Array.isArray(node["widgets_values"])) {
    node["widgets_values"].length = 0;
  }
}

function neutralizeNode(
  raw: JsonRecord,
  node: RawUiNode,
  depth: number,
  visit: (nodes: unknown, depth: number) => void,
): void {
  const t = collectSubgraphTargets(raw, node);
  if (!t) {
    return;
  }
  /* 先下钻：与 comfy-cli 一致（内层实例先处理，外层后处理）。 */
  visit(t.sub.nodes, depth + 1);

  const cli = cliWidgetIndexes(t);
  const ours = hostWidgetIndexes(node);
  if (!hasHostDrift(cli, ours)) {
    return;
  }
  writeHostValuesToInner(t, ours, readHostWidgetValues(node));
  clearHostWidgetValues(node);
}

export function neutralizePromotedHostDrift(raw: JsonRecord): void {
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return;
  }
  const visit = (nodes: unknown, depth: number): void => {
    /* 嵌套层数只是防止定义里的环把遍历拖死；真实工作流远到不了这个深度。 */
    if (depth > 8 || !Array.isArray(nodes)) {
      return;
    }
    for (const n of nodes) {
      const parsed = UiNodeIdentitySchema.safeParse(n);
      if (!parsed.success) {
        continue;
      }
      neutralizeNode(raw, parsed.data, depth, visit);
    }
  };

  visit(raw["nodes"], 0);
}
