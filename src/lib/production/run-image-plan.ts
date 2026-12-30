/** run 生图阶段规划：普通逐镜生图与 FR-TM-07 低清草稿 → 高清正式档（两档 run）。 */
import { approvableShotIds } from "~/lib/workshop/storyboard-quality";
import type { ProductionRun } from "./run-normalize";
import type { RunAction, ShotRunView } from "./run-types-parts";
import type { ProductionRunView } from "./run-types-parts-2";

export function planImagePhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  return run.draftFirst ? planDraftFirstImagePhase(view, run) : planPlainImagePhase(view, run);
}

export function shotNeedsImage(shot: ShotRunView, run: ProductionRun): boolean {
  if (!shot.hasImage) {
    return true;
  }
  const done = run.processedShotRev[shot.id];
  return done !== undefined && done < shot.rev;
}

function planPlainImagePhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  const pendingShots = view.shots.filter((shot) => shotNeedsImage(shot, run));
  const approval = approvableShotIds(pendingShots);
  if (approval.ids.length > 0) {
    return { kind: "render_images", shotIds: approval.ids };
  }
  if (approval.blocked.length > 0) {
    return { kind: "await_approval", stage: "storyboard" };
  }
  return null;
}

function needsDraft(shot: ShotRunView, run: ProductionRun): boolean {
  return (run.draftShotRev[shot.id] ?? -1) < shot.rev;
}

/** 低清 → 高清两档：先给全部镜头出草稿；草稿齐停审批；批准后只对 approved===true 的镜头出正式档。 */
function planDraftFirstImagePhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  const pendingDrafts = view.shots.filter((shot) => needsDraft(shot, run));
  if (pendingDrafts.length > 0) {
    const approval = approvableShotIds(pendingDrafts);
    if (approval.ids.length > 0) {
      return { imageTier: "draft", kind: "render_images", shotIds: approval.ids };
    }
    return {
      kind: "await_approval",
      reason: "还有未批准镜头，无法生成草稿档",
      stage: "storyboard",
    };
  }
  if (!run.draftApproved) {
    return {
      kind: "await_approval",
      reason: "草稿档已全部生成，等待批准镜头后生成正式档",
      stage: "shots",
    };
  }
  const finalIds: Array<string> = [];
  for (const shot of view.shots) {
    if (shot.approved === true && shotNeedsImage(shot, run)) {
      finalIds.push(shot.id);
    }
  }
  if (finalIds.length > 0) {
    return { imageTier: "final", kind: "render_images", shotIds: finalIds };
  }
  return null;
}
