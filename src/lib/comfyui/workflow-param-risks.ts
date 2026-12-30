/**
 * 导入期高耗时参数预检（ISSUE #5148）：识别 RAW 图里钉死的 caption 扩写参数。
 *
 * MiniMax H3 的 TextGenerateV2 打开 thinking 时，单条出图从 ~1 分钟涨到 5~11 分钟，
 * 且推理长度随提示词波动、极易撞执行超时。这里只做纯形状扫描，不碰 IO/ComfyUI：
 * 按 `inputs[].widget.name` 与 `widgets_values[]` 下标配对，递归进子图 definitions。
 * 与 `zero-output-reason.ts` 的「thinking / max_length」口径一致。
 */
import { isRecord } from "~/lib/is-record";
/** 超过这个 token 预算就提示（当前默认 8192 属于「高预算」那一档）。 */
const HIGH_TOKEN_BUDGET = 4096;

/** thinking 口的真值（RAW 里可能是布尔、字符串或数字）。 */
function isTruthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true" || value === "on";
}

function widgetValuesOf(node: Record<string, unknown>): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const inputs = Array.isArray(node["inputs"]) ? node["inputs"] : [];
  const values = Array.isArray(node["widgets_values"]) ? node["widgets_values"] : [];
  let index = 0;
  for (const input of inputs) {
    if (!isRecord(input) || !("widget" in input)) {
      continue;
    }
    const widget = input["widget"];
    const name =
      isRecord(widget) && typeof widget["name"] === "string"
        ? widget["name"]
        : typeof input["name"] === "string"
          ? input["name"]
          : "";
    if (name !== "") {
      out.set(name, values[index]);
    }
    index++;
  }
  return out;
}

/** 递归收集 RAW 里的所有节点（顶层 + definitions.subgraphs[].nodes）。 */
function allNodes(graph: unknown): Array<Record<string, unknown>> {
  const nodes: Array<Record<string, unknown>> = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > 6 || !isRecord(value)) {
      return;
    }
    if (Array.isArray(value["nodes"])) {
      for (const node of value["nodes"]) {
        if (isRecord(node)) {
          nodes.push(node);
        }
      }
    }
    if (isRecord(value["definitions"]) && Array.isArray(value["definitions"]["subgraphs"])) {
      for (const subgraph of value["definitions"]["subgraphs"]) {
        visit(subgraph, depth + 1);
      }
    }
  };
  visit(graph, 0);
  return nodes;
}

/**
 * 从 RAW 里扫出钉死的高耗时参数，返回可直接塞进 `warnings` 的中文条目。
 * 只认 TextGenerateV2 节点；其它节点的 thinking/max_length 不算（避免误报）。
 */
export function pinnedParamRisks(raw: unknown): Array<string> {
  const risks: Array<string> = [];
  for (const node of allNodes(raw)) {
    const type = node["type"];
    if (type !== "TextGenerateV2") {
      continue;
    }
    const widgets = widgetValuesOf(node);
    const id =
      typeof node["id"] === "string" || typeof node["id"] === "number" ? String(node["id"]) : "?";
    if (isTruthy(widgets.get("thinking"))) {
      risks.push(`节点 ${id} 的 caption 扩写开启了 thinking（单条出图可达 5~11 分钟且极易超时）`);
    }
    const maxLength = widgets.get("max_length");
    if (typeof maxLength === "number" && maxLength >= HIGH_TOKEN_BUDGET) {
      risks.push(`节点 ${id} 的 caption 扩写 token 预算为 ${maxLength}（偏大，建议调低）`);
    }
  }
  return risks;
}
