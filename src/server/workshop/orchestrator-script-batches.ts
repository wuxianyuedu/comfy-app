/* sequential-await: 长剧本分批提取需按批次顺序请求并累积结果 */
// ── 工坊长剧本分批调用（角色提取 / 分镜提取共用）─────────────
// 按场景装批的纯函数在 `~/lib/workshop/script-parser`，这里只负责把每批消息送模型并合并结果。
import type { LLMMessage } from "~/lib/llm/types";
import { errorMessage } from "~/lib/error-message";
import {
  runCharacterExtractionWithRetry,
  type CharacterCardIssue,
} from "~/lib/workshop/character-extract-prompt";
import type { GenerationLogStage } from "~/lib/workshop/generation-log";
import { validateScriptScenes } from "~/lib/workshop/script-quality";
import {
  planScriptExtraction,
  runScriptExtraction,
  type ScriptExtractionBatch,
} from "~/lib/workshop/script-parser";
import {
  ExtractionFailureError,
  logExtractionFailure,
  type ExtractionFailureContext,
} from "./extraction-failure-log";
import { completeWorkshopLLM, getWorkshopLLMConfig } from "./llm";

async function parseWithFailureLog<T>(input: {
  context?: ExtractionFailureContext | undefined;
  errorLabel: string;
  parse: (text: string) => T;
  stage: GenerationLogStage;
  text: string;
}): Promise<T> {
  try {
    return input.parse(input.text);
  } catch (error) {
    const pointer = await logExtractionFailure({
      context: input.context,
      error,
      rawText: input.text,
      stage: input.stage,
    });
    throw new ExtractionFailureError(
      `${errorMessage(error, input.errorLabel)}；原始回包已写入提取日志：${pointer}`,
      pointer,
    );
  }
}

export async function runWorkshopScriptBatches<T>(input: {
  buildMessages: (
    batch: ScriptExtractionBatch,
    meta: { batchCount: number; batches: Array<ScriptExtractionBatch>; batchIndex: number },
  ) => Array<LLMMessage>;
  context?: ExtractionFailureContext | undefined;
  parse: (text: string) => Array<T>;
  script: string;
  stage?: GenerationLogStage | undefined;
}): Promise<{ items: Array<T>; notice: string }> {
  const sceneCheck = validateScriptScenes(input.script);
  if (!sceneCheck.ok) {
    throw new Error(`剧本不可拆：${sceneCheck.issues.join("；")}`);
  }
  const cfg = await getWorkshopLLMConfig();
  const plan = planScriptExtraction(input.script);
  const items: Array<T> = [];
  for (let i = 0; i < plan.batches.length; i++) {
    const batch = plan.batches[i];
    if (!batch) {
      continue;
    }
    const text = await completeWorkshopLLM(
      cfg,
      input.buildMessages(batch, {
        batchIndex: i,
        batchCount: plan.batches.length,
        batches: plan.batches,
      }),
      undefined,
      { responseFormatJson: true },
    );
    const part = await parseWithFailureLog({
      context: input.context,
      errorLabel: "分镜提取失败",
      parse: input.parse,
      stage: input.stage ?? "storyboard",
      text,
    });
    items.push(...part);
  }
  return { items, notice: plan.notice };
}

/** 角色提取专用分批：每批过最低信息量闸，不达标带反馈重试一次，仍不达标整批拒绝入库。 */
export async function runWorkshopCharacterBatches<T>(input: {
  buildMessages: (batch: ScriptExtractionBatch, feedback?: string) => Array<LLMMessage>;
  context?: ExtractionFailureContext | undefined;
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
        const text = await completeWorkshopLLM(
          cfg,
          input.buildMessages(batch, feedback),
          undefined,
          {
            responseFormatJson: true,
          },
        );
        const parsed = await parseWithFailureLog({
          context: input.context,
          errorLabel: "角色提取失败",
          parse: input.parse,
          stage: "character",
          text,
        });
        return { issues: parsed.issues, items: parsed.drafts };
      },
    }),
  );
  return { items, notice: plan.notice };
}
