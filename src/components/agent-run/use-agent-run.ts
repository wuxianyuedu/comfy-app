"use client";

// 统一项目 AI 自主执行 run 的共享控制 hook（Phase 6 · P6-3）。
// 放中性的 `components/agent-run/`，画布与工坊两处共用同一控制条。
// IO 全走 `~/lib/production/run-client`（视图/hook 不直接碰 vanillaApi，§17）；
// 初始取数用 beginStaleRun 作废守卫（卸载即不落地，规范 16 §16.2.4.34）；
// 错误不外抛，以 `error` 字符串回给调用处就地展示。
import { useCallback, useEffect, useRef, useState } from "react";

import { useBusyAction } from "~/components/ui/use-busy-action";
import { useInterval } from "~/components/ui/use-interval";
import { useScopedProjectId } from "~/components/studio/project-workspace/ProjectScope";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import { getActiveId } from "~/lib/project-canvas/canvas-store";
import {
  approveRun,
  cancelRun,
  fetchRunStatus,
  listRunSkills,
  pauseRun,
  type RunSkillOption,
  type RunSnapshot,
  resumeRun,
  startRun,
} from "~/lib/production/run-client";
import { setRunActivitySnapshot } from "~/lib/production/run-activity-store";
import {
  normalizeProductionRun,
  type ApprovalMode,
  type ProductionRun,
  type RunAction,
} from "~/lib/production/run-types";
import { beginStaleRun } from "~/lib/stale-run";

const RUN_POLL_MS = 2500;
const IDLE_POLL_MS = 5000;

export type AgentRunController = {
  action: RunAction;
  approvalMode: ApprovalMode;
  approve: (appendBudget?: number) => Promise<void>;
  /** 生图后自动逐镜评审、不合格自动抽卡重生成（有界重试）。 */
  autoReview: boolean;
  budgetCap: string;
  busy: boolean;
  cancel: () => Promise<void>;
  error: string;
  goal: string;
  pause: () => Promise<void>;
  projectId: string;
  resume: () => Promise<void>;
  run: ProductionRun;
  setApprovalMode: (value: ApprovalMode) => void;
  setAutoReview: (value: boolean) => void;
  setBudgetCap: (value: string) => void;
  setGoal: (value: string) => void;
  setSkillSlug: (value: string) => void;
  /** 可选 Skill 阶段策略（读 skill.list；失败空列表，不阻断启动）。 */
  skills: Array<RunSkillOption>;
  skillSlug: string;
  start: () => Promise<void>;
};

export function useAgentRun(projectIdOverride?: string): AgentRunController {
  const scopedProjectId = useScopedProjectId();
  const fixedProjectId = projectIdOverride ?? scopedProjectId;
  const [globalProjectId, setGlobalProjectId] = useState<string>(() => getActiveId() ?? "");
  const projectId = fixedProjectId ?? globalProjectId;
  const [run, setRun] = useState<ProductionRun>(() => normalizeProductionRun(null));
  const [action, setAction] = useState<RunAction>({ kind: "idle" });
  const busyAction = useBusyAction();
  const [error, setError] = useState("");
  const [goal, setGoal] = useState("");
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>("stage");
  const [autoReview, setAutoReview] = useState(false);
  const [budgetCap, setBudgetCap] = useState("");
  const [skills, setSkills] = useState<Array<RunSkillOption>>([]);
  const [skillSlug, setSkillSlug] = useState("");

  useEffect(() => {
    const guard = beginStaleRun();
    void listRunSkills().then((list) => {
      guard.commit(() => {
        setSkills(list);
      });
    });
    return () => {
      guard.dispose();
    };
  }, []);

  const apply = useCallback((snap: RunSnapshot, pid: string) => {
    setRun(snap.run);
    setAction(snap.action);
    /* 全局活动快照只反映当前活跃项目：隐藏项目页签的轮询回来时不覆盖它。 */
    if (getActiveId() === pid) {
      setRunActivitySnapshot({ projectId: pid, run: snap.run, action: snap.action });
    }
  }, []);

  // 挂载拉一次；轮询在 useInterval 里独立驱动。
  useEffect(() => {
    if (!projectId) {
      return;
    }
    const guard = beginStaleRun();
    void (async () => {
      try {
        const snap = await fetchRunStatus(projectId);
        guard.commit(() => {
          apply(snap, projectId);
        });
      } catch {
        /* catch-ignore: 拉取失败静默：轮询会再补 */
      }
    })();
    return () => {
      guard.dispose();
    };
  }, [projectId, apply]);

  const active =
    run.status === "running" || run.status === "awaiting_approval" || run.liveActivity !== null;
  /* 轮次令牌：请求耗时超过轮询间隔时两发在途，先发后至者
   * 不得把旧快照盖在新快照上（样板见 use-runtime-log-source 的 seqRef）。 */
  const pollSeqRef = useRef(0);
  /* 卸载判活：轮询的在途请求回来时组件可能已卸载，
   * 不再把快照写进已消失的界面状态（初始取数那条路有 beginStaleRun 守）。 */
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  useInterval(
    () => {
      const currentProjectId = fixedProjectId ?? getActiveId() ?? "";
      if (currentProjectId !== projectId) {
        if (fixedProjectId === undefined) {
          setGlobalProjectId(currentProjectId);
        }
        if (!currentProjectId) {
          setRun(normalizeProductionRun(null));
          setAction({ kind: "idle" });
          if (getActiveId() === null) {
            setRunActivitySnapshot({
              projectId: "",
              run: normalizeProductionRun(null),
              action: { kind: "idle" },
            });
          }
          return;
        }
      }
      if (!currentProjectId) {
        return;
      }
      const seq = ++pollSeqRef.current;
      void fetchRunStatus(currentProjectId)
        .then((snap) => {
          if (aliveRef.current && seq === pollSeqRef.current) {
            apply(snap, currentProjectId);
          }
        })
        .catch(() => undefined);
    },
    { ms: projectId ? (active ? RUN_POLL_MS : IDLE_POLL_MS) : IDLE_POLL_MS, immediate: false },
  );

  const report: ActionReport = useCallback((kind, detail) => {
    if (kind === "err") {
      setError(detail);
    }
  }, []);

  const act = useCallback(
    async (op: (id: string) => Promise<RunSnapshot>) => {
      if (!projectId) {
        setError("未选中项目");
        return;
      }
      setError("");
      await busyAction.run(() =>
        runAsyncAction(
          async () => {
            apply(await op(projectId), projectId);
          },
          { report, failureText: "操作失败", readResultEnvelope: false },
        ),
      );
    },
    [projectId, apply, report, busyAction],
  );

  const parsedBudget = Number(budgetCap);
  const budgetCapInput =
    budgetCap.trim() !== "" && Number.isFinite(parsedBudget) && parsedBudget > 0
      ? parsedBudget
      : undefined;
  return {
    projectId,
    run,
    action,
    busy: busyAction.busy,
    error,
    goal,
    setGoal,
    budgetCap,
    setBudgetCap,
    approvalMode,
    setApprovalMode,
    autoReview,
    setAutoReview,
    skills,
    skillSlug,
    setSkillSlug,
    start: () =>
      act((id) =>
        startRun(id, {
          goal,
          approvalMode,
          autoReview,
          source: "ui",
          ...(skillSlug === "" ? {} : { skillSlug }),
          ...(budgetCapInput === undefined ? {} : { budgetCap: budgetCapInput }),
        }),
      ),
    pause: () => act(pauseRun),
    resume: () => act(resumeRun),
    approve: (appendBudget) => act((id) => approveRun(id, appendBudget)),
    cancel: () => act(cancelRun),
  };
}
