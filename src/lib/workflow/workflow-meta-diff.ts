/* ── 应用侧元数据的两行对比（对外参数连线 / 模式 / 参数配置）──
 *
 * 「对比」页签此前只有 RAW 图层面（节点 / 顶层连线 / 原始 JSON）——作者在「编辑对外
 * 参数」里画的线、声明的模式、逐口填的默认值与必填开关全都住在**行上的 JSON 列**里
 * （`paramMap` / `modes` / `defaultMode` / `workflowIO`），RAW 差异看不见它们，于是
 * 「同名变体之间」最常见的审查问题（这条线挪了没？这个模式的必填改了没？）没有答案。
 *
 * 与 `workflow-json-diff` 同一口径：不做通用 JSON diff，只按**字段白名单**输出语义
 * 变化；输入是两条行的原始列，各自走既有读边界（`parseWorkflowParamMap` /
 * `parseWorkflowIOMap` / `parseModesJson`）归一——脏列按「没有内容」参与，不另写
 * 一份解析。纯函数，不引 React / IO（§17 第①层）。
 */

import { isPlainRecord } from "~/lib/is-record";
import { union, uniqueSorted } from "~/lib/ordered-set";
import { parseWorkflowIOMap } from "./workflow-io-types";
import { parseWorkflowParamMap } from "./workflow-param-map";
import { parseModesJson } from "./workflow-types";
import { MODE_KEY_PREFIX } from "./workflow-param-mapping";

/** 参与对比的 `workflowIO` 条目字段。
 *
 *  作者配置的（`defaultValue` / `required` / `seedMode` / `label` / `multiline` /
 *  `displayOrder` / `modeOverrides`）+ 口本身的身份（`nodeId` / `name` / `type` /
 *  `kind` / `direction` / `slotLabel` / `hostNodeId`）——换宿主节点 / 换端口也是要看
 *  的差异。`classType` / `nodeTitle` / `options` 是富化时从图与 object_info 派生的
 *  显示面，两边版本环境不同会变出噪声，不比。 */
const IO_CONFIG_FIELDS = [
  "defaultValue",
  "direction",
  "displayOrder",
  "hostNodeId",
  "kind",
  "label",
  "modeOverrides",
  "multiline",
  "name",
  "nodeId",
  "required",
  "seedMode",
  "slotLabel",
  "type",
] as const;

/** `paramMap` 里参与对比的键空间（`workflowParamMapSchema` 的四个已定档命名空间）。
 *  历史键（`positiveNode`…）形状无权威档，不比也不报错。 */
const WIRING_NAMESPACES = ["output", "referenceLoaders", "sizeSource", "source"] as const;

/** 模式覆盖层里参与对比的字段（`WorkflowIOModeOverride` 的全部字段）。 */
const MODE_OVERRIDE_FIELDS = ["defaultValue", "required", "seedMode", "visible"] as const;

export type WorkflowMetaFieldChange = {
  after: unknown;
  before: unknown;
  /** 字段名；模式覆盖扁平成 `modeOverrides.<模式码>.<字段>`。 */
  field: string;
};

export type WorkflowMetaEntryChange = {
  fields: Array<WorkflowMetaFieldChange>;
  ioKey: string;
  kind: "added" | "changed" | "removed";
  /** 条目的可读名（新侧优先的 label / name，都没有时回退 ioKey）。 */
  title: string;
};

export type WorkflowMetaWiringChange = {
  after?: unknown;
  before?: unknown;
  kind: "added" | "changed" | "removed";
  /** 模式码（`mode:<码>` 去掉前缀；无前缀的历史键原样）。 */
  mode: string;
  namespace: string;
  /** 落点键：对外参数条目的 id（`source`）/ 输出槽位（`output`）/ 参考图槽位等。 */
  slot: string;
};

export type WorkflowMetaModesChange = {
  added: Array<string>;
  defaultAfter: string | null;
  defaultBefore: string | null;
  removed: Array<string>;
  /** 集合相同、顺序不同（展示顺序是作者排的）。 */
  reordered: boolean;
};

export type WorkflowMetaDiff = {
  io: Array<WorkflowMetaEntryChange>;
  modes: WorkflowMetaModesChange;
  wiring: Array<WorkflowMetaWiringChange>;
};

/** 一条工作流行上参与元数据对比的列（仓储原始值，未归一）。 */
export type WorkflowMetaSource = {
  defaultMode?: string | null;
  modes?: unknown;
  paramMap?: unknown;
  workflowIO?: unknown;
};

/** JSON 值的深比较（键序无关）：两侧列里的对象都是 JSON 安全值。 */
function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => jsonEqual(item, right[index]));
  }
  if (isPlainRecord(left) && isPlainRecord(right)) {
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) {
      return false;
    }
    return keys.every((key) => key in right && jsonEqual(left[key], right[key]));
  }
  return false;
}

/** 条目 → 扁平快照：白名单内**有值**的字段；`modeOverrides` 拆成逐模式的逐字段。 */
function snapshotOf(entry: unknown): Record<string, unknown> {
  if (!isPlainRecord(entry)) {
    return {};
  }
  const flat: Record<string, unknown> = {};
  for (const field of IO_CONFIG_FIELDS) {
    if (field === "modeOverrides") {
      continue;
    }
    const value = entry[field];
    if (value !== undefined) {
      flat[field] = value;
    }
  }
  const overrides = entry["modeOverrides"];
  if (isPlainRecord(overrides)) {
    for (const mode of Object.keys(overrides)) {
      const layer = overrides[mode];
      if (!isPlainRecord(layer)) {
        continue;
      }
      for (const field of MODE_OVERRIDE_FIELDS) {
        const value = layer[field];
        if (value !== undefined) {
          flat[`modeOverrides.${mode}.${field}`] = value;
        }
      }
    }
  }
  return flat;
}

/** 条目的可读名：新侧优先，逐字段回退。 */
function titleOf(ioKey: string, before: unknown, after: unknown): string {
  for (const side of [after, before]) {
    if (!isPlainRecord(side)) {
      continue;
    }
    const label = side["label"];
    if (typeof label === "string" && label !== "") {
      return label;
    }
    const name = side["name"];
    if (typeof name === "string" && name !== "") {
      return name;
    }
  }
  return ioKey;
}

/** 两份快照的逐字段差异（字段名升序，读数稳定）。 */
function fieldChangesOf(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Array<WorkflowMetaFieldChange> {
  const fields = uniqueSorted(union(Object.keys(before), Object.keys(after)));
  const changes: Array<WorkflowMetaFieldChange> = [];
  for (const field of fields) {
    const from = before[field];
    const to = after[field];
    if (!jsonEqual(from, to)) {
      changes.push({ after: to, before: from, field });
    }
  }
  return changes;
}

function ioChangesOf(beforeValue: unknown, afterValue: unknown): Array<WorkflowMetaEntryChange> {
  const before = parseWorkflowIOMap(beforeValue);
  const after = parseWorkflowIOMap(afterValue);
  const keys = uniqueSorted(union(Object.keys(before), Object.keys(after)));
  const changes: Array<WorkflowMetaEntryChange> = [];
  for (const ioKey of keys) {
    const from = before[ioKey];
    const to = after[ioKey];
    const fields = fieldChangesOf(snapshotOf(from), snapshotOf(to));
    if (fields.length === 0) {
      continue;
    }
    changes.push({
      fields,
      ioKey,
      kind: from === undefined ? "added" : to === undefined ? "removed" : "changed",
      title: titleOf(ioKey, from, to),
    });
  }
  return changes;
}

/** 一个键空间下的 `{ mode:<码>: 槽位表 }`；列脏 / 不是对象 → 空表。 */
function tableOf(paramMap: Record<string, unknown>, namespace: string): Record<string, unknown> {
  const space = paramMap[namespace];
  return isPlainRecord(space) ? space : {};
}

/** 连线：逐命名空间 × 逐模式 × 逐槽位，值（ioKey / null=显式断开 / 绑定对象）深比较。
 *  「键不存在」与「值为 null」是两回事（没画 vs 断开），所以按 `in` 判存在。 */
function wiringChangesOf(
  beforeValue: unknown,
  afterValue: unknown,
): Array<WorkflowMetaWiringChange> {
  const beforeMap = parseWorkflowParamMap(beforeValue) ?? {};
  const afterMap = parseWorkflowParamMap(afterValue) ?? {};
  const changes: Array<WorkflowMetaWiringChange> = [];
  for (const namespace of WIRING_NAMESPACES) {
    const beforeSpace = tableOf(beforeMap, namespace);
    const afterSpace = tableOf(afterMap, namespace);
    const modeKeys = uniqueSorted(union(Object.keys(beforeSpace), Object.keys(afterSpace)));
    for (const modeKey of modeKeys) {
      const beforeTable = isPlainRecord(beforeSpace[modeKey]) ? beforeSpace[modeKey] : {};
      const afterTable = isPlainRecord(afterSpace[modeKey]) ? afterSpace[modeKey] : {};
      const slots = uniqueSorted(union(Object.keys(beforeTable), Object.keys(afterTable)));
      for (const slot of slots) {
        const hasBefore = slot in beforeTable;
        const hasAfter = slot in afterTable;
        const from = hasBefore ? beforeTable[slot] : undefined;
        const to = hasAfter ? afterTable[slot] : undefined;
        if (jsonEqual(from, to)) {
          continue;
        }
        changes.push({
          after: to,
          before: from,
          kind: hasBefore ? (hasAfter ? "changed" : "removed") : "added",
          mode: modeKey.startsWith(MODE_KEY_PREFIX)
            ? modeKey.slice(MODE_KEY_PREFIX.length)
            : modeKey,
          namespace,
          slot,
        });
      }
    }
  }
  return changes;
}

function defaultModeOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function modesChangesOf(
  before: WorkflowMetaSource,
  after: WorkflowMetaSource,
): WorkflowMetaModesChange {
  const from = parseModesJson(before.modes);
  const to = parseModesJson(after.modes);
  const added = to.filter((mode) => !from.includes(mode));
  const removed = from.filter((mode) => !to.includes(mode));
  const reordered =
    added.length === 0 && removed.length === 0 && to.some((mode, index) => mode !== from[index]);
  return {
    added,
    defaultAfter: defaultModeOf(after.defaultMode),
    defaultBefore: defaultModeOf(before.defaultMode),
    removed,
    reordered,
  };
}

/** 两行的应用侧元数据差异。两侧都从仓储行的原始列进，归一在各自读边界完成。 */
export function diffWorkflowMeta(
  before: WorkflowMetaSource,
  after: WorkflowMetaSource,
): WorkflowMetaDiff {
  return {
    io: ioChangesOf(before.workflowIO, after.workflowIO),
    modes: modesChangesOf(before, after),
    wiring: wiringChangesOf(before.paramMap, after.paramMap),
  };
}

/** 有任何元数据差异吗（视图据此说「无差异」还是列清单）。 */
export function hasMetaDiff(diff: WorkflowMetaDiff): boolean {
  const { added, defaultAfter, defaultBefore, removed, reordered } = diff.modes;
  return (
    diff.io.length > 0 ||
    diff.wiring.length > 0 ||
    added.length > 0 ||
    removed.length > 0 ||
    reordered ||
    defaultBefore !== defaultAfter
  );
}
