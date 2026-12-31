/**
 * `film-script-storyboard.ts` — 「从剧本直接建片」的分镜规划。
 *
 * 与工坊分镜链共用同一套提示词 / schema 与镜头提示词组装（`storyboard-prompt.ts` +
 * `buildShotPrompt`），把剧本拆成逐镜描述、带台词、带角色的 `Shot[]`；
 * 模型不可用时回落离线解析并返回可记入影片日志的读数，不再有第二套剧本提示词。
 */
import { errorMessage } from "~/lib/error-message";
import { logger } from "~/lib/core/logger";
import { completeLLMStructured, getLLMConfig } from "~/lib/llm/server";
import { nextId } from "~/lib/unique-id";
import {
  buildCharacterNegative,
  buildCharacterPrompt,
  buildShotNegative,
  buildShotPrompt,
  type PromptMeta,
} from "~/lib/workshop/prompt-builder";
import { parseCharacterEntries } from "~/lib/workshop/script-parse-characters";
import { parseIdeaToScenes } from "~/lib/workshop/script-parser";
import {
  DEFAULT_SHOT_DURATION_SEC,
  buildStoryboardScriptMessages,
  normalizeStoryboardShot,
  storyboardShotListSchema,
  type StoryboardShotDraft,
} from "~/lib/workshop/storyboard-prompt";
import { applyStoryboardContinuity, type RelayMode } from "~/lib/workshop/storyboard-continuity";
import {
  isProjectType,
  type Character,
  type ProjectType,
  type Scene,
  type Shot,
} from "~/lib/workshop/types";

const FALLBACK_LABELS = new Set([
  "人物",
  "角色",
  "时间",
  "地点",
  "动作",
  "台词",
  "画面",
  "场景",
  "标题",
  "梗概",
  "类型",
  "基调",
]);
export type ScriptStoryboardPlan = {
  characters: Array<Character>;
  /** 模型失败时的原因；成功为 null（影片日志据此追加 warn 读数）。 */
  fallbackReason: string | null;
  scenes: Array<Scene>;
  shots: Array<Shot>;
};
function normalizeProjectType(type: string | undefined): ProjectType {
  return type !== undefined && isProjectType(type) ? type : "short_video";
}
function metaOf(
  type: ProjectType,
  stylePrompt?: string,
  styleNegative?: string,
  tone?: string,
): PromptMeta {
  const meta: PromptMeta = { type };
  if (tone !== undefined && tone.trim() !== "") {
    meta.tone = tone.trim();
  }
  if (stylePrompt !== undefined) {
    meta.visualBible = stylePrompt;
  }
  if (styleNegative !== undefined) {
    meta.negativeExtra = styleNegative;
  }
  return meta;
}
function charactersOf(script: string): Array<Character> {
  return characterDraftsOf(script).map((draft) => {
    const base: Character = {
      id: nextId("char_"),
      name: draft.name.trim(),
      rev: 0,
      ageGender: draft.ageGender,
      appearance: draft.appearance,
      ...(draft.appearanceEn === undefined ? {} : { appearanceEn: draft.appearanceEn }),
      costume: draft.costume,
      ...(draft.costumeEn === undefined ? {} : { costumeEn: draft.costumeEn }),
      personality: draft.personality,
      temperament: draft.temperament,
      styleTags: [...draft.styleTags],
      positivePrompt: "",
      negativePrompt: "",
      params: {},
    };
    return {
      ...base,
      positivePrompt: buildCharacterPrompt(base),
      negativePrompt: buildCharacterNegative(base),
    };
  });
}

function matchedCharactersOf(names: Array<string>, characters: Array<Character>): Array<Character> {
  const wanted = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    if (name !== "") {
      wanted.add(name);
    }
  }
  if (wanted.size === 0) {
    return [];
  }
  return characters.filter((character) => wanted.has(character.name.trim()));
}

function namesInText(names: Array<string>, text: string): Array<string> {
  const out: Array<string> = [];
  for (const name of names) {
    if (name !== "" && text.includes(name)) {
      out.push(name);
    }
  }
  return out;
}

function headingOf(entry: StoryboardShotDraft, scene: Scene | undefined): string {
  const heading = entry.sceneHeading.trim();
  if (heading !== "") {
    return heading;
  }
  const sceneHeading = scene?.heading ?? "";
  return sceneHeading === "" ? "未命名场景" : sceneHeading;
}

function matchScene(heading: string, scenes: Array<Scene>): Scene | undefined {
  const target = heading.trim();
  if (target === "") {
    return undefined;
  }
  return (
    scenes.find((scene) => scene.heading === target) ??
    scenes.find(
      (scene) =>
        scene.heading !== "" && (scene.heading.includes(target) || target.includes(scene.heading)),
    )
  );
}

function buildShotsFromDrafts(
  entries: Array<StoryboardShotDraft>,
  scenes: Array<Scene>,
  characters: Array<Character>,
  meta: PromptMeta,
  relay: RelayMode | undefined,
): Array<Shot> {
  const built = entries.map((entry, index) => {
    const scene = matchScene(entry.sceneHeading, scenes);
    const linked = matchedCharactersOf(entry.characterNames, characters);
    const shot: Shot = {
      id: nextId("shot_"),
      index: index + 1,
      sceneId: scene?.id ?? "",
      sceneHeading: headingOf(entry, scene),
      anchors: entry.anchors,
      shotType: entry.shotType,
      cameraMove: entry.cameraMove,
      ...(entry.cameraAngle === undefined ? {} : { cameraAngle: entry.cameraAngle }),
      description: entry.description,
      descriptionEn: entry.descriptionEn,
      promptHints: entry.promptHints,
      negativeHints: entry.negativeHints,
      characterIds: linked.map((character) => character.id),
      dialogue: entry.dialogue || undefined,
      duration: entry.durationSec,
      prompt: "",
      negativePrompt: "",
      params: {},
      status: "idle",
    };
    return {
      ...shot,
      prompt: buildShotPrompt(shot, scene, linked, undefined, meta),
      negativePrompt: buildShotNegative(linked, undefined, meta),
    };
  });
  return applyStoryboardContinuityToShots(built, { characters, relay });
}

/** 把镜头行收敛成覆盖顺序判据的最小输入：缺省 `coverageFromShotId` 时省略属性。 */
export function coverageOrderInputOf(
  shots: ReadonlyArray<{ coverageFromShotId?: string | undefined; id: string; index: number }>,
): Array<{ coverageFromShotId?: string; id: string; index: number }> {
  return shots.map((shot) => ({
    id: shot.id,
    index: shot.index,
    ...(shot.coverageFromShotId === undefined
      ? {}
      : { coverageFromShotId: shot.coverageFromShotId }),
  }));
}

/** 给工坊镜头数组补跨镜五锚与尾帧接力：把 `Shot` 收敛成连续性判据的最小输入，再合回原镜头。 */
export function applyStoryboardContinuityToShots<
  T extends {
    anchors?: unknown;
    characterIds?: ReadonlyArray<string> | undefined;
    id: string;
    promptHints?: { light?: string | undefined } | undefined;
    sceneHeading?: string | undefined;
    sceneId?: string | undefined;
    transition?: unknown;
  },
>(
  shots: ReadonlyArray<T>,
  options: {
    characters?:
      | ReadonlyArray<{ costume?: string | undefined; id?: unknown; name?: unknown }>
      | undefined;
    relay?: RelayMode | undefined;
  },
): Array<T> {
  const continuityInput = shots.map((shot) => ({
    id: shot.id,
    ...(shot.anchors === undefined ? {} : { anchors: shot.anchors }),
    ...(shot.characterIds === undefined ? {} : { characterIds: shot.characterIds }),
    ...(shot.promptHints === undefined
      ? {}
      : {
          promptHints:
            shot.promptHints.light === undefined ? {} : { light: shot.promptHints.light },
        }),
    ...(shot.sceneHeading === undefined ? {} : { sceneHeading: shot.sceneHeading }),
    ...(shot.sceneId === undefined ? {} : { sceneId: shot.sceneId }),
    ...(shot.transition === undefined ? {} : { transition: shot.transition }),
  }));
  const characters = options.characters?.map((character) => ({
    ...(character.costume === undefined ? {} : { costume: character.costume }),
    ...(character.id === undefined ? {} : { id: character.id }),
    ...(character.name === undefined ? {} : { name: character.name }),
  }));
  const patched = applyStoryboardContinuity(continuityInput, {
    ...(characters === undefined ? {} : { characters }),
    ...(options.relay === undefined ? {} : { relay: options.relay }),
  });
  return shots.map((shot, index) => ({ ...shot, ...patched[index] }));
}

/** 自由剧本里以「角色名：台词」/「V1 角色名：台词」出现的说话人。 */
function speakerNameOf(line: string): string {
  const match = /^\s*(?:V\d+\s+)?[（(]?(?<name>[^\s：:（）()]{1,16})[）)]?\s*[：:]\s*\S/.exec(line);
  const name = (match?.groups?.["name"] ?? "").trim();
  if (name === "" || name === "旁白" || FALLBACK_LABELS.has(name) || /^场景\d+$/.test(name)) {
    return "";
  }
  return name;
}

function characterDraftsOf(script: string) {
  const drafts = parseCharacterEntries(script);
  const seen = new Set(drafts.map((draft) => draft.name.trim()));
  for (const line of script.split(/\r?\n/)) {
    const name = speakerNameOf(line);
    if (name === "" || seen.has(name)) {
      continue;
    }
    seen.add(name);
    drafts.push({
      name,
      ageGender: "",
      appearance: "",
      costume: "",
      personality: "",
      temperament: "",
      styleTags: [],
    });
  }
  return drafts;
}

function fallbackScene(script: string): Scene {
  const action = script.trim();
  return {
    id: "scene_offline_1",
    heading: "场景1 · 剧本",
    location: "",
    time: "",
    action,
    dialogue: "",
    shotCount: 1,
  };
}

function offlineEntry(
  scene: Scene,
  index: number,
  characterNames: Array<string>,
): StoryboardShotDraft {
  return {
    anchors: {},
    axisSide: undefined,
    sceneHeading: scene.heading,
    shotType: index === 0 ? "wide" : "medium",
    cameraAngle: undefined,
    cameraMove: "static",
    screenDirection: undefined,
    description: scene.action.trim() || scene.heading,
    descriptionEn: "",
    characterNames: namesInText(characterNames, scene.action),
    dialogue: scene.dialogue,
    durationSec: DEFAULT_SHOT_DURATION_SEC,
    promptHints: {
      light:
        scene.time !== "" && scene.time !== "未指定"
          ? `${scene.time}自然光，按场景设定主光方向`
          : "",
      exposure: "",
      texture: "",
    },
    negativeHints: [],
  };
}

function offlineEntries(script: string, scenes: Array<Scene>, characterNames: Array<string>) {
  const usable = scenes.length > 0 ? scenes : script.trim() === "" ? [] : [fallbackScene(script)];
  return usable.map((scene, index) => offlineEntry(scene, index, characterNames));
}

async function requestStoryboardDrafts(
  script: string,
  characterNames: Array<string>,
  options: {
    characters?: ReadonlyArray<unknown> | undefined;
    negativeExtra?: string | undefined;
    projectType: ProjectType;
    stylePrompt?: string | undefined;
    tone?: string | undefined;
    visualBible?: string | undefined;
  },
): Promise<Array<StoryboardShotDraft>> {
  const cfg = await getLLMConfig();
  const raw = await completeLLMStructured(
    cfg,
    buildStoryboardScriptMessages(script, characterNames, {
      projectType: options.projectType,
      tone: options.tone,
      styleName: options.stylePrompt,
      visualBible: options.visualBible,
      negativeExtra: options.negativeExtra,
      characters: options.characters,
    }),
    storyboardShotListSchema,
  );
  const list: Array<unknown> = Array.isArray(raw) ? raw : [];
  const drafts: Array<StoryboardShotDraft> = [];
  for (const item of list) {
    const draft = normalizeStoryboardShot(item);
    if (draft.description !== "") {
      drafts.push(draft);
    }
  }
  return drafts;
}

export async function planScriptStoryboard(
  script: string,
  input: {
    negativeExtra?: string | undefined;
    relay?: RelayMode | undefined;
    styleNegative?: string | undefined;
    stylePrompt?: string | undefined;
    title: string;
    tone?: string | undefined;
    type?: string | undefined;
    visualBible?: string | undefined;
  },
): Promise<ScriptStoryboardPlan> {
  const type = normalizeProjectType(input.type);
  const scenes = parseIdeaToScenes(script, {
    title: input.title,
    type,
    tone: input.tone ?? "",
    logline: "",
  });
  const characters = charactersOf(script);
  const characterNames = characters.map((character) => character.name);
  const promptMeta = metaOf(type, input.stylePrompt, input.styleNegative, input.tone);
  if (script.trim() === "") {
    return { shots: [], scenes, characters, fallbackReason: null };
  }

  try {
    const drafts = await requestStoryboardDrafts(script, characterNames, {
      projectType: type,
      stylePrompt: input.stylePrompt,
      tone: input.tone,
      visualBible: input.visualBible,
      negativeExtra: input.negativeExtra,
      characters,
    });
    if (drafts.length === 0) {
      throw new Error("模型未返回有效分镜");
    }
    const shots = buildShotsFromDrafts(drafts, scenes, characters, promptMeta, input.relay);
    return { shots, scenes, characters, fallbackReason: null };
  } catch (error: unknown) {
    const reason = errorMessage(error, "分镜模型调用失败");
    logger.warn(`[film] 从剧本规划分镜失败，回落离线解析：${reason}`);
    const entries = offlineEntries(script, scenes, characterNames);
    const shots = buildShotsFromDrafts(entries, scenes, characters, promptMeta, input.relay);
    return { shots, scenes, characters, fallbackReason: reason };
  }
}
