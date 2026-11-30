/**
 * 内置工作流补种入口（ISSUE #5377）：只在服务端读路径调用。
 *
 * 固件先过一致性校验再补缺；校验不过直接抛 —— 那是仓库侧固件写坏了，
 * 静默跳过等于把「跟仓库走」的好处又丢掉（别人检出拿到的是旧数据）。
 */
import "server-only";

import { workflowTemplateRepository } from "~/lib/core/repository";
import { BUILTIN_WORKFLOWS, validateBuiltinWorkflow } from "./registry";

export async function ensureBuiltinWorkflows(userId: string): Promise<void> {
  const problems = BUILTIN_WORKFLOWS.flatMap(validateBuiltinWorkflow);
  if (problems.length > 0) {
    throw new Error(`内置工作流固件不一致：${problems.join("；")}`);
  }
  await workflowTemplateRepository.ensureBuiltIns(userId, BUILTIN_WORKFLOWS);
}
