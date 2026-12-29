// ── 写操作结果读数（stale / updatedAt）的进程内传递 ──────────────
// orchestrator 的公开返回值保持既有形状（meta 对象 / characters 数组 /
// shots 数组 / 脚本结果对象），不把 stale 塞进业务字段；写回结果记在
// WeakMap 上，MCP 工具层按返回对象取回后补进 JSON 回包。
export type WriteOutcome = {
  stale: boolean;
  updatedAt: string | null;
};

const outcomesByState = new WeakMap<object, WriteOutcome>();
const outcomesByValue = new WeakMap<object, WriteOutcome>();

export function recordStateWriteOutcome(state: object, outcome: WriteOutcome): void {
  outcomesByState.set(state, outcome);
}

export function stateWriteOutcome(state: object): WriteOutcome | undefined {
  return outcomesByState.get(state);
}

export function recordValueWriteOutcome(value: unknown, outcome: WriteOutcome | undefined): void {
  if (outcome === undefined || typeof value !== "object" || value === null) {
    return;
  }
  outcomesByValue.set(value, outcome);
}

export function writeOutcomeOf(value: unknown): WriteOutcome | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  return outcomesByValue.get(value) ?? outcomesByState.get(value);
}
