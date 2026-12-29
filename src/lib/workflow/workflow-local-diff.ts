/**
 * 云端转本地同名冲突的配置差异（ISSUE #5659）：纯函数，吃两份同名工作流的
 * 只读快照，吐可读的差异清单；不碰 IO/DB/时钟，不猜缺省（形状不对的一侧按
 * 「未提供」处理，不把脏值说成差异）。
 *
 * 覆盖窗口要展示的事实，和转本地不覆盖前要让用户过目的东西：
 *   ① 任务类型 / 模式档（`taskType` + `modes` + `defaultMode`）；
 *   ② 对外参数差异（`workflowIO` 输入侧 `param`/`widget` 条目的增删改）；
 *   ③ 连线 / 输出差异（`workflowIO` 输出侧 + `nodeId` 绑定的增删改）；
 *   ④ 关键配置差异（`paramMap` 的增删改：模型/工作流/尺寸等执行参数）；
 *   ⑤ RAW 图差异（节点数 + class_type 多重集合）。
 */
import { jsonEquals } from "~/lib/production/json-equals";
import { clampText } from "~/lib/text-clamp";
/** 同名工作流的可比快照（取自存库列；不要求完整，缺字段按缺省处理）。 */
export type LocalWorkflowSnapshot = {
  defaultMode?: unknown;
  modes?: unknown;
  name?: unknown;
  paramMap?: unknown;
  rawJson?: unknown;
  taskType?: unknown;
  workflowIO?: unknown;
};
export type WorkflowDiffCategory =
  | "taskType"
  | "modes"
  | "io-param"
  | "io-wiring"
  | "config"
  | "raw";

export type WorkflowDiffChange = "added" | "removed" | "changed";

export type WorkflowDiffEntry = {
  category: WorkflowDiffCategory;
  change: WorkflowDiffChange;
  /** 差异定位键：字段名 / 参数键 / IO 条目键 / 类名。 */
  key: string;
  /** 左侧（现有本地 / 目标侧）可读值；缺省 = 未提供。 */
  left?: string;
  /** 右侧（转本地来源 / 待导入侧）可读值；缺省 = 未提供。 */
  right?: string;
};

export type WorkflowLocalDiff = {
  differences: Array<WorkflowDiffEntry>;
  hasDifferences: boolean;
  /** 各分类计数，给窗口做小标题。 */
  summary: Record<WorkflowDiffCategory, number>;
};

type IoEntry = Record<string, unknown>;

const EMPTY_SUMMARY: Record<WorkflowDiffCategory, number> = {
  taskType: 0,
  modes: 0,
  "io-param": 0,
  "io-wiring": 0,
  config: 0,
  raw: 0,
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    /* 结构化收窄：已排除 null / 数组 / 原始类型；值读取点仍按 unknown 处理。 */
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      /* 类型层面 Object.keys 不暴露索引访问；用 Reflect 读取，值仍按 unknown 处理。 */
      out[key] = Reflect.get(value, key);
    }
    return out;
  }
  return null;
}

function asString(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

function readable(value: unknown): string {
  if (value === undefined) {
    return "（未提供）";
  }
  if (value === null) {
    return "（null）";
  }
  if (typeof value === "string") {
    return value === "" ? "（空）" : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    const text = JSON.stringify(value);
    return clampText(text, { maxLength: 120 });
  } catch {
    return "（不可读）";
  }
}

function stringList(value: unknown): Array<string> {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string").sort();
}

function ioEntries(value: unknown): Map<string, IoEntry> {
  const out = new Map<string, IoEntry>();
  const rec = asRecord(value);
  if (rec === null) {
    return out;
  }
  for (const [key, raw] of Object.entries(rec)) {
    const entry = asRecord(raw);
    if (entry === null) {
      continue;
    }
    // 用原始 Map key 作稳定身份：节点绑定变化不会变成「删+增」
    if (!out.has(key)) {
      out.set(key, entry);
    }
  }
  return out;
}

function ioDirection(entry: IoEntry): string {
  return asString(entry["direction"]);
}

function ioKind(entry: IoEntry): string {
  return asString(entry["kind"]);
}

function ioNodeBinding(entry: IoEntry): string {
  const nodeId = asString(entry["nodeId"]);
  const classType = asString(entry["classType"]);
  return classType === "" ? nodeId : `${nodeId}@${classType}`;
}

/** 比较单个 IO 条目的「有语义」字段，输出可读差异说明。 */
function ioEntryChanges(left: IoEntry, right: IoEntry): Array<string> {
  const fields: Array<string> = [];
  const scalarFields = [
    "direction",
    "kind",
    "type",
    "label",
    "nodeTitle",
    "slotLabel",
    "classType",
    "nodeId",
    "required",
    "multiline",
    "seedMode",
    "displayOrder",
  ] as const;
  for (const field of scalarFields) {
    if (!jsonEquals(left[field], right[field])) {
      fields.push(`${field}: ${readable(left[field])} → ${readable(right[field])}`);
    }
  }
  if (!jsonEquals(left["defaultValue"], right["defaultValue"])) {
    fields.push(
      `defaultValue: ${readable(left["defaultValue"])} → ${readable(right["defaultValue"])}`,
    );
  }
  if (!jsonEquals(left["modeOverrides"], right["modeOverrides"])) {
    fields.push("modeOverrides 不同");
  }
  if (!jsonEquals(left["options"], right["options"])) {
    fields.push("options 不同");
  }
  return fields;
}

function diffIo(
  left: Map<string, IoEntry>,
  right: Map<string, IoEntry>,
  filter: (entry: IoEntry) => boolean,
  category: "io-param" | "io-wiring",
  out: Array<WorkflowDiffEntry>,
): void {
  const keys = new Set<string>();
  for (const [key, entry] of left) {
    if (filter(entry)) {
      keys.add(key);
    }
  }
  for (const [key, entry] of right) {
    if (filter(entry)) {
      keys.add(key);
    }
  }
  for (const key of [...keys].sort()) {
    const l = left.get(key);
    const r = right.get(key);
    const lIn = l !== undefined && filter(l);
    const rIn = r !== undefined && filter(r);
    if (lIn && !rIn) {
      out.push({ category, change: "removed", key, left: readableIo(l) });
    } else if (!lIn && rIn) {
      out.push({ category, change: "added", key, right: readableIo(r) });
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    } else if (lIn && rIn && l !== undefined && r !== undefined) {
      const changes = ioEntryChanges(l, r);
      if (changes.length > 0) {
        out.push({
          category,
          change: "changed",
          key,
          left: changes.join("; "),
          right: readableIo(r),
        });
      }
    }
  }
}

function readableIo(entry: IoEntry): string {
  const dir = ioDirection(entry);
  const kind = ioKind(entry);
  const bind = ioNodeBinding(entry);
  const label = asString(entry["label"]);
  return `${dir}${kind ? `/${kind}` : ""} ${bind}${label ? ` ${label}` : ""}`.trim();
}

function rawSummary(value: unknown): { classes: Map<string, number>; nodeCount: number } {
  const classes = new Map<string, number>();
  let nodeCount = 0;
  const rec = asRecord(value);
  const nodes = rec?.["nodes"];
  if (Array.isArray(nodes)) {
    nodeCount = nodes.length;
    for (const node of nodes) {
      const n = asRecord(node);
      if (n === null) {
        continue;
      }
      const cls = asString(n["type"] ?? n["class_type"]);
      if (cls === "") {
        continue;
      }
      classes.set(cls, (classes.get(cls) ?? 0) + 1);
    }
  }
  return { nodeCount, classes };
}

function diffRaw(left: unknown, right: unknown, out: Array<WorkflowDiffEntry>): void {
  const l = rawSummary(left);
  const r = rawSummary(right);
  if (l.nodeCount !== r.nodeCount) {
    out.push({
      category: "raw",
      change: "changed",
      key: "nodeCount",
      left: String(l.nodeCount),
      right: String(r.nodeCount),
    });
  }
  const classNames = new Set<string>([...l.classes.keys(), ...r.classes.keys()]);
  for (const cls of [...classNames].sort()) {
    const lc = l.classes.get(cls) ?? 0;
    const rc = r.classes.get(cls) ?? 0;
    if (lc !== rc) {
      out.push({
        category: "raw",
        change: lc === 0 ? "added" : rc === 0 ? "removed" : "changed",
        key: `class_type:${cls}`,
        left: String(lc),
        right: String(rc),
      });
    }
  }
}

function diffParamMap(left: unknown, right: unknown, out: Array<WorkflowDiffEntry>): void {
  const l = asRecord(left) ?? {};
  const r = asRecord(right) ?? {};
  const keys = new Set<string>([...Object.keys(l), ...Object.keys(r)]);
  for (const key of [...keys].sort()) {
    const inL = key in l;
    const inR = key in r;
    if (inL && !inR) {
      out.push({ category: "config", change: "removed", key, left: readable(l[key]) });
    } else if (!inL && inR) {
      out.push({ category: "config", change: "added", key, right: readable(r[key]) });
    } else if (inL && inR && !jsonEquals(l[key], r[key])) {
      out.push({
        category: "config",
        change: "changed",
        key,
        left: readable(l[key]),
        right: readable(r[key]),
      });
    }
  }
}

function diffModes(
  left: LocalWorkflowSnapshot,
  right: LocalWorkflowSnapshot,
  out: Array<WorkflowDiffEntry>,
): void {
  const l = stringList(left.modes);
  const r = stringList(right.modes);
  const lSet = new Set(l);
  const rSet = new Set(r);
  for (const m of r) {
    if (!lSet.has(m)) {
      out.push({ category: "modes", change: "added", key: `modes:${m}`, right: m });
    }
  }
  for (const m of l) {
    if (!rSet.has(m)) {
      out.push({ category: "modes", change: "removed", key: `modes:${m}`, left: m });
    }
  }
  const ld = asString(left.defaultMode);
  const rd = asString(right.defaultMode);
  if (ld !== rd) {
    out.push({
      category: "modes",
      change: "changed",
      key: "defaultMode",
      left: ld === "" ? "（未设）" : ld,
      right: rd === "" ? "（未设）" : rd,
    });
  }
}

/**
 * 同名两份工作流的配置差异。`left` = 现有本地工作流，`right` = 转本地来源。
 * 结果按分类 + key 稳定排序，给差异窗口直接渲染。
 */
export function workflowLocalDiff(
  left: LocalWorkflowSnapshot | null | undefined,
  right: LocalWorkflowSnapshot | null | undefined,
): WorkflowLocalDiff {
  const differences: Array<WorkflowDiffEntry> = [];
  const l: LocalWorkflowSnapshot = asRecord(left) ?? {};
  const r: LocalWorkflowSnapshot = asRecord(right) ?? {};

  const lt = asString(l.taskType);
  const rt = asString(r.taskType);
  if (lt !== rt) {
    differences.push({
      category: "taskType",
      change: "changed",
      key: "taskType",
      left: lt === "" ? "（未设）" : lt,
      right: rt === "" ? "（未设）" : rt,
    });
  }

  diffModes(l, r, differences);

  const lIo = ioEntries(l.workflowIO);
  const rIo = ioEntries(r.workflowIO);
  diffIo(lIo, rIo, (e) => ioDirection(e) === "input", "io-param", differences);
  diffIo(lIo, rIo, (e) => ioDirection(e) === "output", "io-wiring", differences);
  // 输入侧的连线绑定差异（节点 id / 类型）也算连线差异
  for (const [key, entry] of lIo) {
    if (ioDirection(entry) !== "input") {
      continue;
    }
    const rEntry = rIo.get(key);
    if (rEntry === undefined) {
      continue;
    }
    const lb = ioNodeBinding(entry);
    const rb = ioNodeBinding(rEntry);
    if (lb !== rb) {
      differences.push({
        category: "io-wiring",
        change: "changed",
        key: `binding:${key}`,
        left: lb,
        right: rb,
      });
    }
  }

  diffParamMap(l.paramMap, r.paramMap, differences);
  diffRaw(l.rawJson, r.rawJson, differences);

  const summary = { ...EMPTY_SUMMARY };
  for (const d of differences) {
    summary[d.category] += 1;
  }
  return { differences, hasDifferences: differences.length > 0, summary };
}
