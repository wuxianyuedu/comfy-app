/** run 动作的审批阶段与镜头进度计数（由 run-engine-tick 拆出）。 */
import type { ProductionStage } from "~/lib/production/progress";
import type { RunAction } from "~/lib/production/run-types-parts";

export function gateStageFor(action: RunAction): ProductionStage | null {
  switch (action.kind) {
    case "generate_script":
    case "review_script":
    case "revise_script": {
      return "script";
    }
    case "extract_characters":
    case "review_characters":
    case "redo_character":
    case "render_character_refs":
    case "render_character_three_views": {
      return "character";
    }
    case "plan_storyboard": {
      return "storyboard";
    }
    case "render_images":
    case "review_shots": {
      return "shots";
    }
    case "render_videos":
    case "review_videos": {
      /* 生视频后独立停点：先过质检 / 片段审批，再进成片合成。 */
      return "video";
    }
    case "render_film": {
      return "render";
    }
    default: {
      return null;
    }
  }
}

export function actionShotCount(action: RunAction): number {
  if (
    action.kind === "render_images" ||
    action.kind === "render_videos" ||
    action.kind === "review_videos" ||
    action.kind === "review_shots"
  ) {
    return action.shotIds.length;
  }
  if (action.kind === "review_characters") {
    return action.characterIds.length;
  }
  return 0;
}
