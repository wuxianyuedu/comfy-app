import "server-only";

import { z } from "zod";

import { productionRepository } from "~/lib/core/repository-production";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { omitKey } from "~/lib/omit-key";
import { getRecordHumanVerdict, getRecordReview } from "~/lib/production/review-types";
import type { ProductionRun, RunAction } from "~/lib/production/run-types";
import { isRecord } from "~/lib/is-record";
import { completeLLMStructured, getLLMConfig } from "~/lib/llm/server";
import type { LLMMessage } from "~/lib/llm/types";
import { characterSchema, type Character } from "~/lib/workshop/types";
import { buildCharacterNegative, buildCharacterPrompt } from "~/lib/workshop/prompt-builder";
import type { Production } from "~/server/db/schema";
import { writeAiContentPatch } from "~/server/lib/change-request";

const CHARACTER_TEXT_FIELDS = [
  "name",
  "ageGender",
  "appearance",
  "costume",
  "personality",
  "temperament",
] as const;

type CharacterRedoPatch = {
  ageGender?: string | undefined;
  appearance?: string | undefined;
  costume?: string | undefined;
  name?: string | undefined;
  personality?: string | undefined;
  temperament?: string | undefined;
};

const CHARACTER_REDO_SCHEMA = z.object({
  name: z.string().optional(),
  ageGender: z.string().optional(),
  appearance: z.string().optional(),
  costume: z.string().optional(),
  personality: z.string().optional(),
  temperament: z.string().optional(),
});

function modeTextOf(mode: "reextract" | "rewrite"): string {
  return mode === "reextract" ? "重提取" : "定向改写";
}

function redoReasonOf(current: Character, raw: Record<string, unknown>): string {
  const humanNote = getRecordHumanVerdict(current)?.note ?? "";
  if (humanNote.trim() !== "") {
    return humanNote;
  }
  const review = getRecordReview(raw);
  if (!review) {
    return "";
  }
  return [...review.issues, review.suggestion].filter((part) => part.trim() !== "").join("；");
}

function pickPatchFields(patch: CharacterRedoPatch): Partial<Character> {
  const fields: Partial<Character> = {};
  for (const key of CHARACTER_TEXT_FIELDS) {
    const raw = patch[key];
    if (raw === undefined) {
      continue;
    }
    const value = raw.trim();
    if (key === "name" && value === "") {
      continue;
    }
    fields[key] = value;
  }
  return fields;
}

function visualFieldsChanged(
  mode: "reextract" | "rewrite",
  patchFields: Partial<Character>,
): boolean {
  return (
    mode === "reextract" ||
    patchFields.ageGender !== undefined ||
    patchFields.appearance !== undefined ||
    patchFields.costume !== undefined
  );
}

function buildRedoMessages(
  action: Extract<RunAction, { kind: "redo_character" }>,
  row: Production,
  current: Character,
  fields: Record<string, string>,
  reason: string,
): Array<LLMMessage> {
  const system =
    action.mode === "reextract"
      ? `根据剧本与角色名重提取这一张角色卡，输出严格 JSON 对象，字段 {"name"?:string,"ageGender"?:string,"appearance"?:string,"costume"?:string,"personality"?:string,"temperament"?:string}，不要多余文字。`
      : `根据人工否决理由定向改写这一张角色卡，只输出需要修改的字段，严格 JSON 对象，字段 {"name"?:string,"ageGender"?:string,"appearance"?:string,"costume"?:string,"personality"?:string,"temperament"?:string}，不要多余文字。`;
  return [
    { role: "system", content: system },
    {
      role: "user",
      content: `剧本节选：\n${row.scriptMarkdown.slice(0, 8000)}\n\n角色名：${current.name}\n\n否决理由：${reason || "（未填写）"}\n\n当前角色卡：${JSON.stringify(fields)}`,
    },
  ];
}

async function applyCharacterCardRedo(input: {
  characterId: string;
  patchFields: Partial<Character>;
  projectId: string;
  run: ProductionRun;
  userId: string;
  visualChanged: boolean;
}): Promise<void> {
  const { userId, projectId, run, characterId, patchFields, visualChanged } = input;
  await withProductionContentLock(projectId, async () => {
    const fresh = await productionRepository.getForUser(userId, projectId);
    if (!fresh) {
      throw new Error("生产数据在重做角色卡时消失");
    }
    const freshList: Array<unknown> = Array.isArray(fresh.characters) ? fresh.characters : [];
    const freshRaw = freshList.find((item) => isRecord(item) && item.id === characterId);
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
      review: undefined,
    };
    if (visualChanged) {
      /* 显式置 undefined 而不是 delete：下面按 `{ ...item, ...next }` 合并，缺键
       * 不会清掉旧值；undefined 才能覆盖掉旧定妆照 / 表演参考。 */
      next.portraits = undefined;
      next.portraitUrl = undefined;
      next.performanceUrl = undefined;
      next.performanceFrameUrl = undefined;
      next.threeViewUrl = undefined;
      next.portraitReview = undefined;
      next.threeViewReview = undefined;
    }
    next.positivePrompt = buildCharacterPrompt(next);
    next.negativePrompt = buildCharacterNegative(next);
    const nextList = freshList.map((item) =>
      isRecord(item) && item.id === characterId ? { ...item, ...next } : item,
    );
    await writeAiContentPatch({
      userId,
      projectId,
      run,
      patch: { characters: nextList },
      reason: "run.redo_character：AI 重做角色卡",
    });
  });
}

function nextRunAfterTextRedo(
  run: ProductionRun,
  characterId: string,
  visualChanged: boolean,
  aiRetry: boolean,
): ProductionRun {
  const previousAttempts = run.characterReviewAttempts[characterId] ?? 0;
  const attempts = aiRetry
    ? { ...run.characterReviewAttempts, [characterId]: previousAttempts + 1 }
    : omitKey(run.characterReviewAttempts, characterId);
  const characterThreeViewsDone = visualChanged ? false : run.characterThreeViewsDone;
  const base: ProductionRun = {
    ...run,
    characterRefsDone: false,
    ...(characterThreeViewsDone === undefined ? {} : { characterThreeViewsDone }),
    characterReviewAttempts: attempts,
    failedCharacterReviewRev: omitKey(run.failedCharacterReviewRev, characterId),
    unreviewedCharacterIds: run.unreviewedCharacterIds.filter((id) => id !== characterId),
  };
  if (!visualChanged) {
    return base;
  }
  return {
    ...base,
    failedPortraitReviewRev: omitKey(run.failedPortraitReviewRev, characterId),
    failedThreeViewReviewRev: omitKey(run.failedThreeViewReviewRev, characterId),
    portraitReviewAttempts: omitKey(run.portraitReviewAttempts, characterId),
    threeViewReviewAttempts: omitKey(run.threeViewReviewAttempts, characterId),
  };
}

/** 角色资产（定妆照 / 三视图）评审不过后的重做：清旧资产与评审，复位渲染步骤，rev+1。 */
async function redoCharacterAsset(
  userId: string,
  projectId: string,
  run: ProductionRun,
  action: Extract<RunAction, { kind: "redo_character" }>,
): Promise<CharacterRedoResult> {
  const assetKind = action.asset;
  if (assetKind === undefined) {
    return { ok: false, error: "缺少要重做的角色资产类型" };
  }
  let nextRev = 0;
  let name = "";
  await withProductionContentLock(projectId, async () => {
    const fresh = await productionRepository.getForUser(userId, projectId);
    if (!fresh) {
      throw new Error("生产数据在重做角色资产时消失");
    }
    const freshList: Array<unknown> = Array.isArray(fresh.characters) ? fresh.characters : [];
    const freshRaw = freshList.find((item) => isRecord(item) && item.id === action.characterId);
    if (freshRaw === undefined) {
      throw new Error("要重做角色资产的角色已不存在");
    }
    const parsed = characterSchema.safeParse(freshRaw);
    if (!parsed.success) {
      throw new Error("角色卡数据不完整，无法重做角色资产");
    }
    const current = parsed.data;
    name = current.name;
    nextRev = (current.rev ?? 0) + 1;
    const next: Character = { ...current, rev: nextRev };
    if (assetKind === "portrait") {
      next.portraitUrl = undefined;
      next.portraits = undefined;
      next.performanceUrl = undefined;
      next.performanceFrameUrl = undefined;
      next.threeViewUrl = undefined;
      next.portraitReview = undefined;
      next.threeViewReview = undefined;
    } else {
      next.threeViewUrl = undefined;
      next.threeViewReview = undefined;
    }
    const nextList = freshList.map((item) =>
      isRecord(item) && item.id === action.characterId ? { ...item, ...next } : item,
    );
    await productionRepository.patchContent(userId, projectId, { characters: nextList });
  });

  const attemptsMap =
    assetKind === "portrait" ? run.portraitReviewAttempts : run.threeViewReviewAttempts;
  const attempts = {
    ...attemptsMap,
    [action.characterId]: (attemptsMap[action.characterId] ?? 0) + 1,
  };
  const reviewed = { ...run.reviewedCharacterRev };
  if (reviewed[action.characterId] !== undefined) {
    reviewed[action.characterId] = nextRev;
  }
  const common = {
    reviewedCharacterRev: reviewed,
    failedPortraitReviewRev: omitKey(run.failedPortraitReviewRev, action.characterId),
    failedThreeViewReviewRev: omitKey(run.failedThreeViewReviewRev, action.characterId),
    unreviewedCharacterIds: run.unreviewedCharacterIds.filter((id) => id !== action.characterId),
    ...(assetKind === "portrait"
      ? {
          threeViewReviewAttempts: omitKey(run.threeViewReviewAttempts, action.characterId),
        }
      : {}),
  };
  const label = assetKind === "portrait" ? "定妆照" : "三视图";
  return {
    ok: true,
    summary: `已重做角色「${name || action.characterId}」的${label}（第 ${attempts[action.characterId]} 次）`,
    run:
      assetKind === "portrait"
        ? {
            ...run,
            ...common,
            characterRefsDone: false,
            characterThreeViewsDone: false,
            portraitReviewAttempts: attempts,
          }
        : {
            ...run,
            ...common,
            characterThreeViewsDone: false,
            threeViewReviewAttempts: attempts,
          },
  };
}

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
  if (!isRecord(raw)) {
    return { ok: false, error: "角色卡数据不完整，无法重做" };
  }
  const parsed = characterSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "角色卡数据不完整，无法重做" };
  }
  const current = parsed.data;
  if (action.asset !== undefined) {
    return redoCharacterAsset(userId, projectId, run, action);
  }
  const reason = redoReasonOf(current, raw);
  const fields = {
    name: current.name,
    ageGender: current.ageGender,
    appearance: current.appearance,
    costume: current.costume,
    personality: current.personality,
    temperament: current.temperament,
  };
  const modeText = modeTextOf(action.mode);
  const patch = await completeLLMStructured(
    await getLLMConfig(),
    buildRedoMessages(action, row, current, fields, reason),
    CHARACTER_REDO_SCHEMA,
  );
  const patchFields = pickPatchFields(patch);
  if (Object.keys(patchFields).length === 0) {
    return { ok: false, error: `模型未返回可用的角色卡字段（${modeText}）` };
  }
  const visualChanged = visualFieldsChanged(action.mode, patchFields);
  await applyCharacterCardRedo({
    userId,
    projectId,
    run,
    characterId: action.characterId,
    patchFields,
    visualChanged,
  });
  return {
    ok: true,
    summary: `已${modeText}角色「${patchFields.name ?? current.name}」（rev 已自增，旧裁决失效）`,
    run: nextRunAfterTextRedo(run, action.characterId, visualChanged, action.source === "aiReview"),
  };
}
