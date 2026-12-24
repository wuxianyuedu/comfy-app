"use client";

// ── 应用内控制台 · AI 自主成片最小表单的逻辑层（规范 17 §17.2 第②层）──
// 给不写代码的用户一条「选项目 → 写一句话创意 → 发起」的路径：不经过控制台命令解析，
// 直接调 tRPC `run.start`（薄封装在 `~/lib/production/run-client`），run 在服务端推进，
// 不受前台命令 10 分钟上限与切页回收影响。项目列表复用「本地 ∪ 服务端」并集，
// 只列服务端已有的行（本机未同步的项目没有 production 行，发起会被服务端拒绝）。

import { useCallback, useEffect, useRef, useState } from "react";

import { emitAppEvent } from "~/lib/app-events";
import type { ConsoleActionId } from "~/lib/console/console-preset-types";
import { errorText } from "~/lib/error-message";
import { getActiveId, listProjectsWithServer } from "~/lib/project-canvas/canvas-store";
import { startRun } from "~/lib/production/run-client";

/** 一句话创意的字符上限（与服务端 `run.start` 的 `goal` 校验同口径）。 */
export const AGENT_FILM_IDEA_MAX_CHARS = 500;

export type ConsoleAgentFilmProject = {
  id: string;
  name: string;
};

export type ConsoleAgentFilmController = {
  /** 生图后自动逐镜评审、不合格自动抽卡重生成。 */
  autoReview: boolean;
  /** 正在提交 `run.start`。 */
  busy: boolean;
  /** 表单当前是否可以发起（有项目、有创意、不在提交中）。 */
  canStart: boolean;
  /** 发起失败的原因；空串 = 当前没有错误。 */
  error: string;
  idea: string;
  ideaMaxChars: number;
  projectId: string;
  projects: Array<ConsoleAgentFilmProject>;
  projectsError: string;
  projectsLoading: boolean;
  reloadProjects: () => void;
  setAutoReview: (next: boolean) => void;
  setError: (next: string) => void;
  setIdea: (next: string) => void;
  setProjectId: (next: string) => void;
  /**
   * 发起自主成片。成功返回目标项目 id（视图据此跳到项目主页操纵台）；
   * 校验不过或服务端失败时返回 null，并把原因放进 `error`。
   */
  start: () => Promise<string | null>;
  /** 发起成功后打开项目主页（未注入回调时经 `workspace:open-project` 事件）。 */
  startAndOpen: () => Promise<void>;
  /** 动作型预设的统一入口：发起成片 / 打开所选项目。 */
  triggerAction: (action: ConsoleActionId) => void;
};

const PROJECTS_LOAD_ERROR = "项目列表没读到（服务端暂不可用），点「重试」再试一次。";

function toServerProjects(
  entries: Awaited<ReturnType<typeof listProjectsWithServer>>["entries"],
): Array<ConsoleAgentFilmProject> {
  const next: Array<ConsoleAgentFilmProject> = [];
  for (const entry of entries) {
    if (entry.origin !== "local") {
      next.push({ id: entry.id, name: entry.name || "未命名项目" });
    }
  }
  return next;
}

function pickProjectId(
  projects: Array<ConsoleAgentFilmProject>,
  previous: string,
  activeId: string,
): string {
  const candidates = [previous, activeId];
  for (const candidate of candidates) {
    if (candidate !== "" && projects.some((project) => project.id === candidate)) {
      return candidate;
    }
  }
  return projects[0]?.id ?? "";
}

export function useConsoleAgentFilm(
  onOpenProject?: (projectId: string) => void,
): ConsoleAgentFilmController {
  const [projects, setProjects] = useState<Array<ConsoleAgentFilmProject>>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState("");
  const [projectId, setProjectId] = useState(() => getActiveId() ?? "");
  const [idea, setIdea] = useState("");
  const [autoReview, setAutoReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const inFlightRef = useRef(false);

  const reloadProjects = useCallback(() => {
    setProjectsLoading(true);
    setProjectsError("");
    setReloadKey((key) => key + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    void listProjectsWithServer()
      .then(({ entries, ok }) => {
        if (!alive) {
          return;
        }
        const next = toServerProjects(entries);
        setProjects(next);
        setProjectsLoading(false);
        setProjectsError(ok ? "" : PROJECTS_LOAD_ERROR);
        const activeId = getActiveId() ?? "";
        setProjectId((prev) => pickProjectId(next, prev, activeId));
      })
      .catch((error_: unknown) => {
        if (!alive) {
          return;
        }
        setProjectsLoading(false);
        setProjectsError(errorText(error_, PROJECTS_LOAD_ERROR));
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const start = useCallback(async (): Promise<string | null> => {
    if (inFlightRef.current) {
      return null;
    }
    const targetProjectId = projectId;
    const goal = idea.trim();
    if (!targetProjectId) {
      setError("请先选择项目；还没有项目时先到首页新建一个。");
      return null;
    }
    if (!goal) {
      setError("请先填写一句话创意。");
      return null;
    }
    inFlightRef.current = true;
    setBusy(true);
    setError("");
    try {
      await startRun(targetProjectId, {
        autoReview,
        goal,
        source: "ui",
      });
      return targetProjectId;
    } catch (error_: unknown) {
      setError(errorText(error_, "发起自主成片失败，请稍后重试。"));
      return null;
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }, [autoReview, idea, projectId]);

  const openProject = useCallback(
    (targetProjectId: string) => {
      if (onOpenProject) {
        onOpenProject(targetProjectId);
        return;
      }
      emitAppEvent("workspace:open-project", { projectId: targetProjectId });
    },
    [onOpenProject],
  );

  const startAndOpen = useCallback(async () => {
    const targetProjectId = await start();
    if (targetProjectId !== null) {
      openProject(targetProjectId);
    }
  }, [openProject, start]);

  const triggerAction = useCallback(
    (action: ConsoleActionId) => {
      if (action === "ai-film-start") {
        void startAndOpen();
        return;
      }
      if (projectId === "") {
        setError("请先选择项目；还没有项目时先到首页新建一个。");
        return;
      }
      openProject(projectId);
    },
    [openProject, projectId, startAndOpen],
  );

  return {
    autoReview,
    busy,
    canStart: !busy && projectId !== "" && idea.trim().length > 0,
    error,
    idea,
    ideaMaxChars: AGENT_FILM_IDEA_MAX_CHARS,
    projectId,
    projects,
    projectsError,
    projectsLoading,
    reloadProjects,
    setAutoReview,
    setError,
    setIdea,
    setProjectId,
    start,
    startAndOpen,
    triggerAction,
  };
}
