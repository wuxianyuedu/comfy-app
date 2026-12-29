// ── 工作流「全量节点参数」摘要（执行日志用，ISSUE #6615）───────────────────
// 派发日志此前只落工坊传下来的 workflowInputs（覆盖那几格），看不到工作流图里
// 节点自带的其它参数（采样步数 / cfg / 模型名 / 分辨率选择器的比例·像素·倍数…）。
// 这里把执行载荷（UI 图 `{nodes:[…]}` 或 API 图 `{nodeId:{class_type,inputs}}`）
// 归一成「逐节点命名输入」的紧凑清单，供 executor-dispatch 追加一条日志。
// 纯函数、不碰 IO：长字符串按上限缩略（提示词 / 说明文本动辄上万字，全量进日志会
// 落出 MB 级单行），MarkdownNote / Reroute 这类没有执行语义的节点跳过。完整参数
// 始终在 task.params / 历史「原始 JSON」里，这里只是排障现场的一份可读快照。

import { isRecord } from "~/lib/is-record";

/** 单个 widget 值超过这个长度就缩略（提示词、URL 清单等）。 */
const LONG_STRING = 120;
/** 没有执行语义、纯展示 / 连线的节点：说明、Markdown、Reroute。 */
const NON_PARAM_NODE = /note|markdown|reroute/i;

/** 一个节点的参数摘要（id + 类型 + 命名输入）。 */
export type WorkflowParamNode = {
  id: number | string;
  params: Record<string, unknown>;
  title?: string;
  type?: string;
};

/** 递归缩略：字符串截断、数组逐项、普通对象逐键；数字 / 布尔 / null 原样。 */
function shrink(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > LONG_STRING
      ? `${value.slice(0, LONG_STRING)}…（${String(value.length)} 字）`
      : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => shrink(item));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = shrink(item);
    }
    return out;
  }
  return value;
}

/** 是不是没有执行语义的说明 / 连线节点（按类型或标题判）。 */
function isNonParamNode(type?: string, title?: string): boolean {
  return NON_PARAM_NODE.test(type ?? "") || NON_PARAM_NODE.test(title ?? "");
}

/** ComfyUI 的连线引用是 `[源节点id, 槽位]`：折成「←节点N」，别把裸数组当参数值。 */
function isLinkRef(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === "number";
}

/** UI 图节点 → 命名参数：优先 `widgets_values_named`，缺则退回位置 `widgets_values`。 */
function uiNodeParams(node: Record<string, unknown>): Record<string, unknown> {
  const named = node["widgets_values_named"];
  if (isRecord(named) && Object.keys(named).length > 0) {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(named)) {
      out[key] = shrink(value);
    }
    return out;
  }
  const widgets = node["widgets_values"];
  if (Array.isArray(widgets)) {
    const out: Record<string, unknown> = {};
    widgets.forEach((value, index) => {
      out[`#${String(index)}`] = shrink(value);
    });
    return out;
  }
  return {};
}

/** API 图（`{nodeId:{class_type,inputs}}`）→ 逐节点参数；连线引用折成来源标注。 */
function fromApiGraph(prompt: Record<string, unknown>): Array<WorkflowParamNode> {
  const out: Array<WorkflowParamNode> = [];
  for (const [id, node] of Object.entries(prompt)) {
    if (!isRecord(node)) {
      continue;
    }
    const type = typeof node["class_type"] === "string" ? node["class_type"] : undefined;
    if (isNonParamNode(type)) {
      continue;
    }
    const inputs = isRecord(node["inputs"]) ? node["inputs"] : {};
    const params: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(inputs)) {
      params[key] = isLinkRef(value) ? `←节点${String(value[0])}` : shrink(value);
    }
    if (Object.keys(params).length === 0) {
      continue;
    }
    out.push({ id, params, ...(type === undefined ? {} : { type }) });
  }
  return out;
}

/** UI 图（`{nodes:[…]}`）→ 逐节点参数。 */
function fromUiGraph(raw: Record<string, unknown>): Array<WorkflowParamNode> {
  const nodes = Array.isArray(raw["nodes"]) ? raw["nodes"] : [];
  const out: Array<WorkflowParamNode> = [];
  for (const node of nodes) {
    if (!isRecord(node)) {
      continue;
    }
    const type = typeof node["type"] === "string" ? node["type"] : undefined;
    const title = typeof node["title"] === "string" ? node["title"] : undefined;
    if (isNonParamNode(type, title)) {
      continue;
    }
    const params = uiNodeParams(node);
    if (Object.keys(params).length === 0) {
      continue;
    }
    const id = typeof node["id"] === "number" || typeof node["id"] === "string" ? node["id"] : "";
    out.push({
      id,
      params,
      ...(title === undefined ? {} : { title }),
      ...(type === undefined ? {} : { type }),
    });
  }
  return out;
}

/** 把执行载荷（UI 图或 API 图）归一成「逐节点命名参数」清单；认不出形状给空数组。 */
export function summarizeWorkflowParams(payload: unknown): Array<WorkflowParamNode> {
  if (!isRecord(payload)) {
    return [];
  }
  if (Array.isArray(payload["nodes"])) {
    return fromUiGraph(payload);
  }
  return fromApiGraph(payload);
}
