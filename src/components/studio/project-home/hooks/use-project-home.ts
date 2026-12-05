"use client";

// ── 项目主页业务逻辑层（规范 17 §17.2 第②层）──
// 两个问题同一份 production 行 + run：① 做到哪了 —— 取 production，经 lib/production/project-home
// 派生阶段总览（判据在纯函数）；② AI 自主成片跑到哪了 —— 复用 agent-run 的 useAgentRun（不另起轮询）。
// 读服务端 production 行而非本地画布 store：工坊产出只落 production 表，拿 store 会永远显示「还没开始」。
// 取数失败静默回落空态（主页只读，不该弹错），由刷新或切回重取。

import { useCallback, useEffect, useRef, useState } from "react";

import { useInterval } from "~/components/ui/use-interval";
import { useAgentRun, type AgentRunController } from "~/components/agent-run/use-agent-run";
import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { fetchProductionResult } from "~/lib/production/production-client";
import {
  deriveProjectOverview,
  overviewHeadline,
  type ProjectOverview,
} from "~/lib/production/project-home";
import {
  DEFAULT_PRODUCTION_PROGRESS,
  normalizeProductionProgress,
} from "~/lib/production/progress";
import { toRunView, type ProductionRun } from "~/lib/production/run-types";
import { beginStaleRun } from "~/lib/stale-run";

/** run 在跑时刷新项目状态的周期（run 推进阶段后会改 production，主页要跟上）。 */
const ACTIVE_REFRESH_MS = 5000;

export type ProjectHomeController = {
  /** 读取失败原因（null = 成功；正常「没有 production 行」也算成功）。 */
  error: string | null;
  /** 顶栏那一句（「下一步：镜头生图」这类）。 */
  headline: string;
  /** 首次取数完成前为真（视图据此显示加载态而不是「还没开始」）。 */
  loading: boolean;
  /** 项目状态总览（未取到前是空项目的形状，不是 null —— 视图不必判两遍）。 */
  overview: ProjectOverview;
  /** 活跃项目 id（无项目为空串）。 */
  projectId: string;
  /** 主动重取一次（评审 / 退回某镜后刷新用，也挂在 run 跑动时）。 */
  refresh: () => Promise<void>;
  /** AI 自主成片的控制器（与工坊 / 画布同一份 run）。 */
  run: AgentRunController;
};

export function useProjectHome(): ProjectHomeController {
  const [projectId] = useState(() => getActiveId() ?? "");
  const run = useAgentRun();

  const [runView, setRunView] = useState(() => toRunView(null));
  const [progress, setProgress] = useState(DEFAULT_PRODUCTION_PROGRESS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /* 轮次令牌（ISSUE #3906）：轮询间隔内的两发在途时，先发后至者不得把旧
   * 快照盖在新快照上（样板见 use-runtime-log-source 的 seqRef）。 */
  const loadSeqRef = useRef(0);
  const load = useCallback(async (): Promise<void> => {
    if (!projectId) {
      setLoading(false);
      setError(null);
      return;
    }
    const seq = ++loadSeqRef.current;
    const result = await fetchProductionResult(projectId);
    if (seq !== loadSeqRef.current) {
      return;
    }
    setRunView(toRunView(result.data));
    setProgress(normalizeProductionProgress(result.data?.progress));
    setError(result.error);
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    if (!projectId) {
      return;
    }
    const guard = beginStaleRun();
    void (async () => {
      const result = await fetchProductionResult(projectId);
      guard.commit(() => {
        setRunView(toRunView(result.data));
        setProgress(normalizeProductionProgress(result.data?.progress));
        setError(result.error);
        setLoading(false);
      });
    })();
    return () => {
      guard.dispose();
    };
  }, [projectId]);

  /* run 跑动 / 待确认时顺带刷新项目状态：引擎每一步都会改 production，
   * 不刷的话主页的阶段条会停在「启动前」的样子。停着的时候不轮询（无人看时
   * 不打服务端，与状态栏那格的订阅口径一致）。 */
  const runActive = run.run.status === "running" || run.run.status === "awaiting_approval";
  useInterval(
    () => {
      void load();
    },
    { ms: runActive ? ACTIVE_REFRESH_MS : null, immediate: false },
  );

  const overview = deriveProjectOverview(runView, progress);

  return {
    projectId,
    overview,
    headline: overviewHeadline(overview),
    error,
    loading,
    refresh: load,
    run,
  };
}

/* 主页只读展示，`run.run` 的归一在 `useAgentRun` 里已经做过；这里重新导出
 * 一次类型，是为了让视图不必再 import 一层 run-types 只为标注 props。 */
export type { ProductionRun };
