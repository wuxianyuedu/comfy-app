/* sequential-await: 停点轮询必须逐轮等状态读数，轮内没有可并行的动作 */
/**
 * MCP run 工具共用的有界等待：启动 / 状态查询后按固定间隔轮询到停点或预算耗尽。
 * 停点集合与 `workshop_run_to_next_stop` 原有口径一致；等待超时不是失败（pending=true）。
 */
import { clamp } from "~/lib/clamp";
import type { StartRunResult } from "./media-executor";
import type { ProductionRun } from "~/lib/production/run-types";

export type RunStatusSnapshot = {
  action: unknown;
  projectId: string | null;
  run: ProductionRun;
};

export type RunStatusSource = {
  getRunStatus(sessionId: string): Promise<RunStatusSnapshot>;
};

const POLL_INTERVAL_MS = 1000;
const DEFAULT_WAIT_SECONDS = 50;
const MAX_WAIT_SECONDS = 60;
const STOP_STATUSES = new Set<ProductionRun["status"]>([
  "awaiting_approval",
  "cancelled",
  "done",
  "failed",
  "idle",
  "paused",
]);

/** 某状态是否已到停点（终态 / 审批停点 / 暂停 / 空闲）。 */
export function isRunStop(status: ProductionRun["status"]): boolean {
  return STOP_STATUSES.has(status);
}

/**
 * 解析本次等待预算：`wait=true` 或显式 `waitSeconds` 才等；缺省 0（立即返回句柄）。
 * 上限 60 秒，与其它 MCP 长任务工具同一上限。
 */
export function waitSecondsBudget(
  wait: boolean | undefined,
  waitSeconds: number | undefined,
): number {
  if (wait !== true && waitSeconds === undefined) {
    return 0;
  }
  const requested = waitSeconds === undefined ? DEFAULT_WAIT_SECONDS : Math.trunc(waitSeconds);
  return clamp(Math.trunc(requested), 1, MAX_WAIT_SECONDS);
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 有界等待 run 到下一个停点。`engineKick=unavailable` 时宿主无法推进执行，
 * 轮询一次状态就返回 pending（不空等满预算）。
 */
export async function waitForRunStop(
  source: RunStatusSource,
  sessionId: string,
  opts: {
    engineKick?: StartRunResult["engineKick"];
    initialStatus?: RunStatusSnapshot;
    waitSeconds: number;
  },
): Promise<{ pending: boolean; status: RunStatusSnapshot }> {
  let status = opts.initialStatus ?? (await source.getRunStatus(sessionId));
  if (opts.waitSeconds <= 0) {
    return { pending: !isRunStop(status.run.status), status };
  }
  const deadline = Date.now() + opts.waitSeconds * 1000;
  while (!isRunStop(status.run.status) && Date.now() < deadline) {
    if (opts.engineKick === "unavailable") {
      break;
    }
    await sleep(POLL_INTERVAL_MS);
    status = await source.getRunStatus(sessionId);
  }
  return { pending: !isRunStop(status.run.status), status };
}
