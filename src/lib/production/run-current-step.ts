/**
 * run 的触发来源与「当前正在执行」活性状态（FR-AG-05 / 真实运行可见性）。
 *
 * 从 run-types.ts 拆出：让 run-types 收缩棘轮回到基线内，同时保持类型/解析单一事实源。
 */

import { asRecord } from "~/lib/is-record";

/** run 的触发来源：界面 / CLI / MCP。外部驱动时界面据此标注「谁在操作」。 */
export const RUN_SOURCES = ["ui", "cli", "mcp"] as const;
export type RunSource = (typeof RUN_SOURCES)[number];

const RUN_SOURCE_SET = new Set<string>(RUN_SOURCES);

/** 外部 JSON → 触发来源；不是已知取值 → false。 */
export function isRunSource(value: unknown): value is RunSource {
  return typeof value === "string" && RUN_SOURCE_SET.has(value);
}

/** 长步骤的进度（可选）：done/total + 单位（如「镜」）。 */
export type RunStepProgress = {
  done: number;
  total: number;
  /** 计数单位的人读名（默认「项」）。 */
  unit?: string;
};

/**
 * 「当前正在执行」的活性状态：动作开始前写入，完成/失败/暂停时清空。
 * 与 log（事后）互补——长步骤期间 log 不追加，而 currentStep 让界面知道 AI 正在做什么。
 */
export type RunCurrentStep = {
  /** 可选补充说明（如「第 2/6 镜」）。 */
  detail?: string;
  /** 动作 kind，与 RunStep.kind 同词表。 */
  kind: string;
  /** 人读标题（「正在逐镜生图」）。 */
  label: string;
  /** 可选进度（逐镜生图/视频等）。 */
  progress?: RunStepProgress | null;
  /** 开始时间（ISO）。 */
  startedAt: string;
};

export function parseRunCurrentStep(raw: unknown): RunCurrentStep | null {
  const rec = asRecord(raw);
  if (!rec || typeof rec["kind"] !== "string" || typeof rec["label"] !== "string") {
    return null;
  }
  const startedAt = typeof rec["startedAt"] === "string" ? rec["startedAt"] : "";
  if (!startedAt) {
    return null;
  }
  const progressRec = asRecord(rec["progress"]);
  const progress =
    progressRec &&
    typeof progressRec["done"] === "number" &&
    Number.isFinite(progressRec["done"]) &&
    typeof progressRec["total"] === "number" &&
    Number.isFinite(progressRec["total"])
      ? {
          done: progressRec["done"],
          total: progressRec["total"],
          ...(typeof progressRec["unit"] === "string" && progressRec["unit"]
            ? { unit: progressRec["unit"] }
            : {}),
        }
      : null;
  return {
    kind: rec["kind"],
    label: rec["label"],
    startedAt,
    progress,
    ...(typeof rec["detail"] === "string" && rec["detail"] ? { detail: rec["detail"] } : {}),
  };
}

/** 归一化 run 的来源与活性状态（running 才保留 currentStep）。 */
export function parseRunActiveFields(
  obj: Record<string, unknown>,
  status: string,
): {
  currentStep: RunCurrentStep | null;
  liveActivity: RunLiveActivity | null;
  source: RunSource | null;
} {
  return {
    currentStep: status === "running" ? parseRunCurrentStep(obj["currentStep"]) : null,
    liveActivity: parseRunLiveActivity(obj["liveActivity"]),
    source: isRunSource(obj["source"]) ? obj["source"] : null,
  };
}

/** 宽容解析一个 id → 有限数字 的映射（rev 快照类字段共用）；非对象 / 非法值丢弃。 */
export function parseRevMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const source = asRecord(raw);
  if (!source) {
    return out;
  }
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * 剧本指纹（轻量 djb2 十六进制，纯 JS、无 Node 依赖——本文件同时被客户端消费）：
 * 只用于「变没变」的相等比较，不追求防碰撞加密强度。
 */
export function scriptDigestOf(markdown: string): string {
  let hash = 5381;
  for (let i = 0; i < markdown.length; i++) {
    hash = ((hash << 5) + hash + markdown.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** MCP/CLI 分阶段工具的轻量活性上报（不改 run.status，仅用于界面可见）。 */
export type RunLiveActivity = {
  currentStep: RunCurrentStep;
  source: RunSource;
};

export function parseRunLiveActivity(raw: unknown): RunLiveActivity | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const source = isRunSource(rec["source"]) ? rec["source"] : null;
  const currentStep = parseRunCurrentStep(rec["currentStep"]);
  if (!source || !currentStep) {
    return null;
  }
  return { source, currentStep };
}
