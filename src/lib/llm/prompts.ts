import { asRecord } from "~/lib/is-record";
import {
  animeScriptGuidance,
  buildStoryboardSceneMessages,
  parseStoryboardShots,
  STORYBOARD_SYSTEM_PROMPT,
  type StoryboardPromptOptions,
  type StoryboardShotDraft,
} from "~/lib/workshop/storyboard-prompt";
import { creationContextPrompt } from "~/lib/workshop/prompt-context";
import type { ProjectMeta } from "~/lib/workshop/types";
import type { ContentReviewContext } from "./prompt-context";
import { scoringAddendum } from "./script-review-prompts";
import type { LLMContentPart, LLMMessage } from "./types";
import { extractJson } from "./parse";

export * from "./script-review-prompts";
export type { ContentReviewContext } from "./prompt-context";

// ─────────────────────────────────────────────────────────────
// Script generation
// ─────────────────────────────────────────────────────────────
/** 将未知值安全转字符串：字符串原样返回，对象 JSON 序列化，避免 [object Object]。 */
function asText(v: unknown, fallback = ""): string {
  if (typeof v === "string") {
    return v;
  }
  if (v === undefined || v === null) {
    return fallback;
  }
  if (typeof v === "object") {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return JSON.stringify(v) ?? fallback;
  }
  if (typeof v === "function") {
    return v.name || fallback;
  }
  if (typeof v === "symbol" || typeof v === "bigint") {
    return v.toString();
  }
  if (typeof v === "number" || typeof v === "boolean") {
    return `${v}`;
  }
  return fallback;
}

/** 剧本工具「AI 生成剧本」系统提示:直接产出剧本 Markdown(不再是 JSON 场景数组)。 */
export const SCRIPT_MD_SYSTEM = `你是一位专业影视编剧助手。用户会提供项目信息（标题、类型、基调、梗概、视觉圣经、已有角色卡）和一段灵感或粗稿。请直接写出一份完整的剧本 Markdown。
要求：
- 只输出剧本 Markdown 正文，不要任何解释、前言或代码围栏。
- 用「## 场景N · 地点（时间）」作为场景标题（内/外景可写在标题里）。
- 动作/画面描述用「Δ 」开头逐条列出；台词/旁白用「V1 角色名: 台词」格式（V 后为镜内序号）。
- 剧本篇幅与场景数量随素材合理展开（一般 2-6 个场景），开头-发展-高潮结构清晰。
- 剧本标题必须使用项目标题（会话标题），不得另起标题或改写标题；项目标题缺省时可不写文档标题。
- 视觉圣经与已有角色卡是硬约束：角色识别色、服装、场景、时段与禁止项必须严格沿用；剧本描述与圣经冲突时以圣经为准。
- 全程使用中文，人物与动作要具体、可拍。`;

export type ScriptMarkdownPromptOptions = {
  /** 已有角色卡：写剧本时沿用其姓名、外貌与服装，避免另创设定。 */
  characters?: ReadonlyArray<unknown> | undefined;
};

export function buildScriptMarkdownMessages(
  meta: Pick<ProjectMeta, "type" | "tone" | "logline"> &
    Partial<Pick<ProjectMeta, "title" | "visualBible" | "negativeExtra">>,
  idea: string,
  options: ScriptMarkdownPromptOptions = {},
): Array<LLMMessage> {
  const creationContext = creationContextPrompt(meta, options.characters);
  const title = typeof meta.title === "string" ? meta.title.trim() : "";
  const user = [
    `项目标题：${title === "" ? "未指定" : title}`,
    `项目类型：${meta.type}`,
    `基调/情绪：${meta.tone || "未指定"}`,
    `一句话梗概：${meta.logline || "无"}`,
    creationContext,
    `灵感/粗稿：\n${idea}`,
  ]
    .filter((part) => part !== "")
    .join("\n");
  const animationGuidance = animeScriptGuidance(meta.type);
  return [
    {
      role: "system",
      content: animationGuidance
        ? `${SCRIPT_MD_SYSTEM}

${animationGuidance}`
        : SCRIPT_MD_SYSTEM,
    },
    { role: "user", content: user },
  ];
}

// ─────────────────────────────────────────────────────────────
// Workflow note translation（工作流库「说明」页签）
// ─────────────────────────────────────────────────────────────
/** 把工作流 note 说明翻译成中文的系统提示（ISSUE #4963）。
 *  note 里常有节点名 / 参数名 / 代码片段（如 `MiniMax H3`、`enable_lora`），
 *  这些技术标识符要原样保留，只译叙述性文字 —— 否则译文反而读不懂。 */
export const WORKFLOW_NOTE_TRANSLATE_SYSTEM = `你是一位技术文档翻译助手。用户会提供一段工作流说明（可能含英文、中文或混排）。请把它翻译成中文，要求：
- 只输出译文正文，不要任何解释、前言或代码围栏。
- 节点名、参数名、模型名、代码片段与专有名词（如 MiniMax H3、enable_lora、IMAGE）原样保留，只翻译叙述性文字。
- 已经是中文的内容原样返回，不要改写。
- 保留原文的换行与列表结构。`;

/** 构造一条 note 说明的翻译消息：系统提示固定，用户消息就是 note 正文。 */
export function buildWorkflowNoteTranslateMessages(text: string): Array<LLMMessage> {
  return [
    { role: "system", content: WORKFLOW_NOTE_TRANSLATE_SYSTEM },
    { role: "user", content: text },
  ];
}

// ─────────────────────────────────────────────────────────────
// Character design
// ─────────────────────────────────────────────────────────────
export const CHARACTER_SYSTEM = `你是角色设定助手。用户会给出一个角色的名字和（可选的）已有描述或风格。请补全该角色的视觉设定，用于 AI 绘画。
只输出严格 JSON 对象，不要额外文字或代码围栏：
{ "appearance": "外貌特征（发型、五官、身材、肤色等，具象）", "costume": "服装（具象，含颜色与材质）", "personality": "性格/气质关键词（用于画面情绪，逗号分隔）" }
全程使用中文。`;

export function buildCharacterMessages(c: {
  appearance?: string;
  costume?: string;
  name: string;
  personality?: string;
  skillName?: string | undefined;
  styleTags?: Array<string>;
}): Array<LLMMessage> {
  const brief = [
    c.name ? `名字：${c.name}` : "",
    c.appearance !== undefined && c.appearance !== "" ? `已有外貌：${c.appearance}` : "",
    c.costume !== undefined && c.costume !== "" ? `已有服装：${c.costume}` : "",
    c.personality !== undefined && c.personality !== "" ? `已有性格：${c.personality}` : "",
    c.styleTags !== undefined && c.styleTags.length > 0
      ? `风格标签：${c.styleTags.join("、")}`
      : "",
    c.skillName !== undefined && c.skillName !== "" ? `艺术风格：${c.skillName}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: CHARACTER_SYSTEM },
    { role: "user", content: brief || "请帮我设计一个原创角色" },
  ];
}

export type RawCharacter = {
  appearance: string;
  costume: string;
  personality: string;
};

export function parseCharacter(text: string): RawCharacter {
  // extractJson 走 JSON.parse，回复是字面量 null / 非对象时 asRecord 给出 null，`?? {}` 是唯一防线
  const obj = asRecord(extractJson(text)) ?? {};

  return {
    appearance: asText(obj["appearance"]),

    costume: asText(obj["costume"]),

    personality: asText(obj["personality"]),
  };
}

// 从一句话简介生成一份完整的角色卡。
export const CHARACTER_FROM_BRIEF_SYSTEM = `你是角色设定助手。用户会给一句角色设定或灵感，请生成一个完整的、可用于 AI 绘画的视觉角色卡。
只输出严格 JSON 对象，不要额外文字或代码围栏：
{ "name": "角色名", "appearance": "外貌特征（发型、五官、身材、肤色等，具象）", "costume": "服装（具象，含颜色与材质）", "personality": "性格/气质关键词（逗号分隔）" }
全程使用中文。`;

export function buildCharacterFromBriefMessages(brief: string): Array<LLMMessage> {
  return [
    { role: "system", content: CHARACTER_FROM_BRIEF_SYSTEM },
    { role: "user", content: brief },
  ];
}

export type RawCharacterFull = {
  name: string;
} & RawCharacter;

export function parseCharacterFull(text: string): RawCharacterFull {
  // 同上：extractJson 遇 JSON 字面量 null / 非对象时 asRecord 给出 null，`?? {}` 是唯一防线
  const obj = asRecord(extractJson(text)) ?? {};

  return {
    name: asText(obj["name"], "未命名角色"),

    appearance: asText(obj["appearance"]),

    costume: asText(obj["costume"]),

    personality: asText(obj["personality"]),
  };
}

// ─────────────────────────────────────────────────────────────
// Storyboard planning
// ─────────────────────────────────────────────────────────────
export const STORYBOARD_SYSTEM = STORYBOARD_SYSTEM_PROMPT;

export function buildStoryboardMessages(
  scene: Parameters<typeof buildStoryboardSceneMessages>[0],
  characterNames: Array<string>,
  styleName?: string,
  options: StoryboardPromptOptions = {},
): Array<LLMMessage> {
  return buildStoryboardSceneMessages(scene, characterNames, styleName, options);
}

export type RawShot = StoryboardShotDraft;

export function parseStoryboard(text: string): Array<RawShot> {
  return parseStoryboardShots(text);
}

// ─────────────────────────────────────────────────────────────
// Content review (Phase 8 · P8-1a：文本评审 —— 分镜镜头 / 角色卡)
// ─────────────────────────────────────────────────────────────

export const REVIEW_SYSTEM = `你是严格的 AI 生成内容质检评审。用户会给出创作上下文（项目类型 / 基调 / 梗概 / 剧本节选）与一条待评审内容（分镜镜头或角色卡的文本）。判断它是否合格：
- 画面 / 设定是否**具象、可拍**（不是空泛套话）；
- 是否与剧本、基调、项目意图一致（不跑题、不自相矛盾）；
- 关键信息是否完整（镜头要有明确主体与动作，角色卡要有可视外貌/服装）。
只输出严格 JSON 对象，不要任何解释或代码围栏：
{ "pass": true 或 false, "issues": ["逐条列出具体缺陷，合格则给空数组"], "suggestion": "不合格时给一句话改进方向（合格可留空）" }
全程使用中文，判断从严但务实：能拍、贴合剧本即算合格，不因风格偏好判不合格。`;

/** 组装「评审一条内容」的消息。`kindLabel` 是人读实体名（"分镜镜头" / "角色卡"），
 *  `sourceText` 是该实体的可评审文本（由调用方从记录提炼，纯文本、不含结构）。
 *  `rubricText` 可选：传入时系统提示词追加维度评分要求（FR-QA-07）。 */
export function buildReviewMessages(
  kindLabel: string,
  sourceText: string,
  ctx: ContentReviewContext,
  rubricText?: string,
): Array<LLMMessage> {
  const user = `【创作上下文】
项目标题：${ctx.title || "未命名"}
类型：${ctx.type || "未指定"}
基调：${ctx.tone || "未指定"}
梗概：${ctx.logline || "无"}
剧本节选：
${ctx.scriptExcerpt || "（无）"}

【待评审的${kindLabel}】
${sourceText}

请评审这份${kindLabel}是否合格。`;
  return [
    {
      role: "system",
      content: REVIEW_SYSTEM + scoringAddendum(rubricText ?? ""),
    },
    { role: "user", content: user },
  ];
}

export const REPROMPT_SYSTEM = `你是提示词改写助手。给定一条镜头的原提示词与评审意见，产出一版**改进后**的镜头画面提示词：保持原意与镜头定位，但具象化、修掉评审指出的缺陷（补主体/动作/光线，去掉含混或跑题的部分），用于 AI 文生图。若有视觉评审（看图）指出的画面硬伤（手部崩坏、角色走形、透视错误等），应优先修掉。
只输出严格 JSON 对象，不要任何解释或代码围栏：
{ "prompt": "改进后的镜头提示词（中文，具象、可拍）" }`;

// ─────────────────────────────────────────────────────────────
// Shot image review（P8-2：生图视觉评审 —— 多模态，看图 + 定妆照）
// ─────────────────────────────────────────────────────────────

/**
 * 生图视觉评审系统提示：看一张（或几张）图，对照提示词与角色定妆照给判定。
 * 维度与 `shotImage` rubric 对齐（与提示词对齐 / 角色一致性 / 构图景别 / 画面瑕疵），
 * 但**只看图**——文本提示词的对错由文本评审负责，这里评「图本身对不对题、崩没崩」。
 */
export const SHOT_IMAGE_REVIEW_SYSTEM = `你是严格的 AI 生图质检评审（多模态）。用户会给你一张生成的镜头图（可能还有该镜头出场角色的定妆照作参照），以及该镜头的提示词与景别设定。请**只看图**判断它是否合格：
- 与提示词对齐：画面是否还原了提示词的主体、动作、风格与关键元素；
- 角色一致性：出镜角色是否与定妆照一致（外貌 / 服装 / 发色等）；
- 构图景别：景别是否与设定相符、构图是否合格（主体出框 / 比例失调即不合格）；
- 画面瑕疵：是否有崩坏（手部 / 肢体畸形、多余肢体、可读文字水印、明显模糊）。
只输出严格 JSON 对象，不要任何解释或代码围栏：
{ "pass": true 或 false, "issues": ["逐条列出具体缺陷，合格则给空数组"], "suggestion": "不合格时给一句话改进方向（合格可留空）" }
全程使用中文，判断从严但务实：主题清楚、角色认得出、没崩即可算合格，不因风格偏好判不合格。`;

/** 视觉评审输入：图（镜头图 + 角色定妆照）+ 该镜的文本上下文。 */
export type ShotImageReviewInput = {
  /** 机位角度（如「仰拍」「平视」）；缺省 = 不参与评审。 */
  cameraAngle?: string | undefined;
  /** 出场角色名（用于角色一致性对照说明）。 */
  characterNames: Array<string>;
  /** 镜头产物图 URL（HTTP / data: base64）。 */
  imageUrl: string;
  /** 该镜出场角色的生效定妆照 URL（可能为空数组）。 */
  portraitUrls: Array<string>;
  /** 镜头提示词（文本评审评它写得好不好，这里只作对照）。 */
  prompt: string;
  /** 景别（如「中景」「特写」）。 */
  shotType: string;
};

/**
 * 组装「看图评审生图」的消息：system = 视觉评审系统提示 + 维度评分加段（rubric）；
 * user = 文本上下文（提示词 / 景别 / 角色名）+ 图块（镜头图 + 定妆照）。多模态内容块
 * 由 `messagesToWire` 按 provider 落地（OpenAI content 数组 / Ollama images）。
 */
export function buildShotImageReviewMessages(
  input: ShotImageReviewInput,
  rubricText?: string,
): Array<LLMMessage> {
  const context = `【镜头设定】
提示词：${input.prompt || "（无）"}
景别：${input.shotType || "未指定"}
机位角度：${input.cameraAngle ?? "未指定"}
出场角色：${input.characterNames.join("、") || "（无）"}

请对照上面的提示词与定妆照，评审这张图是否合格（重点看：对不对题、角色认不认得出、景别与机位角度对不对、有没有崩）。`;
  const imageParts: Array<LLMContentPart> = [
    { type: "image_url", image_url: { url: input.imageUrl } },
    ...input.portraitUrls
      .filter((url) => url.trim() !== "")
      .map((url) => ({
        /* SAFETY: 类型断言已复核 */
        type: "image_url" as const,
        image_url: { url },
      })),
  ];
  return [
    {
      role: "system",
      content: SHOT_IMAGE_REVIEW_SYSTEM + scoringAddendum(rubricText ?? ""),
    },
    {
      role: "user",
      // 文本上下文在前、图在后：多数多模态模型按「先读文再读图」理解更稳定。
      content: [{ type: "text", text: context }, ...imageParts],
    },
  ];
}

export const SHOT_VIDEO_REVIEW_SYSTEM = `你是严格的 AI 视频镜头质检评审（多模态）。用户会给你同一镜头视频按时间顺序抽取的 5 帧图（0% / 25% / 50% / 75% / 末帧，可能还有该镜头出场角色的定妆照作参照），以及该镜头的提示词与景别设定。请按以下维度判断它是否合格：
- 角色一致性：各帧里的角色是否与定妆照一致（发色 / 瞳色 / 服装 / 配饰 / 脸型），任何一帧角色漂移即不合格；
- 动作与分镜：动作是否连贯、有没有肢体畸形、多手多脚、穿模或突然变形；
- 画面稳定：是否明显闪烁、糊成一团、背景崩坏或出现可读文字水印；
- 与提示词对齐：画面主体、动作、风格是否还原设定。
只输出严格 JSON 对象，不要任何解释或代码围栏：
{ "pass": true 或 false, "issues": ["逐条列出具体缺陷，合格则给空数组"], "suggestion": "不合格时给一句话改进方向（合格可留空）" }
全程使用中文，判断从严但务实：角色能认出、动作说到底连贯、没崩即可合格，不因风格偏好判不合格。`;

export type ShotVideoReviewInput = {
  /** 机位角度（如「仰拍」）；缺省 = 不参与评审。 */
  cameraAngle?: string | undefined;
  characterNames: Array<string>;
  /** 视频抽帧图 URL（按时间顺序的首 / 25% / 中 / 75% / 末帧；缺帧时按实际可用列出）。 */
  frameUrls: Array<string>;
  portraitUrls: Array<string>;
  prompt: string;
  shotType: string;
};

export function buildShotVideoReviewMessages(
  input: ShotVideoReviewInput,
  rubricText?: string,
): Array<LLMMessage> {
  const context = `【镜头设定】
提示词：${input.prompt || "（无）"}
景别：${input.shotType || "未指定"}
机位角度：${input.cameraAngle ?? "未指定"}
出场角色：${input.characterNames.join("、") || "（无）"}
视频抽帧（按时间顺序 0% / 25% / 50% / 75% / 末帧）：${input.frameUrls.length} 张。

请对照上面的提示词、抽帧与定妆照，评审这个视频镜头是否合格（重点看角色漂移、动作连贯与画面稳定）。`;
  const imageParts: Array<LLMContentPart> = [
    ...input.frameUrls
      .filter((url) => url.trim() !== "")
      .map((url) => ({
        /* SAFETY: 类型断言已复核 */
        type: "image_url" as const,
        image_url: { url },
      })),
    ...input.portraitUrls
      .filter((url) => url.trim() !== "")
      .map((url) => ({
        /* SAFETY: 类型断言已复核 */
        type: "image_url" as const,
        image_url: { url },
      })),
  ];
  return [
    {
      role: "system",
      content: SHOT_VIDEO_REVIEW_SYSTEM + scoringAddendum(rubricText ?? ""),
    },
    {
      role: "user",
      content: [{ type: "text", text: context }, ...imageParts],
    },
  ];
}

/** 评审意见的最小形状（与 `ReviewVerdict` 结构兼容；这里不 import production 域，避免跨域耦合）。 */
export type RepromptFeedback = {
  issues: Array<string>;
  suggestion: string;
};

/** 组装「据评审意见改写镜头提示词」的消息。`sourceText` 是原提示词 / 画面描述文本。 */
export function buildShotRepromptMessages(
  sourceText: string,
  feedback: RepromptFeedback,
  ctx: ContentReviewContext,
): Array<LLMMessage> {
  const defects =
    feedback.issues.length > 0
      ? feedback.issues.map((issue) => `- ${issue}`).join("\n")
      : "（未逐条列出）";
  const user = `【创作上下文】
类型：${ctx.type || "未指定"}
基调：${ctx.tone || "未指定"}
剧本节选：
${ctx.scriptExcerpt || "（无）"}

【原镜头提示词】
${sourceText}

【评审指出的缺陷】
${defects}
【改进建议】${feedback.suggestion || "（无）"}

请产出改进后的镜头提示词。`;
  return [
    { role: "system", content: REPROMPT_SYSTEM },
    { role: "user", content: user },
  ];
}
