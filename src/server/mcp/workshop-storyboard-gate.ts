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
  /** 绑定的项目 id；有值时质量闸可读取目标时长，补齐时长量级判据。 */
  projectId?: string | null | undefined;
  scenes?: ReadonlyArray<unknown> | null;
  shots?: ReadonlyArray<Shot> | null;
};

/** 会话绑定了项目时读取其目标时长；未绑定 / 读不到回落 null（不阻断写侧质量回包）。 */
export async function storyboardTargetDurationOf(
  session: StoryboardGateSession | null | undefined,
): Promise<number | null> {
  const projectId = session?.projectId;
  if (typeof projectId !== "string" || projectId === "") {
    return null;
  }
  try {
    const { targetDurationSecOfProject } = await import("~/server/agent/review-script-target");
    return await targetDurationSecOfProject(projectId);
  } catch {
    /* 纯 Node MCP 宿主（stdio/http）加载不了 server-only 的 db 模块，回落无目标时长口径。 */
    return null;
  }
}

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
  targetDurationSec: number | null = null,
): Array<StoryboardIssue> {
  const characters = Array.isArray(session?.characters) ? session.characters : [];
  const scenes = Array.isArray(session?.scenes) ? session.scenes : [];
  return checkStoryboardQuality({
    characterIds: characterIdsOf(characters),
    ...(Array.isArray(session?.scenes) ? { sceneIds: characterIdsOf(scenes) } : {}),
    shots: shots.map(qualityInputOf),
    ...(targetDurationSec === null ? {} : { targetDurationSec }),
  });
}

/** 写侧回包用的 quality：质量判据 + 字段联动提示合并进 warnings。 */
export function storyboardWriteQuality(
  session: StoryboardGateSession | null | undefined,
  shots: ReadonlyArray<Shot>,
  fieldWarnings: ReadonlyArray<string> = fieldWarningsOfShots(shots),
  targetDurationSec: number | null = null,
): StoryboardQualitySummary {
  const summary = summarizeStoryboardQuality(issuesOf(session, shots, targetDurationSec));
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

/** 读会话绑定的项目目标时长后计算写侧 quality，写路径不必各自重复取值。 */
export async function storyboardWriteQualityForSession(
  session: StoryboardGateSession | null | undefined,
  shots: ReadonlyArray<Shot>,
  fieldWarnings: ReadonlyArray<string> = fieldWarningsOfShots(shots),
): Promise<StoryboardQualitySummary> {
  return storyboardWriteQuality(
    session,
    shots,
    fieldWarnings,
    await storyboardTargetDurationOf(session),
  );
}

/** 单镜生图前的质量闸：被驳回或 blocking 的镜头拒绝提交并列出原因。 */
export async function assertShotImageAllowed(sessionId: string, shotId: string | undefined) {
  if (!shotId) {
    return;
  }
  const state = await orchestrator.getSession(sessionId);
  const reasons = await shotImageGateReasonsForSession(state, shotId);
  if (reasons.length > 0) {
    throw new Error(`镜头 ${shotId} 拒绝提交生图：${reasons.join("；")}`);
  }
}

/** 读项目目标时长后给出单镜生图拒绝原因。 */
export async function shotImageGateReasonsForSession(
  session: StoryboardGateSession | null | undefined,
  shotId: string,
): Promise<Array<string>> {
  return shotImageGateReasons(session, shotId, await storyboardTargetDurationOf(session));
}

/** 单镜生图闸：返回拒绝原因；空数组表示可以提交。 */
export function shotImageGateReasons(
  session: StoryboardGateSession | null | undefined,
  shotId: string,
  targetDurationSec: number | null = null,
): Array<string> {
  const shots = isShotArray(session?.shots) ? session.shots : [];
  if (!shots.some((shot) => shot.id === shotId)) {
    return [];
  }
  return shotGenerationBlockers({
    issues: issuesOf(session, shots, targetDurationSec),
    shots: approvedShotsOf(shots),
    shotId,
  });
}
