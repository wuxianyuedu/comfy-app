/**
 * 镜头级评审的纯判据与数据形状（ISSUE #5502 / #5486 G-QA-REJ）。
 *
 * 只回答「一条批注该记什么、驳回缺不缺原因、报告怎么汇总」——不碰网络、不碰
 * React。`Shot.approved` 仍是正式生图的唯一拦截判据；这里的 verdict 是人的
 * 终审结论，驳回/返修会同时把 approved 置 false，批准才置 true（#5216 口径不变）。
 */
import { z } from "zod";

/** 驳回原因模板：可配置的起点，先固化在代码里，后续再走配置层。 */
export const REJECTION_REASONS = [
  { code: "consistency", label: "角色/场景一致性" },
  { code: "composition", label: "构图与景别" },
  { code: "motion", label: "动作与镜头运动" },
  { code: "lip", label: "口型与对白" },
  { code: "duration", label: "时长与节奏" },
  { code: "other", label: "其它" },
] as const;

export type RejectionReasonCode = (typeof REJECTION_REASONS)[number]["code"];

export const SHOT_REVIEW_VERDICTS = ["pending", "approved", "rejected", "rework"] as const;
export type ShotReviewVerdict = (typeof SHOT_REVIEW_VERDICTS)[number];

export const VERDICT_LABEL: Record<ShotReviewVerdict, string> = {
  approved: "通过",
  pending: "待审",
  rejected: "驳回",
  rework: "返修",
};

const regionSchema = z.looseObject({
  h: z.number().positive(),
  w: z.number().positive(),
  x: z.number(),
  y: z.number(),
});

/** 批注锚点：帧号 / 时间码 / 画面区域 / 台词，四者可任意组合。 */
export const reviewAnchorSchema = z.looseObject({
  dialogue: z.string().optional(),
  frame: z.number().int().nonnegative().optional(),
  region: regionSchema.optional(),
  timecode: z.string().optional(),
});
export type ReviewAnchor = z.infer<typeof reviewAnchorSchema>;

export const shotAnnotationSchema = z.looseObject({
  anchor: reviewAnchorSchema.default({}),
  assignee: z.string().optional(),
  author: z.string().default("本机"),
  body: z.string(),
  createdAt: z.string(),
  id: z.string(),
  reasonCode: z.string().optional(),
  status: z.enum(["open", "resolved"]).default("open"),
});
export type ShotAnnotation = z.infer<typeof shotAnnotationSchema>;

/** 一条镜头的完整评审记录；annotations 按创建顺序保存。 */
export const shotReviewSchema = z.looseObject({
  annotations: z.array(shotAnnotationSchema).default([]),
  decidedAt: z.string().optional(),
  decidedBy: z.string().optional(),
  reason: z.string().optional(),
  reasonCode: z.string().optional(),
  verdict: z.enum(SHOT_REVIEW_VERDICTS).default("pending"),
  versionId: z.string().optional(),
});
export type ShotReviewRecord = z.infer<typeof shotReviewSchema>;

/** 空评审：缺省镜头读出来就是「待审、无批注」，不制造第三种状态。 */
export function emptyShotReview(): ShotReviewRecord {
  return shotReviewSchema.parse({});
}

/** 宽容读取：脏值一律归到空评审，不让一条坏记录炸掉整张分镜表。 */
export function normalizeShotReview(raw: unknown): ShotReviewRecord {
  const parsed = shotReviewSchema.safeParse(raw);
  return parsed.success ? parsed.data : emptyShotReview();
}

/** 锚点是否带可读定位（至少一个字段）；空锚点 = 普通文字批注，也允许。 */
export function hasAnchor(anchor: ReviewAnchor): boolean {
  return (
    anchor.frame !== undefined ||
    (typeof anchor.timecode === "string" && anchor.timecode.trim() !== "") ||
    anchor.region !== undefined ||
    (typeof anchor.dialogue === "string" && anchor.dialogue.trim() !== "")
  );
}

/** 新增批注：不改原对象；id / createdAt 由调用方给（纯函数不读时钟）。 */
export function addAnnotation(
  review: ShotReviewRecord,
  annotation: ShotAnnotation,
): ShotReviewRecord {
  if (annotation.body.trim() === "") {
    return review;
  }
  return { ...review, annotations: [...review.annotations, annotation] };
}

/** 关闭 / 重开一条批注；找不到 id 原样返回。 */
export function setAnnotationStatus(
  review: ShotReviewRecord,
  id: string,
  status: ShotAnnotation["status"],
): ShotReviewRecord {
  if (!review.annotations.some((item) => item.id === id)) {
    return review;
  }
  return {
    ...review,
    annotations: review.annotations.map((item) => (item.id === id ? { ...item, status } : item)),
  };
}

/**
 * 终审写入：驳回 / 返修必须给原因模板 + 必填说明；通过不需要原因。
 * 返回 null 表示判据不通过（调用方据此给可读提示），不抛异常。
 */
export function decideShot(
  review: ShotReviewRecord,
  input: {
    decidedAt: string;
    decidedBy: string;
    reason?: string | undefined;
    reasonCode?: string | undefined;
    verdict: ShotReviewVerdict;
    versionId?: string | undefined;
  },
): ShotReviewRecord | null {
  if (input.verdict === "pending") {
    return null;
  }
  if (input.verdict !== "approved") {
    const code = input.reasonCode?.trim() ?? "";
    const reason = input.reason?.trim() ?? "";
    if (!REJECTION_REASONS.some((item) => item.code === code) || reason === "") {
      return null;
    }
  }
  return {
    ...review,
    decidedAt: input.decidedAt,
    decidedBy: input.decidedBy,
    reason: input.verdict === "approved" ? undefined : input.reason?.trim(),
    reasonCode: input.verdict === "approved" ? undefined : input.reasonCode,
    verdict: input.verdict,
    ...(input.versionId === undefined ? {} : { versionId: input.versionId }),
  };
}

/** 评审 → Shot.approved：驳回/返修 false、通过 true、待审保留原值。 */
export function approvedOfVerdict(
  verdict: ShotReviewVerdict,
  previous: boolean | undefined,
): boolean | undefined {
  if (verdict === "approved") {
    return true;
  }
  if (verdict === "pending") {
    return previous;
  }
  return false;
}

/** 写回镜头数组：只替换命中镜头，不改原对象；找不到 id 原样返回。 */
export function applyShotReview<T extends { approved?: boolean; id: string; review?: unknown }>(
  shots: ReadonlyArray<T>,
  shotId: string,
  review: ShotReviewRecord,
): Array<T> {
  if (!shots.some((shot) => shot.id === shotId)) {
    return [...shots];
  }
  return shots.map((shot) =>
    shot.id === shotId
      ? {
          ...shot,
          approved: approvedOfVerdict(review.verdict, shot.approved),
          review,
        }
      : shot,
  );
}

/** 待办：未关闭的批注数；用于看板/报告计数，不在视图里另算一遍。 */
export function openAnnotationCount(review: ShotReviewRecord): number {
  return review.annotations.filter((item) => item.status === "open").length;
}

/**
 * 导出评审报告（CSV，含表头）：一行一镜，带结论、原因、未决批注数。
 * 锚点明细仍留在评审记录里，报告只给可定位的摘要（避免把整段台词塞进 CSV）。
 */
export function reviewReportCsv(rows: ReadonlyArray<{ id: string; review?: unknown }>): string {
  const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const lines = ["镜头,结论,原因分类,原因,未决批注"];
  for (const row of rows) {
    const review = normalizeShotReview(row.review);
    lines.push(
      [
        row.id,
        VERDICT_LABEL[review.verdict],
        REJECTION_REASONS.find((item) => item.code === review.reasonCode)?.label ?? "",
        review.reason ?? "",
        String(openAnnotationCount(review)),
      ]
        .map(escape)
        .join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
