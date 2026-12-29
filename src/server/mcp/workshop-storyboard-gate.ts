/**
 * MCP 分镜写侧与生图入口共用的质量闸：复用 `checkStoryboardQuality` 与
 * `shotGenerationBlockers` 这一套判据，不另造第二套口径。
 */
import type { Shot } from "~/lib/workshop/types";
import {
  storyboardFieldWarnings,
  type StoryboardFieldShot,
} from "~/lib/workshop/storyboard-field-warnings";
import * as orchestrator from "~/server/workshop/orchestrator";
import {
  characterIdsOf,
  checkStoryboardQuality,
  shotGenerationBlockers,
  summarizeStoryboardQuality,
  type ShotQualityInput,
  type StoryboardIssue,
  type StoryboardQualitySummary,
} from "~/lib/workshop/storyboard-quality";

export type StoryboardGateSession = {
  characters?: ReadonlyArray<unknown> | null;
  scenes?: ReadonlyArray<unknown> | null;
  shots?: ReadonlyArray<Shot> | null;
};

function isShotArray(value: unknown): value is ReadonlyArray<Shot> {
  return Array.isArray(value);
}

function qualityInputOf(shot: Shot): ShotQualityInput {
  return {
    axisSide: shot.axisSide,
    characterIds: shot.characterIds,
    description: shot.description,
    dialogue: shot.dialogue,
    duration: shot.duration,
    id: shot.id,
    index: shot.index,
    prompt: shot.prompt,
    sceneId: shot.sceneId,
    screenDirection: shot.screenDirection,
    shotType: shot.shotType,
  };
}

export function fieldWarningsOfShots(shots: ReadonlyArray<Shot>): Array<string> {
  return storyboardFieldWarnings(shots.map(fieldShotOf));
}

function fieldShotOf(shot: Shot): StoryboardFieldShot {
  return {
    id: shot.id,
    index: shot.index,
    ...(shot.coverageFromShotId === undefined
      ? {}
      : { coverageFromShotId: shot.coverageFromShotId }),
    ...(shot.referenceImages === undefined ? {} : { referenceImages: shot.referenceImages }),
    ...(shot.referenceRoles === undefined ? {} : { referenceRoles: shot.referenceRoles }),
    ...(shot.segments === undefined ? {} : { segments: shot.segments }),
  };
}

function approvedShotsOf(shots: ReadonlyArray<Shot>): Array<{ approved?: boolean; id: string }> {
  return shots.map((shot) => ({
    id: shot.id,
    ...(shot.approved === undefined ? {} : { approved: shot.approved }),
  }));
}

function issuesOf(
  session: StoryboardGateSession | null | undefined,
  shots: ReadonlyArray<Shot>,
): Array<StoryboardIssue> {
  const characters = Array.isArray(session?.characters) ? session.characters : [];
  const scenes = Array.isArray(session?.scenes) ? session.scenes : [];
  return checkStoryboardQuality({
    characterIds: characterIdsOf(characters),
    ...(Array.isArray(session?.scenes) ? { sceneIds: characterIdsOf(scenes) } : {}),
    shots: shots.map(qualityInputOf),
  });
}

/** 写侧回包用的 quality：质量判据 + 字段联动提示合并进 warnings。 */
export function storyboardWriteQuality(
  session: StoryboardGateSession | null | undefined,
  shots: ReadonlyArray<Shot>,
  fieldWarnings: ReadonlyArray<string> = fieldWarningsOfShots(shots),
): StoryboardQualitySummary {
  const summary = summarizeStoryboardQuality(issuesOf(session, shots));
  const warnings = [...summary.warnings];
  const seen = new Set(warnings);
  for (const warning of fieldWarnings) {
    if (!seen.has(warning)) {
      seen.add(warning);
      warnings.push(warning);
    }
  }
  return { blocking: summary.blocking, warnings };
}

/** 单镜生图前的质量闸：被驳回或 blocking 的镜头拒绝提交并列出原因。 */
export async function assertShotImageAllowed(sessionId: string, shotId: string | undefined) {
  if (!shotId) {
    return;
  }
  const state = await orchestrator.getSession(sessionId);
  const reasons = shotImageGateReasons(state, shotId);
  if (reasons.length > 0) {
    throw new Error(`镜头 ${shotId} 拒绝提交生图：${reasons.join("；")}`);
  }
}

/** 单镜生图闸：返回拒绝原因；空数组表示可以提交。 */
export function shotImageGateReasons(
  session: StoryboardGateSession | null | undefined,
  shotId: string,
): Array<string> {
  const shots = isShotArray(session?.shots) ? session.shots : [];
  if (!shots.some((shot) => shot.id === shotId)) {
    return [];
  }
  return shotGenerationBlockers({
    issues: issuesOf(session, shots),
    shots: approvedShotsOf(shots),
    shotId,
  });
}
