// ── 编排器写回辅助：带 expectedUpdatedAt 透传与 stale / updatedAt 读数挂载 ──
import * as repo from "./repository";
import type { WorkshopSessionState } from "./types";
import { recordValueWriteOutcome, stateWriteOutcome } from "./write-outcome";

export type WriteOptions = {
  /** 调用方读到的 updatedAt；与当前不一致时做三方合并 / 冲突拒绝。 */
  expectedUpdatedAt?: string | undefined;
};

/** 写回状态：只有带 expectedUpdatedAt 时才把选项传给 repo（保持既有调用形状）。 */
export async function persistState(
  id: string,
  state: WorkshopSessionState,
  baseline: WorkshopSessionState,
  options?: WriteOptions,
): Promise<void> {
  if (options?.expectedUpdatedAt === undefined) {
    await repo.updateState(id, state, baseline);
    return;
  }
  await repo.updateState(id, state, baseline, { expectedUpdatedAt: options.expectedUpdatedAt });
}

/** 把 repo 记在 state 上的 stale / updatedAt 读数挂到公开返回值上（MCP 层取回）。 */
export function withWriteOutcome<T>(state: WorkshopSessionState, value: T): T {
  recordValueWriteOutcome(value, stateWriteOutcome(state));
  return value;
}
