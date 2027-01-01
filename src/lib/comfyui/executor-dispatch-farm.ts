/* sequential-await: 顺序依赖：按队列窗口逐轮扩大扫描，后一轮依赖前一轮的候选结果 */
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
import {
  isImageTaskType,
  type TaskClaimMode,
  type TaskRepoImpl,
} from "../core/repository-task-impl";

export type FarmDispatchExtras = Partial<
  Pick<
    TaskRepoImpl,
    "listQueuedCandidates" | "claimQueuedById" | "listActiveTaskOwners" | "getFarmQuotaPolicy"
  >
>;

/** 领活派发所需的仓储方法（真实仓储带配额扩展，旧 fake 可缺省）。 */
export type DispatchRepoLike = Pick<TaskRepoImpl, "claimNextQueued"> & FarmDispatchExtras;

/** 候选扫描初始窗口；被配额挡住时按倍扩大，直到找到可领候选或确认耗尽。 */
const FARM_CANDIDATE_PAGE_SIZE = 20;
/** 单轮候选扫描上限，避免前 N 条长期被配额占住时每拍无限重扫整条队列。 */
const FARM_CANDIDATE_SCAN_LIMIT = 500;
/** 暂停生图期间，农场挑选必须排除生图候选，避免绕过队首暂停闸。 */
export type ClaimNextForDispatchOptions = { paused?: boolean };

export async function claimNextForDispatch(
  repo: DispatchRepoLike,
  owner: TaskClaimMode,
  now: Date = new Date(),
  options: ClaimNextForDispatchOptions = {},
): Promise<Array<string>> {
  if (!repo.listQueuedCandidates || !repo.claimQueuedById || !repo.listActiveTaskOwners) {
    return repo.claimNextQueued(owner, 1);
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
  const policy = normalizeFarmQuotaPolicy(rawPolicy);
  const paused = options.paused === true;
  let take = FARM_CANDIDATE_PAGE_SIZE;
  for (;;) {
    const candidates = await repo.listQueuedCandidates(owner, take);
    if (candidates.length === 0) {
      return [];
    }
    const eligible = paused
      ? candidates.filter((candidate) => !isImageTaskType(candidate.type))
      : candidates;
    const picked = pickFarmCandidate(eligible, usage, policy, now);
    if (picked !== null) {
      const claimed = await repo.claimQueuedById(picked.id, owner);
      return claimed ? [picked.id] : [];
    }
    if (candidates.length < take) {
      return [];
    }
    if (take >= FARM_CANDIDATE_SCAN_LIMIT) {
      logger.warn(
        `[comfyui] Render Farm 候选扫描达到上限 ${FARM_CANDIDATE_SCAN_LIMIT} 条仍无配额允许的候选，本轮不领取`,
      );
      return [];
    }
    take = Math.min(take * 2, FARM_CANDIDATE_SCAN_LIMIT);
  }
}
