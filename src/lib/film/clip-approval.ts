/**
 * 片段级审批决定（FR-AG-02）：成片镜头 params 里的 `clipDecision` 单一口径。
 *
 * 为什么不新增表列：视频片段决定随镜头 params 一起读写（与 videoError / videoVia 同处），
 * 避免为三态字段触发一次 schema 迁移；读写仍只走本文件这一份判据。
 */
import { asRecord } from "~/lib/is-record";

export const CLIP_DECISIONS = ["pending", "approved", "rejected"] as const;

export type ClipDecision = (typeof CLIP_DECISIONS)[number];

export type ClipDecisionState = {
  decision: ClipDecision;
  reason: string;
};

export const CLIP_DECISION_KEY = "clipDecision";
export const CLIP_REJECT_REASON_KEY = "clipRejectReason";

function isClipDecision(value: unknown): value is ClipDecision {
  return value === "pending" || value === "approved" || value === "rejected";
}

/** 从成片镜头 params 读取片段决定；缺省 / 脏值回落 pending（默认未审批）。 */
export function readClipDecision(params: unknown): ClipDecisionState {
  const rec = asRecord(params);
  if (!rec) {
    return { decision: "pending", reason: "" };
  }
  return {
    decision: isClipDecision(rec[CLIP_DECISION_KEY]) ? rec[CLIP_DECISION_KEY] : "pending",
    reason: typeof rec[CLIP_REJECT_REASON_KEY] === "string" ? rec[CLIP_REJECT_REASON_KEY] : "",
  };
}

/** 写回成片镜头 params 的补丁（批准时清空驳回理由）。 */
export function clipDecisionPatch(decision: ClipDecision, reason = ""): Record<string, unknown> {
  return {
    [CLIP_DECISION_KEY]: decision,
    [CLIP_REJECT_REASON_KEY]: decision === "rejected" ? reason.trim().slice(0, 500) : "",
  };
}

/** 归一 run 上持久化的片段决定表；未知键 / 脏项丢弃。 */
export function normalizeClipDecisions(raw: unknown): Record<string, ClipDecisionState> {
  const rawRec = asRecord(raw);
  if (!rawRec) {
    return {};
  }
  const out: Record<string, ClipDecisionState> = {};
  for (const [id, value] of Object.entries(rawRec)) {
    if (id === "") {
      continue;
    }
    const rec = asRecord(value);
    if (!rec || !isClipDecision(rec["decision"])) {
      continue;
    }
    out[id] = {
      decision: rec["decision"],
      reason: typeof rec["reason"] === "string" ? rec["reason"] : "",
    };
  }
  return out;
}
