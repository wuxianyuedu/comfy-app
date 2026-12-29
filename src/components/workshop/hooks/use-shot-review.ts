"use client";

// 帧级评审的 controller（规范 17 §17.2 第②层）：state + 写回，判据全在
// `~/lib/workshop/shot-review`，视图只消费这里暴露的数据与动作。

import { useCallback, useMemo } from "react";

import {
  addAnnotation,
  applyShotReview,
  decideShot,
  emptyShotReview,
  normalizeShotReview,
  REJECTION_REASONS,
  reviewReportCsv,
  setAnnotationStatus,
  type ShotAnnotation,
  type ShotReviewVerdict,
} from "~/lib/workshop/shot-review";
import { nextId } from "~/lib/unique-id";
import type { Shot } from "~/lib/workshop/types";
import { shotApprovalShapeOf } from "../shot-approval-shape";

export type ShotReviewController = {
  add: (input: {
    anchor?: ShotAnnotation["anchor"] | undefined;
    assignee?: string | undefined;
    author?: string;
    body: string;
    reasonCode?: string;
  }) => void;
  annotations: Array<ShotAnnotation>;
  decide: (input: {
    decidedBy?: string;
    reason?: string;
    reasonCode?: string;
    verdict: ShotReviewVerdict;
    versionId?: string;
  }) => string | null;
  /** 导出当前全部镜头的评审 CSV；不写仓库固定名文件，返回文本由视图落盘。 */
  reportCsv: () => string;
  resolve: (id: string, status: ShotAnnotation["status"]) => void;
  review: ReturnType<typeof normalizeShotReview>;
};

/**
 * @param {{ shots: Shot[], shotId: string | null, onShotsChange: (s: Shot[]) => void }} args
 */
export function useShotReview({
  shots,
  shotId,
  onShotsChange,
}: {
  onShotsChange: (s: Array<Shot>) => void;
  shotId: string | null;
  shots: Array<Shot>;
}): ShotReviewController {
  const shot = useMemo(() => shots.find((item) => item.id === shotId) ?? null, [shotId, shots]);
  const review = useMemo(
    () => (shot === null ? emptyShotReview() : normalizeShotReview(shot.review)),
    [shot],
  );

  const commit = useCallback(
    (next: ReturnType<typeof normalizeShotReview>) => {
      if (shot === null) {
        return;
      }
      onShotsChange(applyShotReview(shots.map(shotApprovalShapeOf), shot.id, next));
    },
    [onShotsChange, shot, shots],
  );

  const add = useCallback<ShotReviewController["add"]>(
    ({ anchor, assignee, author = "本机", body, reasonCode }) => {
      const createdAt = new Date().toISOString();
      const id = nextId("ann-");
      commit(
        addAnnotation(review, {
          anchor: anchor ?? {},
          status: "open",
          assignee,
          author,
          body,
          createdAt,
          id,
          reasonCode,
        }),
      );
    },
    [commit, review],
  );

  const resolve = useCallback<ShotReviewController["resolve"]>(
    (id, status) => {
      commit(setAnnotationStatus(review, id, status));
    },
    [commit, review],
  );

  const decide = useCallback<ShotReviewController["decide"]>(
    ({ decidedBy = "本机", reason, reasonCode, verdict, versionId }) => {
      const next = decideShot(review, {
        decidedAt: new Date().toISOString(),
        decidedBy,
        reason,
        reasonCode,
        verdict,
        versionId,
      });
      if (next === null) {
        return verdict === "approved"
          ? "终审需要有效结论"
          : `驳回 / 返修必须选原因并写明说明（可用：${REJECTION_REASONS.map((r) => r.label).join(" / ")}）`;
      }
      commit(next);
      return null;
    },
    [commit, review],
  );

  const reportCsv = useCallback(() => reviewReportCsv(shots), [shots]);

  return {
    add,
    annotations: review.annotations,
    decide,
    reportCsv,
    resolve,
    review,
  };
}
