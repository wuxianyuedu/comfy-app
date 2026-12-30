/**
 * 按工作流独立超时（ISSUE #5378）：入队时解析一次、写进 `task.params.timeoutMs`，
 * 执行链只按任务取值，不再回查模板（在队任务不受模板后续改动影响）。
 *
 * 优先级：
 *   · 正式版：仓库固件 > 行内 `paramMap.timeoutMs` > 全局 `COMFY_JOB_TIMEOUT_MS`（#5378）；
 *   · 开发版：行内 > 固件 > 全局（#5386）—— 开发时在工作流详情里改的超时要能
 *     写回本机库并立即生效，不必改仓库 JSON；正式构建仍以固件为权威，配置跟仓库走。
 *
 * 固件优先让「在线工作流跟仓库走」闭环：固件改一个数字，已存在的老行立即生效，
 * 而 #5377 的「只补缺不覆盖」承诺（用户改名 / 连线不被冲掉）不受影响。
 * `nodeEnv` 是测试注入位；生产条目两端都由 Next 内联同一表达式。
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
  nodeEnv?: string;
  paramMap?: unknown;
  workflowId?: unknown;
}): number {
  const dev = (input.nodeEnv ?? process.env["NODE_ENV"]) === "development";
  const paramMap = isRecord(input.paramMap) ? input.paramMap : null;
  if (dev) {
    const inline = positiveTimeoutMs(paramMap?.["timeoutMs"], 0);
    if (inline > 0) {
      return inline;
    }
  }
  const id = typeof input.workflowId === "string" ? input.workflowId : "";
  const builtin = builtinTimeoutMsForId(id);
  if (builtin !== null) {
    return positiveTimeoutMs(builtin, COMFY_JOB_TIMEOUT_MS);
  }
  return positiveTimeoutMs(paramMap?.["timeoutMs"], COMFY_JOB_TIMEOUT_MS);
}

/** 执行侧：从任务 `params` 列读回超时；脏行 / 老行回退全局常量。 */
export function resolveTaskTimeoutMs(params: unknown): number {
  const record = isRecord(params) ? params : null;
  return positiveTimeoutMs(record?.["timeoutMs"], COMFY_JOB_TIMEOUT_MS);
}
