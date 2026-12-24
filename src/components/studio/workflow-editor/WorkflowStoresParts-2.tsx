"use client";

import type { WorkflowDetail } from "../workflow/workflow-types.ts";

/* ─── RgthreeGroups store ───
 * 乐观 overrides（groupId → bypass）优先于 detail.groups[].bypass，直到一次成功的
 * PATCH + detail refetch 调和。工厂参数携带 workflowId + detail（读 groups 的
 * fallback）。 */
export type RgthreeGroupsState = {
  /** 运行时同步进来的有效 detail / workflowId —— getBypass 每次从 get() 读，确切
   *  detail 到达（而非首次 factory 的 null）后仍反射最新 groups。 */
  detail: WorkflowDetail | null;
  /** 乐观 overrides（groupId → bypass），优先于 detail.groups[].bypass。 */
  overrides: Record<string, boolean>;
  workflowId: string;
};

export type RgthreeGroupsActions = {
  getBypass: (groupId: string) => boolean;
  setBypass: (groupId: string, bypass: boolean) => void;
};

export type RgthreeGroupsStoreParams = {
  detail: WorkflowDetail | null;
  workflowId: string;
};
