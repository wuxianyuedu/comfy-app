import "server-only";

import { z } from "zod";

import { productionRepository } from "~/lib/core/repository-production";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { getRecordHumanVerdict } from "~/lib/production/review-types";
import type { ProductionRun, RunAction } from "~/lib/production/run-types";
import { isRecord } from "~/lib/is-record";
import { completeLLMStructured, getLLMConfig } from "~/lib/llm/server";
import { characterSchema, type Character } from "~/lib/workshop/types";
import { buildCharacterNegative, buildCharacterPrompt } from "~/lib/workshop/prompt-builder";
import type { Production } from "~/server/db/schema";

/** 与 run-engine 的 ExecResult 同形（只带本执行器会产出的字段）。 */
export type CharacterRedoResult = {
  error?: string;
  ok: boolean;
  run?: ProductionRun;
  summary?: string;
};

/**
 * 角色卡人工否决执行器（#2623）：按裁决时的 mode 走两条路——
 *   · reextract：以剧本 + 角色名 + 否决理由重抽**这一张**角色卡（不是全量提取），
 *     视觉字段可能全换，因此清掉旧定妆照 / 表演参考；
 *   · rewrite：只把否决理由涉及到的字段定向改写，其余人工微调保留。
 * 两条都 rev +1，旧裁决随 rev 失效；`characterRefsDone` 复位让定妆照重新生成。
 */
export async function execCharacterRedo(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
  action: Extract<RunAction, { kind: "redo_character" }>,
): Promise<CharacterRedoResult> {
  const rawList: Array<unknown> = Array.isArray(row.characters) ? row.characters : [];
  const raw = rawList.find((item) => isRecord(item) && item.id === action.characterId);
  if (raw === undefined) {
    return { ok: false, error: "找不到要重做的角色卡" };
  }
  const parsed = characterSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "角色卡数据不完整，无法重做" };
  }
  const current = parsed.data;
  const human = getRecordHumanVerdict(current);
  const reason = human?.note ?? "";
  const fields = {
    name: current.name,
    ageGender: current.ageGender,
    appearance: current.appearance,
    costume: current.costume,
    personality: current.personality,
    temperament: current.temperament,
  };
  const modeText = action.mode === "reextract" ? "重提取" : "定向改写";
  const cfg = await getLLMConfig();
  const patch = await completeLLMStructured(
    cfg,
    [
      {
        role: "system",
        content:
          action.mode === "reextract"
            ? `根据剧本与角色名重提取这一张角色卡，输出严格 JSON 对象，字段 {"name"?:string,"ageGender"?:string,"appearance"?:string,"costume"?:string,"personality"?:string,"temperament"?:string}，不要多余文字。`
            : `根据人工否决理由定向改写这一张角色卡，只输出需要修改的字段，严格 JSON 对象，字段 {"name"?:string,"ageGender"?:string,"appearance"?:string,"costume"?:string,"personality"?:string,"temperament"?:string}，不要多余文字。`,
      },
      {
        role: "user",
        content: `剧本节选：\n${row.scriptMarkdown.slice(0, 8000)}\n\n角色名：${current.name}\n\n否决理由：${reason || "（未填写）"}\n\n当前角色卡：${JSON.stringify(fields)}`,
      },
    ],
    z.object({
      name: z.string().optional(),
      ageGender: z.string().optional(),
      appearance: z.string().optional(),
      costume: z.string().optional(),
      personality: z.string().optional(),
      temperament: z.string().optional(),
    }),
  );

  const patchFields: Partial<Character> = {};
  if (patch.name !== undefined && patch.name.trim() !== "") {
    patchFields.name = patch.name.trim();
  }
  if (patch.ageGender !== undefined) {
    patchFields.ageGender = patch.ageGender.trim();
  }
  if (patch.appearance !== undefined) {
    patchFields.appearance = patch.appearance.trim();
  }
  if (patch.costume !== undefined) {
    patchFields.costume = patch.costume.trim();
  }
  if (patch.personality !== undefined) {
    patchFields.personality = patch.personality.trim();
  }
  if (patch.temperament !== undefined) {
    patchFields.temperament = patch.temperament.trim();
  }
  if (Object.keys(patchFields).length === 0) {
    return { ok: false, error: `模型未返回可用的角色卡字段（${modeText}）` };
  }
  const visualChanged =
    action.mode === "reextract" ||
    patchFields.ageGender !== undefined ||
    patchFields.appearance !== undefined ||
    patchFields.costume !== undefined;

  await withProductionContentLock(projectId, async () => {
    const fresh = await productionRepository.getForUser(userId, projectId);
    if (!fresh) {
      throw new Error("生产数据在重做角色卡时消失");
    }
    const freshList: Array<unknown> = Array.isArray(fresh.characters) ? fresh.characters : [];
    const freshRaw = freshList.find((item) => isRecord(item) && item.id === action.characterId);
    if (freshRaw === undefined) {
      throw new Error("要重做的角色卡已不存在");
    }
    const freshParsed = characterSchema.safeParse(freshRaw);
    if (!freshParsed.success) {
      throw new Error("角色卡数据不完整，无法回写重做结果");
    }
    const next: Character = {
      ...freshParsed.data,
      ...patchFields,
      rev: (freshParsed.data.rev ?? 0) + 1,
    };
    if (visualChanged) {
      /* 显式置 undefined 而不是 delete：下面按 `{ ...item, ...next }` 合并，缺键
       * 不会清掉旧值；undefined 才能覆盖掉旧定妆照 / 表演参考。 */
      next.portraits = undefined;
      next.portraitUrl = undefined;
      next.performanceUrl = undefined;
    }
    next.positivePrompt = buildCharacterPrompt(next);
    next.negativePrompt = buildCharacterNegative(next);
    const nextList = freshList.map((item) =>
      isRecord(item) && item.id === action.characterId ? { ...item, ...next } : item,
    );
    await productionRepository.patchContent(userId, projectId, { characters: nextList });
  });

  return {
    ok: true,
    summary: `已${modeText}角色「${patchFields.name ?? current.name}」（rev 已自增，旧裁决失效）`,
    run: { ...run, characterRefsDone: false },
  };
}
