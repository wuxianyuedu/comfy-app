/**
 * 模型提示词编译（ISSUE 7622）：把镜头 / 角色设定按方言编译成**给模型看**的
 * 英文条件文本，与给人审的中文十段镜头指令单（`buildShotPrompt` /
 * `buildCharacterPrompt`）分开。
 *
 * 编译只吃结构化字段与拆镜/角色提取阶段产出的英文描述字段，不做机器翻译；
 * 画幅、声音、参考注解、避免等元段不进入模型提示词 —— 它们已有各自参数位
 *（size / dialogue / referenceRoles / negativePrompt）。
 */
import { asRecord } from "~/lib/is-record";
import {
  appendPromptOnce,
  CAMERA_ANGLE_KEYWORDS,
  SHOT_KEYWORDS,
  CAMERA_MOVE_KEYWORDS,
} from "./prompt-builder";
import type { PromptDialect } from "./prompt-dialect";
import { linkedCharacterNames, visualBibleForCharacter, visualBibleForShot } from "./visual-bible";
import {
  normalizeCameraMove,
  resolveCameraAngle,
  type Character,
  type ProjectMeta,
  type Scene,
  type Shot,
  type StyleRef,
} from "./types";

/** tag 系质量前缀：Animagine XL 4.0 模型卡推荐档（与本地 ComfyUI 预设一致）。 */
export const TAG_QUALITY_PREFIX = "masterpiece, high score, great score, absurdres";

/** 自然语言系质量前缀：短句、不堆砌标签。 */
export const NATURAL_QUALITY_PREFIX = "high quality, detailed";

type CharacterLike = {
  appearance: string;
  appearanceEn?: string;
  costume: string;
  costumeEn?: string;
  id: string;
  name: string;
  styleTags?: ReadonlyArray<string>;
};

function characterLikeOf(raw: unknown): CharacterLike {
  const record = asRecord(raw) ?? {};
  const text = (value: unknown): string => (typeof value === "string" ? value : "");
  const tags = Array.isArray(record["styleTags"])
    ? record["styleTags"].filter((tag): tag is string => typeof tag === "string")
    : [];
  return {
    appearance: text(record["appearance"]),
    appearanceEn: text(record["appearanceEn"]),
    costume: text(record["costume"]),
    costumeEn: text(record["costumeEn"]),
    id: text(record["id"]),
    name: text(record["name"]),
    styleTags: tags,
  };
}

/** 中文（CJK）文本在 tag 方言里不产生有效 token，过滤掉避免稀释画风触发词。 */
function hasCjk(text: string): boolean {
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(text);
}

function englishOnly(text: string | undefined): string {
  const trimmed = (text ?? "").trim();
  if (trimmed === "" || hasCjk(trimmed)) {
    return "";
  }
  return trimmed;
}

/** tag 方言：逗号分隔短语逐项过滤掉中文项（整段中文描述作为兜底时保留原样）。 */
function englishTagsOf(text: string | undefined): string {
  const trimmed = (text ?? "").trim();
  if (trimmed === "" || !hasCjk(trimmed)) {
    return trimmed;
  }
  return trimmed
    .split(/[,，\n]/)
    .map((part) => part.trim())
    .filter((part) => part !== "" && !hasCjk(part))
    .join(", ");
}

function englishListOf(items: ReadonlyArray<string> | undefined): string {
  const pieces: Array<string> = [];
  for (const item of items ?? []) {
    const value = englishOnly(item);
    if (value !== "") {
      pieces.push(value);
    }
  }
  return pieces.join(", ");
}

function styleTriggerOf(
  style: StyleRef | undefined,
  characters: ReadonlyArray<{ styleTags?: ReadonlyArray<string> }>,
): string {
  const pieces: Array<string> = [];
  const seen = new Set<string>();
  const template = englishOnly(style?.promptTemplate);
  if (template !== "") {
    pieces.push(template);
    seen.add(template);
  }
  for (const character of characters) {
    const tags = englishListOf(character.styleTags);
    if (tags !== "" && !seen.has(tags)) {
      pieces.push(tags);
      seen.add(tags);
    }
  }
  return pieces.join(", ");
}

function characterSubjectTags(characters: ReadonlyArray<CharacterLike>): string {
  const pieces: Array<string> = [];
  for (const character of characters) {
    const appearance = englishTagsOf(character.appearanceEn) || englishTagsOf(character.appearance);
    const costume = englishTagsOf(character.costumeEn) || englishTagsOf(character.costume);
    if (appearance !== "") {
      pieces.push(appearance);
    }
    if (costume !== "") {
      pieces.push(costume);
    }
  }
  return [...new Set(pieces)].join(", ");
}

function characterSubjectText(characters: ReadonlyArray<CharacterLike>): string {
  const pieces: Array<string> = [];
  for (const character of characters) {
    const appearance = englishOnly(character.appearanceEn) || englishOnly(character.appearance);
    const costume = englishOnly(character.costumeEn) || englishOnly(character.costume);
    if (appearance !== "") {
      pieces.push(appearance);
    }
    if (costume !== "") {
      pieces.push(costume);
    }
  }
  return [...new Set(pieces)].join(", ");
}

/** 镜头主体 / 动作的英文原料：优先拆镜产出的 descriptionEn，老草稿回落中文描述（不翻译）。 */
function shotDescriptionOf(shot: {
  description?: string | undefined;
  descriptionEn?: string | undefined;
  prompt?: string | undefined;
}): {
  tags: string;
  text: string;
} {
  const fallback = (shot.description ?? "").trim() || (shot.prompt ?? "").trim();
  const english = (shot.descriptionEn ?? "").trim();
  return {
    tags: english === "" ? fallback : englishTagsOf(english),
    text: english === "" ? fallback : english,
  };
}

function lightHintOf(shot: Partial<Pick<Shot, "promptHints">>): string {
  const hints = shot.promptHints ?? {};
  return [hints.light, hints.exposure, hints.texture]
    .map((piece) => englishOnly(piece))
    .filter((piece) => piece !== "")
    .join(", ");
}

function joinSentence(pieces: ReadonlyArray<string>): string {
  const body: Array<string> = [];
  for (const piece of pieces) {
    const value = piece.trim().replace(/[.。]+$/, "");
    if (value !== "") {
      body.push(value);
    }
  }
  if (body.length === 0) {
    return "";
  }
  return `${body.join(". ")}.`;
}

function pushNonEmpty(parts: Array<string>, values: ReadonlyArray<string>): void {
  for (const value of values) {
    if (value !== "") {
      parts.push(value);
    }
  }
}

function preferredEnglish(english: string, chinese: string): string {
  return englishOnly(english) || englishOnly(chinese) || chinese.trim();
}

export type ShotModelPromptInput = {
  characters?: ReadonlyArray<unknown> | undefined;
  dialect: PromptDialect;
  meta?: Partial<Pick<ProjectMeta, "negativeExtra" | "type" | "visualBible">> | undefined;
  scene?: Pick<Scene, "location" | "time" | "action"> | undefined;
  shot: Partial<
    Pick<
      Shot,
      | "characterIds"
      | "description"
      | "shotType"
      | "cameraAngle"
      | "cameraMove"
      | "descriptionEn"
      | "dialogue"
      | "negativeHints"
      | "prompt"
      | "promptHints"
      | "promptOverridden"
    >
  >;
  style?: StyleRef | undefined;
};

/**
 * 镜头模型提示词：按方言编译，只含画面可见信息；不含画幅 / 声音 / 参考注解 /
 * 避免 / 台词 / 风格基调标签。
 */
export function compileShotModelPrompt(input: ShotModelPromptInput): string {
  const { shot, dialect } = input;
  const allCharacters = (input.characters ?? []).map(characterLikeOf);
  const characterIdSet = new Set(Array.isArray(shot.characterIds) ? shot.characterIds : []);
  const characters =
    characterIdSet.size === 0
      ? allCharacters
      : allCharacters.filter((character) => characterIdSet.has(character.id));
  const characterNames: Array<string> = [];
  for (const character of characters) {
    const name = character.name.trim();
    if (name !== "") {
      characterNames.push(name);
    }
  }
  const sceneText = [input.scene?.location, input.scene?.time, input.scene?.action]
    .filter((piece): piece is string => typeof piece === "string" && piece.trim() !== "")
    .join(", ");
  const description = shotDescriptionOf({
    ...shot,
    description: (shot.description ?? "").trim() === "" ? sceneText : shot.description,
  });
  const move = normalizeCameraMove(shot.cameraMove);
  const shotKeyword = SHOT_KEYWORDS[shot.shotType ?? ""] ?? "";
  const angle = resolveCameraAngle(shot.cameraAngle, shot.shotType);
  const angleKeyword = angle === undefined ? "" : (CAMERA_ANGLE_KEYWORDS[angle] ?? "");
  const moveKeyword = CAMERA_MOVE_KEYWORDS[move] ?? "";
  /* 景别与机位角度正交：两个关键词都进提示词（「低角度特写」= close-up + low angle）。 */
  const framingKeywords = [shotKeyword, angleKeyword].filter((piece) => piece !== "").join(", ");
  const light = lightHintOf(shot);
  const styleTrigger = styleTriggerOf(input.style, characters);
  const subjectTags = characterSubjectTags(characters);
  const subjectText = characterSubjectText(characters);
  const visualBible = visualBibleForShot(input.meta, characterNames);

  if (dialect === "tag") {
    const parts: Array<string> = [TAG_QUALITY_PREFIX];
    pushNonEmpty(parts, [
      styleTrigger,
      subjectTags,
      description.tags,
      framingKeywords,
      moveKeyword,
      light,
      visualBible,
    ]);
    return parts.join(", ");
  }

  if (dialect === "video") {
    /* 视频模型只保留画面可见信息：动作 + 景别 + 运镜 + 光线（英文）+ 画风/视觉圣经。 */
    return joinSentence([
      description.text,
      subjectText,
      framingKeywords,
      moveKeyword,
      light,
      styleTrigger,
      visualBible,
    ]);
  }

  return joinSentence([
    NATURAL_QUALITY_PREFIX,
    styleTrigger,
    subjectText,
    description.text,
    framingKeywords,
    moveKeyword,
    light,
    visualBible,
  ]);
}

/**
 * 镜头模型提示词统一入口：显式覆盖（`promptOverridden:true` + 非空 prompt）
 * 原样保留（只补视觉圣经），否则按方言编译。
 */
export function resolveShotModelPrompt(
  input: ShotModelPromptInput & { prompt?: string; promptOverridden?: boolean },
): string {
  const prompt = input.prompt ?? input.shot.prompt ?? "";
  const overridden = input.promptOverridden ?? input.shot.promptOverridden;
  if (overridden === true && prompt.trim() !== "") {
    return appendPromptOnce(
      prompt.trim(),
      visualBibleForShot(
        input.meta,
        linkedCharacterNames(input.characters ?? [], input.shot.characterIds),
      ),
    );
  }
  return compileShotModelPrompt(input);
}

export type CharacterModelPromptInput = {
  character: Pick<Character, "appearance" | "costume"> &
    Partial<
      Pick<
        Character,
        | "appearanceEn"
        | "costumeEn"
        | "name"
        | "personality"
        | "positivePrompt"
        | "styleTags"
        | "temperament"
      >
    >;
  dialect: PromptDialect;
  meta?: Partial<Pick<ProjectMeta, "negativeExtra" | "type" | "visualBible">> | undefined;
  style?: StyleRef | undefined;
};

/** 角色模型提示词：定妆照 / 角色图按方言编译，只含外貌与服装等可见信息。 */
export function compileCharacterModelPrompt(input: CharacterModelPromptInput): string {
  const { character, dialect } = input;
  const view = characterLikeOf(character);
  const styleTrigger = styleTriggerOf(input.style, [view]);
  const appearance = preferredEnglish(view.appearanceEn ?? "", view.appearance);
  const costume = preferredEnglish(view.costumeEn ?? "", view.costume);
  const styleTags = englishListOf(view.styleTags);
  const visualBible = visualBibleForCharacter(input.meta, input.character.name);
  const fallbackPrompt = (character.positivePrompt ?? "").trim();
  const hasBody = [appearance, costume, styleTags, styleTrigger, visualBible].some(
    (value) => value !== "",
  );
  if (!hasBody) {
    if (fallbackPrompt === "") {
      return "";
    }
    if (dialect === "tag") {
      return `${TAG_QUALITY_PREFIX}, ${fallbackPrompt}`;
    }
    if (dialect === "video") {
      return fallbackPrompt;
    }
    return joinSentence([NATURAL_QUALITY_PREFIX, fallbackPrompt]);
  }
  const appearanceTags = englishTagsOf(appearance);
  const costumeTags = englishTagsOf(costume);

  if (dialect === "tag") {
    const parts: Array<string> = [TAG_QUALITY_PREFIX];
    pushNonEmpty(parts, [styleTrigger, appearanceTags, costumeTags, styleTags, visualBible]);
    return parts.join(", ");
  }

  if (dialect === "video") {
    return joinSentence([appearance, costume, styleTrigger, visualBible]);
  }

  return joinSentence([
    NATURAL_QUALITY_PREFIX,
    styleTrigger,
    appearance,
    costume,
    styleTags,
    visualBible,
  ]);
}
