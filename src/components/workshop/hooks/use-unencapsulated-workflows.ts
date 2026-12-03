"use client";

// ── 「未封装工作流」提示的取数（#5713）────────────────────────────────────
// 未完成工坊封装的工作流不从候选树出现；本 hook 只回答「当前用途下有多少条
// 因此不可测、它们是谁」，供左栏给「去工作流库封装」的直达入口。
// 与候选目录共用同一份 workflows 查询键（`MODEL_TEST_WORKFLOWS_QUERY_KEY`），
// 不新开取数协议；切回本页签时主动重取一次 —— 用户在库里补完封装再回来，
// 候选树无需刷新页面即可恢复。

import { useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useViewTabActive } from "~/components/ui/view-tab-active";
import { fetchWorkshopWorkflows } from "~/lib/workshop/generation-client";

import {
  MODEL_TEST_WORKFLOWS_QUERY_KEY,
  unencapsulatedWorkflowsForKind,
  type ModelTestKind,
  type UnencapsulatedWorkflow,
} from "../model-test-config";

export function useUnencapsulatedWorkflows(kind: ModelTestKind): Array<UnencapsulatedWorkflow> {
  const workflowsQ = useQuery({
    queryKey: MODEL_TEST_WORKFLOWS_QUERY_KEY,
    queryFn: fetchWorkshopWorkflows,
  });
  const queryClient = useQueryClient();
  const isTabActive = useViewTabActive();
  /* 只认「从隐藏切回可见」的那一次：首次挂载的取数由 useQuery 自己发，
   * 不在这一步重复请求。 */
  const wasActiveRef = useRef(isTabActive);
  useEffect(() => {
    if (!isTabActive) {
      wasActiveRef.current = false;
      return;
    }
    if (!wasActiveRef.current) {
      wasActiveRef.current = true;
      return;
    }
    void queryClient.refetchQueries({
      exact: true,
      queryKey: MODEL_TEST_WORKFLOWS_QUERY_KEY,
    });
  }, [isTabActive, queryClient]);

  return useMemo(
    () => unencapsulatedWorkflowsForKind(kind, workflowsQ.data ?? []),
    [kind, workflowsQ.data],
  );
}
