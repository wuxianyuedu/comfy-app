/**
 * 工作流 IO 的**生效来源**解析（纯函数，无 IO）。
 *
 * 口径（#5666）：
 * - 工作流 rawJson 里有 App Mode 的引脚选择（`extra.linearData`）⇒ **App Mode 为准**：
 *   按节点图把它映射成暴露面（输入判 widget / param、输出取首槽位名），同名条目的
 *   显示名 / 必填 / seed / 模式默认值等元数据从 `workflowIO` 原样保留。App Mode 决定
 *   「暴露哪些引脚」，因此不再沿用 `modeOverrides` 里的 `visible`（那属于应用内勾选）。
 * - 没有 `linearData`（或选择为空）⇒ 回落应用内勾选的 `workflowIO`。
 *
 * 读取侧（详情富化 / 运行入队 / 执行收口）都走这一份，不各读一次 DB 列 ——
 * 否则会出现「预览按 App Mode、运行还按旧勾选」。
 */
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";

import {
  buildWorkflowIOFromLinearData,
  extractLinearData,
  type LinearSourceNode,
} from "./workflow-app-mode";
import {
  parseWorkflowIOMap,
  type WorkflowIOMap,
  type WorkflowIOModeOverride,
} from "./workflow-io-types";

export type WorkflowIOSource = "appMode" | "inApp";

export type EffectiveWorkflowIO = {
  io: WorkflowIOMap;
  source: WorkflowIOSource;
};

/** 从 rawJson.nodes 收窄出映射层要的节点视图。
 *
 *  刻意不从 `~/lib/comfyui/raw` 借 `asRawWorkflow`：那个模块经 `./client`
 *  拖进 `node:fs` 等 Node 内置，客户端组件（IO 预览）引用本模块会让
 *  Turbopack 的浏览器分块直接失败。这里只挑 `id / inputs / outputs` 三处形状，
 *  与 `LinearSourceNode` 逐字段对齐。 */
type LinearInputNode = NonNullable<LinearSourceNode["inputs"]>[number];

function asLinearInput(item: unknown): LinearInputNode | null {
  if (!isPlainRecord(item)) {
    return null;
  }
  const widget = item["widget"];
  return {
    ...(typeof item["link"] === "number" || item["link"] === null ? { link: item["link"] } : {}),
    name: item["name"],
    ...(isPlainRecord(widget)
      ? { widget: { name: widget["name"] } }
      : item["widget"] === null
        ? { widget: null }
        : {}),
  };
}

function collectLinearInputs(value: unknown): Array<LinearInputNode> {
  if (!isUnknownArray(value)) {
    return [];
  }
  const inputs: Array<LinearInputNode> = [];
  for (const item of value) {
    const parsed = asLinearInput(item);
    if (parsed !== null) {
      inputs.push(parsed);
    }
  }
  return inputs;
}

function collectLinearOutputs(value: unknown): NonNullable<LinearSourceNode["outputs"]> {
  if (!isUnknownArray(value)) {
    return [];
  }
  const outputs: NonNullable<LinearSourceNode["outputs"]> = [];
  for (const item of value) {
    if (isPlainRecord(item)) {
      outputs.push({ name: item["name"] });
    }
  }
  return outputs;
}

function asLinearNode(raw: unknown): LinearSourceNode | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const id = raw["id"];
  if (typeof id !== "number" && typeof id !== "string") {
    return null;
  }
  return {
    id,
    inputs: collectLinearInputs(raw["inputs"]),
    outputs: collectLinearOutputs(raw["outputs"]),
  };
}

function asLinearNodes(value: unknown): Array<LinearSourceNode> {
  if (!isUnknownArray(value)) {
    return [];
  }
  const out: Array<LinearSourceNode> = [];
  for (const raw of value) {
    const parsed = asLinearNode(raw);
    if (parsed !== null) {
      out.push(parsed);
    }
  }
  return out;
}

/** App Mode 为准时摘掉各模式的 `visible` 覆盖：引脚集合已由 App Mode 决定，
 *  历史应用内勾选留下的隐藏标记不能把 App Mode 选中的引脚又藏起来。
 *  模式默认值（`defaultValue`）仍保留 —— 那是参数级配置，不是「暴露面」。
 *  覆盖层被摘空时整个 `modeOverrides` 字段一并去掉。 */
function withoutVisibilityOverrides(io: WorkflowIOMap): WorkflowIOMap {
  let changed = false;
  const out: WorkflowIOMap = {};
  for (const [key, entry] of Object.entries(io)) {
    const overrides = entry.modeOverrides;
    if (overrides === undefined) {
      out[key] = entry;
      continue;
    }
    let touched = false;
    const nextOverrides: Record<string, WorkflowIOModeOverride> = {};
    for (const [mode, override] of Object.entries(overrides)) {
      if (override.visible === undefined) {
        nextOverrides[mode] = override;
        continue;
      }
      touched = true;
      const rest = { ...override };
      delete rest.visible;
      if (Object.keys(rest).length > 0) {
        nextOverrides[mode] = rest;
      }
    }
    if (!touched) {
      out[key] = entry;
      continue;
    }
    changed = true;
    out[key] =
      Object.keys(nextOverrides).length > 0
        ? { ...entry, modeOverrides: nextOverrides }
        : { ...entry, modeOverrides: undefined };
  }
  return changed ? out : io;
}

/** 解析这条工作流**实际生效**的 IO 暴露面与来源。 */
export function resolveEffectiveWorkflowIO(args: {
  rawJson: unknown;
  workflowIO: unknown;
}): EffectiveWorkflowIO {
  const stored = parseWorkflowIOMap(args.workflowIO);
  const linearData = extractLinearData(args.rawJson);
  if (linearData === null) {
    return { io: stored, source: "inApp" };
  }
  const rawNodes = isPlainRecord(args.rawJson) ? asLinearNodes(args.rawJson["nodes"]) : [];
  const mapped = buildWorkflowIOFromLinearData({
    existingIO: stored,
    linearData,
    rawNodes,
  });
  return { io: withoutVisibilityOverrides(mapped.io), source: "appMode" };
}
