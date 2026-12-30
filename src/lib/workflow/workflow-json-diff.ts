/**
 * 两份 ComfyUI 工作流 RAW（LiteGraph）的结构化差异（ISSUE #5339）。
 *
 * 不做通用 JSON diff：`pos` / `flags` / `last_node_id` / 子图 UUID / 节点数组顺序都是
 * 编辑器每次保存都会变的噪声，列出来只会淹没真正要审的「节点增删 / widget 值 / 连线」。
 * 这里按节点 id 建 Map 做 O(n) 聚合，只输出语义变化；字段白名单即本文件那几处取值，
 * 不靠遍历对象全体。纯函数，不引 React / IO（§17 第①层）。
 */
import { isRecord } from "~/lib/is-record";
import { union } from "~/lib/ordered-set";

export type WidgetChange = {
  after: unknown;
  before: unknown;
  slot: string;
};

export type LinkChange = {
  after?: ReadonlyArray<unknown>;
  before?: ReadonlyArray<unknown>;
  id: string | number;
  kind: "added" | "removed" | "changed";
};

export type NodeChange = {
  afterType?: string | undefined;
  beforeType?: string | undefined;
  id: string;
  kind: "added" | "removed" | "changed";
  links: Array<LinkChange>;
  titleAfter?: string | undefined;
  titleBefore?: string | undefined;
  widgets: Array<WidgetChange>;
};

export type WorkflowJsonDiff = {
  added: Array<{ id: string; title?: string | undefined; type?: string | undefined }>;
  changed: Array<NodeChange>;
  /** 两份的顶层连线集合差异（不挂在具体节点上的孤立连线）。 */
  linkChanges: Array<LinkChange>;
  removed: Array<{ id: string; title?: string | undefined; type?: string | undefined }>;
};

/** RAW 里节点 id 可能是数字或字符串；归不出给空串 = 跳过该节点。 */
function nodeIdOf(node: Record<string, unknown>): string {
  const id = node["id"];
  return typeof id === "string" ? id : typeof id === "number" ? String(id) : "";
}

function typeOf(node: Record<string, unknown>): string | undefined {
  const t = node["type"];
  return typeof t === "string" ? t : undefined;
}

function titleOf(node: Record<string, unknown>): string | undefined {
  const t = node["title"];
  return typeof t === "string" ? t : undefined;
}

/** widget 槽位名 → 值：`widgets_values` 按下标与 inputs 里带 widget 的项配对。 */
function widgetMap(node: Record<string, unknown>): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const inputs = Array.isArray(node["inputs"]) ? node["inputs"] : [];
  const values = Array.isArray(node["widgets_values"]) ? node["widgets_values"] : [];
  let valueIndex = 0;
  for (const input of inputs) {
    if (!isRecord(input) || typeof input["name"] !== "string" || !("widget" in input)) {
      continue;
    }
    const name =
      "widget" in input && isRecord(input["widget"]) && typeof input["widget"]["name"] === "string"
        ? input["widget"]["name"]
        : input["name"];
    if (valueIndex < values.length) {
      out.set(name, values[valueIndex]);
    }
    valueIndex++;
  }
  /* 没有 inputs 元信息的老工作流：按 widgets_values 下标给稳定槽位名，仍能看出值变了。 */
  if (out.size === 0) {
    values.forEach((value, index) => out.set(`#${index}`, value));
  }
  return out;
}

function linksOf(raw: unknown): Map<string, ReadonlyArray<unknown>> {
  const out = new Map<string, ReadonlyArray<unknown>>();
  if (!isRecord(raw) || !Array.isArray(raw["links"])) {
    return out;
  }
  for (const tuple of raw["links"]) {
    if (!Array.isArray(tuple) || tuple.length === 0) {
      continue;
    }
    out.set(String(tuple[0]), tuple);
  }
  return out;
}

function diffLinks(
  before: Map<string, ReadonlyArray<unknown>>,
  after: Map<string, ReadonlyArray<unknown>>,
): Array<LinkChange> {
  const changes: Array<LinkChange> = [];
  for (const [id, value] of before) {
    if (!after.has(id)) {
      changes.push({ id, kind: "removed", before: value });
    }
  }
  for (const [id, value] of after) {
    if (before.has(id)) {
      const old = before.get(id);
      if (old?.some((item, i) => item !== value[i]) === true) {
        changes.push({ id, kind: "changed", before: old, after: value });
      }
    } else {
      changes.push({ id, kind: "added", after: value });
    }
  }
  return changes.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

function diffWidgets(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Array<WidgetChange> {
  const b = widgetMap(before);
  const a = widgetMap(after);
  const slots = union([...b.keys()], [...a.keys()]);
  const out: Array<WidgetChange> = [];
  for (const slot of slots) {
    const old = b.get(slot);
    const next = a.get(slot);
    if (old !== next) {
      out.push({ slot, before: old, after: next });
    }
  }
  return out.sort((x, y) => x.slot.localeCompare(y.slot));
}

/** 解析 RAW 的顶层节点为 id → 节点 Map；脏数据跳过，不抛。 */
function nodesOf(raw: unknown): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!isRecord(raw) || !Array.isArray(raw["nodes"])) {
    return out;
  }
  for (const node of raw["nodes"]) {
    if (!isRecord(node)) {
      continue;
    }
    const id = nodeIdOf(node);
    if (id !== "") {
      out.set(id, node);
    }
  }
  return out;
}

/**
 * 对比两份 RAW：按节点 id 给出新增 / 删除 / 改动，改动节点内再给 widget 与连线差异。
 * `before` / `after` 任意形状都能吃（脏数据当空图），返回值稳定可序列化。
 */
export function diffWorkflowJson(before: unknown, after: unknown): WorkflowJsonDiff {
  const left = nodesOf(before);
  const right = nodesOf(after);
  const result: WorkflowJsonDiff = { added: [], removed: [], changed: [], linkChanges: [] };

  for (const [id, node] of left) {
    if (!right.has(id)) {
      result.removed.push({ id, type: typeOf(node), title: titleOf(node) });
    }
  }
  for (const [id, node] of right) {
    if (!left.has(id)) {
      result.added.push({ id, type: typeOf(node), title: titleOf(node) });
      continue;
    }
    const old = left.get(id);
    if (old === undefined) {
      continue;
    }
    const widgets = diffWidgets(old, node);
    const links = diffLinks(linksOf(old), linksOf(node));
    const typeChanged = typeOf(old) !== typeOf(node);
    const titleChanged = titleOf(old) !== titleOf(node);
    if (widgets.length > 0 || links.length > 0 || typeChanged || titleChanged) {
      result.changed.push({
        id,
        kind: "changed",
        /* 身份字段**始终给**（#6227）：对比页签要直接读出「这是哪个节点」；
         * 只给变化字段会让未改名的节点退化成裸 id。前后箭头由调用方比相等。 */
        beforeType: typeOf(old),
        afterType: typeOf(node),
        titleBefore: titleOf(old),
        titleAfter: titleOf(node),
        widgets,
        links,
      });
    }
  }

  result.added.sort((a, b) => a.id.localeCompare(b.id));
  result.removed.sort((a, b) => a.id.localeCompare(b.id));
  result.linkChanges = diffLinks(linksOf(before), linksOf(after));
  return result;
}
