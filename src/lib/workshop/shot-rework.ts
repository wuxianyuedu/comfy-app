/**
 * 镜头定稿图的带修改重跑（FR-QA-09）：局部重绘与放大。
 *
 * 纯函数层：判定哪些工作流能承接某个返修动作、把框选区域折算成蒙版像素矩形、
 * 组装新任务的追溯与蒙版参数、维护镜头上的返修历史。IO / 上传 / 任务观察都在 hook。
 */
export const SHOT_REWORK_KINDS = ["local-redraw", "upscale"] as const;
export type ShotReworkKind = (typeof SHOT_REWORK_KINDS)[number];

export const SHOT_UPSCALE_FACTORS = [2, 4] as const;
export type ShotUpscaleFactor = (typeof SHOT_UPSCALE_FACTORS)[number];

export const SHOT_REWORK_MODE: Record<ShotReworkKind, string> = {
  "local-redraw": "Inpaint",
  upscale: "Upscale",
};

export const SHOT_REWORK_LABEL: Record<ShotReworkKind, string> = {
  "local-redraw": "局部重绘",
  upscale: "放大",
};

export type ShotReworkWorkflowLike = {
  category?: string;
  id: string;
  modes: ReadonlyArray<string>;
  name: string;
  taskType?: string;
};

/** 归一 0~1 的矩形区域（与画布框选组件同形，lib 不反向依赖视图层）。 */
export type ShotReworkRegion = { height: number; width: number; x: number; y: number };

export type ShotReworkHistoryEntry = {
  kind: ShotReworkKind;
  mask?: string | undefined;
  maskRegion?: ShotReworkRegion | undefined;
  parentTaskId: string;
  prompt?: string | undefined;
  resultImage?: string | undefined;
  sourceImage?: string;
  taskId?: string;
  upscaleFactor?: ShotUpscaleFactor;
};

/** 模式码判据只认工作流库声明（modes / taskType），不从内容类别反推。 */
export function workflowSupportsReworkMode(
  workflow: Pick<ShotReworkWorkflowLike, "modes" | "taskType">,
  kind: ShotReworkKind,
): boolean {
  const mode = SHOT_REWORK_MODE[kind];
  return workflow.modes.includes(mode) || workflow.taskType === mode;
}

/** 工作流库里能承接该返修动作的图片工作流（保持库内顺序）。 */
export function workflowsForShotRework<T extends ShotReworkWorkflowLike>(
  workflows: ReadonlyArray<T>,
  kind: ShotReworkKind,
): Array<T> {
  return workflows.filter(
    (workflow) =>
      (workflow.category === undefined || workflow.category === "image") &&
      workflowSupportsReworkMode(workflow, kind),
  );
}

export function isShotUpscaleFactor(value: unknown): value is ShotUpscaleFactor {
  return (SHOT_UPSCALE_FACTORS as ReadonlyArray<unknown>).includes(value);
}

/** 区域框选是否足够大（过小的拖拽视为误触，不提交返修）。 */
export function isUsableReworkRegion(region: ShotReworkRegion | null | undefined): boolean {
  if (region === null || region === undefined) {
    return false;
  }
  return (
    Number.isFinite(region.x) &&
    Number.isFinite(region.y) &&
    Number.isFinite(region.width) &&
    Number.isFinite(region.height) &&
    region.width > 0.005 &&
    region.height > 0.005
  );
}

import { clamp } from "~/lib/clamp";

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return clamp(value, 0, 1);
}

/** 归一区域 → 蒙版图上的像素矩形（白色重绘区，其余为黑色）。 */
export function maskPixelRect(
  region: ShotReworkRegion,
  width: number,
  height: number,
): { height: number; width: number; x: number; y: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const x = Math.min(w - 1, Math.round(clamp01(region.x) * w));
  const y = Math.min(h - 1, Math.round(clamp01(region.y) * h));
  const rw = Math.max(1, Math.min(w - x, Math.round(clamp01(region.width) * w)));
  const rh = Math.max(1, Math.min(h - y, Math.round(clamp01(region.height) * h)));
  return { height: rh, width: rw, x, y };
}

/** 返修任务入参里与追溯 / 蒙版 / 放大倍率相关的那几格（合并进 GenerateInput）。 */
export type ShotReworkTraceInput = {
  mask?: string;
  maskRegion?: ShotReworkRegion;
  parentId: string;
  reworkKind: ShotReworkKind;
  sourceImage: string;
  upscaleFactor?: ShotUpscaleFactor;
};

export function buildShotReworkTraceInput(args: {
  kind: ShotReworkKind;
  mask?: string | null;
  maskRegion?: ShotReworkRegion | null;
  originalTaskId: string;
  sourceImage: string;
  upscaleFactor?: ShotUpscaleFactor | null;
}): ShotReworkTraceInput {
  const base: ShotReworkTraceInput = {
    parentId: args.originalTaskId,
    reworkKind: args.kind,
    sourceImage: args.sourceImage,
  };
  if (args.kind === "local-redraw") {
    if (args.mask !== undefined && args.mask !== null && args.mask !== "") {
      base.mask = args.mask;
    }
    if (args.maskRegion !== undefined && args.maskRegion !== null) {
      base.maskRegion = args.maskRegion;
    }
    return base;
  }
  if (isShotUpscaleFactor(args.upscaleFactor)) {
    base.upscaleFactor = args.upscaleFactor;
  }
  return base;
}

/** 追加一条返修历史，保留最近 50 条（新的在前）。 */
export function appendShotReworkHistory(
  history: ReadonlyArray<ShotReworkHistoryEntry> | undefined,
  entry: ShotReworkHistoryEntry,
): Array<ShotReworkHistoryEntry> {
  const previous = history ?? [];
  return [entry, ...previous].slice(0, 50);
}

/** 返修历史的一行可读文案（界面 / 交付报告共用）。 */
export function shotReworkEntryLabel(entry: ShotReworkHistoryEntry): string {
  if (entry.kind === "upscale") {
    return `${SHOT_REWORK_LABEL[entry.kind]} ${entry.upscaleFactor ?? 2}×`;
  }
  const region = entry.maskRegion;
  const where =
    region === undefined
      ? ""
      : ` · 区域 ${Math.round(region.x * 100)}%,${Math.round(region.y * 100)}% ${Math.round(region.width * 100)}%×${Math.round(region.height * 100)}%`;
  return `${SHOT_REWORK_LABEL[entry.kind]}${where}`;
}

/** 从契约里找可承接蒙版的图片型自定义口（作者把蒙版线连到哪个自定义口）。 */
export function maskCustomInputIdOf(
  contract:
    | {
        customInputs?: ReadonlyArray<{ id: string; kind: string; label?: string }>;
        inputs: ReadonlyArray<string>;
      }
    | null
    | undefined,
): string | null {
  if (contract === null || contract === undefined) {
    return null;
  }
  const custom = contract.customInputs ?? [];
  const declared = new Set(contract.inputs);
  for (const input of custom) {
    if (input.kind !== "image" || !declared.has(input.id)) {
      continue;
    }
    const label = `${input.label ?? ""} ${input.id}`.toLowerCase();
    if (label.includes("mask") || label.includes("蒙版")) {
      return input.id;
    }
  }
  for (const input of custom) {
    if (input.kind === "image" && declared.has(input.id)) {
      return input.id;
    }
  }
  return null;
}
