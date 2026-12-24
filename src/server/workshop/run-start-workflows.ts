// MCP startRun 的工作流默认值解析与启动前校验（纯 Node 通道，不依赖 server-only）。
import type { RunStartInput } from "~/lib/production/run-control";
import { normalizeProductionRun } from "~/lib/production/run-types";
import {
  normalizeProjectWorkflowDefaults,
  resolveRunTtsWorkflowId,
  resolveRunWorkflowSelection,
  runStartWorkflowError,
} from "~/lib/production/workflow-defaults";
import {
  findUsableWorkflowIds,
  readProductionRunRow,
  resolveOwnerUserId,
} from "./production-bridge";

/** 读当前 run 与项目默认工作流，缺图类 / 视频类时抛出可行动错误；返回补全后的启动入参。 */
export async function prepareStartRunInput(
  projectId: string,
  input: RunStartInput,
): Promise<RunStartInput> {
  const row = await readProductionRunRow(projectId);
  if (!row) {
    return input;
  }
  const current = normalizeProductionRun(row.run);
  const selection = resolveRunWorkflowSelection({
    current,
    defaults: normalizeProjectWorkflowDefaults(row.workflowDefaults),
    input,
  });
  const owner = await resolveOwnerUserId(null);
  const usable = await findUsableWorkflowIds(owner, [
    selection.imageWorkflowId,
    selection.videoWorkflowId,
  ]);
  const message = runStartWorkflowError({
    availability: {
      image:
        selection.imageWorkflowId === ""
          ? "missing"
          : usable.includes(selection.imageWorkflowId)
            ? "ok"
            : "unavailable",
      video:
        selection.videoWorkflowId === ""
          ? "missing"
          : usable.includes(selection.videoWorkflowId)
            ? "ok"
            : "unavailable",
    },
    imageWorkflowId: selection.imageWorkflowId,
    videoWorkflowId: selection.videoWorkflowId,
  });
  if (message !== null) {
    throw new Error(message);
  }
  return {
    ...input,
    imageWorkflowId: selection.imageWorkflowId,
    videoWorkflowId: selection.videoWorkflowId,
    ttsWorkflowId: resolveRunTtsWorkflowId({
      current: current.ttsWorkflowId,
      defaults: selection.defaults,
      input: input.ttsWorkflowId,
    }),
  };
}
