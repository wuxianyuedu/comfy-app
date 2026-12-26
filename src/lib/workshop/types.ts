// ── 工坊共享类型 ─────────────────────────────────────────
// 全链路创作流水线：剧本 → 角色 → 分镜 → 生成
import { z } from "zod";
import { isPlainRecord } from "~/lib/is-record";
import type { FilmOutputSpec } from "~/lib/film/film-output";
import { normalizeCameraMove, shotPromptHintsSchema } from "./shot-prompt-fields";

export * from "./shot-prompt-fields";
import { shotReviewSchema } from "./shot-review";
import { normalizeShotPromptInput } from "./prompt-override";
import { videoQcReadingSchema } from "./video-qc";
/* 整条流水线的项目元数据。 */
export type ProjectMeta = {
  logline: string; // 一句话的卖点概述
  negativeExtra?: string; // 额外负面提示词
  output?: FilmOutputSpec; // 项目级成片规格（缺省 16:9 / 1080p / 24fps）
  /** 用 Markdown 写的自由剧本全文（在剧本编辑器里可见）。 */
  scriptMarkdown?: string;
  title: string;
  tone: string; // e.g. "温暖治愈", "悬疑紧张"
  ttsWorkflowId?: string; // 项目级默认 TTS 工作流：自主 run 建片时给逐镜对白配音
  type: ProjectType;
  visualBible?: string;
};
/** `ProjectType` 的运行期词表：union 与守卫同一出处，写法同 `SHOT_TYPES`。 */
export const PROJECT_TYPES = [
  "short_video", // 短视频
  "micro_film", // 微电影
  "animation", // 动画
  "ad", // 广告
  "comic", // 漫画/漫剧
  "other",
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];
/** `ProjectType` 运行期守卫：外来值收进 union，不在词表返回 false，由调用点按自己的口径回落。 */
export function isProjectType(v: unknown): v is ProjectType {
  return PROJECT_TYPES.some((candidate) => candidate === v);
}
/* 剧本里的一个场景。 */
export type Scene = {
  action: string; // 画面/动作描述
  dialogue: string; // 台词/旁白
  heading: string; // 场景标题 e.g. "场景1 · 清晨的咖啡馆"
  id: string;
  location: string; // 地点
  shotCount: number; // suggested number of shots
  time: string; // 时间
};
/** 定妆照来源通道：本机 ComfyUI 工作流 / 远端 API 直连 / 外部导入的现成图。 */
export type PortraitSource = "local" | "remote" | "import";
/**
 * 生成状态（图片与视频片段共用同一套）。写成联合类型三遍就是三份事实
 * （§12.12）：`Shot.status`、`Shot.clipStatus`、`Asset.status` 现在都指向这里，
 * 而写侧契约要按**同一份**枚举校验取值。
 */
/* SAFETY: 类型断言已复核 */
export const SHOT_STATUSES = ["idle", "queued", "running", "done", "failed", "stale"] as const;
export type ShotStatus = (typeof SHOT_STATUSES)[number];

/* SAFETY: 类型断言已复核 */
export const MOTION_LEVELS = ["low", "medium", "high"] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];
/* SAFETY: 类型断言已复核 */
export const TRANSITIONS = ["cut", "dissolve", "fade"] as const;
export type Transition = (typeof TRANSITIONS)[number];
export const MOTION_LABELS: Record<MotionLevel, string> = {
  low: "轻运动",
  medium: "中运动",
  high: "强运动",
};

export const TRANSITION_LABELS: Record<Transition, string> = {
  cut: "硬切",
  dissolve: "叠化",
  fade: "淡入淡出",
};

/**
 * 景别的**唯一取值清单**。
 *
 * 为什么是一份数组而不是联合类型字面量：`ShotType` 由它派生，
 * 而清单本身要被三类人共用 —— 提示词里那句「取值之一：…」（两处曾各自抄一份，
 * 加一个景别就要记得改两边，第三边还会忘）、`SHOT_TYPE_LABELS` 的键、
 * 以及**从 LLM 回来的字符串**收窄回 `ShotType` 的那条判据
 *（`normalizeShotType`）。曾经有一份把这条收窄跳过去、直接压成 `never` 型，
 * 表现是「LLM 说什么就存什么」，而类型层完全不知道。
 */
/* SAFETY: 类型断言已复核 */
export const SHOT_TYPES = [
  "extreme_wide", // 大远景
  "wide", // 远景
  "full", // 全景
  "medium", // 中景
  "close", // 近景
  "extreme_close", // 特写
  "poi", // 仰拍
  "pod", // 俯拍
] as const;
export type ShotType = (typeof SHOT_TYPES)[number];

/** 默认景别：清单里的那一档（`normalizeShotType` 的回落值）。 */
export const DEFAULT_SHOT_TYPE: ShotType = "medium";
/** 把**外来**的景别值（LLM 输出、解析出的 JSON、URL 参数）收进清单。
 *  不在清单里的一律回落默认档 —— 不抛错（一条镜头的景别写错不该毁掉整批解析），
 *  但也不放它进类型系统。 */
function isShotType(v: unknown): v is ShotType {
  return typeof v === "string" && SHOT_TYPES.some((type) => type === v);
}

export function normalizeShotType(raw: unknown): ShotType {
  return isShotType(raw) ? raw : DEFAULT_SHOT_TYPE;
}
export const SHOT_TYPE_LABELS: Record<ShotType, string> = {
  extreme_wide: "大远景",
  wide: "远景",
  full: "全景",
  medium: "中景",
  close: "近景",
  extreme_close: "特写",
  poi: "仰拍",
  pod: "俯拍",
};
export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  short_video: "短视频",
  micro_film: "微电影",
  animation: "动画",
  ad: "广告",
  comic: "漫画/漫剧",
  other: "其他",
};

/* 从技能系统取来的风格预设（SkillData 的子集）。 */
export type StyleRef = {
  defaultParams?: Record<string, unknown>;
  icon: string;
  name: string;
  negativePrompt?: string;
  promptTemplate: string;
  slug: string;
};

// ── 全链路流水线的阶段 ─────────────────────────────────

export type PipelineStageId =
  | "script"
  | "character"
  | "storyboard"
  | "shot_generation"
  | "video_generation"
  | "final_edit";

/** 流水线阶段的单调序（下标即推进度，越靠后越「完成」）。 */
export const PIPELINE_STAGE_ORDER: ReadonlyArray<PipelineStageId> = [
  "script",
  "character",
  "storyboard",
  "shot_generation",
  "video_generation",
  "final_edit",
];

/**
 * 阶段游标只进不退（ISSUE #3902）：set* / generate* 工具各想把 stage 拨到
 * 自己那一格，但会话已推进到更后面时（如已 final_edit），补调前面的工具
 * 不应把游标拉回去 —— 取两者中更靠后的那一格。
 */
export function advancePipelineStage(
  current: PipelineStageId,
  next: PipelineStageId,
): PipelineStageId {
  return PIPELINE_STAGE_ORDER.indexOf(next) > PIPELINE_STAGE_ORDER.indexOf(current)
    ? next
    : current;
}

export type StageStatus = "locked" | "pending" | "ready" | "done" | "stale";

export type PipelineStage = {
  count: number; // e.g. scenes / characters / shots / completed shots
  id: PipelineStageId;
  label: string;
  status: StageStatus;
  total: number; // total expected items; 0 means not estimable yet
};

export type AssetKind =
  | "script"
  | "storyboard_script"
  | "character_card"
  | "scene_image"
  | "video_clip"
  | "audio"
  | "final_video";

export type Asset = {
  createdAt: string;
  /** 可选：关联的实体 id（场景 / 镜头 / 角色）。 */
  entityId?: string;
  id: string;
  kind: AssetKind;
  /** 生成类媒体专用的生成状态。 */
  status?: ShotStatus;
  title: string;
  /** 媒体素材的 URL 或路径。 */
  url?: string;
};

/* ── 写侧入参契约（外部可控的那一份 Character[] / Shot[]）────────────────
 *
 * 为什么写在类型旁边而不是 MCP 文件里：这一层的形状只有**一份事实**（上面的接口），
 * 契约与接口分两处就会漂移。而它要挡的是能直接把 JSON 递进来的调用方 ——
 * `workshop_set_characters` / `workshop_set_storyboard` 是**整幅覆盖**草稿并落库，
 * MCP 侧原本是 `z.array(z.any())` 再压进 `Character[]`（以 `never` 型兜底），等于任何形状都能进。
 * 两个实测到的后果：`styleTags` 给成字符串时 `buildCharacterPrompt` 先过
 * `c.styleTags.length`（字符串也成立）再 `.join()` → TypeError 直接把写入路径打断；
 * `characterIds` 同理被 `rebuildShotPrompts` 的 `.includes` 用掉。
 *
 * 口径四条：
 *   · **只有「缺了就没法被引用」的才必填**（id / name / index / sceneId 这类）；
 *   · **可缺省的补默认**（文本 → ""，列表 → []），因为下游是无条件读取它们；
 *   · **枚举按既有归一器走**：必填枚举（景别）认不出落默认档，可选枚举认不出
 *     **当没给** —— 一个拼错的可选字段不该把整批镜头拒收，脏值更不该落进草稿；
 *   · `positivePrompt` / `negativePrompt` 由服务端 `rebuildCharacterPrompts` / `rebuildShotPrompts`
 *     **重算**，这里只给空串占位；镜头的 `prompt` 默认也重算，只有显式带
 *     `promptOverridden: true` 且给了非空 `prompt` 时才按覆盖值保留。
 *
 * zod 对未声明的键默认**丢弃**，所以"顺手多带一个字段"不会污染草稿；
 * 空数组是**合法**的（那是"清空这一阶段"，与上面的整幅覆盖语义一致）。
 */

/** 字符串列表：模型常把单个标签写成字符串（`"皮克斯"`），认得就收成一行。 */
const stringList = z
  .union([z.array(z.string()), z.string()])
  .transform((value) => (typeof value === "string" ? [value] : value));

/**
 * 可选枚举：认不出的值一律当成「没给」（见上方口径第三条）。`.optional()` 必须包在
 * `.transform()` 外面，否则输出类型会变成必带该键，所有字面量集体报 `TS2741`。
 */
function includesEnumValue<const T extends ReadonlyArray<string>>(
  values: T,
  value: unknown,
): value is T[number] {
  return typeof value === "string" && values.some((candidate) => candidate === value);
}

function optionalEnum<const T extends ReadonlyArray<string>>(values: T) {
  return z
    .unknown()
    .transform((value) => (includesEnumValue(values, value) ? value : undefined))
    .optional();
}

/** 只收对象：`params` 是必填字段，非对象（含缺省）一律换成空对象。 */
function paramsObject(value: unknown): Record<string, unknown> {
  return isPlainRecord(value) ? value : {};
}

/** 声音绑定（ISSUE #5213）：音色 / 方言 / 语速。角色卡与镜头各持一份，镜头可覆写；
 *  随草稿 JSON 列持久化，新增字段不需要数据库迁移。 */
const voiceBindingSchema = z.object({
  timbre: z.string().optional(), // 音色名 / 音色 id
  dialect: z.string().optional(), // 方言（如「普通话」「四川话」）
  speed: z.number().positive().optional(), // 语速倍率（>0）
  /** 目标语言（ISSUE #5280）：多语配音时下发给 TTS 工作流。 */
  language: z.string().optional(),
});

export const characterPortraitInputSchema = z.object({
  /** 浏览器可直接引用的图片地址（本机产物走 /api/generated，导入走素材库）。 */
  url: z.string().min(1),
  source: z.enum(["local", "remote", "import"]),
  /** 生成时使用的模型（本机 checkpoint / 远端 API 模型名），导入来源没有。 */
  model: z.string().optional(),
  /** 本机通道的 ComfyUI 任务 id，便于回溯任务历史。 */
  taskId: z.string().optional(),
  /** 缺省时补当下时间戳（0 会让它永远排在最前，排序是这张卡的用途之一）。
   *  默认值落在这一层：外层 `.transform` 里补会把「输入可缺」写成
   *  「输出必带这个键（值可为 undefined）」，与消费侧的可选声明正好反过来。 */
  createdAt: z
    .number()
    .int()
    .nonnegative()
    .default(() => Date.now()),
});

/** 写读两侧共用的角色字段（提示词不在其中：写侧由服务端重算，读侧单独补齐）。 */
const characterBaseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** 用户每改一次该角色就 +1（#2623）；旧数据缺省按 0 读，人工裁决据它判新鲜度。 */
  rev: z.number().int().nonnegative().optional(),
  /** 人工裁决（#2623 机器衍生字段）：宽容读取，消费侧走 `getRecordHumanVerdict`。 */
  humanVerdict: z.unknown().optional(),
  ageGender: z.string().default(""), // 年龄/性别
  appearance: z.string().default(""), // 外貌特征
  costume: z.string().default(""), // 服装
  personality: z.string().default(""), // 性格
  temperament: z.string().default(""), // 气质
  styleTags: stringList.default([]), // 自由风格关键词（如 ["皮克斯", "厚涂"]）
  skillSlug: z.string().optional(), // 关联的画风 Skill
  /** 定妆照候选（多次生成 / 外部导入累积；上限见 character-portrait.ts），随角色草稿 JSON 持久化。 */
  portraits: z.array(characterPortraitInputSchema).optional(),
  /** 已选定的定妆照（portraits 里的一张），后续分镜图以此作为参考图。 */
  portraitUrl: z.string().optional(),
  /** 角色表演参考视频（ISSUE #5296）：定妆照动画化的短参照（开口/转头/眨眼/呼吸 + 声音），
   *  后续镜头优先以此为表演锚点；失败或没配视频工作流时留空，回落定妆照。 */
  performanceUrl: z
    .string()
    .optional()
    .describe("角色表演参考视频地址（开口/转头/眨眼/呼吸的短参照）；留空回落定妆照"),
  performanceFrameUrl: z.string().optional().describe("表演参考代表帧（中段抽帧，图生图只用它）"),
  /** 角色三视图（ISSUE #6264）：从定妆照派生的正/侧/背角度锚点，镜头生图时作为额外参考图
   *  注入（大角度变化比单张正面定妆照锁得更稳）。圣经 `threeView` 锚点读此字段；
   *  没配三视图工作流或生成失败时留空，回落定妆照、不冒充已备齐。 */
  threeViewUrl: z
    .string()
    .optional()
    .describe("角色三视图（正/侧/背）地址；作为镜头生图的角度锚点，留空回落定妆照"),
  params: z.unknown().optional().transform(paramsObject), // 推荐生成参数
  /** 绑定的 LoRA 文件名（模型库 loras 目录）。提交时按镜头出场顺序收集全部绑定，
   *  经 lora-name / lora-strength 契约口（多槽带序号）下发；没绑或槽位不足时回落图内配置。 */
  loraName: z.string().optional(),
  /** LoRA 强度（0~2，缺省 1 由工作流图内值兜底）。 */
  loraStrength: z.number().optional(),
  /** 角色声音绑定（ISSUE #5213）：逐镜配音沿用此音色 / 方言 / 语速，镜头可覆写。 */
  voice: voiceBindingSchema.optional(),
  voiceId: z.string().optional(), // 角色音色，与 voice.timbre 同义，缺省回落
  review: z.unknown().optional(),
  portraitReview: z.unknown().optional(),
  threeViewReview: z.unknown().optional(),
});

/**
 * 读侧 / 持久化角色形状（ISSUE #5536）：与写侧共用字段，但**保留**
 * `positivePrompt` / `negativePrompt`（缺省补空串）。
 *
 * 拆开的理由：写侧契约故意把提示词清空（由服务端重算），而 `Character` 又是
 * 持久化草稿的类型 —— 此前两者共用一份 output schema，`characterInputSchema.parse`
 * 的「写侧清空」被当成了 `Character` 的语义，调用方传进来的提示词被静默丢弃。
 */
export const characterSchema = characterBaseSchema.extend({
  positivePrompt: z.string().default(""),
  negativePrompt: z.string().default(""),
});

/**
 * MCP 写侧角色入参契约：提示词由服务端 `rebuildCharacterPrompts` 重算，
 * 输入里带什么都不信 ⇒ 输出强制空串（#5536 只拆形状，不放开写侧直写提示词）。
 */
export const characterInputSchema = characterBaseSchema.transform((character) => ({
  ...character,
  positivePrompt: "",
  negativePrompt: "",
}));

/** 跨镜五锚（ISSUE #5304）：光照 / 服装 / 时段 / 地理 / 音床，逐字复制防漂移；
 *  全部可选，留空 = 这一项不参与核对，老草稿不破。显式列字段而非 z.record(z.string())，
 *  避免在 MCP 的 JSON Schema 上落成「任意对象」真空口。 */
export const shotAnchorsSchema = z.object({
  ambience: z.string().optional(),
  geography: z.string().optional(),
  light: z.string().optional(),
  timeOfDay: z.string().optional(),
  wardrobe: z.string().optional(),
});

/** 写读两侧共用的镜头字段（提示词不在其中：写侧由服务端重算，读侧单独补齐）。 */
const shotBaseSchema = z.object({
  id: z.string().min(1),
  index: z.number().int(), // 镜号
  sceneId: z.string().default(""), // 来源场景
  sceneHeading: z.string().default(""),
  /**
   * 景别走**既有归一器**（脏值落默认档，不原样落库）。
   *
   * 为什么不写 `z.unknown().transform(normalizeShotType)`：MCP 的入参校验发生在
   * SDK 从 zod 推出的 **JSON Schema** 上，`z.unknown()` 在那里是「非可选」，
   * 于是「模型压根没给景别」这种最常见的情况会在边界直接被拒
   * （实测 `expected nonoptional, received undefined at shots[0].shotType`）。
   * `.default()` 才同时在两层成立：JSON Schema 里是带 default 的可选字段，
   * zod 侧缺值先补默认再交给归一器。
   */
  shotType: z
    .string()
    .default(DEFAULT_SHOT_TYPE)
    .transform((value) => normalizeShotType(value)),
  cameraMove: z
    .string()
    .transform((value) => normalizeCameraMove(value))
    .optional(),
  description: z.string().default(""), // 画面描述
  promptHints: shotPromptHintsSchema.optional(), // 十段结构中的光线 / 曝光 / 质感
  negativeHints: z.array(z.string()).optional(), // 十段结构中的避免项
  characterIds: stringList.default([]), // 关联角色
  skillSlug: z.string().optional(),
  promptOverridden: z.boolean().optional(), // 风格 Skill / 提示词覆盖（重算保留显式 prompt，改描述等清标记）
  status: z.enum(SHOT_STATUSES).default("idle"),
  taskId: z.string().optional(),
  imageUrl: z.string().optional(),
  /** 镜头级参考图（#4355）：首张为主图，其余按序落其余参考图槽；上限 16 张
   *  （超出按序截断，UI 侧同样限 16）。留空 = 回落「出场角色的定妆照」
   *  （既有口径，见 feature-workshop-flow.md §4）。`.optional()` 收在**最外层**
   *  （transform 之后）：输出类型里这个键保持可选，旧的对象字面量不破。 */
  referenceImages: stringList.transform((value) => value.slice(0, 16)).optional(),
  /** 参考图职责（ISSUE #5298）：与 referenceImages 逐槽对应；一张图只负责一件事
   *  （identity / texture / background / wardrobe / prop / performance）。缺省或脏值一律按 identity，
   *  老草稿的字符串列表不破；上限仍为 16。 */
  referenceRoles: z
    .array(z.enum(["background", "identity", "performance", "prop", "texture", "wardrobe"]))
    .transform((value) => value.slice(0, 16))
    .optional()
    .describe(
      "每张参考图的职责，与 referenceImages 逐槽对应；取值 identity/texture/background/wardrobe/prop/performance，缺项按 identity",
    ),
  // ── 视频生成计划 ──
  dialogue: z.string().optional(), // 对白 / 字幕文本
  /** 逐镜声音覆写（ISSUE #5213）：覆盖出场角色的声音绑定。 */
  voice: voiceBindingSchema.optional(),
  /** 逐镜配音产物地址（ISSUE #5213）：TTS 链路回写，成片合成混入对白轨。 */
  audioUrl: z.string().optional(),
  /** 镜头级审批（ISSUE #5216）：显式 false = 未批准，正式生图跳过；缺省 = 沿用旧行为（已批准）。 */
  approved: z.boolean().optional(),
  /** 帧级评审记录（ISSUE #5502）：结论 / 原因模板 / 锚点批注；可选，老数据不破。 */
  review: shotReviewSchema.optional(),
  /** 生视频质检读数（ISSUE #5504）：外部评测写入，缺项按「没量到」。 */
  videoQC: videoQcReadingSchema.optional(),
  /** 低草图预览地址（ISSUE #5216）：正式生图前的廉价试错层，失败不影响正式出图。 */
  previewUrl: z.string().optional(),
  motion: optionalEnum(MOTION_LEVELS), // 运动强度（I2V）
  duration: z.number().optional(), // 镜头时长（秒）
  transition: optionalEnum(TRANSITIONS), // 与下一镜的转场
  clipStatus: optionalEnum(SHOT_STATUSES),
  clipUrl: z.string().optional(), // 生成的视频片段地址
  /** 本镜片段由哪条通道生成（ISSUE #6262）：lipSync = 口型通道，i2v = 图生视频（含回落）。
   *  缺省 = 生成侧没留痕（旧草稿），不按任何一条冒充。 */
  videoVia: optionalEnum(["lipSync", "i2v"]),
  /** 有对白但没配口型工作流时的可见回落提示（ISSUE #6262）。留空 = 没有回落可报。 */
  lipSyncNotice: z.string().optional(),
  /** 逐镜口型同步开关：auto = 有对白且配了口型工作流才走口型；on = 强制开启；off = 强制关闭。 */
  lipSync: optionalEnum(["auto", "on", "off"]),
  /** 生成选段（ISSUE #5299）：一段生成里可保留多个可用选段，成片合成按第一段裁剪；
   *  留空 = 用整段，老数据不破。 */
  segments: z
    .array(
      z.object({
        end: z.number().positive(),
        purpose: z.string().max(80).optional(),
        start: z.number().nonnegative(),
      }),
    )
    .transform((value) => value.slice(0, 16))
    .optional()
    .describe(
      "生成选段列表（最多 16）：每项 start 起点秒、end 终点秒（须大于 start）、purpose 用途；成片只取第一段，留空用整段",
    ),
  /** 跨镜五锚（ISSUE #5304）：相邻镜同一锚逐字复制，漂移只提示不阻断。 */
  anchors: shotAnchorsSchema
    .optional()
    .describe(
      "跨镜五锚（light/wardrobe/timeOfDay/geography/ambience）：相邻镜同一锚须逐字复制，留空不参与核对",
    ),
  /** 跨镜接力（ISSUE #5212）：从这一镜的尾帧抽图当本镜首帧；留空 = 用定稿图。
   *  服务端建片与工坊 / MCP 生视频提交都消费它（生成本镜前真抽尾帧，不靠模型自觉）。 */
  continuityFromShotId: z.string().optional(),
  /** 机位覆盖（ISSUE #5297）：引用一条已成立的基础动作片段，换机位重拍同一动作；
   *  留空 = 常规逐镜生成。与 `continuityFromShotId`（时间接续）分工不同。 */
  coverageFromShotId: z
    .string()
    .optional()
    .describe(
      "基础动作镜的 id（须本片已有片段且排在本镜之前）；换机位重拍同一动作，与尾帧接力互斥",
    ),
  /** 覆盖机位预设：wide / low / foreground；缺省由工作流自身机位决定。 */
  coveragePreset: optionalEnum(["foreground", "low", "wide"]).describe(
    "覆盖机位预设：wide（更宽）/ low（低角度）/ foreground（前景遮挡）",
  ),
  /** 画面方向（ISSUE #5308）：toward-left / toward-right，写死视线方向，相邻镜相反给越轴提示。 */
  screenDirection: optionalEnum(["toward-left", "toward-right"]).describe(
    "画面里主体的方向：toward-right（画左朝右）/ toward-left（画右朝左）；相邻镜相反会越轴",
  ),
  /** 轴线侧（ISSUE #5308）：left / right，相邻镜分属两侧给越轴提示。 */
  axisSide: optionalEnum(["left", "right"]).describe(
    "机位在轴线哪一侧：left / right；同一场须保持一致，相邻镜分属两侧会越轴",
  ),
  /** 分镜专业字段（ISSUE #5507 G-QA-FIELD / #5486）：动作节拍（画面动作层级描述）；缺省不参与导出核对。 */
  actionBeat: z.string().optional(),
  /** 分镜专业字段（ISSUE #5507 G-QA-FIELD / #5486）：台词时间码（对白入轨时间）；缺省不参与导出核对。 */
  dialogueTiming: z.string().optional(),
  /** 分镜专业字段（ISSUE #5507 G-QA-FIELD / #5486）：BGM情绪 / 音效情绪；缺省不参与导出核对。 */
  soundMood: z.string().optional(),
  /** 分镜专业字段（ISSUE #5507 G-QA-FIELD / #5486）：镜头备注；缺省不参与导出核对。 */
  notes: z.string().optional(),
  /** 分镜专业字段（ISSUE #5507 G-QA-FIELD / #5486）：镜头焦段（mm）；缺省不参与导出核对。 */
  cameraFocalLength: z.number().optional(),
  /** 定稿图的带修改重跑历史（FR-QA-09）：局部重绘 / 放大的新任务与原任务追溯链。新的在前。 */
  reworkHistory: z
    .array(
      z.object({
        kind: z.enum(["local-redraw", "upscale"]),
        mask: z.string().optional(),
        maskRegion: z
          .object({
            height: z.number(),
            width: z.number(),
            x: z.number(),
            y: z.number(),
          })
          .optional(),
        parentTaskId: z.string(),
        prompt: z.string().optional(),
        resultImage: z.string().optional(),
        sourceImage: z.string().optional(),
        taskId: z.string().optional(),
        upscaleFactor: z.union([z.literal(2), z.literal(4)]).optional(),
      }),
    )
    .transform((value) => value.slice(0, 50))
    .optional()
    .describe("带修改重跑历史（局部重绘 / 放大）：每项 parentTaskId 指回原任务，新的在前"),
  /** 本机视频任务 id（随草稿持久化，重挂载后恢复失联任务）；API 直连通道 remoteTaskId 不落这里。 */
  clipTaskId: z.string().optional(),
  params: z.unknown().optional().transform(paramsObject),
});

/** 读侧 / 持久化镜头形状（ISSUE #5536）：保留 `prompt` / `negativePrompt`（缺省补空串）。 */
export const shotSchema = shotBaseSchema.extend({
  prompt: z.string().default(""),
  negativePrompt: z.string().default(""),
});

/** MCP 写侧镜头入参契约（prompt 默认由服务端 `rebuildShotPrompts` 重算，仅显式 `promptOverridden:true` 保留）。 */
export const shotInputSchema = shotBaseSchema
  .extend({ prompt: z.string().optional() })
  .transform(normalizeShotPromptInput);

/** 一份角色卡数组（MCP `workshop_set_characters` 的入参形状）。 */
export const characterListInputSchema = z.array(characterInputSchema);
/** 一份镜头数组（MCP `workshop_set_storyboard` 的入参形状）。 */
export const shotListInputSchema = z.array(shotInputSchema);
/** 读侧 / 持久化的角色卡数组（保留提示词，ISSUE #5536）。 */
export const characterListSchema = z.array(characterSchema);
/* ── 消费侧类型：由**读侧** schema 派生，不再另写一份声明 ─────────────────
 *
 * 两份互不引用的声明加一个字段时谁也不红，而它们喂的是同一条草稿（MCP 写入 /
 * 画布 / 仓储 / 草稿镜像）—— 于是「类型层漂移编译期看不见、运行时才炸」
 * （ISSUE #2499）。这里让 schema 成为唯一事实：类型由 `z.output` 派生，
 * 字段语义见上面 schema 内的注释。
 *
 * 从读侧 `characterSchema` / `shotSchema` 派生而不是写侧（ISSUE #5536）：
 * `Character` / `Shot` 是**持久化草稿**的形状，提示词必须保留；写侧 schema 的
 * 空串是 MCP 入参策略（服务端重算），不是这个类型的语义。
 */
export type Character = z.output<typeof characterSchema>;
export type CharacterPortrait = z.output<typeof characterPortraitInputSchema>;
export type Shot = z.output<typeof shotSchema>;
