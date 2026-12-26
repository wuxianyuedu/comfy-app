/* sequential-await: 按清单顺序逐条写回人工裁决，单条失败也继续后面的条目 */
/**
 * 评审包导入意见的写回编排（FR-TM-02）：逐条转调 `run` 路由既有的裁决 / 评分写入通道。
 * 与路由本体分开，避免路由文件超过 400 行硬闸，也把「单条失败不中断」集中在一处。
 */
import { logger } from "~/lib/core/logger";
import type { ReviewImportPlan } from "~/lib/review-package/review-yaml";

export type ImportErrorRecord = { id: string; message: string; section: string };

type NoteClamp = (note: string, label: string) => string;

/** 评审写回需要的三个路由写入方法（按清单顺序逐条调用）。 */
export type ReviewRunCaller = {
  setHumanRating: (input: {
    projectId: string;
    rating: number;
    shotId: string;
  }) => Promise<unknown>;
  setHumanVerdict: (input: {
    kind: "character" | "shot";
    note: string;
    pass: boolean;
    projectId: string;
    targetId: string;
  }) => Promise<unknown>;
  setScriptHumanVerdict: (input: {
    note: string;
    pass: boolean;
    projectId: string;
  }) => Promise<unknown>;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createNoteClamp(notes: Array<string>): NoteClamp {
  return (note, label) => {
    if (note.length <= 200) {
      return note;
    }
    notes.push(`${label} 的备注超过 200 字，已截断写回`);
    return note.slice(0, 200);
  };
}

async function applyScriptDecision(
  run: ReviewRunCaller,
  projectId: string,
  script: ReviewImportPlan["script"],
  clampNote: NoteClamp,
  errors: Array<ImportErrorRecord>,
): Promise<boolean> {
  if (script.pass === null) {
    return false;
  }
  try {
    await run.setScriptHumanVerdict({
      projectId,
      pass: script.pass,
      note: clampNote(script.note, "script"),
    });
    return true;
  } catch (error) {
    const message = errorMessage(error);
    logger.warn({ projectId, error: message }, "review_package_script_write_failed");
    errors.push({ section: "script", id: "script", message });
    return false;
  }
}

async function applyShotDecisions(
  run: ReviewRunCaller,
  projectId: string,
  shots: ReviewImportPlan["shots"],
  clampNote: NoteClamp,
  errors: Array<ImportErrorRecord>,
): Promise<{ ratings: number; verdicts: number }> {
  let verdicts = 0;
  let ratings = 0;
  for (const shot of shots) {
    if (shot.pass !== null) {
      try {
        await run.setHumanVerdict({
          projectId,
          kind: "shot",
          targetId: shot.id,
          pass: shot.pass,
          note: clampNote(shot.note, `shot:${shot.id}`),
        });
        verdicts += 1;
      } catch (error) {
        const message = errorMessage(error);
        logger.warn(
          { projectId, shotId: shot.id, error: message },
          "review_package_shot_verdict_failed",
        );
        errors.push({ section: "shots", id: shot.id, message });
      }
    }
    if (shot.rating !== null) {
      try {
        await run.setHumanRating({ projectId, shotId: shot.id, rating: shot.rating });
        ratings += 1;
      } catch (error) {
        const message = errorMessage(error);
        logger.warn(
          { projectId, shotId: shot.id, error: message },
          "review_package_shot_rating_failed",
        );
        errors.push({ section: "shots", id: shot.id, message });
      }
    }
  }
  return { verdicts, ratings };
}

async function applyCharacterDecisions(
  run: ReviewRunCaller,
  projectId: string,
  characters: ReviewImportPlan["characters"],
  clampNote: NoteClamp,
  errors: Array<ImportErrorRecord>,
): Promise<number> {
  let verdicts = 0;
  for (const character of characters) {
    try {
      await run.setHumanVerdict({
        projectId,
        kind: "character",
        targetId: character.id,
        pass: character.pass ?? true,
        note: clampNote(character.note, `character:${character.id}`),
      });
      verdicts += 1;
    } catch (error) {
      const message = errorMessage(error);
      logger.warn(
        { projectId, characterId: character.id, error: message },
        "review_package_character_verdict_failed",
      );
      errors.push({ section: "characters", id: character.id, message });
    }
  }
  return verdicts;
}

export type ReviewImportApplied = {
  characterVerdicts: number;
  script: boolean;
  shotRatings: number;
  shotVerdicts: number;
};

/** 把解析出的导入计划逐条写回：单条失败只记入 errors，不中断其余条目。 */
export async function applyReviewImportPlan(input: {
  errors: Array<ImportErrorRecord>;
  notes: Array<string>;
  plan: ReviewImportPlan;
  projectId: string;
  run: ReviewRunCaller;
}): Promise<ReviewImportApplied> {
  const clampNote = createNoteClamp(input.notes);
  const applied: ReviewImportApplied = {
    characterVerdicts: 0,
    script: false,
    shotRatings: 0,
    shotVerdicts: 0,
  };
  applied.script = await applyScriptDecision(
    input.run,
    input.projectId,
    input.plan.script,
    clampNote,
    input.errors,
  );
  const shotApplied = await applyShotDecisions(
    input.run,
    input.projectId,
    input.plan.shots,
    clampNote,
    input.errors,
  );
  applied.shotVerdicts = shotApplied.verdicts;
  applied.shotRatings = shotApplied.ratings;
  applied.characterVerdicts = await applyCharacterDecisions(
    input.run,
    input.projectId,
    input.plan.characters,
    clampNote,
    input.errors,
  );
  return applied;
}
