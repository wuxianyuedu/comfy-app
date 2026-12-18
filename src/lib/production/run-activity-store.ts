/**
 * run 活性快照的进程内共享存储（无 React / 无 IO）。
 * 多个 UI 组件（RunControlBar + 全局指示器）共享同一份快照，避免重复轮询。
 */
import {
  normalizeProductionRun,
  type ProductionRun,
  type RunAction,
} from "~/lib/production/run-types";

export type RunActivitySnapshot = {
  action: RunAction;
  projectId: string;
  run: ProductionRun;
};

const EMPTY: RunActivitySnapshot = {
  action: { kind: "idle" },
  projectId: "",
  run: normalizeProductionRun(null),
};

let current: RunActivitySnapshot = EMPTY;
const listeners = new Set<() => void>();

export function getRunActivitySnapshot(): RunActivitySnapshot {
  return current;
}

export function setRunActivitySnapshot(next: RunActivitySnapshot): void {
  if (
    current === next ||
    (current.projectId === next.projectId &&
      current.run === next.run &&
      current.action === next.action)
  ) {
    return;
  }
  current = next;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeRunActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
