/**
 * 子图（内层工作流）解析：哨兵边与槽位口径（`workflow-subgraph-parse` 的拆分件）。
 *
 * 本件只装**边界事实采集**层：`boundarySlotsByNode`（被哨兵边实际关联的槽位）、
 * `parseSubgraphLinks`（连线表）与 `parseSubgraphSlots`（位置下标 → 槽位名），
 * 以及它们共享的三个 interface `SubgraphLinkEntry` / `BoundaryLinkInfo`。
 *
 * API 图构建（`buildSubgraphGraph`）搬在 `workflow-subgraph-parse-graph-build.ts`：
 * 它读本件产出的槽位表与连线表，方向单向（build → 本件），不回头。
 * 主文件 (`workflow-subgraph-parse.ts`) 从这两份原样再导出，消费者 import 不变。
 */

import {
  SubgraphLinkSchema,
  toStringValue,
  type RawNode,
  type RawNodeInput,
  type RawSubgraphDef,
} from "~/lib/comfyui/raw";

export function boundarySlotsByNode(
  boundaryLinkInfoById: Record<number, BoundaryLinkInfo>,
): Record<string, Array<number>> {
  const byNode: Record<string, Set<number>> = {};
  for (const info of Object.values(boundaryLinkInfoById)) {
    (byNode[info.innerNodeId] ??= new Set()).add(info.innerSlot);
  }
  const out: Record<string, Array<number>> = {};
  for (const [nodeId, slots] of Object.entries(byNode)) {
    out[nodeId] = [...slots].sort((a, b) => a - b);
  }
  return out;
}

export type SubgraphLinkEntry = {
  slot: number;
  src: string;
  targetId: string;
  targetSlot: number;
  type: string;
};

export type BoundaryLinkInfo = {
  /** 内部节点侧：输出边界连线当源、输入边界连线当目标。 */
  innerNodeId: string;
  innerSlot: number;
  innerSlotName?: string;
  kind: "input" | "output";
  pinId: string;
};

/**
 * 建一张 link-id → {src, slot, type, targetId, targetSlot} 的查找表，
 * 好把原始格式的连线对象还原成 API 格式的 [srcId, srcSlot] 元组，
 * 填进每个目标节点的输入。
 *
 * 注意：较新的 ComfyUI 里 `sub.links` 是**对象数组**，不再是旧版的扁平元组
 * 数组：
 *   { id, origin_id, origin_slot, target_id, target_slot, type }（字段名照旧）
 * origin_id 为 -10 / -20 的是子图用来标记跨边界连线的哨兵「输入/输出」节点；
 * 我们把它们排除在 API 图之外，画布上就显示成一段没有连接的内部端口。
 *
 * 另外把每条带哨兵的连线记进 `boundaryLinkInfoById`，
 * 路由响应便能交给画布一份精确的「边界 pin id ↔ 内部节点 handle」映射。
 * 这一版取代了此前「按内部节点是否消费/产出边界连线，把它标成端点」的做法 ——
 * 后者会在**每个内部节点都恰好在边界上**时出问题（例如一个小的 NOISE 子图，
 * 10 个 RandomNoise 节点各自的 noise_seed 输入与 NOISE 输出都要穿封装节点），
 * 表现为内部节点 id 互相碰撞、中间的卡片整片消失。
 * 干净的做法是把边界 **pin**（definitions.subgraphs[u].inputs / .outputs）
 * 当作一等实体，见下面的 `boundaryPins`。 */
export function parseSubgraphLinks(sub: RawSubgraphDef): {
  boundaryLinkInfoById: Record<number, BoundaryLinkInfo>;
  linkById: Record<number, SubgraphLinkEntry>;
} {
  const linkById: Record<number, SubgraphLinkEntry> = {};
  const boundaryLinkInfoById: Record<number, BoundaryLinkInfo> = {};

  for (const lk of Array.isArray(sub.links) ? sub.links : []) {
    const parsed = SubgraphLinkSchema.safeParse(lk);
    if (!parsed.success) {
      continue;
    }
    const rec = parsed.data;
    const id = Number(rec.id);
    if (!Number.isFinite(id)) {
      continue;
    }
    const originId = Number(rec.origin_id);
    const originSlot = Number(rec.origin_slot) || 0;
    const targetId = Number(rec.target_id);
    const targetSlot = Number(rec.target_slot) || 0;
    const type = toStringValue(rec.type ?? "*");
    linkById[id] = {
      src: Number.isFinite(originId) ? String(originId) : "?",
      slot: originSlot,
      type,
      targetId: Number.isFinite(targetId) ? String(targetId) : "?",
      targetSlot,
    };
    /* 只要有一端是哨兵，就把这条连线标进边界跟踪表。 */
    if (originId === -10 && Number.isFinite(targetId)) {
      boundaryLinkInfoById[id] = {
        kind: "input",
        pinId: `__pin_tbd__:${id}`, // resolved below after we walk boundary pins
        innerNodeId: String(targetId),
        innerSlot: targetSlot,
      };
    } else if (targetId === -20 && Number.isFinite(originId)) {
      boundaryLinkInfoById[id] = {
        kind: "output",
        pinId: `__pin_tbd__:${id}`,
        innerNodeId: String(originId),
        innerSlot: originSlot,
      };
    }
  }

  return { linkById, boundaryLinkInfoById };
}

/** 一个输入槽位在「槽位下标」与「raw 数组位置」两套坐标系里的落点。 */
type InputSlotRef = {
  /** 该槽位在原始 `inputs[]` 里的位置。 */
  index: number;
  /** 槽位下标 —— `names[slot]` 读到的就是它的槽位名。 */
  slot: number;
};

/** 把 raw 节点的 `inputs[]` 解析成「槽位下标 → 槽位」。
 *
 *  槽位下标的口径按**节点上有没有被哨兵边关联的槽位**择优，不做全局猜测：
 *  · 有（`boundarySlots`）→ 下标就是 raw 槽位数组的位置。哨兵边记下的关联就是
 *    事实（`target_slot: 2` 指向的正是 `inputs[2]`），而节点自带的 `idx` 在部分
 *    导出路径上给 widget 槽从 0 连续编号、不跳过纯连接槽，照抄会整体错位；
 *  · 没有 → 沿用 `idx`（缺席时按数组顺序），保持既有行为。
 *
 *  判据按节点取，所以同一子图里两种口径可以并存。 */
function resolveInputSlots(
  inputs: ReadonlyArray<RawNodeInput>,
  boundarySlots: ReadonlyArray<number> | undefined,
): Array<InputSlotRef> {
  if (!boundarySlots || boundarySlots.length === 0) {
    return inputs
      .map((entry, index) => ({ index, slot: entry.idx ?? index }))
      .sort((a, b) => a.slot - b.slot);
  }
  /* 哨兵边口径：**整张表按数组位置重建**（槽位下标 = 数组下标）。
   *
   *  不能只留被关联的那几个槽位 —— 槽位表是「下标 → 槽位名」的查表结构，缺项会
   *  让别的下标读到 undefined（边界值走的就是这张表）。整表重建才能保证「哨兵边
   *  指向的下标」与「真实渲染的那一行」对得上。 */
  return inputs.map((_, index) => ({ index, slot: index }));
}

/** 按槽位下标取槽位名（缺槽读成空串 = 「没解析出槽位名」）。 */
function slotNameAt(
  slots: ReadonlyArray<InputSlotRef>,
  inputs: ReadonlyArray<RawNodeInput>,
  index: number,
): string {
  const ref = slots.find((item) => item.slot === index);
  const name = ref ? inputs[ref.index]?.name : undefined;
  return typeof name === "string" ? name : "";
}

/**
 * 预处理：收集每个节点的输入/输出槽位名查找表（位置下标 → 槽位名）。
 * 有了它才能把哨兵连线的 `target_slot` / `origin_slot` 整数翻译成内部节点的
 * 槽位**名字** —— 后者才是 React Flow 边的 targetHandle / sourceHandle。
 * 新的 ComfyUI 会在槽位条目上带 `idx`；旧版没有，回落成数组顺序
 * （idx = 0,1,2,…）。 */
export function parseSubgraphSlots(
  sub: RawSubgraphDef,
  /** 被哨兵边**实际关联**的输入槽位（`boundarySlotsByNode(…)` 的产物）——
   *  ComfyUI 写下的关联是事实，能直接解开「下标口径不一致」的歧义。 */
  boundarySlotsByNodeId?: Record<string, Array<number>>,
): {
  inputNameByNodeSlot: Record<string, Array<string>>;
  inputWidgetValueByNodeSlot: Record<string, Array<unknown>>;
  outputNameByNodeSlot: Record<string, Array<string>>;
} {
  const inputNameByNodeSlot: Record<string, Array<string>> = {};
  const outputNameByNodeSlot: Record<string, Array<string>> = {};
  /** 每个节点的「原始输入/输出下标 → widget 值」查找表
   *  （用于**同时**带边界连线的输入，例如 CLIPTextEncode 的 text）。 */
  const inputWidgetValueByNodeSlot: Record<string, Array<unknown>> = {};

  const innerNodes: Array<RawNode> = Array.isArray(sub.nodes) ? sub.nodes : [];
  for (const rn of innerNodes) {
    if (!rn.id) {
      continue;
    }
    const nodeId = String(rn.id);
    if (Array.isArray(rn.inputs)) {
      const rawInputs: Array<RawNodeInput> = rn.inputs;
      const slots = resolveInputSlots(rawInputs, boundarySlotsByNodeId?.[nodeId]);
      const widgets = Array.isArray(rn.widgets_values) ? rn.widgets_values : [];
      inputNameByNodeSlot[nodeId] = slots.map(({ slot }) => slotNameAt(slots, rawInputs, slot));
      // 按槽位顺序拍一份 widget 值快照，边界那一趟才能顺带给出默认 `value`
      // （封装节点把提示词暴露成输入时，CLIPTextEncode 的 `text` 就在这里）。
      inputWidgetValueByNodeSlot[nodeId] = slots.map(({ slot, index }) => {
        const slotInput = rawInputs[index];
        if (!slotNameAt(slots, rawInputs, slot)) {
          return undefined;
        }
        if (!slotInput?.widget) {
          return undefined;
        }
        return widgets[slot];
      });
    }
    if (Array.isArray(rn.outputs)) {
      const sorted = [...rn.outputs].sort((a, b) => (a.idx ?? 0) - (b.idx ?? 0));
      outputNameByNodeSlot[nodeId] = sorted.map((x) => (typeof x.name === "string" ? x.name : ""));
    }
  }

  return {
    inputNameByNodeSlot,
    outputNameByNodeSlot,
    inputWidgetValueByNodeSlot,
  };
}
