/**
 * 生视频质检判据（ISSUE #5504 / #5486 G-QA-VID）：只判可量化的读数，
 * 缺读数落「没量到」，不冒充通过也不判失败（与 fetchObjectInfo 的 null 同口径）。
 * 不做视频解码 / 模型推理；外部评测写入 Shot.videoQC 后由这里收口阈值。
 */
import { z } from "zod";

/** 阈值（可配置的起点；后续进策略层，不在视图里各写一份）。 */
export const VIDEO_QC_THRESHOLDS = {
  distortionMax: 0.1,
  durationToleranceSec: 0.5,
  flickerMax: 0.15,
  identityMin: 0.85,
  motionMin: 0.8,
} as const;

export const videoQcReadingSchema = z.looseObject({
  distortionScore: z.number().min(0).max(1).optional(),
  durationSec: z.number().nonnegative().optional(),
  expectedSec: z.number().nonnegative().optional(),
  firstFrameHashMatches: z.boolean().optional(),
  flickerScore: z.number().min(0).max(1).optional(),
  hasClip: z.boolean().default(false),
  identityScore: z.number().min(0).max(1).optional(),
  motionAlignment: z.number().min(0).max(1).optional(),
});
export type VideoQcReading = z.infer<typeof videoQcReadingSchema>;

export type QcItem = {
  code:
    | "DISTORTION"
    | "DURATION_MISMATCH"
    | "FIRST_FRAME_MISMATCH"
    | "FLICKER"
    | "IDENTITY_DRIFT"
    | "MOTION_MISMATCH";
  detail: string;
  level: "error";
};

export type QcReport = {
  items: Array<QcItem>;
  /** 没量到的项：既不绿灯也不红灯，给可读出口让人去补评测。 */
  unmeasured: Array<string>;
};

const NAMES: Record<QcItem["code"], string> = {
  DISTORTION: "肢体畸变",
  DURATION_MISMATCH: "时长偏差",
  FIRST_FRAME_MISMATCH: "首帧不一致",
  FLICKER: "闪烁异常",
  IDENTITY_DRIFT: "角色身份漂移",
  MOTION_MISMATCH: "镜头运动不符合度",
};

/** 归一化外部读数：脏值按「没量到」处理，不让坏数据炸掉质检面板。 */
export function normalizeQcReading(raw: unknown): VideoQcReading {
  const parsed = videoQcReadingSchema.safeParse(raw);
  return parsed.success ? parsed.data : { hasClip: false };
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

  const identity = r.identityScore;
  if (identity === undefined) {
    missing("IDENTITY_DRIFT");
  } else if (identity < VIDEO_QC_THRESHOLDS.identityMin) {
    fail("IDENTITY_DRIFT", `身份相似度 ${identity} < ${VIDEO_QC_THRESHOLDS.identityMin}`);
  }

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

  return { items, unmeasured };
}

/** 有失败项才算不过；只有「没量到」时不阻断，但要给人补评测的出口。 */
export function hasQcFailure(report: QcReport): boolean {
  return report.items.length > 0;
}

/** 逐镜汇总返修队列：failed / unmeasured / passed 三档互斥。 */
export function reworkQueue(rows: ReadonlyArray<{ id: string; reading: unknown }>): {
  failed: Array<{ codes: Array<QcItem["code"]>; shotId: string }>;
  passed: Array<string>;
  unmeasured: Array<string>;
} {
  const failed: Array<{ codes: Array<QcItem["code"]>; shotId: string }> = [];
  const unmeasured: Array<string> = [];
  const passed: Array<string> = [];
  for (const row of rows) {
    const report = evaluateVideoQc(row.reading);
    if (hasQcFailure(report)) {
      failed.push({ codes: report.items.map((item) => item.code), shotId: row.id });
    } else if (report.unmeasured.length > 0) {
      unmeasured.push(row.id);
    } else {
      passed.push(row.id);
    }
  }
  return { failed, passed, unmeasured };
}
