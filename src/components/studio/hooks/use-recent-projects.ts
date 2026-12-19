"use client";

// ── 首页「最近项目」的逻辑层（规范 17 §17.2 第②层）
// 取数与侧栏 / 「所有项目」屏同一支：读 `listProjectsWithServer()` 的并集
// （本地 ∪ 服务端）。不能只读本地索引：画布页没打开过就没有 hydrate 对账，
// 「服务端有一行、索引里没有」的项目在首页会落成「还没有项目」空态，
// 而同屏侧栏却列着它（ISSUE #6155）。

import { useCallback, useEffect, useRef, useState } from "react";

import { subscribeAppEvent } from "~/lib/app-events";
import { errorText } from "~/lib/error-message";
import {
  getProject,
  listProjectsWithServer,
  reapAllEmptyDrafts,
  type CanvasProject,
  type ProjectListEntry,
} from "~/lib/project-canvas/canvas-store";
import { timeAgo } from "~/lib/time-format";

export type RecentProject = {
  id: string;
  /** 项目种类 —— 决定图标与视觉处理 */
  kind?: "canvas" | "generation" | "workflow" | "video";
  name: string;
  /** Secondary line: e.g. "12 节点", "4 张图", "Wan I2V" */
  subtitle?: string;
  thumbnails?: Array<string>;
  updatedAt: string;
};

/** 首页最多摆几条 —— `HomePage` 内部还要按「大卡 + 小卡栅格」再切片。 */
export const RECENT_PROJECT_LIMIT = 8;

/** 展示字段逐项比较：全部相同就复用旧数组引用（ISSUE #4600）。 */
function sameRecentProject(left: RecentProject, right: RecentProject): boolean {
  return (
    left.id === right.id &&
    left.name === right.name &&
    left.updatedAt === right.updatedAt &&
    left.subtitle === right.subtitle &&
    left.kind === right.kind
  );
}

function sameRecentProjects(prev: Array<RecentProject>, next: Array<RecentProject>): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  return prev.every((item, index) => {
    const candidate = next[index];
    return candidate !== undefined && sameRecentProject(item, candidate);
  });
}

/** 项目行 → 首页卡片（本地索引与服务端行同一套展示口径）。 */
function toRecentProject(
  project: Pick<CanvasProject, "id" | "name" | "updatedAt" | "nodes" | "edges">,
): RecentProject {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const nodeCount = project.nodes?.length ?? 0;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const edgeCount = project.edges?.length ?? 0;
  return {
    id: project.id,
    name: (project.name || "未命名项目").slice(0, 28),
    updatedAt: project.updatedAt
      ? (timeAgo(project.updatedAt, { suffix: "修改" }) ?? "刚刚修改")
      : "刚刚",
    kind: "canvas",
    subtitle: nodeCount > 0 ? `${nodeCount} 节点 · ${edgeCount} 连线` : "空画布",
    thumbnails: [],
  };
}

/**
 * 首页「最近项目」：本地索引 ∪ 服务端的并集，按 `updatedAt` 倒序取前
 * {@link RECENT_PROJECT_LIMIT} 条。首读给 `loading`（骨架），读失败给 `error`
 * （空态 + 重试），两者与「本来就没有项目」分开。
 */
export function useRecentProjects(): {
  /** 删除后的乐观摘除：事件漏发时首页不会继续挂着已删项目（ISSUE #6039）。 */
  dropProject: (id: string) => void;
  error: string | null;
  loading: boolean;
  projects: Array<RecentProject>;
  retry: () => void;
} {
  const [projects, setProjects] = useState<Array<RecentProject>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  /* 事件回调里要基于「当前列表」做增量判断，state 闭包会过期 —— 镜像一份。 */
  const projectsRef = useRef<Array<RecentProject>>([]);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  const retry = useCallback(() => {
    setLoading(true);
    setReloadKey((key) => key + 1);
  }, []);

  const dropProject = useCallback((id: string) => {
    setProjects((prev) => {
      const next = prev.filter((project) => project.id !== id);
      projectsRef.current = next;
      return next;
    });
    /* 删除事件理论上会触发重算；这里再显式重读一次，避免事件漏发时首页
     * 继续挂着已删项目（ISSUE #6039）。 */
    setReloadKey((key) => key + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    /* 挂载时做一次性清扫：移除较早代码版本留在索引里的陈旧空默认名草稿。
     * 若真清掉了东西会触发 `comfyapp:canvas-store-changed`，让下面的订阅
     * 重读并集，首页无需硬重载。 */
    reapAllEmptyDrafts();

    const applyEntries = (entries: Array<ProjectListEntry>) => {
      const next = entries.slice(0, RECENT_PROJECT_LIMIT).map(toRecentProject);
      setProjects((prev) => (sameRecentProjects(prev, next) ? prev : next));
      setError(null);
    };
    const load = (coalesce = false) => {
      void listProjectsWithServer({ coalesce })
        .then(({ entries }) => {
          if (!alive) {
            return;
          }
          applyEntries(entries);
        })
        .catch((error_: unknown) => {
          if (!alive) {
            return;
          }
          setError(errorText(error_, "项目列表读取失败"));
        })
        .finally(() => {
          if (alive) {
            setLoading(false);
          }
        });
    };
    /* 自动保存（save）就地改那一行，不再全量重拉并集（ISSUE #4600）：
     * 编辑期每 500ms 一拍，展示字段没变就连 setState 都省掉。不在当前列表
     * 里的行（可能刚进前 8）与结构性变化（增删 / 对账 / 建草稿）才重取。 */
    const applySave = (projectId: string): boolean => {
      const project = getProject(projectId);
      if (project === null) {
        return false;
      }
      const prev = projectsRef.current;
      const idx = prev.findIndex((item) => item.id === projectId);
      const before = prev[idx];
      if (idx === -1 || before === undefined) {
        return false;
      }
      const next = toRecentProject(project);
      if (sameRecentProject(before, next)) {
        return true;
      }
      const updated = [...prev];
      updated[idx] = next;
      projectsRef.current = updated;
      setProjects(updated);
      return true;
    };
    const onChanged = (payload: { projectId?: string; reason: string }): void => {
      if (
        payload.reason === "save" &&
        payload.projectId !== undefined &&
        applySave(payload.projectId)
      ) {
        return;
      }
      /* 「hydrate」= 服务端项目集合刚变（首推成功 / 对账回来）：必须拿新鲜读数
       * —— 否则复用推送落地前发起的在飞请求，新项目永远进不了首页（ISSUE #4819）。 */
      load(payload.reason !== "hydrate");
    };
    load();
    const unsubscribe = subscribeAppEvent("comfyapp:canvas-store-changed", onChanged);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [reloadKey]);

  return { dropProject, error, loading, projects, retry };
}
