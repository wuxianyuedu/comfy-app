/** 出图前文本评审阶段规划：分镜拆完后、花钱生图前先做零成本文本评审。 */
import type { ProductionRun } from "./run-normalize";
import { shotNeedsImage } from "./run-image-plan";
import type { RunAction, ShotRunView } from "./run-types-parts";
import type { ProductionRunView } from "./run-types-parts-2";

function isHumanApprovedShot(shot: ShotRunView): boolean {
  return shot.humanVerdict?.pass === true && shot.humanVerdict.rev === shot.rev;
}

function hasUnreviewedStoryboardNeedsHuman(view: ProductionRunView, run: ProductionRun): boolean {
  const unreviewed = new Set(run.unreviewedShotIds);
  return view.shots.some((shot) => {
    if (!shotNeedsImage(shot, run)) {
      return false;
    }
    if (shot.humanVerdict?.rev === shot.rev) {
      return false;
    }
    return unreviewed.has(shot.id);
  });
}

function needsStoryboardReview(shot: ShotRunView, run: ProductionRun): boolean {
  if (!shotNeedsImage(shot, run) || isHumanApprovedShot(shot)) {
    return false;
  }
  return (run.storyboardReviewedRev[shot.id] ?? -1) < shot.rev;
}

export function planStoryboardReviewPhase(
  view: ProductionRunView,
  run: ProductionRun,
): RunAction | null {
  if (!run.autoReview) {
    return null;
  }
  if (hasUnreviewedStoryboardNeedsHuman(view, run)) {
    return { kind: "await_approval", stage: "storyboard" };
  }
  const needReview: Array<string> = [];
  for (const shot of view.shots) {
    if (needsStoryboardReview(shot, run)) {
      needReview.push(shot.id);
    }
  }
  if (needReview.length > 0) {
    return { kind: "review_storyboard", shotIds: needReview };
  }
  return null;
}
