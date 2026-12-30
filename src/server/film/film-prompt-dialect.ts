import { workflowTemplateRepository } from "~/lib/core/repository";
import { parseModesJson } from "~/lib/workflow/workflow-types";
import { compileShotModelPrompt } from "~/lib/workshop/prompt-compiler";
import {
  normalizePromptDialect,
  resolvePromptDialect,
  type PromptDialect,
  type PromptDialectResolution,
} from "~/lib/workshop/prompt-dialect";
import type { Character, Shot } from "~/lib/workshop/types";

/** 视频方言：显式入参 / 视频工作流声明优先，缺省按视频任务推断；读失败回落缺省。 */
export async function resolveVideoPromptDialect(input: {
  promptDialect?: PromptDialect | undefined;
  userId: string;
  videoWorkflowId?: string | null | undefined;
}): Promise<PromptDialectResolution> {
  let declared: PromptDialect | null = null;
  let ctx: { modes?: Array<string>; taskType?: string; workflowName?: string } = {};
  if (input.videoWorkflowId) {
    try {
      const tpl = await workflowTemplateRepository.findByIdForUser(
        input.userId,
        input.videoWorkflowId,
      );
      if (tpl) {
        declared = normalizePromptDialect(tpl.promptDialect);
        ctx = {
          modes: parseModesJson(tpl.modes),
          taskType: tpl.taskType,
          workflowName: tpl.name,
        };
      }
    } catch {
      /* catch-ignore: 视频工作流读取失败不阻断建片，按缺省视频方言推断 */
    }
  }
  return resolvePromptDialect(input.promptDialect ?? declared ?? undefined, {
    ...ctx,
    taskType: ctx.taskType ?? "I2V",
  });
}

/** 成片逐镜提示词：按视频方言编译（只保留画面可见信息）。 */
export function compileFilmShotPrompt(args: {
  characterIds: ReadonlyArray<string>;
  characters: Array<Character>;
  dialect: PromptDialectResolution["dialect"];
  meta: { negativeExtra: string; visualBible: string };
  shot: Shot;
}): string {
  const { shot, characters, characterIds, dialect, meta } = args;
  const ids = new Set(characterIds);
  return compileShotModelPrompt({
    characters: characters.filter((character) => ids.has(character.id)),
    dialect,
    meta,
    shot,
  });
}
