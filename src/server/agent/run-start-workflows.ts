// run.start 启动前的工作流校验（tRPC 路径）：按「入参 → run 现值 → 项目默认」解析，
// 再核对库中是否仍存在、启用且归属当前用户；缺任何一类在写 run 前就抛可行动错误。
import "server-only";

import { TRPCError } from "@trpc/server";
import { workflowTemplateRepository } from "~/lib/core/repository";
import {
  normalizeProjectWorkflowDefaults,
  resolveRunWorkflowSelection,
  runStartWorkflowError,
  type ProjectWorkflowDefaults,
  type RunWorkflowSelection,
} from "~/lib/production/workflow-defaults";
import type { ProductionRun } from "~/lib/production/run-types";

async function isUsableWorkflow(userId: string, id: string): Promise<boolean> {
  if (id === "") {
    return false;
  }
  const row = await workflowTemplateRepository.findByIdForUser(userId, id);
  return row !== null && row.enabled !== false;
}

/** 解析并校验本次启动的图类 / 视频类工作流；不通过抛 PRECONDITION_FAILED。 */
export async function validateRunStartWorkflows(args: {
  current: ProductionRun;
  defaultsRaw: unknown;
  input: { imageWorkflowId?: string | undefined; videoWorkflowId?: string | undefined };
  userId: string;
}): Promise<RunWorkflowSelection & { defaults: ProjectWorkflowDefaults }> {
  const defaults = normalizeProjectWorkflowDefaults(args.defaultsRaw);
  const selection = resolveRunWorkflowSelection({
    current: args.current,
    defaults,
    input: args.input,
  });
  const [imageUsable, videoUsable] = await Promise.all([
    isUsableWorkflow(args.userId, selection.imageWorkflowId),
    isUsableWorkflow(args.userId, selection.videoWorkflowId),
  ]);
  const message = runStartWorkflowError({
    availability: {
      image: selection.imageWorkflowId === "" ? "missing" : imageUsable ? "ok" : "unavailable",
      video: selection.videoWorkflowId === "" ? "missing" : videoUsable ? "ok" : "unavailable",
    },
    imageWorkflowId: selection.imageWorkflowId,
    videoWorkflowId: selection.videoWorkflowId,
  });
  if (message !== null) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message });
  }
  return selection;
}
