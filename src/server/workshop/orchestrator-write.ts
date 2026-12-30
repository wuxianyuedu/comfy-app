/**
 * 工坊写面编排（整幅覆盖 / 单条 patch）：按同 id 回填服务端状态、写入前校验，
 * 再重算提示词与推进阶段。单独成文件以守住 `orchestrator.ts` 的文件长度上限。
 */
import { advancePipelineStage, type Character, type Shot } from "~/lib/workshop/types";
import {
  applyCharacterPatch,
  applyShotPatch,
  carryCharacterServerState,
  carryShotServerState,
  type CharacterPatchInput,
  type ShotPatchInput,
} from "~/lib/workshop/write-input";
import {
  load,
  rebuildCharacterPrompts,
  rebuildShotPrompts,
  sessionMutationMutex,
} from "./orchestrator-core";
import { persistState, withWriteOutcome, type WriteOptions } from "./orchestrator-persist";
import { assertCharactersWrite, assertShotsWrite } from "./write-validation";

async function setCharactersImpl(id: string, characters: Array<Character>, options?: WriteOptions) {
  const { state, baseline } = await load(id);
  const existingById = new Map(state.characters.map((character) => [character.id, character]));
  const merged = characters.map((character) =>
    carryCharacterServerState(character, existingById.get(character.id)),
  );
  assertCharactersWrite(merged);
  state.characters = rebuildCharacterPrompts(merged, state.meta);
  state.stage = advancePipelineStage(state.stage, "character");
  await persistState(id, state, baseline, options);
  return withWriteOutcome(state, state.characters);
}

export async function setCharacters(
  id: string,
  characters: Array<Character>,
  options?: WriteOptions,
) {
  return sessionMutationMutex.run(id, () => setCharactersImpl(id, characters, options));
}

async function patchCharacterImpl(
  id: string,
  characterId: string,
  patch: CharacterPatchInput,
  options?: WriteOptions,
) {
  const { state, baseline } = await load(id);
  const current = state.characters.find((character) => character.id === characterId);
  if (current === undefined) {
    throw new Error(`角色不存在：${characterId}（请先取角色列表核对 characterId）`);
  }
  const updated = applyCharacterPatch(current, patch);
  const merged = state.characters.map((character) =>
    character.id === characterId ? updated : character,
  );
  assertCharactersWrite(merged);
  state.characters = rebuildCharacterPrompts(merged, state.meta);
  state.stage = advancePipelineStage(state.stage, "character");
  await persistState(id, state, baseline, options);
  return withWriteOutcome(
    state,
    state.characters.find((character) => character.id === characterId) ?? updated,
  );
}

export async function patchCharacter(
  id: string,
  characterId: string,
  patch: CharacterPatchInput,
  options?: WriteOptions,
) {
  return sessionMutationMutex.run(id, () => patchCharacterImpl(id, characterId, patch, options));
}

async function setStoryboardImpl(id: string, shots: Array<Shot>, options?: WriteOptions) {
  const { state, baseline } = await load(id);
  const existingById = new Map(state.shots.map((shot) => [shot.id, shot]));
  const merged = shots.map((shot) => carryShotServerState(shot, existingById.get(shot.id)));
  assertShotsWrite(merged, { characters: state.characters, scenes: state.scenes });
  state.shots = rebuildShotPrompts(merged, state.scenes, state.characters, state.meta);
  state.stage = advancePipelineStage(state.stage, "storyboard");
  await persistState(id, state, baseline, options);
  return withWriteOutcome(state, state.shots);
}

export async function setStoryboard(id: string, shots: Array<Shot>, options?: WriteOptions) {
  return sessionMutationMutex.run(id, () => setStoryboardImpl(id, shots, options));
}

async function patchShotImpl(
  id: string,
  shotId: string,
  patch: ShotPatchInput,
  options?: WriteOptions,
) {
  const { state, baseline } = await load(id);
  const current = state.shots.find((shot) => shot.id === shotId);
  if (current === undefined) {
    throw new Error(`镜头不存在：${shotId}（请先取镜头摘要核对 shotId）`);
  }
  const updated = applyShotPatch(current, patch);
  const merged = state.shots.map((shot) => (shot.id === shotId ? updated : shot));
  assertShotsWrite(merged, { characters: state.characters, scenes: state.scenes });
  state.shots = rebuildShotPrompts(merged, state.scenes, state.characters, state.meta);
  state.stage = advancePipelineStage(state.stage, "storyboard");
  await persistState(id, state, baseline, options);
  return withWriteOutcome(state, state.shots.find((shot) => shot.id === shotId) ?? updated);
}

export async function patchShot(
  id: string,
  shotId: string,
  patch: ShotPatchInput,
  options?: WriteOptions,
) {
  return sessionMutationMutex.run(id, () => patchShotImpl(id, shotId, patch, options));
}
