/**
 * 生视频质检判据（ISSUE #5504 / #5486 G-QA-VID）：只判可量化的读数，
 * 缺读数落「没量到」，不冒充通过也不判失败（与 fetchObjectInfo 的 null 同口径）。
 * 不做视频解码 / 模型推理；外部评测写入 Shot.videoQC 后由这里收口阈值。
 */
import { z } from "zod";

import {
  groupQcReports,
  type QcItem as BaseQcItem,
  type QcQueue,
  type QcReport as BaseQcReport,
} from "./qc-report";

export { hasQcFailure } from "./qc-report";

/** 阈值（可配置的起点；后续进策略层，不在视图里各写一份）。 */
export const VIDEO_QC_THRESHOLDS = {
  distortionMax: 0.1,
  durationToleranceSec: 0.5,
  flickerMax: 0.15,
  identityMin: 0.85,
  lipSyncMin: 0.75,
  motionMin: 0.8,
} as const;

export const videoQcReadingSchema = z.looseObject({
  characterDrift: z.boolean().optional(),
  distortionScore: z.number().min(0).max(1).optional(),
  durationSec: z.number().nonnegative().optional(),
  expectedSec: z.number().nonnegative().optional(),
  firstFrameHashMatches: z.boolean().optional(),
  flickerScore: z.number().min(0).max(1).optional(),
  hasClip: z.boolean().default(false),
  /** 本镜是否带对白音轨（ISSUE #6262）：只有带对白的镜头才要求口型读数。 */
  hasAudio: z.boolean().default(false),
  identityScore: z.number().min(0).max(1).optional(),
  /** 口型与对白对齐分（ISSUE #6262）：外部评测写入，缺项按「没量到」。 */
  lipSyncScore: z.number().min(0).max(1).optional(),
  motionAlignment: z.number().min(0).max(1).optional(),
  reviewIssues: z.array(z.string()).optional(),
  reviewPass: z.boolean().optional(),
  rubricVersion: z.string().optional(),
});
export type VideoQcReading = z.infer<typeof videoQcReadingSchema>;

export type VideoQcCode =
  | "DISTORTION"
  | "DURATION_MISMATCH"
  | "FIRST_FRAME_MISMATCH"
  | "FLICKER"
  | "IDENTITY_DRIFT"
  | "LIP_SYNC_MISMATCH"
  | "MOTION_MISMATCH";

export type QcItem = BaseQcItem<VideoQcCode>;
export type QcReport = BaseQcReport<VideoQcCode>;

const NAMES: Record<QcItem["code"], string> = {
  DISTORTION: "肢体畸变",
  DURATION_MISMATCH: "时长偏差",
  FIRST_FRAME_MISMATCH: "首帧不一致",
  FLICKER: "闪烁异常",
  IDENTITY_DRIFT: "角色身份漂移",
  LIP_SYNC_MISMATCH: "口型与对白",
  MOTION_MISMATCH: "镜头运动不符合度",
};

/** 归一化外部读数：脏值按「没量到」处理，不让坏数据炸掉质检面板。 */
export function normalizeQcReading(raw: unknown): VideoQcReading {
  const parsed = videoQcReadingSchema.safeParse(raw);
  return parsed.success ? parsed.data : { hasAudio: false, hasClip: false };
}

/** 判一份读数；每项缺读数进 unmeasured，不进 items。 */
export function evaluateVideoQc(input: unknown): QcReport {
  const r = normalizeQcReading(input);
  const items: Array<QcItem> = [];
  const unmeasured: Array<string> = [];
  const fail = (code: QcItem["code"], detail: string) => {
    items.push({ code, detail, level: "error" });
  };
  const missing = (code: QcItem["code"]) => {
    unmeasured.push(NAMES[code]);
  };

  if (!r.hasClip) {
    unmeasured.push("片段产出");
  }
  evaluateClipTiming(r, fail, missing);
  evaluateIdentity(r, fail, missing);
  evaluateVisualScores(r, fail, missing);
  return { items, unmeasured };
}

type QcFail = (code: QcItem["code"], detail: string) => void;
type QcMissing = (code: QcItem["code"]) => void;

function evaluateClipTiming(r: VideoQcReading, fail: QcFail, missing: QcMissing): void {
  const duration = r.durationSec;
  const expected = r.expectedSec;
  if (duration === undefined || expected === undefined) {
    missing("DURATION_MISMATCH");
  } else if (Math.abs(duration - expected) > VIDEO_QC_THRESHOLDS.durationToleranceSec) {
    fail("DURATION_MISMATCH", `实测 ${duration}s / 期望 ${expected}s`);
  }

  const firstFrame = r.firstFrameHashMatches;
  if (firstFrame === undefined) {
    missing("FIRST_FRAME_MISMATCH");
  } else if (firstFrame === false) {
    fail("FIRST_FRAME_MISMATCH", "首帧与上一镜尾帧 / 本镜图不一致");
  }
}

function evaluateIdentity(r: VideoQcReading, fail: QcFail, missing: QcMissing): void {
  const identity = r.identityScore;
  if (r.characterDrift === true) {
    fail("IDENTITY_DRIFT", "视频评审判定角色漂移（与生效定妆照不一致）");
  } else if (identity === undefined) {
    missing("IDENTITY_DRIFT");
  } else if (identity < VIDEO_QC_THRESHOLDS.identityMin) {
    fail("IDENTITY_DRIFT", `身份相似度 ${identity} < ${VIDEO_QC_THRESHOLDS.identityMin}`);
  }
}

function evaluateVisualScores(r: VideoQcReading, fail: QcFail, missing: QcMissing): void {
  const flicker = r.flickerScore;
  if (flicker === undefined) {
    missing("FLICKER");
  } else if (flicker > VIDEO_QC_THRESHOLDS.flickerMax) {
    fail("FLICKER", `闪烁分 ${flicker} > ${VIDEO_QC_THRESHOLDS.flickerMax}`);
  }

  const distortion = r.distortionScore;
  if (distortion === undefined) {
    missing("DISTORTION");
  } else if (distortion > VIDEO_QC_THRESHOLDS.distortionMax) {
    fail("DISTORTION", `畸变分 ${distortion} > ${VIDEO_QC_THRESHOLDS.distortionMax}`);
  }

  const motion = r.motionAlignment;
  if (motion === undefined) {
    missing("MOTION_MISMATCH");
  } else if (motion < VIDEO_QC_THRESHOLDS.motionMin) {
    fail("MOTION_MISMATCH", `运动符合度 ${motion} < ${VIDEO_QC_THRESHOLDS.motionMin}`);
  }

  /* 口型与对白（ISSUE #6262）：只有带对白的镜头才要求这一项；没读数落「没量到」，
   * 不拿「没有对白」冒充「口型对齐」。 */
  if (!r.hasAudio) {
    return;
  }
  const lipSync = r.lipSyncScore;
  if (lipSync === undefined) {
    missing("LIP_SYNC_MISMATCH");
  } else if (lipSync < VIDEO_QC_THRESHOLDS.lipSyncMin) {
    fail("LIP_SYNC_MISMATCH", `口型对齐分 ${lipSync} < ${VIDEO_QC_THRESHOLDS.lipSyncMin}`);
  }
}

/** 逐镜汇总返修队列：failed / unmeasured / passed 三档互斥（出口与一致性门禁共用）。 */
export function reworkQueue(
  rows: ReadonlyArray<{ id: string; reading: unknown }>,
): QcQueue<VideoQcCode> {
  return groupQcReports(rows.map((row) => ({ id: row.id, report: evaluateVideoQc(row.reading) })));
}

export type VideoReviewVerdictInput = {
  issues: ReadonlyArray<string>;
  pass: boolean;
  rubricVersion?: string;
  scores?: Readonly<Record<string, { score: number }>>;
};

const DRIFT_PATTERN =
  /角色.{0,12}(?:漂移|不一致|走形|认不出|不再是)|身份.{0,8}漂移|off[- ]?model|character.{0,8}drift/i;

function identityScoreOf(verdict: VideoReviewVerdictInput, characterDrift: boolean): number {
  if (characterDrift) {
    return 0.2;
  }
  const score = verdict.scores?.["characterConsistency"]?.score;
  if (typeof score === "number") {
    if (score >= 4) {
      return score >= 5 ? 1 : 0.9;
    }
    return score >= 3 ? 0.86 : score >= 2 ? 0.5 : 0.2;
  }
  return verdict.pass ? 0.92 : 0.5;
}

/** 视频多模态评审判定 → 既有 G-QA-VID 读数（角色漂移落 IDENTITY_DRIFT 返修队列）。 */
export function videoQcReadingFromReview(
  verdict: VideoReviewVerdictInput,
  existing?: unknown,
): VideoQcReading {
  const base = normalizeQcReading(existing);
  const consistency = verdict.scores?.["characterConsistency"]?.score;
  const characterDrift =
    verdict.issues.some((issue) => DRIFT_PATTERN.test(issue)) ||
    (typeof consistency === "number" && consistency < 3);
  return {
    ...base,
    characterDrift,
    hasClip: true,
    identityScore: identityScoreOf(verdict, characterDrift),
    reviewIssues: [...verdict.issues],
    reviewPass: verdict.pass,
    ...(verdict.rubricVersion === undefined ? {} : { rubricVersion: verdict.rubricVersion }),
  };
}
