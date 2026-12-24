/** run.start 组装生效工作流入参（图类 / 视频类 / TTS）：把默认回落逻辑从路由文件拆出。 */
import type { RunStartInput } from "~/lib/production/run-control";
import type { ProductionRun } from "~/lib/production/run-types";
import { resolveRunTtsWorkflowId } from "~/lib/production/workflow-defaults";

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
