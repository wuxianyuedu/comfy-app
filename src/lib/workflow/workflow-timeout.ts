/**
 * 按工作流独立超时（ISSUE #5378）：入队时解析一次、写进 `task.params.timeoutMs`，
 * 执行链只按任务取值，不再回查模板（在队任务不受模板后续改动影响）。
 *
 * 优先级：仓库固件 > 行内 `paramMap.timeoutMs` > 全局 `COMFY_JOB_TIMEOUT_MS`。
 * 固件优先是为了让「在线工作流跟仓库走」闭环 —— 固件改一个数字，已存在的老行
 * 立即生效，而 #5377 的「只补缺不覆盖」承诺（用户改名 / 连线不被冲掉）不受影响。
 */
import { isRecord } from "~/lib/is-record";
import { COMFY_JOB_TIMEOUT_MS } from "~/lib/retry-policy";
import { builtinTimeoutMsForId } from "./builtin-workflows/registry";

/** 正数有限毫秒才算配置值；0 / 负数 / NaN / Infinity / 字符串一律回退。 */
export function positiveTimeoutMs(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** 入队侧：从工作流行解析超时毫秒数。 */
export function resolveWorkflowTimeoutMs(input: {
  paramMap?: unknown;
  workflowId?: unknown;
}): number {
  const id = typeof input.workflowId === "string" ? input.workflowId : "";
  const builtin = builtinTimeoutMsForId(id);
  if (builtin !== null) {
    return positiveTimeoutMs(builtin, COMFY_JOB_TIMEOUT_MS);
  }
  const paramMap = isRecord(input.paramMap) ? input.paramMap : null;
  return positiveTimeoutMs(paramMap?.timeoutMs, COMFY_JOB_TIMEOUT_MS);
}

/** 执行侧：从任务 `params` 列读回超时；脏行 / 老行回退全局常量。 */
export function resolveTaskTimeoutMs(params: unknown): number {
  const record = isRecord(params) ? params : null;
  return positiveTimeoutMs(record?.timeoutMs, COMFY_JOB_TIMEOUT_MS);
}
