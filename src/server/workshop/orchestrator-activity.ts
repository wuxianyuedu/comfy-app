import { normalizeProductionRun } from "~/lib/production/run-types";
import { readProductionRunRow, writeProductionRun } from "./production-bridge";
import * as repo from "./repository";

/** MCP 分阶段工具活性上报：写入/清空 run.liveActivity（不改 run.status；引擎运行中不覆盖）。 */
export async function publishLiveActivity(
  sessionId: string,
  activity: { detail?: string; kind: string; label: string } | null,
): Promise<void> {
  const state = await repo.getSession(sessionId);
  if (!state?.projectId) {
    return;
  }
  const row = await readProductionRunRow(state.projectId);
  const run = normalizeProductionRun(row?.run);
  if (run.status === "running") {
    return;
  }
  const next = {
    ...run,
    liveActivity: activity
      ? {
          source: "mcp" as const,
          currentStep: {
            kind: activity.kind,
            label: activity.label,
            startedAt: new Date().toISOString(),
            progress: null,
            ...(activity.detail ? { detail: activity.detail } : {}),
          },
        }
      : null,
    updatedAt: new Date().toISOString(),
  };
  await writeProductionRun(state.projectId, next);
}

/** 包装一个长动作：开始上报、结束/失败清理。 */
export async function withLiveActivity<T>(
  sessionId: string,
  activity: { detail?: string; kind: string; label: string },
  fn: () => Promise<T>,
): Promise<T> {
  await publishLiveActivity(sessionId, activity).catch(() => undefined);
  try {
    return await fn();
  } finally {
    await publishLiveActivity(sessionId, null).catch(() => undefined);
  }
}
