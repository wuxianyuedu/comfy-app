import { TRPCError } from "@trpc/server";
import { fireAndForget } from "~/lib/async/async-action";
import { errorText } from "~/lib/error-message";
import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun, planNextRunAction, toRunView } from "~/lib/production/run-types";
import type { ProductionRun, RunAction } from "~/lib/production/run-types";
import { approvePendingChangesForProject } from "~/server/lib/change-request";

/** run.approve 前置：仅在 awaiting_approval 时批准当前 run 的 pending 变更单。 */
export async function approveRunPendingIfNeeded(userId: string, projectId: string): Promise<void> {
  const row = await productionRepository.getForUser(userId, projectId);
  const run = normalizeProductionRun(row?.run);
  if (run.status !== "awaiting_approval") {
    return;
  }
  await approvePendingChangesForProject({
    userId,
    projectId,
    decidedBy: userId,
    runId: run.runId.length > 0 ? run.runId : undefined,
  });
}

/** fire-and-forget 拉起执行引擎推进 run（动态 import 解耦；引擎自带异常兜底，不外抛）。
 *  能 reject 的只剩动态 `import()` 本身（模块编译 / 加载失败）——fireAndForget 显式接住
 *  落 error 日志，不让它冒成 unhandledRejection（相关记录）。 */
export function kickEngine(userId: string, projectId: string): void {
  fireAndForget(
    (async () => {
      const { advanceRunLoop } = await import("~/server/agent/run-engine");
      await advanceRunLoop(userId, projectId);
    })(),
    (error) => {
      logger.error(
        `[run] ${errorText(error, `拉起执行引擎失败（user=${userId} project=${projectId}）`)}`,
      );
    },
  );
}

export function missingProductionError(): TRPCError {
  return new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "该项目还没有生产数据（先在工坊产出内容再启动）",
  });
}

export async function planForRun(
  userId: string,
  projectId: string,
  run: ProductionRun,
): Promise<RunAction> {
  const row = await productionRepository.getForUser(userId, projectId);
  return planNextRunAction(toRunView(row ?? null), run);
}

export type ControlDecision =
  | { noop: true; run: ProductionRun }
  | { next: ProductionRun; noop: false };

export async function applyControlMutation(
  userId: string,
  projectId: string,
  decide: (current: ProductionRun) => ControlDecision,
): Promise<{ action: RunAction; run: ProductionRun; wrote: boolean }> {
  const outcome = await productionRepository.mutateRun(userId, projectId, (current) => {
    const decision = decide(current);
    if (decision.noop) {
      return null;
    }
    return { meta: undefined, next: decision.next };
  });
  if (!outcome) {
    throw missingProductionError();
  }
  const run = outcome.next;
  const action = outcome.wrote
    ? await planForRun(userId, projectId, run)
    : { kind: "idle" as const };
  return { action, run, wrote: outcome.wrote };
}
