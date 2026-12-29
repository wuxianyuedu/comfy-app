// ── 工坊长剧本分批调用（角色提取 / 分镜提取共用）─────────────
// 按场景装批的纯函数在 `~/lib/workshop/script-parser`，这里只负责把每批消息送模型并合并结果。
import type { LLMMessage } from "~/lib/llm/types";
import {
  runCharacterExtractionWithRetry,
  type CharacterCardIssue,
} from "~/lib/workshop/character-extract-prompt";
import { validateScriptScenes } from "~/lib/workshop/script-quality";
import { runScriptExtraction, type ScriptExtractionBatch } from "~/lib/workshop/script-parser";
import { completeWorkshopLLM, getWorkshopLLMConfig } from "./llm";

export async function runWorkshopScriptBatches<T>(input: {
  buildMessages: (batch: ScriptExtractionBatch) => Array<LLMMessage>;
  parse: (text: string) => Array<T>;
  script: string;
}): Promise<{ items: Array<T>; notice: string }> {
  const sceneCheck = validateScriptScenes(input.script);
  if (!sceneCheck.ok) {
    throw new Error(`剧本不可拆：${sceneCheck.issues.join("；")}`);
  }
  const cfg = await getWorkshopLLMConfig();
  const { items, plan } = await runScriptExtraction(input.script, async (batch) => {
    const text = await completeWorkshopLLM(cfg, input.buildMessages(batch));
    return input.parse(text);
  });
  return { items, notice: plan.notice };
}

/** 角色提取专用分批：每批过最低信息量闸，不达标带反馈重试一次，仍不达标整批拒绝入库。 */
export async function runWorkshopCharacterBatches<T>(input: {
  buildMessages: (batch: ScriptExtractionBatch, feedback?: string) => Array<LLMMessage>;
  parse: (text: string) => { drafts: Array<T>; issues: Array<CharacterCardIssue> };
  script: string;
}): Promise<{ items: Array<T>; notice: string }> {
  const sceneCheck = validateScriptScenes(input.script);
  if (!sceneCheck.ok) {
    throw new Error(`剧本不可拆：${sceneCheck.issues.join("；")}`);
  }
  const cfg = await getWorkshopLLMConfig();
  const { items, plan } = await runScriptExtraction(input.script, async (batch) =>
    runCharacterExtractionWithRetry({
      attempt: async (feedback) => {
        const text = await completeWorkshopLLM(cfg, input.buildMessages(batch, feedback));
        const parsed = input.parse(text);
        return { issues: parsed.issues, items: parsed.drafts };
      },
    }),
  );
  return { items, notice: plan.notice };
}
