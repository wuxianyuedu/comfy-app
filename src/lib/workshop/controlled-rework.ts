/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * 受控返修恢复（ISSUE #5506 / #5486 G-QA-REDO / FR-QA-09 安全形态回归）。
 *
 * 缺口：FR-GN-05 重试改预填、FR-QA-09 蒙版重绘/放大入口随 #4841 退役后，
 * 「局部返修」只剩整段重跑。本模块以**新形态**落地判据与入口，不恢复 #4841 撤掉的旧 UI：
 *
 *  1. **不覆盖原产物**：返修永远产出**新任务** + 新版本；原任务 / 原产物只读，
 *     `planRework` 不改入参，返回结构里 `original` 原样留存；
 *  2. **参数继承 + 显式变更摘要**：从原任务 `workflowSnapshot` 参数快照继承，
 *     仅叠加显式 `overrides`；输出 `changeSummary`（变了什么 / 保留了什么）供人确认；
 *  3. **批量换 seed / 换模型保留约束**：`reseed` / `swap-model` 只动 `seed` / `model`，
 *     构图 / 参考图 / 模式等 `PRESERVED_CONSTRAINT_KEYS` 原样保留；
 *  4. **新任务 vs 变体明确可读**：`form` ∈ `new-task | variant`，
 *     `reworkFormLabel` 在 UI / 导出报告里可读；失败与成功都有可查记录；
 *  5. **可追溯链**：`parentId` 串联原任务 → 返修任务；`traceChain` 还原完整祖先链；
 *  6. **与 G-QA-VER 联动**：`reworkVersionInput` 产出 `appendVersion` 入参，
 *     返修落一个新版本（父 = 原版本），不抹历史。
 *
 * 纯函数：无 React、无 IO。判据收口，不在视图里各写一份。
 */
import {
  appendVersion,
  type ContentKind,
  type ContentVersion,
  type VersionInput,
} from "./content-version";
import { isPlainRecord, isUnknownArray } from "../is-record";
import { compareText } from "../ordered-set";
import { clamp } from "~/lib/clamp";

/** 受控返修动作。 */
export const REWORK_KINDS = ["rerun", "local-redraw", "upscale", "reseed", "swap-model"] as const;
export type ReworkKind = (typeof REWORK_KINDS)[number];

export const REWORK_KIND_LABEL: Record<ReworkKind, string> = {
  rerun: "单镜重跑",
  "local-redraw": "局部重绘",
  upscale: "放大修复",
  reseed: "换 seed 重出",
  "swap-model": "换模型保留构图",
};

/** 返修形态：明确「新任务 vs 原任务变体」，不混读。 */
export const REWORK_FORMS = ["new-task", "variant"] as const;
export type ReworkForm = (typeof REWORK_FORMS)[number];

export const REWORK_FORM_LABEL: Record<ReworkForm, string> = {
  "new-task": "新任务",
  variant: "原任务变体",
};

/** 返修范围。 */
export const REWORK_SCOPES = ["single-shot", "failed-only", "batch"] as const;
export type ReworkScope = (typeof REWORK_SCOPES)[number];

export const REWORK_SCOPE_LABEL: Record<ReworkScope, string> = {
  "single-shot": "单镜重跑",
  "failed-only": "仅重跑失败镜",
  batch: "批量返修",
};

/**
 * 这些参数在批量换 seed / 换模型时**必须保留**（构图 / 参考图 / 模式）。
 * 落到具体快照键上；两边都给就两边都比。`seed` / `model` 不在此列——它们正是批量要换的。
 */
export const PRESERVED_CONSTRAINT_KEYS = [
  "mode",
  "composition",
  "references",
  "referenceImages",
  "reference",
  "shotType",
  "size",
  "aspectRatio",
  "motion",
  "prompt",
  "negativePrompt",
] as const;

/** `kind` → 默认 `form`：局部重绘 / 放大修复以「原任务变体」安全形态提供。 */
export const REWORK_KIND_FORM: Record<ReworkKind, ReworkForm> = {
  rerun: "new-task",
  "local-redraw": "variant",
  upscale: "variant",
  reseed: "new-task",
  "swap-model": "new-task",
};

/** 只有这些参数允许在批量 `reseed` / `swap-model` 里被改，其余变更需显式声明。 */
export const BATCH_OVERRIDABLE_KEYS = ["seed", "model"] as const;

export type ReworkParamSnapshot = Record<string, unknown>;

/** 一次返修的输入。 */
export type ReworkInput = {
  /** 操作者；默认「本机」。 */
  author?: string;
  /** 原 kind（G-QA-VER ContentKind），用于新版本。默认 "shot"。 */
  contentKind?: ContentKind;
  /** 创建时间 ISO；调用方给（纯函数不读时钟）。 */
  createdAt: string;
  /** 原对象身份（不改），用于新版本 entityId。 */
  entityId?: string;
  /** 显式 `form`；缺省按 `REWORK_KIND_FORM`。 */
  form?: ReworkForm;
  /** 返修动作。 */
  kind: ReworkKind;
  /** 新任务 / 新版本 id（调用方给，本模块不造全局 id）。 */
  newTaskId: string;
  newVersionId?: string;
  /** 原任务参数快照（`workflowSnapshot` 摊平后的对象）；无则空。 */
  originalSnapshot?: unknown;
  /** 原任务 id（追溯父）；无任务行时为 null。 */
  originalTaskId?: string | null;
  /** 原版本号（G-QA-VER）；用于新版本父指向。 */
  originalVersion?: number;
  /** 显式变更；只动这些键。 */
  overrides?: ReworkParamSnapshot;
  /** 返修原因（必填，进版本记录 + 变更摘要）。 */
  reason?: string;
  /** 局部重绘区域（矩形，0~1 归一）；仅 `local-redraw` 用，不改原产物。 */
  region?: { height: number; width: number; x: number; y: number };
  /** 范围；缺省 `single-shot`。 */
  scope?: ReworkScope;
  /** 目标镜头 id。 */
  shotId: string;
};

/** 单项变更（从 → 到）。 */
export type ReworkChange = {
  from: unknown;
  key: string;
  to: unknown;
};

/** 变更摘要。 */
export type ReworkChangeSummary = {
  /** 显式变更的项。 */
  changed: Array<ReworkChange>;
  /** 继承且未变的键。 */
  inherited: Array<string>;
  /** 人可读文案（供人确认 + UI / 导出报告）。 */
  lines: Array<string>;
  /** 在批量下被**保留**的约束键（构图 / 参考图 / 模式…）。 */
  preservedConstraints: Array<string>;
};

/** 一条受控返修计划（纯数据；产出新任务，不覆盖原产物）。 */
export type ReworkPlan = {
  changeSummary: ReworkChangeSummary;
  form: ReworkForm;
  formLabel: string;
  formReading: string;
  kind: ReworkKind;
  kindLabel: string;
  /** 新任务 id。 */
  newTaskId: string;
  /** 原快照原样留存（深拷贝，与 `params` 解耦）。 */
  original: ReworkParamSnapshot;
  /** 原任务 id；无则 null。 */
  originalTaskId: string | null;
  /** 继承 + 覆盖后的参数。 */
  params: ReworkParamSnapshot;
  /** 追溯父 = 原任务 id（无则 null）；绝不复用原任务 id 当新任务。 */
  parentId: string | null;
  /** 不覆盖原产物的不变量（恒为 true，供用例断言）。 */
  preservesOriginal: true;
  reason: string;
  /** 局部重绘区域；非 `local-redraw` 或未给为 null。 */
  region: { height: number; width: number; x: number; y: number } | null;
  scope: ReworkScope;
  scopeLabel: string;
  shotId: string;
  /** G-QA-VER：新版本入参（reason 非空）；调用方 `appendVersion`。 */
  versionInput: VersionInput | null;
};

function deepClone<T>(value: T): T {
  // 快照来自 JSON 列 / superjson；`structuredClone` 不改类型、不引入断言。
  if (value === undefined) {
    return value;
  }
  return structuredClone(value);
}

function asSnapshot(raw: unknown): ReworkParamSnapshot {
  if (isPlainRecord(raw)) {
    return deepClone(raw);
  }
  return {};
}

function clamp01(value: number): number {
  // 非有限数按 0 处理；夹取复用 ~/lib/clamp（不手写 Math.min/max）。
  if (!Number.isFinite(value)) {
    return 0;
  }
  return clamp(value, 0, 1);
}

function normalizeRegion(
  region: ReworkInput["region"],
): { height: number; width: number; x: number; y: number } | null {
  if (region === undefined) {
    return null;
  }
  return {
    x: clamp01(region.x),
    y: clamp01(region.y),
    width: clamp01(region.width),
    height: clamp01(region.height),
  };
}

function stableStringify(value: unknown): string {
  if (value === undefined) {
    return "∅";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (isUnknownArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (!isPlainRecord(value)) {
    return "{}";
  }
  const entries = Object.entries(value).sort(([a], [b]) => compareText(a, b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

function sameValue(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

/**
 * 规划一次受控返修。**不改 `input`**，不改 `originalSnapshot`；
 * 产出新任务计划（新 id + parentId），原产物不覆盖。
 */
export function planRework(input: ReworkInput): ReworkPlan {
  const kind = input.kind;
  const original = asSnapshot(input.originalSnapshot);
  const originalSnapshotCopy = deepClone(original);
  const overrides = asSnapshot(input.overrides);

  /* 批量换 seed / 换模型：保留约束。`reseed` 只动 seed；`swap-model` 只动 model；
   * 其它显式 overrides 仍可叠加（调用方负责），但 PRESERVED_CONSTRAINT_KEYS 不得被这两个 kind 悄悄改动。 */
  /* `reseed` / `swap-model` 只动 `seed` / `model`；这两个键不在 PRESERVED_CONSTRAINT_KEYS 里。
   * `reseed` 的新 seed 由调用方在 `overrides.seed` 给；构图 / 参考图 / 模式等原样保留。 */
  const effectiveOverrides: ReworkParamSnapshot = { ...overrides };

  const params: ReworkParamSnapshot = { ...deepClone(original), ...deepClone(effectiveOverrides) };

  const changed: Array<ReworkChange> = [];
  const inherited: Array<string> = [];
  const allKeys = new Set<string>([...Object.keys(original), ...Object.keys(effectiveOverrides)]);
  for (const key of allKeys) {
    const from = original[key];
    const to = params[key];
    if (key in effectiveOverrides && !sameValue(from, to)) {
      changed.push({ key, from: deepClone(from), to: deepClone(to) });
    } else if (key in original && !(key in effectiveOverrides)) {
      inherited.push(key);
    }
  }
  changed.sort((a, b) => compareText(a.key, b.key));
  inherited.sort(compareText);

  const preservedConstraints: Array<string> = [];
  for (const key of PRESERVED_CONSTRAINT_KEYS) {
    if (!(key in params)) {
      continue;
    }
    /* 该约束键未被本次 overrides 触碰，且与原值一致 → 记为已保留。 */
    const untouched = !(key in effectiveOverrides);
    const same = key in original ? sameValue(original[key], params[key]) : true;
    if (untouched && same) {
      preservedConstraints.push(key);
    }
  }

  const kindLabel = REWORK_KIND_LABEL[kind];
  const form: ReworkForm = input.form ?? REWORK_KIND_FORM[kind];
  const formLabel = REWORK_FORM_LABEL[form];
  const scope: ReworkScope = input.scope ?? "single-shot";
  const scopeLabel = REWORK_SCOPE_LABEL[scope];
  const reason = (input.reason ?? "").trim();

  const lines: Array<string> = [];
  lines.push(`${kindLabel} · ${formLabel} · ${scopeLabel}`);
  lines.push(
    `不覆盖原产物；新任务 ${input.newTaskId}${input.originalTaskId ? ` · parentId=${input.originalTaskId}` : ""}`,
  );
  if (changed.length === 0) {
    lines.push("参数无显式变更，全部继承原任务快照");
  } else {
    for (const change of changed) {
      lines.push(
        `变更 ${change.key}: ${stableStringify(change.from)} → ${stableStringify(change.to)}`,
      );
    }
  }
  if (preservedConstraints.length > 0) {
    lines.push(`保留约束：${preservedConstraints.join("、")}`);
  }
  if (kind === "local-redraw") {
    const region = normalizeRegion(input.region);
    lines.push(
      region === null
        ? "局部重绘：未给区域，按整图重出变体"
        : `局部重绘区域 x=${region.x} y=${region.y} w=${region.width} h=${region.height}（归一 0~1，不覆盖原产物）`,
    );
  }
  if (kind === "upscale") {
    lines.push("放大修复：生成放大变体，不覆盖原产物");
  }
  if (reason !== "") {
    lines.push(`原因：${reason}`);
  }

  const region = kind === "local-redraw" ? normalizeRegion(input.region) : null;

  let versionInput: VersionInput | null = null;
  if (input.newVersionId !== undefined && input.newVersionId.trim() !== "") {
    versionInput = {
      author: input.author ?? "本机",
      createdAt: input.createdAt,
      entityId: input.entityId ?? input.shotId,
      id: input.newVersionId,
      kind: input.contentKind ?? "shot",
      ...(input.originalVersion === undefined ? {} : { parentVersion: input.originalVersion }),
      reason: reason === "" ? `${kindLabel}（受控返修）` : reason,
      snapshot: deepClone(params),
    };
  }

  return {
    kind,
    kindLabel,
    form,
    formLabel,
    scope,
    scopeLabel,
    shotId: input.shotId,
    originalTaskId: input.originalTaskId ?? null,
    newTaskId: input.newTaskId,
    parentId: input.originalTaskId ?? null,
    params,
    preservesOriginal: true,
    original: originalSnapshotCopy,
    changeSummary: { changed, inherited, preservedConstraints, lines },
    reason,
    formReading: `${kindLabel} → ${formLabel}`,
    region,
    versionInput,
  };
}

/**
 * 把 `ReworkPlan.versionInput` 摊成 `recordVersion`（content-version-store）入参；
 * 未给 `newVersionId`（versionInput=null）→ null。纯函数；不写库。
 */
export function reworkVersionRecord(plan: ReworkPlan): {
  entityId: string;
  kind: ContentKind;
  parentVersion?: number;
  reason: string;
  snapshot: unknown;
} | null {
  const versionInput = plan.versionInput;
  if (versionInput === null) {
    return null;
  }
  return {
    entityId: versionInput.entityId,
    kind: versionInput.kind,
    ...(versionInput.parentVersion === undefined
      ? {}
      : { parentVersion: versionInput.parentVersion }),
    reason: versionInput.reason,
    snapshot: versionInput.snapshot,
  };
}

/**
 * 把 `ReworkPlan` 落成新版本（复用 `appendVersion`）；不改原版本栈，不抹历史。
 * `versionInput` 为 null（未给 newVersionId）或 appendVersion 判据不通过 → 原样返回入参副本。
 */
export function appendReworkVersion(
  versions: ReadonlyArray<ContentVersion>,
  plan: ReworkPlan,
): Array<ContentVersion> {
  if (plan.versionInput === null) {
    return [...versions];
  }
  return appendVersion(versions, plan.versionInput) ?? [...versions];
}

/** 任务追溯最小形状。 */
export type ReworkTaskRef = {
  id: string;
  /** 返修动作；原任务为 null。 */
  kind?: ReworkKind | null;
  /** 是否成功；失败与成功都有可查记录。 */
  ok?: boolean;
  /** 追溯父（原任务 id）；根任务 null。 */
  parentId?: string | null;
};

/**
 * 还原 parentId 追溯链（从给定任务回到根），返回 **根→…→自身** 顺序。
 * 防环；找不到父即止；不改入参。
 */
export function traceChain(
  tasks: ReadonlyArray<ReworkTaskRef>,
  taskId: string,
): Array<ReworkTaskRef> {
  const byId = new Map<string, ReworkTaskRef>();
  for (const task of tasks) {
    byId.set(task.id, task);
  }
  const chain: Array<ReworkTaskRef> = [];
  const seen = new Set<string>();
  let current = byId.get(taskId);
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    const parentId = current.parentId ?? null;
    current = parentId === null ? undefined : byId.get(parentId);
  }
  return chain.reverse();
}

/** 受控返修导出条目。 */
export type ReworkExportRow = {
  changedKeys: Array<string>;
  form: ReworkForm;
  formLabel: string;
  kind: ReworkKind;
  kindLabel: string;
  newTaskId: string;
  originalTaskId: string | null;
  parentId: string | null;
  preservedConstraints: Array<string>;
  preservesOriginal: true;
  reason: string;
  scope: ReworkScope;
  scopeLabel: string;
  shotId: string;
  summary: Array<string>;
};

/** 把 `ReworkPlan` 摊成导出行（JSON / CSV 共用同一份数据）。 */
export function reworkExportRow(plan: ReworkPlan): ReworkExportRow {
  return {
    shotId: plan.shotId,
    kind: plan.kind,
    kindLabel: plan.kindLabel,
    form: plan.form,
    formLabel: plan.formLabel,
    scope: plan.scope,
    scopeLabel: plan.scopeLabel,
    originalTaskId: plan.originalTaskId,
    newTaskId: plan.newTaskId,
    parentId: plan.parentId,
    preservesOriginal: plan.preservesOriginal,
    changedKeys: plan.changeSummary.changed.map((change) => change.key),
    preservedConstraints: [...plan.changeSummary.preservedConstraints],
    summary: [...plan.changeSummary.lines],
    reason: plan.reason,
  };
}

const CSV_COLUMNS: Array<keyof ReworkExportRow> = [
  "shotId",
  "kind",
  "kindLabel",
  "form",
  "formLabel",
  "scope",
  "scopeLabel",
  "originalTaskId",
  "newTaskId",
  "parentId",
  "preservesOriginal",
  "changedKeys",
  "preservedConstraints",
  "reason",
];

function csvText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (isUnknownArray(value)) {
    return value.map(csvText).join("|");
  }
  return stableStringify(value);
}

function csvCell(value: unknown): string {
  const text = csvText(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

/** 返修链导出 CSV（与 `reworkExportRows` 同源）。 */
export function reworkExportCsv(rows: ReadonlyArray<ReworkExportRow>): string {
  const header = CSV_COLUMNS.join(",");
  const body = rows.map((row) => CSV_COLUMNS.map((column) => csvCell(row[column])).join(","));
  return [header, ...body].join("\n");
}

/** 返修链导出 JSON。 */
export function reworkExportJson(rows: ReadonlyArray<ReworkExportRow>): string {
  return JSON.stringify(rows, null, 2);
}

/** 批量计划的导出行。 */
export function reworkExportRows(plans: ReadonlyArray<ReworkPlan>): Array<ReworkExportRow> {
  return plans.map(reworkExportRow);
}

/* ── 返修目标选择（与 G-QA-VID 返修队列同口径，不另造第二套判据）──────────── */

/** 可返修镜头最小形状。 */
export type ReworkShotInput = {
  /** 镜头是否失败 / 质检不过。 */
  failed?: boolean;
  id: string;
};

/**
 * 按范围选返修目标：
 *  - `single-shot`：仅 `shotId`；
 *  - `failed-only`：只取 `failed` 的镜（仅重跑失败镜）；
 *  - `batch`：全部。
 * 不改入参，返回 id 列表。
 */
export function selectReworkTargets(
  scope: ReworkScope,
  shots: ReadonlyArray<ReworkShotInput>,
  shotId?: string,
): Array<string> {
  if (scope === "single-shot") {
    return shotId === undefined ? [] : shots.some((shot) => shot.id === shotId) ? [shotId] : [];
  }
  if (scope === "failed-only") {
    return shots.filter((shot) => shot.failed === true).map((shot) => shot.id);
  }
  return shots.map((shot) => shot.id);
}

/** 批量换 seed / 换模型的约束核对：原快照与新参数在 PRESERVED_CONSTRAINT_KEYS 上必须一致。 */
export function preservedConstraintsIntact(original: unknown, next: unknown): boolean {
  const before = asSnapshot(original);
  const after = asSnapshot(next);
  for (const key of PRESERVED_CONSTRAINT_KEYS) {
    if (!(key in before)) {
      continue;
    }
    if (!(key in after)) {
      return false;
    }
    if (!sameValue(before[key], after[key])) {
      return false;
    }
  }
  return true;
}

/** 校验一次 `reseed` / `swap-model` 没有悄悄改动被保留约束（供用例 / 调用方二次核对）。 */
export function batchChangeOnlyTouches(
  original: unknown,
  next: unknown,
  allowedKeys: ReadonlyArray<string> = BATCH_OVERRIDABLE_KEYS,
): boolean {
  const before = asSnapshot(original);
  const after = asSnapshot(next);
  const keys = new Set<string>([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (sameValue(before[key], after[key])) {
      continue;
    }
    if (!allowedKeys.includes(key)) {
      return false;
    }
  }
  return true;
}

/** 返修 kind 是否以「原任务变体」安全形态提供（局部重绘 / 放大修复）。 */
export function reworkFormOf(kind: ReworkKind): ReworkForm {
  return REWORK_KIND_FORM[kind];
}

export function reworkKindLabel(kind: ReworkKind): string {
  return REWORK_KIND_LABEL[kind];
}

export function reworkFormLabel(form: ReworkForm): string {
  return REWORK_FORM_LABEL[form];
}
export function reworkScopeLabel(scope: ReworkScope): string {
  return REWORK_SCOPE_LABEL[scope];
}
