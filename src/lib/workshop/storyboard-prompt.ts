// ── 分镜提示词的单一出处：系统指令、用户消息与结构化输出 schema ──
// run 引擎、界面逐幕拆镜、界面从剧本提取三条通道共用本模块，避免提示词各自生长。

import { z } from "zod";

import { clamp } from "~/lib/clamp";
import { isRecord } from "~/lib/is-record";
import { extractJsonArray } from "~/lib/llm/parse";
import type { LLMMessage } from "~/lib/llm/types";
import { ANIME_DRAWING_LANGUAGE_GUIDANCE } from "~/lib/workshop/anime-guidance";
import { creationContextPrompt } from "./prompt-context";
import { ANCHOR_LABELS, CONTINUITY_ANCHORS, normalizeAnchors, type ShotAnchors } from "./segments";
import { AXIS_SIDES, SCREEN_DIRECTIONS, type AxisSide, type ScreenDirection } from "./shot-axis";

import {
  CAMERA_ANGLES,
  CAMERA_MOVES,
  PROJECT_TYPE_LABELS,
  SHOT_TYPES,
  isProjectType,
  normalizeCameraMove,
  normalizeShotType,
  resolveCameraAngle,
  type CameraAngle,
  type CameraMove,
  type Scene,
  type ShotPromptHints,
  type ShotType,
} from "./types";

/** 缺省单镜时长（秒）：模型漏填 durationSec 时使用，保证三个通道都带时长。 */
export const DEFAULT_SHOT_DURATION_SEC = 3;

/** 十段结构标签，顺序与制作流程的镜头提示词口径一致。 */
export const STORYBOARD_SECTION_LABELS = [
  "画幅",
  "参考",
  "主体位置",
  "空间",
  "动作",
  "光线",
  "曝光",
  "质感",
  "声音",
  "避免",
] as const;

/** 分镜提示词可选上下文（项目类型 / 基调 / 风格 / 目标总时长 / 分批上下文）。 */
export type StoryboardPromptOptions = {
  /** 分批时本批预算占比说明（如“按字数占比 30%”）。 */
  batchShareLabel?: string;
  /** 分批时本批时长预算（秒）；提供时优先作为本批目标，避免把全片预算重复下发到每批。 */
  batchTargetDurationSec?: number;
  /** 已有角色卡（姓名 / 外貌 / 服装 / 气质）；分镜沿用，不得另创冲突设定。 */
  characters?: ReadonlyArray<unknown> | undefined;
  /** 额外负面清单（不得出现在画面与设定中）。 */
  negativeExtra?: string | undefined;
  /** 分批提取时的批次范围说明（如「第 1-2 场」）。 */
  partLabel?: string;
  /** 上一场两句话梗概，帮助跨批保持镜头衔接。 */
  previousSummary?: string;
  projectType?: string | undefined;
  /** 定向重拆意见（上一版分镜的质量评审问题）：只修正涉及镜头，保留其余镜头一致性。 */
  revisionNotes?: Array<string>;
  singleScene?: boolean;
  styleName?: string | undefined;
  /** Skill 风格约束片段（promptTemplate 去掉 {subject} 占位）：进系统 / 用户提示词。 */
  stylePrompt?: string;
  targetDurationSec?: number;
  /** 项目基调（如热血 / 日常 / 悬疑）：决定镜头语言与画面情绪。 */
  tone?: string | undefined;
  /** 分批时全片目标总时长（秒），与 batchTargetDurationSec 一起用于说明占比。 */
  totalTargetDurationSec?: number;
  /** 视觉圣经（角色识别色、场景、时段、禁止项）；与剧本描述冲突时以圣经为准。 */
  visualBible?: string | undefined;
};

/** 三条通道归一后的单镜草稿（字段集固定，老字段缺失也会补齐）。 */
export type StoryboardShotDraft = {
  anchors: ShotAnchors;
  /** 机位在轴线哪一侧；模型未给出合法枚举时为 undefined。 */
  axisSide: AxisSide | undefined;
  /** 机位角度（平视 / 仰拍 / 俯拍…）；模型未给出合法枚举时为 undefined。 */
  cameraAngle: CameraAngle | undefined;
  cameraMove: CameraMove;
  characterNames: Array<string>;
  description: string;
  /** 英文画面描述（给模型用；中文 description 留给审阅）。 */
  descriptionEn: string;
  dialogue: string;
  durationSec: number;
  negativeHints: Array<string>;
  promptHints: Required<ShotPromptHints>;
  sceneHeading: string;
  /** 画面主体视线 / 运动方向；模型未给出合法枚举时为 undefined。 */
  screenDirection: ScreenDirection | undefined;
  shotType: ShotType;
};

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function namesOf(value: unknown): Array<string> {
  return Array.isArray(value) ? value.map((item: unknown) => String(item)) : [];
}

function durationOf(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(textOf(value));
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SHOT_DURATION_SEC;
  }
  return clamp(Math.round(parsed * 10) / 10, 0.5, 120);
}

function enumValueOf<T extends string>(value: unknown, allowed: ReadonlyArray<T>): T | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return allowed.find((item) => item === trimmed);
}

/** 把外来镜头对象收进统一草稿：景别 / 运镜走词表归一，缺省字段补稳定默认值。 */
export function normalizeStoryboardShot(raw: unknown): StoryboardShotDraft {
  const record = isRecord(raw) ? raw : {};
  const hints = isRecord(record["promptHints"]) ? record["promptHints"] : {};
  return {
    anchors: normalizeAnchors(record["anchors"]),
    axisSide: enumValueOf(record["axisSide"], AXIS_SIDES),
    sceneHeading: textOf(record["sceneHeading"]),
    shotType: normalizeShotType(record["shotType"]),
    cameraAngle: resolveCameraAngle(record["cameraAngle"], record["shotType"]),
    cameraMove: normalizeCameraMove(record["cameraMove"]),
    screenDirection: enumValueOf(record["screenDirection"], SCREEN_DIRECTIONS),
    description: textOf(record["description"]),
    descriptionEn: textOf(record["descriptionEn"]),
    characterNames: namesOf(record["characterNames"]),
    dialogue: textOf(record["dialogue"]),
    durationSec: durationOf(record["durationSec"]),
    promptHints: {
      light: textOf(hints["light"]),
      exposure: textOf(hints["exposure"]),
      texture: textOf(hints["texture"]),
    },
    negativeHints: namesOf(record["negativeHints"]),
  };
}

/** 单镜结构化 schema：字段与 `StoryboardShotDraft` 一一对应，解析后自动归一。 */
export const storyboardShotSchema = z
  .object({
    anchors: z.unknown().nullish(),
    sceneHeading: z.string().nullish(),
    shotType: z.string().nullish(),
    cameraAngle: z.string().nullish(),
    cameraMove: z.string().nullish(),
    screenDirection: z.string().nullish(),
    axisSide: z.string().nullish(),
    description: z.string().nullish(),
    descriptionEn: z.string().nullish(),
    characterNames: z.array(z.unknown()).nullish(),
    dialogue: z.string().nullish(),
    durationSec: z.union([z.number(), z.string()]).nullish(),
    promptHints: z
      .object({
        light: z.string().nullish(),
        exposure: z.string().nullish(),
        texture: z.string().nullish(),
      })
      .nullish(),
    negativeHints: z.array(z.unknown()).nullish(),
  })
  .transform((raw) => normalizeStoryboardShot(raw));

/** 镜头数组 schema：供 `completeLLMStructured` 与测试共用。 */
export const storyboardShotListSchema = z
  .array(z.unknown())
  .transform((items) => items.map((item) => normalizeStoryboardShot(item)));

/** 动画类型的分镜专属指引：运镜、作画术语与质感均要求显式落到字段。 */
export function animeStoryboardGuidance(): string {
  return `【动画类型专属指引】
- 画面质感使用作画术语描述：${ANIME_DRAWING_LANGUAGE_GUIDANCE}；写入 promptHints.texture。
- 动作按「预备—发力—缓冲」的关键帧描述法写清关键姿态与节奏，写入 description。
- 运镜从 ${CAMERA_MOVES.join(" / ")} 中取值写入 cameraMove，并用 pan / tilt / dolly / zoom / handheld 等镜头语言描述运动方向与速度，景别与运镜都要有变化。
- 机位角度按情绪取向从 ${CAMERA_ANGLES.join(" / ")} 中选（压迫 / 热血倾向 low_angle，俯视弱势倾向 high_angle），写入 cameraAngle。`;
}

/** 动画类型的剧本生成指引：把作画节奏与镜头意识前置到剧本阶段。 */
export function animeScriptGuidance(projectType?: string): string {
  if (projectType !== "animation") {
    return "";
  }
  return `动画类型专属要求：动作行写清关键动作的预备、发力与缓冲姿态；按镜头感拆分动作节拍，注明景别与运镜意图；画面质感使用作画术语（${ANIME_DRAWING_LANGUAGE_GUIDANCE}）。`;
}

function projectTypeLabel(projectType: string | undefined): string {
  if (isProjectType(projectType)) {
    return PROJECT_TYPE_LABELS[projectType];
  }
  return projectType === undefined || projectType === "" ? "未指定" : projectType;
}

function projectToneRule(options: StoryboardPromptOptions): string {
  const tone = (options.tone ?? "").trim();
  const typeGiven = options.projectType !== undefined && options.projectType !== "";
  if (!typeGiven && tone === "") {
    return "- 按项目类型与基调选择镜头语言：景别、运镜、光线与节奏要体现该类型气质。";
  }
  const typeText = `项目类型：${projectTypeLabel(options.projectType)}`;
  const toneText = tone === "" ? "" : `；基调：${tone}`;
  return `- ${typeText}${toneText}。按该类型与基调选择镜头语言（景别、运镜、光线、节奏与动作幅度都要体现）：如热血用快切 / 强运动 / 低机位 / 高反差，日常用平稳中景 / 柔和自然光 / 缓节奏，悬疑用阴影压迫构图 / 缓推 / 停顿留白；不要只复述类型标签。`;
}

function targetDurationOf(options: StoryboardPromptOptions): number | undefined {
  if (typeof options.totalTargetDurationSec === "number" && options.totalTargetDurationSec > 0) {
    return options.totalTargetDurationSec;
  }
  return typeof options.targetDurationSec === "number" && options.targetDurationSec > 0
    ? options.targetDurationSec
    : undefined;
}

function batchTargetDurationOf(options: StoryboardPromptOptions): number | undefined {
  return typeof options.batchTargetDurationSec === "number" && options.batchTargetDurationSec > 0
    ? options.batchTargetDurationSec
    : undefined;
}

function durationRuleOf(options: StoryboardPromptOptions): string {
  const totalTarget = targetDurationOf(options);
  const batchTarget = batchTargetDurationOf(options);
  if (batchTarget !== undefined) {
    const totalLabel = totalTarget === undefined ? "" : `（全片目标总时长 ${totalTarget} 秒）`;
    const shareLabel = options.batchShareLabel ? `，${options.batchShareLabel}` : "";
    return `本批目标时长 ${batchTarget} 秒${totalLabel}${shareLabel}：本批各镜 durationSec 之和应接近 ${batchTarget} 秒；不要按全片总时长给本批分配时长。`;
  }
  if (totalTarget !== undefined) {
    return `目标总时长 ${totalTarget} 秒：各镜 durationSec 之和应接近该目标。`;
  }
  return "每镜 durationSec 为正数秒（约 2-8 秒），按叙事节奏分配。";
}

/** 分镜系统提示词：统一字段、十段结构、时长约束与动画专属指引。 */
export function buildStoryboardSystemPrompt(options: StoryboardPromptOptions = {}): string {
  const sceneRule = options.singleScene
    ? "镜头数 2-5，景别与运镜要有变化。"
    : "按输入顺序拆出全部镜头，单场景镜头数 2-5，景别与运镜要有变化。";
  const durationRule = durationRuleOf(options);
  const anchorExample = `{ ${CONTINUITY_ANCHORS.map(
    (key) => `"${key}": "${ANCHOR_LABELS[key]}"`,
  ).join(", ")} }`;
  const lines = [
    "你是分镜师。把用户给出的剧本或场景拆解为按顺序排列的分镜镜头序列。",
    "只输出严格 JSON 数组，不要任何额外文字或代码围栏。每个元素必须包含：",
    `{ "sceneHeading": "所属场景标题", "anchors": ${anchorExample}, "shotType": "景别（拍多大），取值之一：${SHOT_TYPES.join(" / ")}", "cameraAngle": "机位角度（从哪儿拍），取值之一：${CAMERA_ANGLES.join(" / ")}", "cameraMove": "运镜，取值之一：${CAMERA_MOVES.join(" / ")}", "screenDirection": "画面视线/运动方向，取值之一：${SCREEN_DIRECTIONS.join(" / ")}", "axisSide": "机位在轴线哪一侧，取值之一：${AXIS_SIDES.join(" / ")}", "description": "画面描述（中文，具象，含主体动作与位置）", "descriptionEn": "英文画面描述（英文短语/短句：主体、动作、构图、光线、质感；不含画幅/声音/参考/避免/台词）", "characterNames": ["出场角色名，取自给定名单"], "dialogue": "该镜头的台词/旁白，可空字符串", "durationSec": 3, "promptHints": { "light": "光线（光源数量/方向/天气/时段）", "exposure": "曝光（压暗或提亮；保暗部或高光）", "texture": "质感（材质/赛璐璐/胶片颗粒等）" }, "negativeHints": ["本镜需要避免的内容"] }`,
    `每镜按十段结构组织画面信息，顺序固定：${STORYBOARD_SECTION_LABELS.join(" / ")}。`,
    `- 景别（shotType）与机位角度（cameraAngle）是两个独立字段：景别写拍多大（${SHOT_TYPES.join(" / ")}），角度写从哪儿拍（${CAMERA_ANGLES.join(" / ")}），可自由组合出「低角度特写」这类镜头；仰拍 / 俯拍写进 cameraAngle，不要塞进 shotType。`,
    `- 每镜必须填 screenDirection（${SCREEN_DIRECTIONS.join(" 或 ")}：主体视线 / 运动方向）与 axisSide（${AXIS_SIDES.join(" 或 ")}：机位在轴线哪一侧）；同一场景相邻镜 axisSide 必须保持一致，screenDirection 除有明确叙事动机外不得反转；两项不得留空。`,
    "- 画幅由成片层统一；参考写 @角色（只取外貌/服装）与 @场景（只取空间）；主体位置写明谁在画面哪一格、占多大；空间写前景/中景/背景与留白；动作写怎么动、多快、镜头怎么运动；光线/曝光/质感分别落到 promptHints；声音写环境音与对白；避免列 negativeHints。",
    "- 台词必须保留在 dialogue，不要塞进 description；出场角色名必须取自给定名单。",
    "- 视觉圣经与已有角色卡是硬约束：角色识别色、服装、场景、时段与禁止项必须与圣经一致；与剧本描述冲突时一律以圣经为准；已有角色卡中的姓名、外貌、服装必须沿用，不得另创冲突设定。",
    "- description 用中文给审阅；descriptionEn 用英文给模型：写成英文短语或短句，覆盖主体、动作、构图、光线与质感；不要写画幅、声音、参考、避免、台词，也不要写中文。",
    `- anchors 五锚（${CONTINUITY_ANCHORS.join(" / ")}）：同一场景内相邻镜逐字沿用上一镜的五项取值，场景切换时才给新值；每个键都写非空字符串。`,
    `- ${durationRule}`,
    `- ${sceneRule}`,
    projectToneRule(options),
    ...(options.stylePrompt !== undefined && options.stylePrompt.trim() !== ""
      ? [
          `- Skill 风格约束：${options.stylePrompt.trim()}；镜头语言、画面描述与 promptHints 必须体现该约束。`,
        ]
      : []),
    "- 除 descriptionEn 用英文外，其余字段全程使用中文。",
  ];
  if (options.projectType === "animation") {
    lines.push("", animeStoryboardGuidance());
  }
  const creationContext = creationContextPrompt(options, options.characters);
  if (creationContext !== "") {
    lines.push("", creationContext);
  }
  return lines.join("\n");
}

/** 默认系统提示词（未指定项目类型时）。 */
export const STORYBOARD_SYSTEM_PROMPT = buildStoryboardSystemPrompt();

function contextLines(options: StoryboardPromptOptions): Array<string> {
  const lines = [
    `项目类型：${projectTypeLabel(options.projectType)}`,
    `项目基调：${(options.tone ?? "").trim() || "未指定"}`,
  ];
  const totalTarget =
    typeof options.totalTargetDurationSec === "number" && options.totalTargetDurationSec > 0
      ? options.totalTargetDurationSec
      : typeof options.targetDurationSec === "number" && options.targetDurationSec > 0
        ? options.targetDurationSec
        : undefined;
  const batchTarget =
    typeof options.batchTargetDurationSec === "number" && options.batchTargetDurationSec > 0
      ? options.batchTargetDurationSec
      : undefined;
  if (batchTarget !== undefined) {
    const totalLabel = totalTarget === undefined ? "" : `（全片目标总时长 ${totalTarget} 秒）`;
    const shareLabel = options.batchShareLabel ? `，${options.batchShareLabel}` : "";
    lines.push(`本批目标时长：${batchTarget} 秒${totalLabel}${shareLabel}`);
    lines.push("注意：本批只负责本批场景的时长预算，不要按全片总时长分配。");
  } else if (totalTarget !== undefined) {
    lines.push(`目标总时长：${totalTarget} 秒（各镜 durationSec 之和控制在目标附近）`);
  }
  const creationContext = creationContextPrompt(options, options.characters);
  if (creationContext !== "") {
    lines.push(creationContext);
  }
  return lines;
}

/** 界面逐幕拆镜消息：单个场景 → 镜头数组。 */
export function buildStoryboardSceneMessages(
  scene: Pick<Scene, "heading" | "location" | "time" | "action" | "dialogue">,
  characterNames: Array<string>,
  styleName?: string,
  options: StoryboardPromptOptions = {},
): Array<LLMMessage> {
  const user = [
    `艺术风格：${styleName ?? "默认"}`,
    ...contextLines(options),
    `可选角色名单：${characterNames.join("、") || "（无）"}`,
    "",
    "场景：",
    `标题：${scene.heading}`,
    `地点：${scene.location}`,
    `时间：${scene.time}`,
    `画面：${scene.action}`,
    `台词：${scene.dialogue}`,
  ].join("\n");
  return [
    { role: "system", content: buildStoryboardSystemPrompt({ ...options, singleScene: true }) },
    { role: "user", content: user },
  ];
}

/** 剧本全文拆镜消息：run 引擎与界面「从剧本提取」共用；超长剧本由 `script-parser` 按场景装批。 */
export function buildStoryboardScriptMessages(
  script: string,
  characterNames: Array<string> = [],
  options: StoryboardPromptOptions = {},
): Array<LLMMessage> {
  const names = characterNames.filter((name) => name.trim() !== "").join("、");
  const lines = [
    `已有角色名单(优先使用这些名字):${names || "(无)"}`,
    ...contextLines(options),
    options.styleName !== undefined && options.styleName !== ""
      ? `艺术风格：${options.styleName}`
      : "",
    options.partLabel ? `本批范围：${options.partLabel}` : "",
    options.previousSummary ? `前情摘要（上一场）：${options.previousSummary}` : "",
    options.stylePrompt !== undefined && options.stylePrompt.trim() !== ""
      ? `Skill 风格约束：${options.stylePrompt.trim()}`
      : "",
    ...(options.revisionNotes !== undefined && options.revisionNotes.length > 0
      ? [
          "上一版分镜存在以下质量问题，请做定向重拆修正；未涉及镜头的场景锚点、角色与时间连续性保持一致：",
          ...options.revisionNotes.map((note) => `- ${note}`),
        ]
      : []),
    "",
    options.partLabel ? "本批剧本:" : "剧本全文:",
    script,
  ].filter((line) => line !== "");
  return [
    { role: "system", content: buildStoryboardSystemPrompt(options) },
    { role: "user", content: lines.join("\n") },
  ];
}

/** 解析 LLM 返回的镜头 JSON 数组；非法元素按空镜头兜底，不炸整批。 */
export function parseStoryboardShots(text: string): Array<StoryboardShotDraft> {
  const data = extractJsonArray(text);
  return data.map((item) => {
    const parsed = storyboardShotSchema.safeParse(item);
    return parsed.success ? parsed.data : normalizeStoryboardShot(item);
  });
}
