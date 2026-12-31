// 角色提取执行器（从 run-engine-execs-script 拆出，控制单文件行数）。
import { logger } from "~/lib/core/logger";
import { completeLLMStructured, getLLMConfig } from "~/lib/llm/server";
import {
  buildExtractCharactersMessages,
  characterExtractListSchema,
  characterExtractSchema,
  checkExtractedCharacters,
  mergeExtractedCharacters,
  runCharacterExtractionWithRetry,
  type ExtractedCharacter,
} from "~/lib/workshop/character-extract-prompt";
import { runScriptExtraction, workshopUid } from "~/lib/workshop/script-parser";
import { characterVisualBibleConflicts } from "~/lib/workshop/visual-bible-conflicts";
import type { Character } from "~/lib/workshop/types";
import type { ProductionRun } from "~/lib/production/run-types";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { writeAiContentPatch } from "~/server/lib/change-request";
import { errorMessage } from "~/lib/error-message";
import type { Production } from "~/server/db/schema";
import { projectMeta, type ExecResult } from "./run-engine-execs-shared";
import { resolveRunStagePolicy } from "./run-skill-policy";

export async function execCharacters(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
): Promise<ExecResult> {
  if (!row.scriptMarkdown.trim()) {
    return { ok: false, error: "剧本为空，无法提取角色" };
  }
  const policy = await resolveRunStagePolicy(run, "character", { projectId });
  const cfg = await getLLMConfig(policy.model ? { model: policy.model } : undefined);
  const meta = projectMeta(row);
  const existingCharacters = Array.isArray(row.characters) ? row.characters : [];
  let extracted: Array<ExtractedCharacter>;
  let planNotice: string;
  try {
    const result = await runScriptExtraction(row.scriptMarkdown, async (batch, batchMeta) =>
      runCharacterExtractionWithRetry({
        attempt: async (feedback) => {
          const items = await completeLLMStructured(
            cfg,
            buildExtractCharactersMessages(batch.text, {
              partLabel: batchMeta.label,
              previousSummary: batch.previousSummary,
              projectType: meta.type,
              visualBible: run.visualBible || row.visualBible || "",
              characters: existingCharacters,
              ...(policy.promptFragment === "" ? {} : { stylePrompt: policy.promptFragment }),
              ...(feedback === undefined ? {} : { feedback }),
            }),
            characterExtractListSchema,
          );
          const parsed = items.map((item) => characterExtractSchema.parse(item));
          return { issues: checkExtractedCharacters(parsed), items: parsed };
        },
      }),
    );
    extracted = result.items;
    planNotice = result.plan.notice;
  } catch (error) {
    return { ok: false, error: errorMessage(error, "角色提取失败") };
  }
  if (planNotice !== "") {
    logger.warn(`[run] project=${projectId} 角色提取：${planNotice}`);
  }
  const briefs = mergeExtractedCharacters(extracted);
  const created: Array<Character> = briefs.map(({ name, ...fields }) => ({
    id: workshopUid("char"),
    name,
    rev: 0,
    ...fields,
    positivePrompt: "",
    negativePrompt: "",
    params: {},
  }));
  if (created.length === 0) {
    return { ok: false, error: "未从剧本解析出角色" };
  }
  const conflicts = characterVisualBibleConflicts(created, {
    visualBible: run.visualBible || row.visualBible || "",
  });
  if (conflicts.length > 0) {
    logger.warn(`[run] project=${projectId} 角色卡与视觉圣经不一致：${conflicts.join("；")}`);
  }
  /* 慢 IO 在锁外；内容列写回在 per-project 锁内串行化。 */
  await withProductionContentLock(projectId, async () => {
    await writeAiContentPatch({
      userId,
      projectId,
      run,
      patch: { characters: created },
      reason: "run.extract_characters：AI 提取角色卡",
    });
  });
  const conflictNote = conflicts.length > 0 ? `；视觉圣经提示：${conflicts.join("；")}` : "";
  return {
    ok: true,
    summary: `已提取 ${created.length} 个角色${planNotice === "" ? "" : `；${planNotice}`}${conflictNote}`,
  };
}
