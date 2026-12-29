import { logger } from "~/lib/core/logger";
import { completeLLMStructured } from "~/lib/llm/server";
import type { LLMConfig } from "~/lib/llm/types";
import { buildShotNegative, buildShotPrompt, type PromptMeta } from "~/lib/workshop/prompt-builder";
import {
  buildStoryboardScriptMessages,
  normalizeStoryboardShot,
  storyboardShotListSchema,
} from "~/lib/workshop/storyboard-prompt";
import { matchedCharacters } from "~/lib/workshop/script-parse";
import { runScriptExtraction, workshopUid } from "~/lib/workshop/script-parser";
import { shotLabel } from "~/lib/workshop/shot-label";
import type { Character, Shot } from "~/lib/workshop/types";
import type { ProductionRun } from "~/lib/production/run-types";
import type { Production } from "~/server/db/schema";
import { applyStoryboardContinuityToShots } from "~/server/film/film-script-storyboard";
import { projectMeta } from "./run-engine-execs-shared";

export type DraftStoryboardOptions = {
  cfg: LLMConfig;
  characters: Array<{ id?: unknown; name?: unknown }>;
  fullCharacters: Array<Character>;
  knownNames: Array<string>;
  revisionNotes?: Array<string> | undefined;
  row: Production;
  run: ProductionRun;
  skillName?: string | undefined;
  skillStyle?: Parameters<typeof buildShotPrompt>[3];
  stylePrompt?: string | undefined;
  targetDurationSec: number | null;
};

/** 按当前剧本（可带上一版质量评审的定向重拆意见）调模型拆镜并组装 Shot。 */
export async function draftStoryboardFromScript(
  opts: DraftStoryboardOptions,
): Promise<{ planNotice: string; shots: Array<Shot> }> {
  const {
    characters,
    cfg,
    fullCharacters,
    knownNames,
    revisionNotes = [],
    row,
    run,
    skillName,
    skillStyle,
    stylePrompt = "",
    targetDurationSec,
  } = opts;
  const meta = projectMeta(row);
  const styleName = [skillName, run.styleSlug].find(
    (value): value is string => typeof value === "string" && value !== "",
  );
  const promptMeta: PromptMeta = {
    ...meta,
    ...(run.visualBible ? { visualBible: run.visualBible } : {}),
    ...(run.negativeExtra ? { negativeExtra: run.negativeExtra } : {}),
  };
  const { items, plan } = await runScriptExtraction(row.scriptMarkdown, async (batch, batchMeta) =>
    completeLLMStructured(
      cfg,
      buildStoryboardScriptMessages(batch.text, knownNames, {
        partLabel: batchMeta.label,
        previousSummary: batch.previousSummary,
        projectType: meta.type,
        tone: meta.tone,
        styleName,
        ...(stylePrompt === "" ? {} : { stylePrompt }),
        ...(revisionNotes.length === 0 ? {} : { revisionNotes }),
        ...(targetDurationSec === null ? {} : { targetDurationSec }),
      }),
      storyboardShotListSchema,
    ),
  );
  const drafted: Array<Shot> = [];
  let outputIndex = 0;
  for (const it of items.map((item) => normalizeStoryboardShot(item))) {
    if (it.description === "") {
      continue;
    }
    const shotNo = outputIndex + 1;
    outputIndex += 1;
    const names = it.characterNames;
    const linked = matchedCharacters(names, characters);
    const unmatched = new Set<string>();
    for (const name of names) {
      const trimmed = name.trim();
      if (trimmed !== "" && !linked.some((character) => character.name === trimmed)) {
        unmatched.add(trimmed);
      }
    }
    if (unmatched.size > 0) {
      logger.warn(
        `分镜第 ${shotLabel(shotNo)} 镜的出场角色名未匹配到角色卡：${[...unmatched].join("、")}`,
      );
    }
    const characterIds = linked.flatMap((character) =>
      typeof character.id === "string" && character.id !== "" ? [character.id] : [],
    );
    const linkedFull = matchedCharacters(names, fullCharacters);
    const base = {
      id: workshopUid("shot"),
      index: Number(shotLabel(shotNo)),
      sceneId: "",
      sceneHeading: it.sceneHeading,
      anchors: it.anchors,
      shotType: it.shotType,
      cameraMove: it.cameraMove,
      ...(it.screenDirection === undefined ? {} : { screenDirection: it.screenDirection }),
      ...(it.axisSide === undefined ? {} : { axisSide: it.axisSide }),
      description: it.description,
      descriptionEn: it.descriptionEn,
      promptHints: it.promptHints,
      negativeHints: it.negativeHints,
      characterIds,
      prompt: "",
      negativePrompt: "",
      dialogue: it.dialogue || undefined,
      duration: it.durationSec,
      params: {},
      status: "idle" as const,
      rev: 0,
    };
    drafted.push({
      ...base,
      prompt: buildShotPrompt(base, undefined, linkedFull, skillStyle ?? undefined, promptMeta),
      negativePrompt: buildShotNegative(linkedFull, skillStyle ?? undefined, promptMeta),
    });
  }
  return {
    planNotice: plan.notice,
    shots: applyStoryboardContinuityToShots(drafted, {
      characters: fullCharacters,
      relay: run.relay,
    }),
  };
}
