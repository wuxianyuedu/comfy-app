"use client";

// 剧本历史版本控制 hook：列表加载、选中版本回退与撤销回退。
// IO 走 run-client（不碰 vanillaApi，§17）；回退成功后把写回的剧本交回宿主编辑器。
import { useCallback, useEffect, useState } from "react";

import {
  listScriptRevisions,
  restoreScriptRevision,
  type RestoreScriptRevisionResult,
} from "~/lib/production/run-client";
import type { ScriptRevisionView } from "~/lib/production/script-revision";
import { beginStaleRun } from "~/lib/stale-run";

export type ScriptRevisionsController = {
  clearUndo: () => void;
  error: string;
  loading: boolean;
  refresh: () => Promise<void>;
  restore: (revisionId: string) => Promise<RestoreScriptRevisionResult | null>;
  restoringId: string | null;
  undoRevisionId: string | null;
  versions: Array<ScriptRevisionView>;
};

export function useScriptRevisions(
  projectId: string,
  onRestored: (markdown: string) => void,
): ScriptRevisionsController {
  const [versions, setVersions] = useState<Array<ScriptRevisionView>>([]);
  const [loading, setLoading] = useState(projectId !== "");
  const [error, setError] = useState("");
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [undoRevisionId, setUndoRevisionId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!projectId) {
      setVersions([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const result = await listScriptRevisions(projectId);
      setVersions(result.versions);
      setError("");
    } catch (error_) {
      /* catch-ignore: 错误文案写入 hook 状态由界面就地展示 */
      setError(error_ instanceof Error ? error_.message : String(error_));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (projectId === "") {
      return;
    }
    const guard = beginStaleRun();
    listScriptRevisions(projectId)
      .then((result) => {
        guard.commit(() => {
          setVersions(result.versions);
          setError("");
        });
      })
      .catch((error_: unknown) => {
        guard.commit(() => {
          setError(error_ instanceof Error ? error_.message : String(error_));
        });
      })
      .finally(() => {
        guard.commit(() => {
          setLoading(false);
        });
      });
    return () => {
      guard.dispose();
    };
  }, [projectId]);

  const restore = useCallback(
    async (revisionId: string): Promise<RestoreScriptRevisionResult | null> => {
      if (!projectId) {
        return null;
      }
      setRestoringId(revisionId);
      setError("");
      try {
        const result = await restoreScriptRevision(projectId, revisionId);
        onRestored(result.markdown);
        setUndoRevisionId(result.undoRevisionId);
        await refresh();
        return result;
      } catch (error_) {
        setError(error_ instanceof Error ? error_.message : String(error_));
        return null;
      } finally {
        setRestoringId(null);
      }
    },
    [onRestored, projectId, refresh],
  );

  const clearUndo = useCallback(() => {
    setUndoRevisionId(null);
  }, []);

  return {
    clearUndo,
    error,
    loading,
    refresh,
    restore,
    restoringId,
    undoRevisionId,
    versions,
  };
}
