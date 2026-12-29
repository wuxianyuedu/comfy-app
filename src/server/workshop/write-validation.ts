/**
 * 工坊写侧（整幅覆盖 / 单条 patch）的统一写入前校验：重复 id / index 与悬空引用
 * 在落库前拒收，问题随 VALIDATION 错误回给调用方，避免坏数据写进会话。
 */
import type { Character, Scene, Shot } from "~/lib/workshop/types";
import {
  characterIdsOf,
  checkStoryboardQuality,
  type ShotQualityInput,
  type StoryboardIssue,
} from "~/lib/workshop/storyboard-quality";

export type WriteValidationError = Error & { code: "VALIDATION" };

function validationError(message: string): WriteValidationError {
  return Object.assign(new Error(message), { code: "VALIDATION" as const });
}

const STRUCTURAL_KINDS: ReadonlySet<string> = new Set([
  "duplicate-shot-id",
  "duplicate-shot-index",
  "unknown-character",
  "unknown-scene",
]);

function duplicateCharacterIdIssues(characters: ReadonlyArray<Character>): Array<string> {
  const positions = new Map<string, Array<number>>();
  characters.forEach((character, i) => {
    const id = typeof character.id === "string" ? character.id.trim() : "";
    if (id === "") {
      return;
    }
    const list = positions.get(id) ?? [];
    list.push(i + 1);
    positions.set(id, list);
  });
  const issues: Array<string> = [];
  for (const [id, list] of positions) {
    if (list.length > 1) {
      issues.push(`角色 id 重复：${id}（第 ${list.join("、")} 项）`);
    }
  }
  return issues;
}

function qualityInputOf(shot: Shot): ShotQualityInput {
  return {
    characterIds: shot.characterIds,
    description: shot.description,
    id: shot.id,
    index: shot.index,
    sceneId: shot.sceneId,
  };
}

function structuralShotIssues(
  shots: ReadonlyArray<Shot>,
  context: { characters: ReadonlyArray<Character>; scenes: ReadonlyArray<Scene> },
): Array<StoryboardIssue> {
  const sceneIds: Array<string> = [];
  for (const scene of context.scenes) {
    if (typeof scene.id === "string" && scene.id !== "") {
      sceneIds.push(scene.id);
    }
  }
  const issues = checkStoryboardQuality({
    characterIds: characterIdsOf(context.characters),
    sceneIds,
    shots: shots.map(qualityInputOf),
  });
  return issues.filter(
    (issue) =>
      issue.severity === "blocking" && issue.kind !== undefined && STRUCTURAL_KINDS.has(issue.kind),
  );
}

export function assertCharactersWrite(characters: ReadonlyArray<Character>): void {
  const issues = duplicateCharacterIdIssues(characters);
  if (issues.length > 0) {
    throw validationError(`角色卡校验失败：${issues.join("；")}`);
  }
}

export function assertShotsWrite(
  shots: ReadonlyArray<Shot>,
  context: { characters: ReadonlyArray<Character>; scenes: ReadonlyArray<Scene> },
): void {
  const issues = structuralShotIssues(shots, context);
  if (issues.length > 0) {
    throw validationError(`分镜校验失败：${issues.map((issue) => issue.message).join("；")}`);
  }
}
