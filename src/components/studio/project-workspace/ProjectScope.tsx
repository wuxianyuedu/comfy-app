"use client";

/* ── 项目页签作用域 ──────────────────────────────────────────────────────
 * 项目页签常驻挂载时，同一时刻可能有多份项目视图同时活着（活跃的可见，其余隐藏）。
 * 项目归属必须来自页签自身绑定的 projectId，不能读全局活跃项目 —— 否则隐藏页签
 * 的轮询 / 保存 / 跳转都会串到当前可见的那个项目。ProjectWorkspace 在根上包一层
 * 本 Provider，深层子组件（画布节点、工坊评审、运行控制条、设置抽屉等）经
 * `useScopedProjectId()` 取到所属项目；不在作用域内的调用方仍可回落到全局活跃项目。 */

import { createContext, useContext, type ReactNode } from "react";

const ProjectScopeContext = createContext<string | undefined>(undefined);

export const ProjectScopeProvider = ({
  children,
  projectId,
}: {
  children: ReactNode;
  projectId: string;
}) => {
  return <ProjectScopeContext.Provider value={projectId}>{children}</ProjectScopeContext.Provider>;
};

/** 当前渲染树所属的项目 id；不在项目页签作用域内返回 undefined。 */
export function useScopedProjectId(): string | undefined {
  return useContext(ProjectScopeContext);
}
