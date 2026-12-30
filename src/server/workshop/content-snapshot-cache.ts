// ── 工坊内容版本快照（进程内缓存）──────────────────────────────
// expectedUpdatedAt 冲突检测需要「调用方读到的基线快照」。每次 getSession /
// updateState 都把 (scope, updatedAt) → 内容面记进这里；同一进程内跨 MCP
// 请求复用，避免把整包快照塞进每个写工具参数。淘汰策略：按插入顺序保留
// 最近 256 条（只影响极端历史版本的冲突归因，不影响当前版本写）。
import type { SessionContent } from "./production-bridge-types";

const MAX_SNAPSHOTS = 256;
const snapshots = new Map<string, SessionContent>();

export function snapshotKey(scope: string, updatedAt: string): string {
  return `${scope}@${updatedAt}`;
}

export function rememberContentSnapshot(
  scope: string,
  updatedAt: string,
  content: SessionContent,
): void {
  if (scope === "" || updatedAt === "") {
    return;
  }
  const key = snapshotKey(scope, updatedAt);
  snapshots.delete(key);
  snapshots.set(key, structuredClone(content));
  while (snapshots.size > MAX_SNAPSHOTS) {
    const oldest = snapshots.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    snapshots.delete(oldest);
  }
}

export function lookupContentSnapshot(scope: string, updatedAt: string): SessionContent | null {
  if (scope === "" || updatedAt === "") {
    return null;
  }
  const found = snapshots.get(snapshotKey(scope, updatedAt));
  return found === undefined ? null : structuredClone(found);
}

/** 测试隔离：清空进程内快照缓存。 */
export function clearContentSnapshots(): void {
  snapshots.clear();
}
