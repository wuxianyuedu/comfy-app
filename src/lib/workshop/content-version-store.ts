/**
 * 本机创作版本库（ISSUE #5503）：localStorage 单一出口 + useSyncExternalStore 快照。
 *
 * 只做存储与通知，判定全在 `content-version.ts`；SSR 首帧恒为空库（与服务端快照一致），
 * hydration 后从本机读出真实版本，不制造「首帧两态」。
 */
import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { nextId, uniqueStamp } from "~/lib/unique-id";
import {
  appendVersion,
  branchFrom,
  normalizeVersions,
  rollbackTo,
  setLocked,
  type ContentKind,
  type ContentVersion,
} from "./content-version";

const STORAGE_KEY = "comfyapp:content-versions:v1";

/** SSR 快照：空库、版本 0（引用稳定）。 */
const SERVER_SNAPSHOT: { version: number; versions: Array<ContentVersion> } = {
  versions: [],
  version: 0,
};

let snapshot: { version: number; versions: Array<ContentVersion> } = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();

function hydrate(): void {
  const raw = readStorageJson<unknown>(STORAGE_KEY, null);
  const versions = normalizeVersions(raw);
  snapshot = { version: snapshot.version + 1, versions };
}

if (typeof window !== "undefined") {
  hydrate();
}

function publish(next: Array<ContentVersion>): void {
  writeStorageJson(STORAGE_KEY, next);
  snapshot = { version: snapshot.version + 1, versions: next };
  for (const listener of listeners) {
    listener();
  }
}

export function getContentVersionSnapshot(): { version: number; versions: Array<ContentVersion> } {
  return snapshot;
}

export function getContentVersionServerSnapshot(): {
  version: number;
  versions: Array<ContentVersion>;
} {
  return SERVER_SNAPSHOT;
}

export function subscribeContentVersions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 记录一次内容变更；reason 为空 / 父版锁定被拒时返回 false，不写库。 */
export function recordVersion(input: {
  entityId: string;
  kind: ContentKind;
  parentVersion?: number;
  reason: string;
  snapshot: unknown;
}): boolean {
  const now = uniqueStamp();
  const next = appendVersion(snapshot.versions, {
    author: "本机",
    createdAt: now,
    entityId: input.entityId,
    id: nextId("ver-"),
    kind: input.kind,
    parentVersion: input.parentVersion,
    reason: input.reason,
    snapshot: input.snapshot,
  });
  if (next === null) {
    return false;
  }
  publish(next);
  return true;
}

export function lockVersion(id: string, locked: boolean): void {
  publish(setLocked(snapshot.versions, id, locked));
}

export function rollbackVersion(id: string, reason: string): boolean {
  const next = rollbackTo(snapshot.versions, id, {
    author: "本机",
    createdAt: uniqueStamp(),
    id: nextId("ver-"),
    reason,
  });
  if (next === null) {
    return false;
  }
  publish(next);
  return true;
}

export function branchVersion(sourceId: string, branch: string, reason: string): boolean {
  const next = branchFrom(snapshot.versions, sourceId, {
    author: "本机",
    branch,
    createdAt: uniqueStamp(),
    id: nextId("ver-"),
    reason,
  });
  if (next === null) {
    return false;
  }
  publish(next);
  return true;
}

/** 只给用例：复位内存与本机存储，避免用例间互相污染。 */
export function resetContentVersionStoreForTest(): void {
  snapshot = { version: 0, versions: [] };
  if (typeof window !== "undefined") {
    writeStorageJson(STORAGE_KEY, []);
  }
}
