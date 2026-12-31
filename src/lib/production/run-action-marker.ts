/** run 动作完成后的进度快照写回（从 run-types 拆出，守住文件行数下限）。 */
import type { ProductionRun } from "./run-normalize";
import type { RunAction, ShotRunView } from "./run-types-parts";

export type RunViewShots = { shots: ReadonlyArray<ShotRunView> };

/**
 * 一个动作做完后，产出应写回的 run 更新（供引擎持久化）：把相关镜头的 rev 记进快照，表示
 * 「这一版已被处理」；用户之后再改（rev 变大）就会被规划器重新纳入。纯函数、不可变。
 */
export function markActionProcessed(
  run: ProductionRun,
  view: RunViewShots,
  action: RunAction,
): ProductionRun {
  const next: ProductionRun = {
    ...run,
    draftShotRev: { ...run.draftShotRev },
    processedShotRev: { ...run.processedShotRev },
    storyboardPassedRev: { ...run.storyboardPassedRev },
    storyboardReviewedRev: { ...run.storyboardReviewedRev },
    videoAttempts: { ...run.videoAttempts },
    videoShotRev: { ...run.videoShotRev },
    videoReviewedRev: { ...run.videoReviewedRev },
    videoQcAcceptedRev: { ...run.videoQcAcceptedRev },
  };
  switch (action.kind) {
    case "render_videos": {
      const revById = new Map(view.shots.map((s) => [s.id, s.rev]));
      const rendered = new Set(action.shotIds);
      for (const shotId of action.shotIds) {
        const rev = revById.get(shotId);
        if (rev !== undefined) {
          next.videoShotRev[shotId] = rev;
        }
        /* 被驳回重出后的镜头回到待审批；其它镜头的已批决定不动。 */
        if (run.clipDecisions[shotId]?.decision === "rejected") {
          next.clipDecisions = {
            ...next.clipDecisions,
            [shotId]: { decision: "pending", reason: "" },
          };
        }
      }
      /* 重出片段后旧质检 / 人工放行失效，下一轮重新量；重试预算清零。 */
      next.videoReviewedRev = Object.fromEntries(
        Object.entries(run.videoReviewedRev).filter(([shotId]) => !rendered.has(shotId)),
      );
      next.videoQcAcceptedRev = Object.fromEntries(
        Object.entries(run.videoQcAcceptedRev).filter(([shotId]) => !rendered.has(shotId)),
      );
      next.videoAttempts = Object.fromEntries(
        Object.entries(run.videoAttempts).filter(([shotId]) => !rendered.has(shotId)),
      );
      return next;
    }
    case "review_videos": {
      const revById = new Map(view.shots.map((s) => [s.id, s.rev]));
      for (const shotId of action.shotIds) {
        const rev = revById.get(shotId);
        if (rev !== undefined) {
          next.videoReviewedRev[shotId] = rev;
        }
      }
      return next;
    }
    case "render_images": {
      const revById = new Map(view.shots.map((s) => [s.id, s.rev]));
      if (action.imageTier === "draft") {
        for (const shotId of action.shotIds) {
          const rev = revById.get(shotId);
          if (rev !== undefined) {
            next.draftShotRev[shotId] = rev;
          }
        }
        /* 新草稿出来后需要重新批准，避免改镜头后跳过审批直接进正式档。 */
        next.draftApproved = false;
        return next;
      }
      for (const shotId of action.shotIds) {
        const rev = revById.get(shotId);
        if (rev !== undefined) {
          next.processedShotRev[shotId] = rev;
        }
      }
      /* 镜头重出后上一轮未评审状态失效，下一轮重新评审。 */
      const rerendered = new Set(action.shotIds);
      next.unreviewedShotIds = run.unreviewedShotIds.filter((id) => !rerendered.has(id));
      return next;
    }
    default: {
      return next;
    }
  }
}
