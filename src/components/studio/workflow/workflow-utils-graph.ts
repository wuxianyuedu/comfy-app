"use client";
/* 原始 GUI 图 → 渲染所需的**边与端口信息**（#6444 从 `workflow-utils.ts` 拆出）：
 * `buildEdges` 与它的三个下游投影（输入源 / 已连输出 / 源输出名推断）。 */
/* 纯模块级工具函数 —— 没有 JSX，也不用 React hook。 */
import { asRecord } from "~/lib/is-record";
import { edgeType, portColor, edgeTypeByInputName } from "~/lib/comfyui/types";
import type { Node, Edge } from "@xyflow/react";
import type { ComfyGraphNode, WorkflowDetail, RawOutputMeta } from "./workflow-types";
/* `rectToAnchor` 已迁到 `~/lib/dom-rect` 的 `rectToAnchorRect`
 * （规范 16 §16.2.4.41：「把活着的 DOMRect 冻成可存对象」只在一处定义）。
 * 本文件不再导出它 —— 迁移时连带检查过：唯一调用方是 `WorkflowStores`。 */

/** 伪磨砂覆盖层。绝对定位渲染在节点内容**之下**（在头部 / 主体下面），
 *  带 `pointer-events: none` 与 `aria-hidden`，
 *  因此它永远不会影响命中测试、选中，也不会污染读屏输出。 */
export function inferOutputTypeAll(classType: string): Record<string, string> {
  // ComfyUI 允许节点自己给输出命名；离线下我们没有这份信息，
  // 因此改用按槽位的名字。CheckpointLoaderSimple 这类就是 MODEL/CLIP/VAE，
  // 与 ComfyUI 的默认显示一致。
  const KNOWN_NAMES: Record<string, Array<string>> = {
    CheckpointLoaderSimple: ["MODEL", "CLIP", "VAE"],
    CheckpointLoader: ["MODEL", "CLIP", "VAE"],
    UNETLoader: ["MODEL"],
    UNetLoader: ["MODEL"],
    CLIPLoader: ["CLIP"],
    DualCLIPLoader: ["CLIP", "CLIP"],
    VAELoader: ["VAE"],
    ControlNetLoader: ["CONTROL_NET"],
    LoraLoader: ["MODEL", "CLIP"],
    KSampler: ["LATENT"],
    KSamplerAdvanced: ["LATENT"],
    CLIPTextEncode: ["CONDITIONING"],
    CLIPTextEncodeSDXL: ["positive", "negative"],
    VAEDecode: ["IMAGE"],
    VAEEncode: ["LATENT"],
    EmptyLatentImage: ["LATENT"],
    LoadImage: ["IMAGE", "MASK"],
    ImageScale: ["IMAGE"],
    ImageUpscaleWithModel: ["IMAGE"],
    LatentUpscale: ["LATENT"],
    SetLatentNoiseMask: ["LATENT"],
    ControlNetApply: ["CONDITIONING"],
    ConditioningCombine: ["CONDITIONING"],
    ConditioningAverage: ["CONDITIONING"],
    SaveImage: [],
    PreviewImage: [],
    WanVideoSampler: ["LATENT"],
    WanVideoDecode: ["IMAGE"],
    WanVideoImageToVideoEncode: ["LATENT"],
    WanVideoTextEncode: ["CONDITIONING"],
    WanVideoT5TextEncode: ["CONDITIONING"],
    WanVideoModelLoader: ["MODEL", "CLIP", "VAE"],
  };
  const types = KNOWN_NAMES[classType] ?? [];
  const out: Record<string, string> = {};
  for (let i = 0; i < types.length; i++) {
    out[types[i] ?? `out${i + 1}`] = types[i] ?? "UNKNOWN";
  }
  return out;
}

export function buildEdges(
  detail: WorkflowDetail | null,
  _nodes: Array<Node>,
  outSlotNameById?: Record<string, Array<string>>,
): Array<Edge> {
  if (!detail) {
    return [];
  }
  // 只有真实的图节点才带边；分组框 / 便签永远不会。
  const known = new Set(detail.nodes.map((node) => node.id));
  const nodesById: Record<string, ComfyGraphNode> = {};
  for (const node of detail.nodes) {
    nodesById[node.id] = node;
  }

  /* 每个节点的原始 outputs[] —— 当某个 class 不在静态 `inferOutputTypeAll`
   * 表里时，Flow 节点回落的也是这里。存成 map，让下面的逐边查找保持 O(1)。 */
  const rawOutById = new Map<string, Array<RawOutputMeta>>();
  for (const rawNode of detail.rawNodes ?? []) {
    if (!rawNode.id) {
      continue;
    }
    rawOutById.set(rawNode.id, Array.isArray(rawNode.outputs) ? rawNode.outputs : []);
  }

  const edges: Array<Edge> = [];
  let i = 0;
  for (const [nodeId, raw] of Object.entries(detail.graph)) {
    const rawPresent = Boolean(raw);
    if (!rawPresent || typeof raw !== "object") {
      continue;
    }
    const inputs = asRecord(raw.inputs);
    if (!inputs) {
      continue;
    }
    for (const [inputName, value] of Object.entries(inputs)) {
      if (!Array.isArray(value) || value.length < 1 || typeof value[0] !== "string") {
        continue;
      }
      const srcId = value[0];
      if (!known.has(srcId) || !known.has(nodeId)) {
        continue;
      }
      const srcSlot = Number(value[1] ?? 0);
      const srcClass = nodesById[srcId]?.class_type;
      const type =
        edgeType(srcClass, srcSlot) === "UNKNOWN"
          ? edgeTypeByInputName(inputName)
          : edgeType(srcClass, srcSlot);
      const stroke = portColor(type);
      // 知道输出名时把线钉到精确的输出 handle 上；否则回落到每个节点都挂的
      // 通用隐藏 "out" handle。
      const slotNames = outSlotNameById?.[srcId];
      const staticNames = Object.keys(inferOutputTypeAll(srcClass ?? ""));
      const rawOuts = rawOutById.get(srcId) ?? [];
      /* 只有当源节点真的会渲染输出端口（静态表 或 raw outputs 命中）时，才能把边 pin 到 "out:<name>"。自定义节点两者皆空时画布不渲染任何输出端口，`inferSourceOutNames` 从下游输入键反推出的名字（如 width / height）在画布上并不存在，写进 sourceHandle 会让 React Flow 找不到 handle、丢弃整条边并打 error#008 警告。
       *  这类边回落到每个节点都挂的通用 "out" handle。 */
      let outName: string | null = null;
      if (staticNames.length > 0 || rawOuts.length > 0) {
        /* `.at()` 越界即 `undefined`，不必先写 `srcSlot < arr.length` 再靠 `!`
         * 把 `undefined` 从类型里抹掉 —— 判据与取值合成一处。 */
        if (slotNames && srcSlot < slotNames.length) {
          outName = slotNames.at(srcSlot) ?? null;
        } else if (srcSlot < staticNames.length) {
          outName = staticNames.at(srcSlot) ?? null;
        } else if (srcSlot < rawOuts.length) {
          outName = rawOuts.at(srcSlot)?.name ?? null;
        }
      }
      edges.push({
        id: `e-${srcId}-${nodeId}-${inputName}-${i++}`,
        source: srcId,
        target: nodeId,
        sourceHandle: outName !== null && outName !== "" ? `out:${outName}` : "out",
        targetHandle: inputName,
        animated: false,
        style: {
          /* 对齐 WorkflowEdge 那套「锐利 + 辉光」参数（strokeWidth 2.5、
           *  opacity 1），这样即使某些边落到 React Flow 的默认渲染器上，
           *  看起来仍与 `wf` 类型的边一样扎实。早先的 2/0.9 是针对
           *  旧的、没有辉光的细线 WorkflowEdge 调的。 */
          stroke,
          strokeWidth: 2.5,
          opacity: 1,
        },
      });
    }
  }

  /* 边界 pin 的接线：**方向很关键** —— React Flow 只在 source handle 为 `type="source"` 且 target handle 为 `type="target"` 时才渲染边。我们的 pin 节点暴露：输入 pin 左侧 `id="in"`/type="source"，输出 pin 右侧 `id="out"`/type="target"。
   *  因此 "input" 型边界连线从 pin 流向内部（外部输入喂进封装节点），"output" 型从内部流向 pin（封装节点把结果暴露出去）；早先两者方向反了、handle id 也指错，结果一条边都渲染不出来。 */
  if (detail.boundaryLinks) {
    const bp = detail.boundaryPins;
    const lookupPin = (pinId: string): { type: string } | null => {
      if (!bp) {
        return null;
      }
      return (
        bp.inputs.find((item) => item.id === pinId) ??
        bp.outputs.find((item) => item.id === pinId) ??
        null
      );
    };
    for (const bl of detail.boundaryLinks) {
      const pinNodeId = `bpin:${bl.pinId}`;
      const stroke = portColor(lookupPin(bl.pinId)?.type ?? "*");
      if (bl.kind === "input") {
        /* pin（外部输入）→ 内部节点对应的输入槽。 */
        edges.push({
          id: `e-bb-${bl.linkId}-in`,
          source: pinNodeId,
          sourceHandle: "in",
          target: bl.innerNodeId,
          targetHandle: bl.innerSlotName || "in",
          animated: false,
          style: { stroke, strokeWidth: 2, opacity: 0.9 },
        });
      } else {
        /* 内部节点对应的输出 handle → 输出 pin。 */
        edges.push({
          id: `e-bb-${bl.linkId}-out`,
          source: bl.innerNodeId,
          sourceHandle: bl.innerSlotName ? `out:${bl.innerSlotName}` : "out",
          target: pinNodeId,
          targetHandle: "out",
          animated: false,
          style: { stroke, strokeWidth: 2, opacity: 0.9 },
        });
      }
    }
  }

  return edges;
}

/* 把节点的输入映射解析成「每条连线对应的源信息」。对每个值为
 * `[srcId, slot]` 的输入，从传入的 `nodesById` 里查出源节点的标题与
 * class_type —— 渲染器据此在该行旁边显示「← <标题> #id」，
 * 并按数据类型选边的颜色。不是连线的输入直接跳过。 */
export function buildInputSources(
  inputs: Record<string, unknown> | undefined,
  nodesById: Record<string, ComfyGraphNode>,
): Record<string, { classType?: string | undefined; id: string; slot: number; title: string }> {
  const out: Record<
    string,
    { classType?: string | undefined; id: string; slot: number; title: string }
  > = {};
  if (!inputs) {
    return out;
  }
  for (const [key, value] of Object.entries(inputs)) {
    if (!Array.isArray(value) || value.length < 1 || typeof value[0] !== "string") {
      continue;
    }
    const src = nodesById[value[0]];
    out[key] = {
      id: value[0],
      title: src?.title ?? `#${value[0]}`,
      slot: Number(value[1] ?? 0),
      classType: src?.class_type,
    };
  }
  return out;
}

type GraphLink = { slot: number; sourceId: string };

function graphLinkOf(value: unknown): GraphLink | null {
  if (!Array.isArray(value) || value.length < 1 || typeof value[0] !== "string") {
    return null;
  }
  return { slot: Number(value[1] ?? 0), sourceId: value[0] };
}

function resolveConnectedOutputName(
  node: ComfyGraphNode,
  srcId: string,
  slot: number,
  outSlotNameById: Record<string, Array<string>> | undefined,
  rawMetaById: Record<string, { outputs: Array<RawOutputMeta> }>,
): string | null {
  const slotNames = outSlotNameById?.[srcId];
  if (slotNames && slot < slotNames.length) {
    return slotNames[slot] ?? null;
  }
  const staticOuts = Object.keys(inferOutputTypeAll(node.class_type));
  const rawOuts = rawMetaById[srcId]?.outputs ?? [];
  /* `at()` 越界即 `undefined`，与上面的 `slot < length` 是同一判据。 */
  return staticOuts.at(slot) ?? rawOuts.at(slot)?.name ?? null;
}

/* 扫一遍工作流图，为每个源节点算出「至少有一条下游边」的输出**名字**集合。WorkflowNode 与 WorkflowSubgraphNode 都靠它决定每行输出要不要渲染 source Handle ——「没有线就没有圆点」；输出名的解析方式与 buildWfNode / buildSubgraphNode 的输出清单一致，`connectedOutputs.has(name)` 才对得上行键。
 *  可选的 `outSlotNameById` 由 `inferSourceOutNames` 产出，针对输出**既不在**静态表里、**也不在**原始 JSON 里的节点。 */
export function buildConnectedOutputs(
  detail: WorkflowDetail,
  nodesById: Record<string, ComfyGraphNode>,
  rawMetaById: Record<
    string,
    {
      flags?: Record<string, unknown>;
      outputs: Array<RawOutputMeta>;
      properties?: Record<string, unknown>;
      widgets_values: Array<unknown>;
    }
  >,
  outSlotNameById?: Record<string, Array<string>>,
): Record<string, Set<string>> {
  const map: Record<string, Set<string>> = {};
  for (const raw of Object.values(detail.graph)) {
    const inp = asRecord(asRecord(raw)?.["inputs"]) ?? {};
    for (const value of Object.values(inp)) {
      const link = graphLinkOf(value);
      if (link === null) {
        continue;
      }
      const node = nodesById[link.sourceId];
      if (!node) {
        continue;
      }
      const name = resolveConnectedOutputName(
        node,
        link.sourceId,
        link.slot,
        outSlotNameById,
        rawMetaById,
      );
      if (name === null || name === "") {
        continue;
      }
      const bucket = map[link.sourceId] ?? new Set<string>();
      bucket.add(name);
      map[link.sourceId] = bucket;
    }
  }
  return map;
}

function inferConsumerOutputNames(
  detail: WorkflowDetail,
  nodeId: string,
): Record<number, Array<string>> {
  const bySlot: Record<number, Array<string>> = {};
  for (const consumerRaw of Object.values(detail.graph)) {
    const inp = asRecord(asRecord(consumerRaw)?.["inputs"]) ?? {};
    for (const [inputKey, value] of Object.entries(inp)) {
      const link = graphLinkOf(value);
      if (link === null || link.sourceId !== nodeId) {
        continue;
      }
      const stripped = inputKey.replaceAll(/_\d+$/g, "");
      const bucket = bySlot[link.slot] ?? [];
      if (!bucket.includes(stripped)) {
        bucket.push(stripped);
      }
      bySlot[link.slot] = bucket;
    }
  }
  return bySlot;
}

function slotNamesFromConsumers(bySlot: Record<number, Array<string>>): Array<string> {
  const slotCount = Math.max(1, ...Object.keys(bySlot).map(Number), 0);
  const slotNames: Array<string> = [];
  for (let i = 0; i <= slotCount; i++) {
    const candidates = bySlot[i] ?? [];
    slotNames.push(candidates[0] ?? `out${i + 1}`);
  }
  return slotNames;
}

function sourceOutNamesForNode(
  detail: WorkflowDetail,
  nodeId: string,
  node: ComfyGraphNode,
  rawMetaById: Record<string, { outputs: Array<RawOutputMeta> }>,
): Array<string> | null {
  const staticNames = Object.keys(inferOutputTypeAll(node.class_type));
  if (staticNames.length > 0) {
    return staticNames;
  }
  const rawNames = (rawMetaById[nodeId]?.outputs ?? []).map((output) => output.name);
  if (rawNames.length > 0) {
    return rawNames;
  }

  // 静态 + raw 都没有，从消费者（下游节点）的输入键反推
  const slotNames = slotNamesFromConsumers(inferConsumerOutputNames(detail, nodeId));
  return slotNames.length > 0 ? slotNames : null;
}

/* 为每个源节点推导「挂在它 source Handle 上的按槽位输出名」，哪怕该节点既不在静态 `inferOutputTypeAll` 表里、原始 JSON 里也没有 `outputs[]`。逐节点取值链：① 静态 `inferOutputTypeAll` 表（KSampler → LATENT 等）；② 导入 JSON 的原始 `outputs[]`。
 *  ③ 下游节点的输入键，剥掉 ComfyUI 的同名字段后缀（`_N`，输入 `width_1` 取出 `width`）—— 对 ResolutionSelector 这类导出的工作流完全不携带 outputs 的全自定义节点，这是唯一能把名字捞回来的路子；④ 以上都没产出名字时兜底 `out<N>`。 */
export function inferSourceOutNames(
  detail: WorkflowDetail,
  nodesById: Record<string, ComfyGraphNode>,
  rawMetaById: Record<
    string,
    {
      flags?: Record<string, unknown>;
      outputs: Array<RawOutputMeta>;
      widgets_values: Array<unknown>;
    }
  >,
): Record<string, Array<string>> {
  const out: Record<string, Array<string>> = {};
  for (const [nodeId, node] of Object.entries(nodesById)) {
    const names = sourceOutNamesForNode(detail, nodeId, node, rawMetaById);
    if (names !== null) {
      out[nodeId] = names;
    }
  }
  return out;
}
