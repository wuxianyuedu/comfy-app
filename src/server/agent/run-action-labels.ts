/** run 动作的中文标签（日志 / 当前步骤展示）；与规划器动作词表同源。 */
import type { RunAction } from "~/lib/production/run-types";

const STATIC_ACTION_LABELS: Record<string, string> = {
  generate_script: "生成剧本",
  review_script: "剧本评审",
  revise_script: "按评审意见改写剧本",
  extract_characters: "提取角色",
  render_character_refs: "生成角色定妆照",
  render_character_three_views: "生成角色三视图",
  plan_storyboard: "规划分镜",
  review_storyboard: "出图前文本评审",
  render_images: "逐镜生图",
  review_shots: "逐镜评审",
  render_videos: "逐镜生成视频",
  review_videos: "逐镜视频质检",
  render_film: "合成成片",
};

function redoCharacterLabel(action: Extract<RunAction, { kind: "redo_character" }>): string {
  if (action.asset === "portrait") {
    return "重做角色定妆照";
  }
  if (action.asset === "threeView") {
    return "重做角色三视图";
  }
  return action.mode === "reextract" ? "重提取角色卡" : "定向改写角色卡";
}

/** 动作 kind → 日志里的动作名。 */
export function actionLabel(action: RunAction): string {
  if (action.kind === "review_characters") {
    return `角色卡评审（${action.characterIds.length} 个）`;
  }
  if (action.kind === "redo_character") {
    return redoCharacterLabel(action);
  }
  if (
    action.kind === "render_images" ||
    action.kind === "review_shots" ||
    action.kind === "review_storyboard" ||
    action.kind === "render_videos" ||
    action.kind === "review_videos"
  ) {
    if (action.kind === "render_images" && action.imageTier !== undefined) {
      const tierLabel = action.imageTier === "draft" ? "低清草稿" : "高清正式";
      return `${STATIC_ACTION_LABELS[action.kind]}（${tierLabel}，${action.shotIds.length} 个）`;
    }
    return `${STATIC_ACTION_LABELS[action.kind]}（${action.shotIds.length} 个）`;
  }
  return STATIC_ACTION_LABELS[action.kind] ?? action.kind;
}
