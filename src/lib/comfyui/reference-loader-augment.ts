/* ── 执行期图增强：为「张量型图片入口」自动补 LoadImage（#4355）──
 *
 * 参考图注入的既有模型是「写 widget 值」：作者把参考图槽连到某个 LoadImage 的
 * `image` 部件，执行期把已上传文件名写进那个部件。但多参考图工作流（如
 * MiniMaxH3ImageConditioning 的 `images.image_1..4`）的参考图入口是**没有
 * widget 的张量连线口** —— 值写不进去，用户只能在画布里逐个手工加 LoadImage
 * 节点（每个工作流一遍，正是 #4355 要消掉的特判式劳动）。
 *
 * 本模块在 `applyRawOverrides` / `applyApiOverrides` **之前**跑一步纯图变换：
 * 凡覆盖项的落点是「无 widget 的 IMAGE/MASK 连线入口」且值是文件名，就自动
 * 补一个 LoadImage 节点、把它连到目标入口，并把覆盖项改写到新节点的 `image`
 * 部件上。于是「参考图槽 → 任意图片族端口（含缩放/裁剪等处理节点入口）」
 * 全链路通用，应用侧不认识任何具体工作流。
 *
 * 纯函数、深拷贝、不碰原图（execPayload 每次执行都从原件起步，天然幂等）。
 * 无 React、无 IO（规范 §17.2 第①层），可直接单测。
 */

import { isRecord } from "~/lib/is-record";
import type { ReferenceLoaderPreset } from "~/lib/workshop/reference-loader-preset";
import { cloneJsonGraph } from "./clone-json-graph";
import {
  chainWidgetsValues,
  selectedComboOption,
  type ReferenceChainCatalog,
} from "./reference-loader-catalog";
import { applySubComboInputs } from "./reference-loader-chain-parts";

/** 覆盖项三元组（与 `RawWorkflowOverride` 的形状一致，这里收窄成最小依赖）。 */
export type LoaderOverride = {
  name: string;
  nodeId: string;
  value?: unknown;
};

export type AugmentedGraph<R> = {
  /** 自动补建的 LoadImage 节点数（0 = 图未变）。 */
  added: number;
  /** 增强后的图（深拷贝；原对象不被修改）。 */
  graph: R;
  /** 增强后的覆盖项：落点改写到新补的 LoadImage 节点上。 */
  overrides: Array<LoaderOverride>;
};

export function asArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** 覆盖项的值是不是「可补 LoadImage 的文件名」。 */
export function isFilenameValue(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** 目标端口是否是「无 widget 的连线入口」（张量入口）。
 *  RAW UI 格式里，部件入参带 `widget: { name }` 标记；连线入口没有。 */
function isWireInput(input: Record<string, unknown>): boolean {
  return !("widget" in input);
}

/** 目标类型是纯 MASK（LoadImage 的遮罩出口是 1 号槽；其余一律取 0 号图像出口）。 */
export function isMaskType(type: unknown): boolean {
  return typeof type === "string" && type.toUpperCase().includes("MASK");
}

/** 下一张 LoadImage 的标题（执行日志/画布里可辨认）。 */
function loaderNodeTitle(slot: number): string {
  return slot > 0 ? `参考图 ${slot + 1}（自动装载）` : "参考图（自动装载）";
}

/** 链上节点标题（执行日志 / 画布里可辨认是哪条预设生成的）。 */
export function chainNodeTitle(index: number, presetName: string): string {
  const prefix = index > 0 ? `参考图 ${index + 1}` : "参考图";
  return `${prefix}（预设：${presetName}）`;
}

export type RawAugmentState = {
  added: number;
  nextLinkId: number;
  nextNodeId: number;
};

export type ChainState = RawAugmentState;

type RawWireTarget = {
  input: Record<string, unknown>;
  inputIndex: number;
  maskTarget: boolean;
  nodeId: string;
};

type FilenameOverride = LoaderOverride & { value: string };

function isAugmentableOverride(ov: LoaderOverride): ov is FilenameOverride {
  if (
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    !ov ||
    typeof ov.nodeId !== "string" ||
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    ov.name === undefined ||
    !isFilenameValue(ov.value)
  ) {
    return false;
  }
  return true;
}

function nextRawIds(
  nodes: Array<unknown>,
  links: Array<unknown>,
): {
  nextLinkId: number;
  nextNodeId: number;
} {
  let nextNodeId = 0;
  let nextLinkId = 0;
  for (const node of nodes) {
    if (!isRecord(node)) {
      continue;
    }
    const id = Number(node["id"]);
    if (Number.isInteger(id) && id > nextNodeId) {
      nextNodeId = id;
    }
  }
  for (const link of links) {
    if (Array.isArray(link)) {
      const id = Number(link[0]);
      if (Number.isInteger(id) && id > nextLinkId) {
        nextLinkId = id;
      }
    }
  }
  return { nextNodeId, nextLinkId };
}

function findRawNodeById(nodes: Array<unknown>, id: string): Record<string, unknown> | undefined {
  const found = nodes.find((node) => isRecord(node) && String(node["id"]) === id);
  return isRecord(found) ? found : undefined;
}

function resolveRawWireTarget(
  nodes: Array<unknown>,
  ov: FilenameOverride,
  claimed: Set<string>,
): RawWireTarget | undefined {
  const target = findRawNodeById(nodes, ov.nodeId);
  if (!target) {
    return undefined;
  }
  const inputs = asArray(target["inputs"]);
  const inputIndex = inputs.findIndex((input) => input["name"] === ov.name);
  const input = inputIndex === -1 ? undefined : inputs[inputIndex];
  if (
    !input ||
    !isWireInput(input) ||
    /* 子图内部槽位（host:inner 形态等）不在本步量程内：维持原状（与现状一致，
     * 值落不进去时由执行层如实报 unmatched）。 */
    ov.nodeId.includes(":") ||
    claimed.has(`${ov.nodeId}::${ov.name}`)
  ) {
    return undefined;
  }
  return {
    nodeId: ov.nodeId,
    input,
    inputIndex,
    maskTarget: isMaskType(input["type"]),
  };
}

function appendRawLoader(
  nodes: Array<unknown>,
  links: Array<unknown>,
  state: RawAugmentState,
  target: RawWireTarget,
  value: string,
): LoaderOverride {
  state.nextNodeId += 1;
  state.nextLinkId += 1;
  const loader = {
    id: state.nextNodeId,
    type: "LoadImage",
    pos: [0, 0],
    size: [420, 390],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [
      {
        localized_name: "图像",
        name: "image",
        type: "COMBO",
        widget: { name: "image" },
        link: null,
      },
      {
        localized_name: "选择文件上传",
        name: "upload",
        type: "IMAGEUPLOAD",
        widget: { name: "upload" },
        link: null,
      },
    ],
    outputs: [
      { localized_name: "图像", name: "IMAGE", type: "IMAGE", links: [state.nextLinkId] },
      { localized_name: "遮罩", name: "MASK", type: "MASK", links: null },
    ],
    properties: { "Node name for S&R": loaderNodeTitle(state.added) },
    widgets_values: [value, "image"],
  };
  nodes.push(loader);
  /* 连线形状与 ComfyUI 画布序列化一致：[id, 源节点, 源槽, 目标节点, 目标槽, 类型]。 */
  links.push([
    state.nextLinkId,
    state.nextNodeId,
    target.maskTarget ? 1 : 0,
    Number(target.nodeId),
    target.inputIndex,
    target.maskTarget ? "MASK" : "IMAGE",
  ]);
  target.input["link"] = state.nextLinkId;
  state.added += 1;
  return { nodeId: String(state.nextNodeId), name: "image", value };
}

/** RAW UI 格式的图增强。见模块头说明。 */
export function augmentReferenceImageLoadersRaw(
  rawJson: unknown,
  overrides?: Array<LoaderOverride>,
): AugmentedGraph<unknown> {
  if (!isRecord(rawJson) || !Array.isArray(overrides) || overrides.length === 0) {
    return { graph: rawJson, overrides: overrides ?? [], added: 0 };
  }
  const parsed = cloneJsonGraph(rawJson);
  const root = isRecord(parsed) ? parsed : {};
  /* 节点与连线都持**原数组引用**（增补要写回图里）；遍历时再逐项收窄。 */
  const nodes: Array<unknown> = Array.isArray(root["nodes"]) ? root["nodes"] : [];
  const links: Array<unknown> = Array.isArray(root["links"]) ? root["links"] : [];
  if (nodes.length === 0) {
    return { graph: root, overrides, added: 0 };
  }

  /* 新节点 / 新连线的 id：取现有最大数字 id + 1（RAW UI 格式的 id 是数字）。 */
  const ids = nextRawIds(nodes, links);
  const state: RawAugmentState = { ...ids, added: 0 };
  const nextOverrides: Array<LoaderOverride> = [];
  /* 同一 (节点, 入口) 只补一个 LoadImage：重复覆盖项取第一份，其余丢弃。 */
  const claimed = new Set<string>();

  for (const ov of overrides) {
    if (!isAugmentableOverride(ov)) {
      nextOverrides.push(ov);
      continue;
    }
    const target = resolveRawWireTarget(nodes, ov, claimed);
    if (!target) {
      nextOverrides.push(ov);
      continue;
    }
    claimed.add(`${ov.nodeId}::${ov.name}`);
    nextOverrides.push(appendRawLoader(nodes, links, state, target, ov.value));
  }

  return { graph: root, overrides: nextOverrides, added: state.added };
}

function maxApiNodeId(root: Record<string, unknown>): number {
  let nextNodeId = 0;
  for (const key of Object.keys(root)) {
    const id = Number(key);
    if (Number.isInteger(id) && id > nextNodeId) {
      nextNodeId = id;
    }
  }
  return nextNodeId;
}

function resolveApiWireTarget(
  root: Record<string, unknown>,
  ov: FilenameOverride,
  claimed: Set<string>,
): Record<string, unknown> | undefined {
  const targetValue = root[ov.nodeId];
  const target = isRecord(targetValue) ? targetValue : undefined;
  const inputsValue = target?.["inputs"];
  const inputs = isRecord(inputsValue) ? inputsValue : undefined;
  if (!inputs || !(ov.name in inputs)) {
    return undefined;
  }
  /* API 图没有 widget 标记：连线型入参的当前值是 null（未连）或 [源节点, 槽]；
   * 标量 = 部件值，走既有写入路径。 */
  const current = inputs[ov.name];
  const isWire = current === null || Array.isArray(current);
  if (!isWire || ov.nodeId.includes(":") || claimed.has(`${ov.nodeId}::${ov.name}`)) {
    return undefined;
  }
  return inputs;
}

function appendApiLoader(
  root: Record<string, unknown>,
  state: RawAugmentState,
  inputs: Record<string, unknown>,
  ov: FilenameOverride,
): LoaderOverride {
  state.nextNodeId += 1;
  const newNodeId = String(state.nextNodeId);
  root[newNodeId] = {
    class_type: "LoadImage",
    inputs: { image: ov.value, upload: "image" },
    _meta: { title: loaderNodeTitle(state.added) },
  };
  inputs[ov.name] = [newNodeId, 0];
  state.added += 1;
  return { nodeId: newNodeId, name: "image", value: ov.value };
}

/** API 格式的图增强。语义与 RAW 侧一致，落点形状不同：
 *  API 图的连线是「入参值 = [源节点id, 输出槽]」，新增节点即新增一个键。 */
export function augmentReferenceImageLoadersApi(
  graph: unknown,
  overrides?: Array<LoaderOverride>,
): AugmentedGraph<unknown> {
  if (!isRecord(graph) || !Array.isArray(overrides) || overrides.length === 0) {
    return { graph, overrides: overrides ?? [], added: 0 };
  }
  const parsed = cloneJsonGraph(graph);
  const root = isRecord(parsed) ? parsed : {};
  const state: RawAugmentState = { added: 0, nextLinkId: 0, nextNodeId: maxApiNodeId(root) };

  const nextOverrides: Array<LoaderOverride> = [];
  const claimed = new Set<string>();

  for (const ov of overrides) {
    if (!isAugmentableOverride(ov)) {
      nextOverrides.push(ov);
      continue;
    }
    const inputs = resolveApiWireTarget(root, ov, claimed);
    if (!inputs) {
      nextOverrides.push(ov);
      continue;
    }
    claimed.add(`${ov.nodeId}::${ov.name}`);
    nextOverrides.push(appendApiLoader(root, state, inputs, ov));
  }

  return { graph: root, overrides: nextOverrides, added: state.added };
}

export type ApiBuiltStep = {
  classType: string;
  id: string;
  inputs: Record<string, unknown>;
};

export type ApiBuiltChain = {
  built: Array<ApiBuiltStep>;
  cursorId: string;
};

export function maxApiChainNodeId(root: Record<string, unknown>): number {
  let nextNodeId = 0;
  for (const key of Object.keys(root)) {
    const id = Number(key);
    if (Number.isInteger(id) && id > nextNodeId) {
      nextNodeId = id;
    }
  }
  return nextNodeId;
}

export function resolveApiChainInputs(
  root: Record<string, unknown>,
  ov: LoaderOverride,
): Record<string, unknown> | undefined {
  const targetValue = root[ov.nodeId];
  const target = isRecord(targetValue) ? targetValue : undefined;
  const inputs = isRecord(target?.["inputs"]) ? target["inputs"] : undefined;
  if (!inputs || !(ov.name in inputs)) {
    return undefined;
  }
  /* API 图没有 widget 标记：连线型入参的当前值是 null（未连）或 [源节点, 槽]；
   * 标量 = 部件值，不走本步。 */
  const current = inputs[ov.name];
  const isWire = current === null || Array.isArray(current);
  return isWire ? inputs : undefined;
}

export function createApiChainLoader(
  root: Record<string, unknown>,
  state: ChainState,
  presetName: string,
  value: unknown,
): string {
  state.nextNodeId += 1;
  const loaderId = String(state.nextNodeId);
  root[loaderId] = {
    class_type: "LoadImage",
    inputs: { image: value, upload: "image" },
    _meta: { title: chainNodeTitle(state.added, presetName) },
  };
  return loaderId;
}

function buildApiStepInputs(
  def: NonNullable<ReferenceChainCatalog[string]>,
  step: ReferenceLoaderPreset["steps"][number],
  cursorId: string,
): Record<string, unknown> {
  const stepInputs: Record<string, unknown> = {};
  let wired = false;
  for (const port of def.inputs) {
    if (port.wire) {
      /* 串接口：第一个连线入口接上一级；其余连线口留空（载链场景的处理节点
       * 只有第一个入口需要接）。 */
      stepInputs[port.name] = wired ? null : [cursorId, 0];
      wired = true;
      continue;
    }
    stepInputs[port.name] = step.widgets?.[port.name] ?? def.defaults[port.name] ?? null;
    const option = selectedComboOption(def, port.name, stepInputs[port.name]);
    if (!option) {
      continue;
    }
    /* 动态 COMBO：子输入以「父名.子名」点号键随任务提交（后端
     * `finalize_prefix` 的官方线格式）；合法性闸在 chainWidgetsValues，
     * 这里只摆部件子输入。 */
    applySubComboInputs(stepInputs, port.name, option, step);
  }
  return stepInputs;
}

export function buildApiChainSteps(
  preset: ReferenceLoaderPreset,
  catalog: ReferenceChainCatalog,
  loaderId: string,
  state: ChainState,
): ApiBuiltChain | undefined {
  /* 与 RAW 侧同一原子性：先按链序把各级节点摆好（含控件值合法性判据），再
   * 一次性入图 —— 中途摆不出合法值（选中项要连线 / 类缺失）时整端点回落，
   * 不留半条链。 */
  const built: Array<ApiBuiltStep> = [];
  let cursorId = loaderId;
  for (const step of preset.steps) {
    const def = catalog[step.class];
    if (def === undefined || chainWidgetsValues(def, step.widgets) === null) {
      return undefined;
    }
    state.nextNodeId += 1;
    const nodeId = String(state.nextNodeId);
    built.push({
      classType: step.class,
      id: nodeId,
      inputs: buildApiStepInputs(def, step, cursorId),
    });
    cursorId = nodeId;
  }
  return { built, cursorId };
}

export function writeApiBuiltNodes(
  root: Record<string, unknown>,
  built: Array<ApiBuiltStep>,
  presetName: string,
): void {
  for (const node of built) {
    root[node.id] = {
      class_type: node.classType,
      inputs: node.inputs,
      _meta: { title: `${presetName} · ${node.classType}` },
    };
  }
}
