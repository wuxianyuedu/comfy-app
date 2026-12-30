"use client";

// ── 侧栏「项目」分组的逻辑层（规范 17 §17.2 第②层）
// 取数与 use-works-gallery 同一支：读 `listProjectsWithServer()` 的并集（本地 ∪ 服务端）。
// 不能只读本地索引：index 是 hydrate 对账后的副本，画布页没开过就没有对账。
// 只列服务端已有的项目（origin ≠ local），与「所有项目」屏同一口径；
// 服务端列表拉取失败时改为展示本地项目并返回 serverOk=false 供视图给出降级说明与重试。

import { useCallback, useEffect, useRef, useState } from "react";

import { subscribeAppEvent } from "~/lib/app-events";
import { getProject, listProjectsWithServer } from "~/lib/project-canvas/canvas-store";

/** 侧栏里列出的一条项目（与 `AppShell` 的 `SidebarProject` 同形）。 */
export type SidebarProjectEntry = {
  id: string;
  name: string;
};

/** 侧栏「项目」分组最多列几条 —— 列表长了该去「所有项目」那一屏看。 */
export const SIDEBAR_PROJECT_LIMIT = 8;

export type SidebarProjectsState = {
  loading: boolean;
  projects: Array<SidebarProjectEntry>;
  retry: () => void;
  /** 服务端列表这一轮拉到了没有；false 时 projects 是本地兜底行。 */
  serverOk: boolean;
  /** 可展示项目总数（截断前），用于「查看全部（共 N 个）」提示。 */
  total: number;
};

export function useSidebarProjectsState(): SidebarProjectsState {
  const [projects, setProjects] = useState<Array<SidebarProjectEntry>>([]);
  const [serverOk, setServerOk] = useState(true);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  /* 事件回调里要基于「当前列表」做增量判断，state 闭包会过期 —— 镜像一份。 */
  const projectsRef = useRef<Array<SidebarProjectEntry>>([]);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  const retry = useCallback(() => {
    setLoading(true);
    setReloadKey((key) => key + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    /* `coalesce` 只给事件触发的那一跳（ISSUE #4678）：结构性事件与作品库共用
     * 同一短 TTL 在飞请求，不再两路各发一次 `project.list`；挂载首拉不带它，
     * 永远拿新鲜读数。 */
    const compute = (coalesce = false) => {
      void listProjectsWithServer({ coalesce })
        .then(({ entries, ok }) => {
          /* 卸载后落定就别再 setState（`listProjectsWithServer` 是 async，
           * 快速切视图时这一帧可能已经不在）。 */
          if (!alive) {
            return;
          }
          /* 服务端可用时只列服务端已有的行（与「所有项目」屏同一口径）：
           * 本地刚建、还没推上去的项目不进侧栏，等首推成功的事件带回来。
           * 服务端拉取失败时展示本地项目兜底，避免侧栏静默空白。 */
          const visible = ok ? entries.filter((project) => project.origin !== "local") : entries;
          const next = visible.slice(0, SIDEBAR_PROJECT_LIMIT).map((project) => ({
            id: project.id,
            name: project.name,
          }));
          projectsRef.current = next;
          setProjects(next);
          setServerOk(ok);
          setTotal(visible.length);
          setLoading(false);
        })
        .catch(() => {
          /* catch-ignore: listProjectsWithServer 内部已兜底，这里只防意外拒绝 */
          if (alive) {
            setServerOk(false);
            setLoading(false);
          }
        });
    };
    /* 自动保存（save）就地改那一行，不再全量重拉并集（ISSUE #4600）：保存
     * 不改变「服务端有哪些行」，侧栏只消费 id/name——名字没变连 setState
     * 都省掉（复用旧引用，避免每 500ms 一拍的无谓重渲染）。不在当前列表里
     * 的行（可能刚挤进前 8）与结构性变化（增删 / 对账 / 建草稿）才重取。 */
    const applySave = (projectId: string): boolean => {
      const project = getProject(projectId);
      if (project === null) {
        /* 本地索引里没有这一行（server-only / 刚被删）：交给全量重取。 */
        return false;
      }
      const prev = projectsRef.current;
      const idx = prev.findIndex((entry) => entry.id === projectId);
      const current = prev[idx];
      if (idx === -1 || current === undefined) {
        /* 不在侧栏窗口里：updatedAt 刚被顶上去，可能挤进前 8，重取一次。 */
        return false;
      }
      if (current.name === project.name) {
        return true;
      }
      const next = [...prev];
      next[idx] = { id: project.id, name: project.name };
      projectsRef.current = next;
      setProjects(next);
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
      /* 「hydrate」= 服务端项目集合刚变（首推成功 / 对账回来）：必须拿**新鲜**读数
       * —— 走合并窗会复用推送落地前发起的在飞请求，新建的项目就永远进不了
       * 侧栏（ISSUE #4819）。其余结构性事件保持合并（ISSUE #4678 的省请求口径）。 */
      compute(payload.reason !== "hydrate");
    };
    compute();
    /* 与画布页 / 「所有项目」屏同一支刷新口径：编辑（upsert / rename / delete）
     * 会广播这一条 —— 结构性变化重取，自动保存就地改行。 */
    const unsubscribe = subscribeAppEvent("comfyapp:canvas-store-changed", onChanged);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [reloadKey]);

  return { loading, projects, retry, serverOk, total };
}

/** 项目数组同时携带加载 / 降级 / 截断信息（数组接口保持向后兼容）。 */
export type SidebarProjectsList = Array<SidebarProjectEntry> & SidebarProjectsState;

/** 侧栏 / 工作区使用的项目列表：数组元素供现有消费方，状态字段供侧栏分组。 */
export function useSidebarProjects(): SidebarProjectsList {
  const state = useSidebarProjectsState();
  return Object.assign([...state.projects], state);
}
