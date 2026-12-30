// ── 执行期参考图装载链生成（#4376）───────────────────────────────────────
//
// #4355 的 `reference-loader-augment` 给每个张量图片入口补一个**裸 LoadImage**；
// 多参考图工作流还需要两种更复杂的形态，本模块在它**之前**跑一步：
//
//   · **链式**：LoadImage 之后串若干处理节点（如 ResizeImageMaskNode ×2）再落到
//     image_N —— 由「装载预设」描述（`~/lib/workshop/reference-loader-preset`）；
//   · **扇出**：同一张参考图要喂多个端口 —— 计划里每个端点各实例化一条链
//     （LoadImage 只是读文件，多条链读同一个文件即同一张图）。
//
// 装载计划（`ReferenceLoaderPlan`）的键是 `${nodeId}::${入口名}`，值是预设本体
// （提交时随任务行自带；端点对不上已删预设 → 该端点回落裸 LoadImage，行为不
// 劣化）。节点类定义来自执行期现拉的 object_info 目录
// （`reference-loader-catalog.ts`）；目录不可用（ComfyUI 未就绪）→ 整份计划
// 本轮不生效，全部回落裸 LoadImage，由调用方打一行日志。
//
// 串接口径：MASK 目标的首跳取 LoadImage 的 MASK 口、其余取 0 号图像口（链全程
// 携带目标类型）；链内前一级的第一个输出口 → 后一级的第一个连线入口；链尾按
// 目标入口的类型挑出口（MASK 入口挑 MASK 或 MATCHTYPE 出口——MATCHTYPE 跟随
// 链入类型，#4404；没有则整链回落裸增强）。
//
// 纯函数、深拷贝、不碰原图（execPayload 每次执行都从原件起步，天然幂等）。
// 无 React、无 IO（规范 §17.2 第①层），可直接单测。

import { isRecord } from "~/lib/is-record";
import { cloneJsonGraph } from "./clone-json-graph";
import type { ReferenceLoaderPreset } from "~/lib/workshop/reference-loader-preset";
import { chainWidgetsValues, type ReferenceChainCatalog } from "./reference-loader-catalog";
import {
  asArray,
  buildApiChainSteps,
  chainNodeTitle,
  createApiChainLoader,
  isFilenameValue,
  isMaskType,
  maxApiChainNodeId,
  resolveApiChainInputs,
  writeApiBuiltNodes,
  type AugmentedGraph,
  type ChainState,
  type LoaderOverride,
} from "./reference-loader-augment";
import { carriesMask } from "./reference-loader-chain-parts";

/** 装载计划：`${nodeId}::${入口名}` → 该端点用的装载预设。 */
export type ReferenceLoaderPlan = Record<string, ReferenceLoaderPreset>;

/** 计划键的唯一定位点（客户端构造与服务端消费共用，别各拼一份字符串）。 */
export function referenceLoaderEndpointKey(nodeId: string, inputName: string): string {
  return `${nodeId}::${inputName}`;
}

/** 预设能否在本目录下完整实例化：每个中间类都有定义、有连线入口且有输出口。 */
function chainResolvable(preset: ReferenceLoaderPreset, catalog: ReferenceChainCatalog): boolean {
  return preset.steps.every((step) => {
    const def = catalog[step.class];
    return def !== undefined && def.inputs.some((input) => input.wire) && def.outputs.length > 0;
  });
}

/** 计划命中的覆盖项条数（日志与测试读数用）。 */
export function plannedEndpointCount(
  overrides: ReadonlyArray<LoaderOverride> | undefined,
  plan: ReferenceLoaderPlan | undefined,
): number {
  if (overrides === undefined || overrides.length === 0 || !plan) {
    return 0;
  }
  return overrides.filter((ov) => {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    if (!ov || typeof ov.nodeId !== "string" || !isFilenameValue(ov.value)) {
      return false;
    }
    return plan[referenceLoaderEndpointKey(ov.nodeId, ov.name)] !== undefined;
  }).length;
}

/** 覆盖项能否按计划建链：预设在场、目标入口是张量连线口、且出口类型接得上。 */
function chainApplies(args: {
  catalog: ReferenceChainCatalog;
  input: Record<string, unknown> | undefined;
  nodeId: string;
  preset: ReferenceLoaderPreset | undefined;
}): boolean {
  const { catalog, input, nodeId, preset } = args;
  if (!preset || !input || "widget" in input || nodeId.includes(":")) {
    return false;
  }
  if (!chainResolvable(preset, catalog)) {
    return false;
  }
  const maskTarget = isMaskType(input["type"]);
  if (!maskTarget) {
    return true;
  }
  /* MASK 目标要求链尾真能出 MASK（裸 LoadImage 恒有；链尾是处理节点时看它的
   * 输出表，MATCHTYPE 跟随链入也算）；没有就回落裸增强，别连出一条类型不符的线。 */
  const lastStep = preset.steps.at(-1);
  const lastDef = lastStep === undefined ? undefined : catalog[lastStep.class];
  return (lastDef?.outputs ?? []).some((port) => carriesMask(port.type));
}

/* 建链节点的强类型（RAW UI 格式）。def 目录给出的端口形状在这里落成 ComfyUI
 * 画布序列化形状：连线口只有 link，部件口带 `widget` 标记。 */
type ChainNodeInput = {
  link: unknown;
  localized_name: string;
  name: string;
  type: string;
  widget?: { name: string };
};
type ChainNodeOutput = {
  links: unknown;
  localized_name: string;
  name: string;
  type: string;
};
type ChainNode = {
  flags: Record<string, never>;
  id: number;
  inputs: Array<ChainNodeInput>;
  mode: number;
  order: number;
  outputs: Array<ChainNodeOutput>;
  pos: [number, number];
  properties: Record<string, string>;
  size: [number, number];
  type: string;
  widgets_values: Array<unknown>;
};

type RawChainTarget = {
  input: Record<string, unknown>;
  inputIndex: number;
  maskTarget: boolean;
  nodeId: string;
};

type BuiltRawChain = {
  chain: Array<ChainNode>;
  loaderNode: ChainNode;
};

function plannedPresetOf(
  ov: LoaderOverride,
  plan: ReferenceLoaderPlan,
): ReferenceLoaderPreset | undefined {
  return (
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
    ov && typeof ov.nodeId === "string" && isFilenameValue(ov.value)
      ? plan[referenceLoaderEndpointKey(ov.nodeId, ov.name)]
      : undefined
  );
}

function maxNumericId(items: Array<unknown>, pick: (item: unknown) => unknown): number {
  let max = 0;
  for (const item of items) {
    const id = Number(pick(item));
    if (Number.isInteger(id) && id > max) {
      max = id;
    }
  }
  return max;
}

function initRawChainState(nodes: Array<unknown>, links: Array<unknown>): ChainState {
  /* 新节点 / 新连线的 id：取现有最大数字 id + 1（RAW UI 格式的 id 是数字）。 */
  const nextNodeId = maxNumericId(nodes, (n) => (isRecord(n) ? n["id"] : undefined));
  const nextLinkId = maxNumericId(links, (l) => (Array.isArray(l) ? l[0] : undefined));
  return { added: 0, nextLinkId, nextNodeId };
}

function findRawNodeById(nodes: Array<unknown>, id: string): Record<string, unknown> | undefined {
  const found = nodes.find((node) => isRecord(node) && String(node["id"]) === id);
  return isRecord(found) ? found : undefined;
}

function resolveRawChainTarget(
  nodes: Array<unknown>,
  ov: LoaderOverride,
): RawChainTarget | undefined {
  const target = findRawNodeById(nodes, ov.nodeId);
  const inputs = asArray(target?.["inputs"]);
  const inputIndex = inputs.findIndex((input) => input["name"] === ov.name);
  const input = inputIndex === -1 ? undefined : inputs[inputIndex];
  return input
    ? { nodeId: ov.nodeId, input, inputIndex, maskTarget: isMaskType(input["type"]) }
    : undefined;
}

function loaderPort(localized: string, name: string, type: string): ChainNodeInput {
  return { localized_name: localized, name, type, widget: { name }, link: null };
}

function createRawLoaderNode(value: unknown, added: number, presetName: string): ChainNode {
  return {
    id: 0,
    type: "LoadImage",
    pos: [0, 0],
    size: [420, 390],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [
      loaderPort("图像", "image", "COMBO"),
      loaderPort("选择文件上传", "upload", "IMAGEUPLOAD"),
    ],
    outputs: [
      { localized_name: "图像", name: "IMAGE", type: "IMAGE", links: null },
      { localized_name: "遮罩", name: "MASK", type: "MASK", links: null },
    ],
    properties: { "Node name for S&R": chainNodeTitle(added, presetName) },
    widgets_values: [value, "image"],
  };
}

function stepInputPort(port: { name: string; type: string; wire: boolean }): ChainNodeInput {
  const base = { localized_name: port.name, name: port.name, type: port.type, link: null };
  return port.wire ? base : { ...base, widget: { name: port.name } };
}

function stepOutputPort(port: { name: string; type: string }): ChainNodeOutput {
  return { localized_name: port.name, name: port.name, type: port.type, links: null };
}

function buildRawChainStep(
  step: ReferenceLoaderPreset["steps"][number],
  catalog: ReferenceChainCatalog,
  presetName: string,
): ChainNode | undefined {
  const def = catalog[step.class];
  if (def === undefined) {
    return undefined;
  }
  const nodeInputs = def.inputs.map(stepInputPort);
  if (!nodeInputs.some((port) => !("widget" in port))) {
    return undefined;
  }
  /* 控件值按 comfy-cli 转换器的配对口径摆位（连线口不占位、动态 COMBO 展开
   * 选中项子输入）；摆不出合法值（选中项要连线）→ 整链回落裸增强。 */
  const widgetsValues = chainWidgetsValues(def, step.widgets);
  if (widgetsValues === null) {
    return undefined;
  }
  return {
    id: 0,
    type: step.class,
    pos: [0, 0],
    size: [360, 160],
    flags: {},
    order: 0,
    mode: 0,
    inputs: nodeInputs,
    outputs: def.outputs.map(stepOutputPort),
    properties: { "Node name for S&R": `${presetName} · ${step.class}` },
    widgets_values: widgetsValues,
  };
}

function buildRawChain(
  preset: ReferenceLoaderPreset,
  catalog: ReferenceChainCatalog,
  value: unknown,
  added: number,
): BuiltRawChain | undefined {
  /* ① 建链节点对象（先不占 id）：装载源 + 预设的各级处理。类定义缺失 /
   *    无连线入口的处理类 → 整体回落裸增强，不留半条链。 */
  const loaderNode = createRawLoaderNode(value, added, preset.name);
  const chain: Array<ChainNode> = [loaderNode];
  for (const step of preset.steps) {
    const node = buildRawChainStep(step, catalog, preset.name);
    if (!node) {
      return undefined;
    }
    chain.push(node);
  }
  return { chain, loaderNode };
}

function assignRawChainIds(
  chain: Array<ChainNode>,
  nodes: Array<unknown>,
  state: ChainState,
): void {
  /* ② 占 id 入图。 */
  for (const node of chain) {
    state.nextNodeId += 1;
    node.id = state.nextNodeId;
    nodes.push(node);
  }
}

function connectRawChain(
  chain: Array<ChainNode>,
  loaderNode: ChainNode,
  links: Array<unknown>,
  state: ChainState,
  maskTarget: boolean,
): void {
  /* ③ 串接：前一级第一个输出口 → 后一级第一个连线入口。MASK 目标的首跳取
   *    LoadImage 的 MASK 口（链全程携带 MASK，MATCHTYPE 处理节点才会
   *    按 MASK 处理并出 MASK；IMAGE 目标维持 0 号图像口）。 */
  for (let i = 1; i < chain.length; i += 1) {
    const prev = chain[i - 1];
    const node = chain[i];
    /* 越界守卫不可达（i 从 1 到 length-1）；防御性收口。 */
    if (prev === undefined || node === undefined) {
      break;
    }
    const wireIndex = node.inputs.findIndex((port) => !("widget" in port));
    const wireInput = wireIndex === -1 ? undefined : node.inputs[wireIndex];
    /* 不可达（建链时已验每个处理类都有连线入口）；防御性收口避免把 undefined
     * 当节点用。 */
    if (wireInput === undefined) {
      break;
    }
    const srcSlot = maskTarget && prev === loaderNode && prev.outputs[1] ? 1 : 0;
    state.nextLinkId += 1;
    links.push([state.nextLinkId, prev.id, srcSlot, node.id, wireIndex, wireInput.type]);
    wireInput.link = state.nextLinkId;
    const prevOutput = prev.outputs[srcSlot];
    if (prevOutput) {
      prevOutput.links = [state.nextLinkId];
    }
  }
}

function finishRawChain(
  built: BuiltRawChain,
  links: Array<unknown>,
  state: ChainState,
  target: RawChainTarget,
  value: unknown,
): LoaderOverride | undefined {
  const { chain } = built;
  const loaderNode = chain[0];
  const last = chain.at(-1);
  if (!loaderNode || !last) {
    return undefined;
  }
  /* ④ 链尾 → 目标入口（出口槽按目标类型挑；MATCHTYPE 跟随链入也算 MASK 口）。 */
  const outletSlot = target.maskTarget
    ? last.outputs.findIndex((port) => carriesMask(port.type))
    : 0;
  if (outletSlot === -1) {
    /* chainApplies 已验链尾有 MASK 口；这一格是防御性收口（目录与建链之间
     * 不会换目录，真到 -1 说明状态被并发改过），回落裸增强不连错线。 */
    return undefined;
  }
  state.nextLinkId += 1;
  links.push([
    state.nextLinkId,
    last.id,
    outletSlot,
    Number(target.nodeId),
    target.inputIndex,
    target.maskTarget ? "MASK" : "IMAGE",
  ]);
  target.input["link"] = state.nextLinkId;
  state.added += 1;
  /* 文件名覆盖项改写到新 LoadImage 的 image 部件（与裸增强同一落点口径）。 */
  return { nodeId: String(loaderNode.id), name: "image", value };
}

function applyRawChainOverrides(
  rawJson: Record<string, unknown>,
  overrides: Array<LoaderOverride>,
  plan: ReferenceLoaderPlan,
  catalog: ReferenceChainCatalog,
): AugmentedGraph<unknown> {
  const parsed = cloneJsonGraph(rawJson);
  const root = isRecord(parsed) ? parsed : {};
  const nodes: Array<unknown> = Array.isArray(root["nodes"]) ? root["nodes"] : [];
  const links: Array<unknown> = Array.isArray(root["links"]) ? root["links"] : [];
  if (nodes.length === 0) {
    return { graph: root, overrides, added: 0 };
  }

  const state = initRawChainState(nodes, links);
  const nextOverrides: Array<LoaderOverride> = [];
  for (const ov of overrides) {
    const preset = plannedPresetOf(ov, plan);
    const target = preset ? resolveRawChainTarget(nodes, ov) : undefined;
    if (
      !preset ||
      !target ||
      !chainApplies({ catalog, input: target.input, nodeId: ov.nodeId, preset })
    ) {
      nextOverrides.push(ov);
      continue;
    }
    const built = buildRawChain(preset, catalog, ov.value, state.added);
    if (!built) {
      nextOverrides.push(ov);
      continue;
    }
    assignRawChainIds(built.chain, nodes, state);
    connectRawChain(built.chain, built.loaderNode, links, state, target.maskTarget);
    const override = finishRawChain(built, links, state, target, ov.value);
    if (!override) {
      nextOverrides.push(ov);
      continue;
    }
    nextOverrides.push(override);
  }
  return { graph: root, overrides: nextOverrides, added: state.added };
}

/** RAW UI 格式的装载链生成。见模块头说明。 */
export function applyReferenceLoaderChainsRaw(
  rawJson: unknown,
  overrides: Array<LoaderOverride> | undefined,
  plan: ReferenceLoaderPlan | undefined,
  catalog: ReferenceChainCatalog | null,
): AugmentedGraph<unknown> {
  if (
    !isRecord(rawJson) ||
    overrides === undefined ||
    overrides.length === 0 ||
    !plan ||
    Object.keys(plan).length === 0 ||
    catalog === null
  ) {
    return { graph: rawJson, overrides: overrides ?? [], added: 0 };
  }
  return applyRawChainOverrides(rawJson, overrides, plan, catalog);
}

/** API 格式的装载链生成。语义与 RAW 侧一致，落点形状不同：
 *  API 图的连线是「入参值 = [源节点id, 输出槽]」，新增节点即新增一个键。 */
export function applyReferenceLoaderChainsApi(
  graph: unknown,
  overrides: Array<LoaderOverride> | undefined,
  plan: ReferenceLoaderPlan | undefined,
  catalog: ReferenceChainCatalog | null,
): AugmentedGraph<unknown> {
  if (
    !isRecord(graph) ||
    overrides === undefined ||
    overrides.length === 0 ||
    !plan ||
    Object.keys(plan).length === 0 ||
    catalog === null
  ) {
    return { graph, overrides: overrides ?? [], added: 0 };
  }
  const parsed = cloneJsonGraph(graph);
  const root = isRecord(parsed) ? parsed : {};
  const state: ChainState = {
    added: 0,
    nextLinkId: 0,
    nextNodeId: maxApiChainNodeId(root),
  };

  const nextOverrides: Array<LoaderOverride> = [];
  for (const ov of overrides) {
    const preset = plannedPresetOf(ov, plan);
    if (!preset || !chainResolvable(preset, catalog)) {
      nextOverrides.push(ov);
      continue;
    }
    const inputs = resolveApiChainInputs(root, ov);
    if (!inputs) {
      nextOverrides.push(ov);
      continue;
    }

    const loaderId = createApiChainLoader(root, state, preset.name, ov.value);
    const built = buildApiChainSteps(preset, catalog, loaderId, state);
    if (!built) {
      nextOverrides.push(ov);
      continue;
    }
    writeApiBuiltNodes(root, built.built, preset.name);
    /* API 图的连线值不带类型，出口槽一律取第一个（与裸增强的 API 侧同口径）。 */
    inputs[ov.name] = [built.cursorId, 0];

    state.added += 1;
    nextOverrides.push({ nodeId: loaderId, name: "image", value: ov.value });
  }
  return { graph: root, overrides: nextOverrides, added: state.added };
}
