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
import { appendVersion, type ContentKind, type ContentVersion } from "./content-version";
import { isUnknownArray } from "../is-record";
import type { ReworkKind, ReworkForm, ReworkScope, ReworkPlan } from "./controlled-rework-parts";
import {
  REWORK_KIND_LABEL,
  REWORK_FORM_LABEL,
  REWORK_SCOPE_LABEL,
  PRESERVED_CONSTRAINT_KEYS,
  REWORK_KIND_FORM,
  asSnapshot,
  stableStringify,
  sameValue,
} from "./controlled-rework-parts";

export type {
  ReworkParamSnapshot,
  ReworkInput,
  ReworkChange,
  ReworkChangeSummary,
} from "./controlled-rework-parts";
export { REWORK_KINDS, REWORK_FORMS, REWORK_SCOPES, planRework } from "./controlled-rework-parts";
export type { ReworkKind, ReworkForm, ReworkScope, ReworkPlan };
export {
  REWORK_KIND_LABEL,
  REWORK_FORM_LABEL,
  REWORK_SCOPE_LABEL,
  PRESERVED_CONSTRAINT_KEYS,
  REWORK_KIND_FORM,
};

/** 只有这些参数允许在批量 `reseed` / `swap-model` 里被改，其余变更需显式声明。 */
export const BATCH_OVERRIDABLE_KEYS = ["seed", "model"] as const;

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
