/**
 * MCP 写侧入参契约（`workshop_set_characters` / `workshop_set_storyboard`）。
 * 单拆模块：`types.ts` 的读写共用 schema 不因写侧默认值继续长高（文件长度棘轮），
 * 这里只负责 id / index 的补发与提示词占位策略。
 */
import { z } from "zod";
import { nextId } from "~/lib/unique-id";
import { normalizeShotPromptInput } from "./prompt-override";
import { characterBaseSchema, shotBaseSchema, type Shot } from "./types";

/**
 * 写侧角色入参：提示词由服务端 `rebuildCharacterPrompts` 重算，
 * 输入里带什么都不信 ⇒ 输出强制空串。
 * `id` 可省略：缺省由服务端用 `nextId("char_")`（与 `workshopUid("char")` 同一出口）
 * 分配全新唯一 id，避免调用方自编 `char_1` 之类复用旧 id 导致定妆照 / 参考图 / 评审
 * 按 id 挂靠时张冠李戴；传已有 id 则视为覆盖该角色。
 */
export const characterInputSchema = characterBaseSchema
  .extend({
    id: z
      .string()
      .min(1)
      .optional()
      .describe(
        "角色 id：省略 = 新建，由服务端分配唯一 char_ 前缀 id；给已有角色 id = 覆盖该角色（沿用其定妆照 / 参考图 / 评审的归属）；不要自编 id（复用或撞车旧 id 会让参考图与评审张冠李戴）",
      ),
  })
  .transform((character) => ({
    ...character,
    id: character.id ?? nextId("char_"),
    positivePrompt: "",
    negativePrompt: "",
  }));

/**
 * 写侧镜头入参：prompt 默认由服务端 `rebuildShotPrompts` 重算，仅显式 `promptOverridden:true` 保留。
 * `id` / `index` 均可省略：`id` 缺省由服务端用 `nextId("shot_")`（与 `workshopUid("shot")` 同一出口）
 * 分配唯一 id（防止自编 id 复用导致图片 / 参考图 / 评审张冠李戴）；`index` 缺省在列表解析时
 * 按数组顺序补 1..N。传已有 id 视为覆盖该镜头。
 */
const shotInputBaseSchema = shotBaseSchema.extend({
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
      "镜号：省略 = 按数组顺序自动补 1..N（第 1 项为 1）；显式给出则保留传入值，不要求从 1 连续；重复镜号会由质量判据提示",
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
  };
}

export const shotInputSchema = shotInputBaseSchema.transform((shot) => finalizeShotInput(shot, 1));

/** 一份角色卡数组（MCP `workshop_set_characters` 的入参形状）。 */
export const characterListInputSchema = z.array(characterInputSchema);
/** 一份镜头数组（MCP `workshop_set_storyboard` 的入参形状；缺省 index 按数组顺序补 1..N）。 */
export const shotListInputSchema = z
  .array(shotInputBaseSchema)
  .transform((shots) => shots.map((shot, i) => finalizeShotInput(shot, i + 1)));
