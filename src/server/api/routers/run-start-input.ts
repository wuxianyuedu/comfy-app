/** run.start 组装生效工作流入参（图类 / 视频类 / TTS）：把默认回落逻辑从路由文件拆出。 */
import { z } from "zod";
import type { RunStartInput } from "~/lib/production/run-control";
import type { ProductionRun } from "~/lib/production/run-types";
import { resolveRunTtsWorkflowId } from "~/lib/production/workflow-defaults";

/** run.start 的花费预算入参（与路由共用同一份 schema，避免把字段堆进路由文件）。 */
export const runStartBudgetShape = {
  budgetCap: z.number().positive().nullable().optional(),
  budgetUnit: z.enum(["money", "gpuSeconds"]).optional(),
  estimatedCost: z.number().nonnegative().nullable().optional(),
  unitPrices: z
    .object({
      apiPerCall: z.number().positive().optional(),
      gpuPerSecond: z.number().positive().optional(),
    })
    .optional(),
};

export function buildRunStartInput(args: {
  currentRun: ProductionRun;
  imageWorkflowId: string;
  input: RunStartInput;
  ttsDefault: string;
  videoWorkflowId: string;
}): RunStartInput {
  return {
    ...args.input,
    imageWorkflowId: args.imageWorkflowId,
    videoWorkflowId: args.videoWorkflowId,
    ttsWorkflowId: resolveRunTtsWorkflowId({
      current: args.currentRun.ttsWorkflowId,
      defaults: {
        imageWorkflowId: "",
        lipSyncWorkflowId: "",
        ttsWorkflowId: args.ttsDefault,
        videoWorkflowId: "",
      },
      input: args.input.ttsWorkflowId,
    }),
  };
}
