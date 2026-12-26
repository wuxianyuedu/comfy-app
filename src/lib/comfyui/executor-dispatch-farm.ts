/**
 * Render Farm 领活配额接入派发：真实仓储带候选 / 活跃用量 / 配额读取方法时，
 * 先按优先级与配额选候选再原子领取；旧 fake 或最小注入缺方法时回落原 `claimNextQueued`。
 * 拆出独立模块以守住 `executor-dispatch.ts` 的存量行数棘轮。
 */
import { errorText } from "~/lib/error-message";
import { logger } from "~/lib/core/logger";
import {
  farmUsageFromActiveRows,
  normalizeFarmQuotaPolicy,
  pickFarmCandidate,
} from "~/lib/production/render-farm";
import type { TaskClaimMode, TaskRepoImpl } from "../core/repository-task-impl";

export type FarmDispatchExtras = Partial<
  Pick<
    TaskRepoImpl,
    "listQueuedCandidates" | "claimQueuedById" | "listActiveTaskOwners" | "getFarmQuotaPolicy"
  >
>;

/** 领活派发所需的仓储方法（真实仓储带配额扩展，旧 fake 可缺省）。 */
export type DispatchRepoLike = Pick<TaskRepoImpl, "claimNextQueued"> & FarmDispatchExtras;

export async function claimNextForDispatch(
  repo: DispatchRepoLike,
  owner: TaskClaimMode,
  now: Date = new Date(),
): Promise<Array<string>> {
  if (!repo.listQueuedCandidates || !repo.claimQueuedById || !repo.listActiveTaskOwners) {
    return repo.claimNextQueued(owner, 1);
  }
  const candidates = await repo.listQueuedCandidates(owner, 20);
  if (candidates.length === 0) {
    return [];
  }
  let rawPolicy: unknown = {};
  if (repo.getFarmQuotaPolicy) {
    try {
      rawPolicy = await repo.getFarmQuotaPolicy();
    } catch (error) {
      logger.warn(
        `[comfyui] 读取 Render Farm 配额配置失败，按不限制继续：${errorText(error, "quota")}`,
      );
    }
  }
  const usage = farmUsageFromActiveRows(await repo.listActiveTaskOwners());
  const picked = pickFarmCandidate(candidates, usage, normalizeFarmQuotaPolicy(rawPolicy), now);
  if (picked === null) {
    return [];
  }
  const claimed = await repo.claimQueuedById(picked.id, owner);
  return claimed ? [picked.id] : [];
}
