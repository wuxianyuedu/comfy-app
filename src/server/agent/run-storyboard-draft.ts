/* sequential-await: 分批拆镜按剧本顺序逐批请求模型，后批依赖前批摘要 */
import { logger } from "~/lib/core/logger";
import { asRecord } from "~/lib/is-record";
import { completeLLMStructured } from "~/lib/llm/server";
import type { LLMConfig } from "~/lib/llm/types";
import { buildShotNegative, buildShotPrompt } from "~/lib/workshop/prompt-builder";
import {
  buildStoryboardScriptMessages,
  normalizeStoryboardShot,
  storyboardShotListSchema,
} from "~/lib/workshop/storyboard-prompt";
import { matchSceneByHeading, matchedCharacters } from "~/lib/workshop/script-parse";
import {
  allocateBatchTargetDurationSec,
  parseIdeaToScenesDetailed,
  planScriptExtraction,
  workshopUid,
} from "~/lib/workshop/script-parser";
import { shotLabel } from "~/lib/workshop/shot-label";
import type { Character, Scene, Shot } from "~/lib/workshop/types";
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
  scenes: Array<Scene>;
  skillName?: string | undefined;
  skillStyle?: Parameters<typeof buildShotPrompt>[3];
  stylePrompt?: string | undefined;
  targetDurationSec: number | null;
};

function sceneFromRecord(raw: unknown): Scene | undefined {
  const rec = asRecord(raw);
  if (rec === null) {
    return undefined;
  }
  const id = rec["id"];
  const heading = rec["heading"];
  if (typeof id !== "string" || id === "" || typeof heading !== "string") {
    return undefined;
  }
  const shotCount = rec["shotCount"];
  return {
    action: typeof rec["action"] === "string" ? rec["action"] : "",
    dialogue: typeof rec["dialogue"] === "string" ? rec["dialogue"] : "",
    heading,
    id,
    location: typeof rec["location"] === "string" ? rec["location"] : "",
    shotCount: typeof shotCount === "number" && Number.isFinite(shotCount) ? shotCount : 0,
    time: typeof rec["time"] === "string" ? rec["time"] : "",
  };
}

/** run 拆镜消费的场景清单：优先已有场景；旧项目 scenes 为空时从剧本解析并随分镜写回。 */
export function resolveStoryboardScenes(row: Production): {
  derived: boolean;
  scenes: Array<Scene>;
} {
  if (Array.isArray(row.scenes)) {
    const existing: Array<Scene> = [];
    for (const item of row.scenes) {
      const scene = sceneFromRecord(item);
      if (scene !== undefined) {
        existing.push(scene);
      }
    }
    if (existing.length > 0) {
      return { derived: false, scenes: existing };
    }
  }
  const parsed = parseIdeaToScenesDetailed(row.scriptMarkdown, projectMeta(row));
  return { derived: true, scenes: parsed.scenes };
}

function batchDurationPromptOptions(
  targetDurationSec: number | null,
  batches: ReturnType<typeof planScriptExtraction>["batches"],
  batchIndex: number,
) {
  if (targetDurationSec === null) {
    return {};
  }
  const durationBudget = allocateBatchTargetDurationSec(targetDurationSec, batches, batchIndex);
  if (!durationBudget) {
    return { targetDurationSec };
  }
  return {
    batchShareLabel: durationBudget.shareLabel,
    batchTargetDurationSec: durationBudget.batchTargetSec,
    totalTargetDurationSec: targetDurationSec,
  };
}

async function collectStoryboardDraftItems(opts: {
  cfg: LLMConfig;
  characters: Array<Character>;
  knownNames: Array<string>;
  meta: ReturnType<typeof projectMeta>;
  revisionNotes: Array<string>;
  scriptMarkdown: string;
  styleName: string | undefined;
  stylePrompt: string;
  targetDurationSec: number | null;
}) {
  const plan = planScriptExtraction(opts.scriptMarkdown);
  const items: Array<unknown> = [];
  for (let i = 0; i < plan.batches.length; i++) {
    const batch = plan.batches[i];
    if (!batch) {
      continue;
    }
    const partLabel = plan.batches.length > 1 ? batch.label : undefined;
    const part = await completeLLMStructured(
      opts.cfg,
      buildStoryboardScriptMessages(batch.text, opts.knownNames, {
        ...(partLabel === undefined ? {} : { partLabel }),
        previousSummary: batch.previousSummary,
        projectType: opts.meta.type,
        visualBible: opts.meta.visualBible,
        negativeExtra: opts.meta.negativeExtra,
        characters: opts.characters,
        ...(opts.styleName === undefined ? {} : { styleName: opts.styleName }),
        tone: opts.meta.tone,
        ...(opts.stylePrompt === "" ? {} : { stylePrompt: opts.stylePrompt }),
        ...(opts.revisionNotes.length === 0 ? {} : { revisionNotes: opts.revisionNotes }),
        ...batchDurationPromptOptions(opts.targetDurationSec, plan.batches, i),
      }),
      storyboardShotListSchema,
    );
    items.push(...part);
  }
  return { items, plan };
}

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
    scenes,
    skillName,
    skillStyle,
    stylePrompt = "",
    targetDurationSec,
  } = opts;
  const meta = projectMeta(row);
  const styleName = [skillName, run.styleSlug].find(
    (value): value is string => typeof value === "string" && value !== "",
  );
  const promptMeta = {
    ...meta,
    ...(run.visualBible ? { visualBible: run.visualBible } : {}),
    ...(run.negativeExtra ? { negativeExtra: run.negativeExtra } : {}),
  };
  const { items, plan } = await collectStoryboardDraftItems({
    cfg,
    characters: fullCharacters,
    knownNames,
    meta: promptMeta,
    revisionNotes,
    scriptMarkdown: row.scriptMarkdown,
    styleName,
    stylePrompt,
    targetDurationSec,
  });
  const drafted: Array<{ linkedFull: Array<Character>; shot: Shot }> = [];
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
    const scene = matchSceneByHeading(it.sceneHeading, scenes);
    const trimmedHeading = it.sceneHeading.trim();
    const heading = trimmedHeading === "" ? (scene?.heading ?? "未命名场景") : trimmedHeading;
    const base = {
      id: workshopUid("shot"),
      index: Number(shotLabel(shotNo)),
      sceneId: scene?.id ?? "",
      sceneHeading: heading,
      anchors: it.anchors,
      shotType: it.shotType,
      cameraAngle: it.cameraAngle,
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
    drafted.push({ linkedFull, shot: base });
  }
  /* 先收口连续性五锚，再按补齐后的锚拼提示词：同场景相邻镜逐字继承的锚
   * 才能进入空间 / 光线 / 服装段，产出逐字一致。 */
  const continued = applyStoryboardContinuityToShots(
    drafted.map((item) => item.shot),
    { characters: fullCharacters, relay: run.relay },
  );
  const linkedById = new Map(drafted.map((item) => [item.shot.id, item.linkedFull]));
  const sceneById = new Map(scenes.map((scene) => [scene.id, scene]));
  const shots = continued.map((shot) => {
    const scene = sceneById.get(shot.sceneId);
    const linked = linkedById.get(shot.id) ?? [];
    return {
      ...shot,
      prompt: buildShotPrompt(shot, scene, linked, skillStyle ?? undefined, promptMeta),
      negativePrompt: buildShotNegative(linked, skillStyle ?? undefined, promptMeta),
    };
  });
  return {
    planNotice: plan.notice,
    shots,
  };
}
