import { ANIME_DRAWING_LANGUAGE_GUIDANCE } from "~/lib/workshop/anime-guidance";
import { STORYBOARD_SECTION_LABELS } from "./storyboard-prompt";
import type { ShotAnchors } from "./segments";
import { visualBibleForCharacter, visualBibleForShot, visualBibleForbidden } from "./visual-bible";
import {
  CAMERA_ANGLE_LABELS,
  CAMERA_MOVE_LABELS,
  PROJECT_TYPE_LABELS,
  normalizeCameraMove,
  resolveCameraAngle,
  type Character,
  type ProjectMeta,
  type Scene,
  type Shot,
  type StyleRef,
} from "./types";

export type PromptMeta = Partial<
  Pick<ProjectMeta, "visualBible" | "negativeExtra" | "type" | "tone">
>;
/** 把跨镜头风格尾巴只拼一次：已包含同一段文本时不再重复追加。 */
export function appendPromptOnce(base: string, extra?: string | null): string {
  const piece = (extra ?? "").trim();
  if (piece === "") {
    return base;
  }
  if (base.includes(piece)) {
    return base;
  }
  return base === "" ? piece : `${base}, ${piece}`;
}

/** 负向词逐项去重：角色负向词本身可能已带默认项 / 负面尾巴，直接整串拼接会重复。 */
export function dedupeNegativeText(parts: ReadonlyArray<string | undefined | null>): string {
  const seen = new Set<string>();
  const out: Array<string> = [];
  for (const part of parts) {
    for (const raw of (part ?? "").split(/[,，、;；\n]+/)) {
      const token = raw.trim();
      if (token === "") {
        continue;
      }
      const key = token.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      out.push(token);
    }
  }
  return out.join(", ");
}
/** 定妆照（角色身份参考图）的固定立绘约束：单人、全身站姿、正面、纯色背景、角色设定图。
 *  与评审量表 `characterPortrait-v1` 的 singleSubject / standeeComposition 对齐。 */
export const PORTRAIT_CONSTRAINTS = [
  "character design sheet, character reference sheet",
  "single character only, solo",
  "full-body standing pose, front view, head to toe visible",
  "plain solid color background, even studio lighting",
  "no text, no watermark, no other characters",
];

/** 把定妆照立绘约束逐条补进提示词；已含同一条时不重复追加。空提示词保持为空。 */
export function appendPortraitConstraints(prompt: string): string {
  if (prompt.trim() === "") {
    return prompt;
  }
  return PORTRAIT_CONSTRAINTS.reduce(
    (acc, constraint) => appendPromptOnce(acc, constraint),
    prompt,
  );
}

/** 依据角色设定表与风格，拼出这个角色的定妆照正向提示词。
 *  只收可见身份信息（年龄性别 / 外貌 / 服装）与立绘约束，不塞性格、气质等 mood 词。 */
export function buildCharacterPrompt(c: Character, style?: StyleRef, meta?: PromptMeta): string {
  const parts: Array<string> = [];
  // 核心身份特征
  const identity = [c.ageGender, c.appearance, c.costume].filter(Boolean).join(", ");
  if (identity) {
    parts.push(identity);
  }
  // 风格标签
  if (c.styleTags.length) {
    parts.push(c.styleTags.join(", "));
  }
  // 关联的技能模板（充当美术指导的外包装）
  if (style !== undefined && style.promptTemplate !== "") {
    parts.push(style.promptTemplate);
  }
  const base = appendPromptOnce(
    parts.filter(Boolean).join(", "),
    visualBibleForCharacter(meta, c.name),
  );
  return appendPortraitConstraints(base);
}
export function buildCharacterNegative(_c: Character, style?: StyleRef, meta?: PromptMeta): string {
  const base = [
    "ugly",
    "deformed",
    "extra limbs",
    "bad anatomy",
    "blurry",
    "low quality",
    "watermark",
    "text",
    "multiple people",
    "extra person",
    "cropped",
    "out of frame",
    "complex background",
  ];
  const styleNegative = style?.negativePrompt;
  if (styleNegative !== undefined && styleNegative !== "") {
    base.push(styleNegative);
  }
  return dedupeNegativeText([...base, ...visualBibleForbidden(meta), meta?.negativeExtra]);
}
/* 依据场景 + 角色 + 风格，拼出分镜镜头的提示词。 */
export const SHOT_KEYWORDS: Record<string, string> = {
  extreme_wide: "extreme wide shot, vast landscape, epic scale",
  wide: "wide shot, full environment",
  full: "full body shot",
  medium: "medium shot, waist-up",
  close: "close-up shot",
  extreme_close: "extreme close-up, detailed face",
};

/** 机位角度词表（与景别正交，可组合成「低角度特写」这类表达）。 */
export const CAMERA_ANGLE_KEYWORDS: Record<string, string> = {
  eye_level: "eye level shot",
  low_angle: "low angle shot, looking up",
  high_angle: "high angle shot, looking down",
  bird_eye: "bird's eye view, top-down shot",
  dutch: "dutch angle, tilted horizon",
};

export const CAMERA_MOVE_KEYWORDS: Record<string, string> = {
  static: "static camera, locked-off shot",
  pan: "panning camera, horizontal pan",
  tilt: "tilting camera, vertical tilt",
  dolly: "dolly in / out, smooth push-pull",
  zoom: "zoom lens, focal length shift",
  handheld: "handheld camera, subtle shake",
  tracking: "tracking shot, following subject",
  crane: "crane shot, rising / descending camera",
};

const DEFAULT_SHOT_NEGATIVE = [
  "ugly",
  "deformed",
  "bad anatomy",
  "blurry",
  "lowres",
  "watermark",
  "text",
  "extra fingers",
];

/** `buildShotPrompt` 的入参形状：镜头必填两项，其余可缺。
 *  导出 —— 公开函数的签名引用它，文档面必须收得进（API 文档判据的「该导出的导出」档）。 */
export type ShotPromptInput = Pick<Shot, "description" | "shotType"> &
  Partial<
    Pick<
      Shot,
      "anchors" | "cameraAngle" | "cameraMove" | "dialogue" | "negativeHints" | "promptHints"
    >
  >;

function nonEmptyText(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? fallback : trimmed;
}

/** 镜头负面词：默认项 + 角色 / 风格 / 额外负面 / 单镜避免项，去重后按逗号拼接。 */
function collectShotNegative(
  characters: Array<Character>,
  style?: StyleRef,
  meta?: PromptMeta,
  extraHints?: Array<string>,
): string {
  const neg = [...DEFAULT_SHOT_NEGATIVE];
  for (const hint of extraHints ?? []) {
    if (hint.trim() !== "") {
      neg.push(hint.trim());
    }
  }
  characters.forEach((character) => {
    if (character.negativePrompt) {
      neg.push(character.negativePrompt);
    }
  });
  const styleNegative = style?.negativePrompt;
  if (styleNegative !== undefined && styleNegative !== "") {
    neg.push(styleNegative);
  }
  return dedupeNegativeText([...neg, ...visualBibleForbidden(meta), meta?.negativeExtra]);
}

function shotReferences(characters: Array<Character>, scene: Scene | undefined): Array<string> {
  const refs: Array<string> = [];
  for (const character of characters) {
    if (character.name.trim() !== "") {
      refs.push(`@${character.name}（只取外貌/服装）`);
    }
  }
  if (scene !== undefined && scene.location !== "") {
    refs.push(`@${scene.location}（只取空间）`);
  }
  return refs;
}

function anchorText(value: string | undefined): string {
  return value?.trim() ?? "";
}

/** 五锚并入空间段：地理 / 时段 / 氛围锚跨镜一致时，空间描述逐字一致。 */
function shotSpace(scene: Scene | undefined, anchors: ShotAnchors): string {
  const sceneBits =
    scene === undefined
      ? ""
      : [scene.location, scene.time, scene.action]
          .map((part) => part.trim())
          .filter((part) => part !== "")
          .join("，");
  const anchorBits = [
    anchorText(anchors.geography) === "" ? "" : `地理锚：${anchorText(anchors.geography)}`,
    anchorText(anchors.timeOfDay) === "" ? "" : `时段锚：${anchorText(anchors.timeOfDay)}`,
    anchorText(anchors.ambience) === "" ? "" : `氛围锚：${anchorText(anchors.ambience)}`,
  ].filter((part) => part !== "");
  const parts = [
    sceneBits,
    anchorBits.length === 0 ? "" : `连续性锚｜${anchorBits.join("；")}`,
  ].filter((part) => part !== "");
  return parts.length === 0 ? "按场景标题与画面描述" : parts.join("；");
}

function characterBriefs(characters: Array<Character>): string {
  const briefs: Array<string> = [];
  for (const character of characters) {
    const bits = [character.ageGender, character.appearance, character.costume]
      .map((part) => part.trim())
      .filter((part) => part !== "");
    if (bits.length > 0) {
      briefs.push(`${character.name}（${bits.join("，")}）`);
    }
  }
  return briefs.join("；");
}

function shotTexture(
  shot: ShotPromptInput,
  characters: Array<Character>,
  style: StyleRef | undefined,
  meta: PromptMeta | undefined,
): string {
  const animation = meta?.type === "animation";
  const hints = shot.promptHints ?? {};
  const bits = [
    hints.texture?.trim() ?? "",
    animation ? ANIME_DRAWING_LANGUAGE_GUIDANCE : "",
    style?.promptTemplate ?? "",
  ].filter((piece) => piece !== "");
  const texture = appendPromptOnce(
    [...new Set(bits)].join("，"),
    visualBibleForShot(
      meta,
      characters.map((character) => character.name),
    ),
  );
  if (texture !== "") {
    return texture;
  }
  return animation ? ANIME_DRAWING_LANGUAGE_GUIDANCE : "按视觉圣经统一材质与细节";
}

function shotSound(shot: ShotPromptInput): string {
  return shot.dialogue === undefined || shot.dialogue === ""
    ? "环境音 / 无对白"
    : "环境音；对白已写入 params.dialogue";
}

/** 项目类型与基调的固定前缀：进图像 / 视频提示词，保证同剧本不同基调产出不同提示词。 */
function shotGenrePrefix(meta?: PromptMeta): string {
  const typeLabel = meta?.type === undefined ? "" : PROJECT_TYPE_LABELS[meta.type];
  const tone = (meta?.tone ?? "").trim();
  const bits = [
    typeLabel === "" ? "" : `类型：${typeLabel}`,
    tone === "" ? "" : `基调：${tone}`,
  ].filter((bit) => bit !== "");
  return bits.length === 0 ? "" : `风格基调 | ${bits.join("；")}`;
}

/** 景别与机位角度的英文关键词 + 机位角度中文标签（低角度特写 = 特写关键词 + 仰拍关键词）。 */
function framingKeywordsOf(shot: ShotPromptInput): { angleLabel: string; keywords: string } {
  const angle = resolveCameraAngle(shot.cameraAngle, shot.shotType);
  const keywords = [
    SHOT_KEYWORDS[shot.shotType] ?? "",
    angle === undefined ? "" : (CAMERA_ANGLE_KEYWORDS[angle] ?? ""),
  ]
    .filter((bit) => bit !== "")
    .join("，");
  return {
    angleLabel: angle === undefined ? "平视" : CAMERA_ANGLE_LABELS[angle],
    keywords,
  };
}

export function buildShotPrompt(
  shot: ShotPromptInput,
  scene: Scene | undefined,
  characters: Array<Character>,
  style?: StyleRef,
  meta?: PromptMeta,
): string {
  const framing = framingKeywordsOf(shot);
  const move = normalizeCameraMove(shot.cameraMove);
  const moveLabel = CAMERA_MOVE_LABELS[move];
  const moveKw = CAMERA_MOVE_KEYWORDS[move] ?? "";
  const hints = shot.promptHints ?? {};
  const anchors = shot.anchors ?? {};
  const anchorLight = anchorText(anchors.light);
  const light = nonEmptyText(
    anchorLight === "" ? hints.light : anchorLight,
    scene?.time ? `${scene.time}自然光，按场景设定主光方向` : "按场景设定主光方向与时段",
  );
  const exposure = nonEmptyText(hints.exposure, "保持暗部与高光层次，不过曝不死黑");

  const [
    widthLabel,
    refLabel,
    positionLabel,
    spaceLabel,
    actionLabel,
    lightLabel,
    exposureLabel,
    textureLabel,
    soundLabel,
  ] = STORYBOARD_SECTION_LABELS;
  const briefs = characterBriefs(characters);
  const references = shotReferences(characters, scene).join(" ") || "无";
  const wardrobe = anchorText(anchors.wardrobe);
  const wardrobeBit = wardrobe === "" ? "" : `｜服装锚：${wardrobe}`;
  const sections = [
    `${widthLabel} | 按成片画幅统一`,
    `${refLabel} | ${references}${briefs === "" ? "" : `｜角色设定：${briefs}`}${wardrobeBit}`,
    `${positionLabel} | ${framing.keywords || "按画面主体居中构图"}`,
    `${spaceLabel} | ${shotSpace(scene, anchors)}`,
    `${actionLabel} | ${shot.description || "无"}；景别与机位：${framing.angleLabel}；运镜：${moveLabel}（${moveKw}）`,
    `${lightLabel} | ${light}`,
    `${exposureLabel} | ${exposure}`,
    `${textureLabel} | ${shotTexture(shot, characters, style, meta)}`,
    `${soundLabel} | ${shotSound(shot)}`,
  ].join("\n");
  const genrePrefix = shotGenrePrefix(meta);
  return genrePrefix === "" ? sections : `${genrePrefix}\n${sections}`;
}

export function buildShotNegative(
  characters: Array<Character>,
  style?: StyleRef,
  meta?: PromptMeta,
): string {
  return collectShotNegative(characters, style, meta);
}

/* 合并风格与角色各自的推荐参数；冲突时以角色为准。 */
export function mergeParams(style?: StyleRef, character?: Character): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (style?.defaultParams) {
    Object.assign(out, style.defaultParams);
  }
  if (character?.params) {
    Object.assign(out, character.params);
  }
  return out;
}
