"use client";

/**
 * 项目活动流 controller（ ）：30s 轮询 + 回前台补跑，
 * 换项目 / 卸载后不写；区分加载中、读取失败与空记录，并暴露原地重试。
 * 定时器与 focus 监听走 `useInterval` 唯一出口，作废守卫走 `beginStaleRun`（P31）。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import { useInterval } from "~/components/ui/use-interval";
import { fetchProjectActivity, type ActivityItem } from "~/lib/production/activity-client";
import { beginStaleRun } from "~/lib/stale-run";

const ACTIVITY_POLL_MS = 30_000;
const ACTIVITY_READ_ERROR = "活动流读取失败，请检查网络或稍后重试。";

type ActivityState = {
  error: string | null;
  items: Array<ActivityItem>;
  loading: boolean;
  projectId: string;
};

function writeFailureState(
  setState: Dispatch<SetStateAction<ActivityState>>,
  projectId: string,
  error: string,
): void {
  setState((prev) => ({
    error,
    items: prev.projectId === projectId ? prev.items : [],
    loading: false,
    projectId,
  }));
}

function initialActivityState(projectId: string): ActivityState {
  return {
    error: null,
    items: [],
    loading: projectId !== "",
    projectId,
  };
}

export type ProjectActivityController = {
  error: string | null;
  items: Array<ActivityItem>;
  loading: boolean;
  retry: () => void;
};

export function useProjectActivity(projectId?: string): ProjectActivityController {
  const pid = projectId ?? "";
  const [state, setState] = useState<ActivityState>(() => initialActivityState(pid));
  const guardRef = useRef<ReturnType<typeof beginStaleRun> | null>(null);

  useEffect(() => {
    const guard = beginStaleRun();
    guardRef.current = guard;
    return () => {
      guard.dispose();
      if (guardRef.current === guard) {
        guardRef.current = null;
      }
    };
  }, [pid]);

  const load = useCallback(() => {
    if (!pid) {
      return;
    }
    const guard = guardRef.current;
    if (guard === null) {
      return;
    }
    void fetchProjectActivity(pid)
      .then((result) => {
        guard.commit(() => {
          if (result.ok) {
            setState({ error: null, items: result.items, loading: false, projectId: pid });
            return;
          }
          writeFailureState(setState, pid, result.error);
        });
      })
      .catch(() => {
        guard.commit(() => {
          writeFailureState(setState, pid, ACTIVITY_READ_ERROR);
        });
      });
  }, [pid]);

  /* 每个项目一条独立 interval（ms 函数身份随 pid 变化）：换项目时 effect 重建并
   * 立即补跑一拍；同项目 30s 轮询不闪加载态。 */
  const pollMs = useMemo(() => (pid ? () => ACTIVITY_POLL_MS : null), [pid]);
  useInterval(load, { ms: pollMs, pauseWhenUnfocused: true });

  const current = state.projectId === pid ? state : initialActivityState(pid);
  const retry = useCallback(() => {
    setState((prev) => ({
      error: null,
      items: prev.projectId === pid ? prev.items : [],
      loading: true,
      projectId: pid,
    }));
    load();
  }, [load, pid]);

  return {
    error: current.error,
    items: current.items,
    loading: current.loading,
    retry,
  };
}
