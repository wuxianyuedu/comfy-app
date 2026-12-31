import type { ContentKind, VersionInput } from "./content-version";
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
  "cameraAngle",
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
  originalVersion?: number | undefined;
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

export function deepClone<T>(value: T): T {
  // 快照来自 JSON 列 / superjson；`structuredClone` 不改类型、不引入断言。
  if (value === undefined) {
    return value;
  }
  return structuredClone(value);
}

export function asSnapshot(raw: unknown): ReworkParamSnapshot {
  if (isPlainRecord(raw)) {
    return deepClone(raw);
  }
  return {};
}

export function clamp01(value: number): number {
  // 非有限数按 0 处理；夹取复用 ~/lib/clamp（不手写 Math.min/max）。
  if (!Number.isFinite(value)) {
    return 0;
  }
  return clamp(value, 0, 1);
}

export function normalizeRegion(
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

export function stableStringify(value: unknown): string {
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

export function sameValue(a: unknown, b: unknown): boolean {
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
