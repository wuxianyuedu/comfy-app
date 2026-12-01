"use client";

// 版本库的 controller（规范 17 §17.2 第②层）：订阅快照 + 暴露动作；
// 判定全在 content-version.ts，存储全在 content-version-store.ts。

import { useCallback, useSyncExternalStore } from "react";

import {
  getContentVersionServerSnapshot,
  getContentVersionSnapshot,
  lockVersion,
  recordVersion,
  rollbackVersion,
  branchVersion,
  subscribeContentVersions,
} from "~/lib/workshop/content-version-store";
import type { ContentKind, ContentVersion } from "~/lib/workshop/content-version";

export type ContentVersionsController = {
  branch: (sourceId: string, name: string, reason: string) => boolean;
  lock: (id: string, locked: boolean) => void;
  record: (kind: ContentKind, entityId: string, reason: string, snapshot: unknown) => boolean;
  rollback: (id: string, reason: string) => boolean;
  versions: Array<ContentVersion>;
};

export function useContentVersions(): ContentVersionsController {
  const state = useSyncExternalStore(
    subscribeContentVersions,
    getContentVersionSnapshot,
    getContentVersionServerSnapshot,
  );
  const record = useCallback(
    (kind: ContentKind, entityId: string, reason: string, snapshot: unknown) =>
      recordVersion({ entityId, kind, reason, snapshot }),
    [],
  );
  const lock = useCallback((id: string, locked: boolean) => {
    lockVersion(id, locked);
  }, []);
  const rollback = useCallback((id: string, reason: string) => rollbackVersion(id, reason), []);
  const branch = useCallback(
    (sourceId: string, name: string, reason: string) => branchVersion(sourceId, name, reason),
    [],
  );
  return { branch, lock, record, rollback, versions: state.versions };
}
