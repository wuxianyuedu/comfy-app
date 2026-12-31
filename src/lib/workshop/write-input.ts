/**
 * MCP 写侧入参契约（`workshop_set_characters` / `workshop_set_storyboard` 与单条 patch）。
 * 单拆模块：`types.ts` 的读写共用 schema 不因写侧默认值继续长高（文件长度棘轮），
 * 这里只负责服务端自有字段剥离、id / index 的补发、提示词占位策略与按旧记录回填。
 */
import { z } from "zod";
import { nextId } from "~/lib/unique-id";
import { nextPromptOverride, normalizeShotPromptInput } from "./prompt-override";
import { characterBaseSchema, shotBaseSchema, type Character, type Shot } from "./types";

/* 服务端自有 / 机器衍生字段不属于写面：整幅覆盖只改创作字段，按同 id 旧记录回填，
 * 避免 AI 一次整表写入抹掉图片、片段、评审、审批与重试账。 */
const characterWriteBaseSchema = characterBaseSchema.omit({
  rev: true,
  humanVerdict: true,
  portraitUrl: true,
  performanceUrl: true,
  performanceFrameUrl: true,
  threeViewUrl: true,
  review: true,
  portraitReview: true,
  threeViewReview: true,
});

const shotWriteBaseSchema = shotBaseSchema.omit({
  status: true,
  taskId: true,
  imageUrl: true,
  audioUrl: true,
  approved: true,
  review: true,
  videoQC: true,
  previewUrl: true,
  clipStatus: true,
  clipUrl: true,
  videoVia: true,
  lipSyncNotice: true,
  reworkHistory: true,
  clipTaskId: true,
});

/**
 * 写侧角色入参：提示词由服务端 `rebuildCharacterPrompts` 重算，
 * 输入里带什么都不信 ⇒ 输出强制空串；服务端自有字段（定妆照 / 表演 / 三视图 / 评审 / 裁决 / rev）
 * 不在写面内，同 id 覆盖时由 `carryCharacterServerState` 从旧记录回填；`portraits` 可作为候选参考图
 * 写入，但省略时同样按旧记录保留。
 * `id` 可省略：缺省由服务端用 `nextId("char_")`（与 `workshopUid("char")` 同一出口）
 * 分配全新唯一 id，避免调用方自编 `char_1` 之类复用旧 id 导致定妆照 / 参考图 / 评审
 * 按 id 挂靠时张冠李戴；传已有 id 则视为覆盖该角色。
 */
export const characterInputSchema = characterWriteBaseSchema
  .extend({
    id: z
      .string()
      .min(1)
      .optional()
      .describe(
        "角色 id：省略 = 新建，由服务端分配唯一 char_ 前缀 id；给已有角色 id = 覆盖该角色（沿用其定妆照 / 参考图 / 评审的归属）；不要自编 id（复用或撞车旧 id 会让参考图与评审张冠李戴）",
      ),
  })
  .transform((character): Character => ({
    ...character,
    id: character.id ?? nextId("char_"),
    positivePrompt: "",
    negativePrompt: "",
  }));

/**
 * 写侧镜头入参：prompt 默认由服务端 `rebuildShotPrompts` 重算，仅显式 `promptOverridden:true` 保留。
 * `id` / `index` 均可省略：`id` 缺省由服务端用 `nextId("shot_")`（与 `workshopUid("shot")` 同一出口）
 * 分配唯一 id（防止自编 id 复用导致图片 / 参考图 / 评审张冠李戴）；`index` 缺省在列表解析时
 * 按数组顺序补 1..N。传已有 id 视为覆盖该镜头；服务端自有字段不在写面内，同 id 覆盖时
 * 由 `carryShotServerState` 从旧记录回填，新镜头按默认 `status: "idle"` 落库。
 */
const shotInputBaseSchema = shotWriteBaseSchema.extend({
  id: z
    .string()
    .min(1)
    .optional()
    .describe(
      "镜头 id：省略 = 新建，由服务端分配唯一 shot_ 前缀 id；给已有镜头 id = 覆盖该镜头（沿用其图片 / 视频 / 参考图 / 评审的归属）；不要自编 id（复用或撞车旧 id 会让参考图与评审张冠李戴）",
    ),
  index: z
    .number()
    .int()
    .optional()
    .describe(
      "镜号：省略 = 按数组顺序自动补 1..N（第 1 项为 1）；显式给出则保留传入值，不要求从 1 连续；重复镜号会由写入前校验拒收",
    ),
  prompt: z.string().optional(),
});

function finalizeShotInput(
  shot: z.output<typeof shotInputBaseSchema>,
  fallbackIndex: number,
): Shot {
  const normalized = normalizeShotPromptInput(shot);
  return {
    ...normalized,
    id: normalized.id ?? nextId("shot_"),
    index: normalized.index ?? fallbackIndex,
    status: "idle",
  };
}

export const shotInputSchema = shotInputBaseSchema.transform((shot) => finalizeShotInput(shot, 1));

/** 一份角色卡数组（MCP `workshop_set_characters` 的入参形状）。 */
export const characterListInputSchema = z.array(characterInputSchema);
/** 一份镜头数组（MCP `workshop_set_storyboard` 的入参形状；缺省 index 按数组顺序补 1..N）。 */
export const shotListInputSchema = z
  .array(shotInputBaseSchema)
  .transform((shots) => shots.map((shot, i) => finalizeShotInput(shot, i + 1)));

/* ── 单条 patch 入参（按 id 局部更新，只改显式给出的创作字段）────────── */

export const characterPatchSchema = characterWriteBaseSchema
  .omit({ id: true })
  .partial()
  .describe("只填要修改的创作字段；服务端自有字段不可写，未给出字段保持不变");
export const shotPatchSchema = shotWriteBaseSchema
  .omit({ id: true })
  .extend({ prompt: z.string().optional() })
  .partial()
  .describe(
    "只填要修改的创作字段；服务端自有字段不可写，未给出字段（含图片 / 视频 / 评审 / 审批）保持不变",
  );

export type CharacterPatchInput = z.output<typeof characterPatchSchema>;
export type ShotPatchInput = z.output<typeof shotPatchSchema>;

const SHOT_WRITABLE_KEYS = new Set(Object.keys(shotInputBaseSchema.shape));
const CHARACTER_WRITABLE_KEYS = new Set(Object.keys(characterInputSchema.in.shape));
const PROMPT_KEYS = new Set(["prompt", "negativePrompt", "positivePrompt"]);

function compactPatch<T extends object>(patch: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function preservedServerState<T extends object>(
  source: T,
  writableKeys: ReadonlySet<string>,
): Record<string, unknown> {
  const preserved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (writableKeys.has(key) || PROMPT_KEYS.has(key) || value === undefined) {
      continue;
    }
    preserved[key] = value;
  }
  return preserved;
}

/** 同 id 覆盖时继承旧记录上的全部服务端自有字段（含运行期注入口的 imageReview 等）。 */
export function carryShotServerState(incoming: Shot, existing: Shot | undefined): Shot {
  if (existing === undefined) {
    return incoming;
  }
  return Object.assign({ ...incoming }, preservedServerState(existing, SHOT_WRITABLE_KEYS));
}

/** 同 id 覆盖时继承旧角色卡上的定妆照 / 表演参考 / 三视图 / 评审 / 裁决 / rev；`portraits` 省略时也保留旧值。 */
export function carryCharacterServerState(
  incoming: Character,
  existing: Character | undefined,
): Character {
  if (existing === undefined) {
    return incoming;
  }
  const next: Character = Object.assign(
    { ...incoming },
    preservedServerState(existing, CHARACTER_WRITABLE_KEYS),
  );
  if (!Object.hasOwn(incoming, "portraits") && existing.portraits !== undefined) {
    next.portraits = existing.portraits;
  }
  return next;
}

/** 镜头局部更新（patch 语义）：保留未给出的字段与服务端状态，按提示词覆盖口径更新 prompt。 */
export function applyShotPatch(existing: Shot, patch: ShotPatchInput): Shot {
  const clean = compactPatch(patch);
  if (Object.keys(clean).length === 0) {
    throw new Error("patch 为空：必须至少提供一个可修改字段");
  }
  const next: Shot = { ...existing };
  Object.assign(next, clean);
  const promptPatch = typeof clean["prompt"] === "string" ? clean["prompt"] : undefined;
  if (promptPatch !== undefined) {
    next.prompt = promptPatch;
    if (promptPatch.trim() === "") {
      next.promptOverridden = false;
    } else {
      next.promptOverridden = clean["promptOverridden"] !== false;
    }
  } else if (typeof clean["promptOverridden"] === "boolean") {
    next.promptOverridden = clean["promptOverridden"] && existing.prompt.trim() !== "";
  } else {
    const promptFields: {
      cameraAngle?: string;
      characterIds?: Array<string>;
      description?: string;
      shotType?: string;
    } = {};
    if (typeof clean["description"] === "string") {
      promptFields.description = clean["description"];
    }
    if (typeof clean["shotType"] === "string") {
      promptFields.shotType = clean["shotType"];
    }
    if (typeof clean["cameraAngle"] === "string") {
      promptFields.cameraAngle = clean["cameraAngle"];
    }
    if (Array.isArray(clean["characterIds"])) {
      promptFields.characterIds = clean["characterIds"].filter(
        (id): id is string => typeof id === "string",
      );
    }
    const derived = nextPromptOverride(existing.promptOverridden, promptFields);
    if (derived !== undefined) {
      next.promptOverridden = derived;
    }
  }
  return next;
}

/** 角色局部更新（patch 语义）：保留未给出的字段、定妆照 / 表演 / 三视图 / 评审 / rev。 */
export function applyCharacterPatch(existing: Character, patch: CharacterPatchInput): Character {
  const clean = compactPatch(patch);
  if (Object.keys(clean).length === 0) {
    throw new Error("patch 为空：必须至少提供一个可修改字段");
  }
  const next: Character = { ...existing };
  Object.assign(next, clean);
  return next;
}
