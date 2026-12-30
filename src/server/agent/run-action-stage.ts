/** run 动作的审批阶段与镜头进度计数（由 run-engine-tick 拆出）。 */
import type { ProductionStage } from "~/lib/production/progress";
import type { RunAction } from "~/lib/production/run-types-parts";

const STAGE_BY_KIND: Partial<Record<RunAction["kind"], ProductionStage>> = {
  generate_script: "script",
  review_script: "script",
  revise_script: "script",
  extract_characters: "character",
  review_characters: "character",
  redo_character: "character",
  render_character_refs: "character",
  render_character_three_views: "character",
  plan_storyboard: "storyboard",
  review_storyboard: "storyboard",
  render_images: "shots",
  review_shots: "shots",
  /* 生视频后独立停点：先过质检 / 片段审批，再进成片合成。 */
  render_videos: "video",
  review_videos: "video",
  render_film: "render",
};

export function gateStageFor(action: RunAction): ProductionStage | null {
  return STAGE_BY_KIND[action.kind] ?? null;
}

export function actionShotCount(action: RunAction): number {
  if (
    action.kind === "render_images" ||
    action.kind === "render_videos" ||
    action.kind === "review_videos" ||
    action.kind === "review_shots" ||
    action.kind === "review_storyboard"
  ) {
    return action.shotIds.length;
  }
  if (action.kind === "review_characters") {
    return action.characterIds.length;
  }
  return 0;
}
