// 角色提取阶段实现（从 orchestrator.ts 拆出，控制单文件行数）。
import { advancePipelineStage } from "~/lib/workshop/types";
import {
  buildExtractCharactersMessages,
  mergeCharacterDrafts,
  parseExtractedCharactersWithIssues,
} from "~/lib/workshop/script-parse";
import { characterVisualBibleConflicts } from "~/lib/workshop/visual-bible-conflicts";
import { load } from "./orchestrator-core";
import { persistState, withWriteOutcome, type WriteOptions } from "./orchestrator-persist";
import { runWorkshopCharacterBatches } from "./orchestrator-script-batches";

export async function extractCharactersImpl(id: string, force = false, options?: WriteOptions) {
  const { state, baseline } = await load(id);
  if (state.meta.scriptMarkdown === undefined || state.meta.scriptMarkdown.trim() === "") {
    throw new Error("请先生成 / 设置脚本再提取角色");
  }
  /* 幂等闸：已有角色卡时重复调用不再重跑 LLM 提取（合并本身
   * 按 name 幂等，但外部调用是重复消耗）；显式 force 才重跑。 */
  if (!force && state.characters.length > 0) {
    return {
      added: 0,
      skipped: state.characters.length,
      total: state.characters.length,
      characters: state.characters,
      visualBibleConflicts: characterVisualBibleConflicts(state.characters, state.meta),
    };
  }
  const { items: drafts, notice } = await runWorkshopCharacterBatches({
    context: { projectId: state.projectId ?? undefined, sessionId: id },
    script: state.meta.scriptMarkdown,
    buildMessages: (batch, feedback) =>
      buildExtractCharactersMessages(batch.text, {
        partLabel: batch.label,
        previousSummary: batch.previousSummary,
        projectType: state.meta.type,
        visualBible: state.meta.visualBible,
        characters: state.characters,
        ...(feedback === undefined ? {} : { feedback }),
      }),
    parse: parseExtractedCharactersWithIssues,
  });
  const { list, added, skipped } = mergeCharacterDrafts(state.characters, drafts, [], state.meta);
  state.characters = list;
  state.stage = advancePipelineStage(state.stage, "character");
  await persistState(id, state, baseline, options);
  return withWriteOutcome(state, {
    added,
    skipped,
    total: list.length,
    characters: list,
    notice,
    visualBibleConflicts: characterVisualBibleConflicts(list, state.meta),
  });
}
