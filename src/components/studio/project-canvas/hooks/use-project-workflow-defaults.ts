"use client";

/* 项目设置里的默认工作流（图像 / 视频 / 对口型 / TTS）：读取项目默认 + 工作流库候选，
 * 保存走 project.setWorkflowDefaults。视图只消费 options/defaults/回调，IO 收在本 hook。 */
import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";
import { errorText } from "~/lib/error-message";
import { useToast } from "~/components/studio/panels/ToastProvider.tsx";
import {
  EMPTY_WORKFLOW_DEFAULTS,
  type ProjectWorkflowDefaults,
} from "~/lib/production/workflow-defaults";

export type WorkflowDefaultField = keyof ProjectWorkflowDefaults;

export type WorkflowDefaultOption = { id: string; label: string };

type WorkflowCandidate = {
  id: string;
  name: string;
  taskType: string;
  typeCategory: string;
  typeLabel: string;
};

const TTS_NAME_PATTERN = /(?:tts|text[_-]?to[_-]?speech|audio|voice|speech|配音|语音)/i;

function matchesField(field: WorkflowDefaultField, wf: WorkflowCandidate): boolean {
  if (field === "imageWorkflowId") {
    return wf.typeCategory === "image";
  }
  if (field === "videoWorkflowId" || field === "lipSyncWorkflowId") {
    return wf.typeCategory === "video";
  }
  return (
    wf.typeCategory === "audio" ||
    TTS_NAME_PATTERN.test(wf.name) ||
    TTS_NAME_PATTERN.test(wf.taskType)
  );
}

function optionsOf(
  field: WorkflowDefaultField,
  workflows: ReadonlyArray<WorkflowCandidate>,
): Array<WorkflowDefaultOption> {
  const out: Array<WorkflowDefaultOption> = [];
  for (const wf of workflows) {
    if (matchesField(field, wf)) {
      out.push({ id: wf.id, label: `${wf.name}（${wf.typeLabel || wf.taskType}）` });
    }
  }
  return out;
}

export function useProjectWorkflowDefaults(projectId: string | null) {
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [savingField, setSavingField] = useState<WorkflowDefaultField | "">("");
  const enabled = projectId !== null && projectId !== "";

  const defaultsQuery = useQuery({
    ...trpc.project.workflowDefaults.queryOptions({ projectId: projectId ?? "" }),
    enabled,
    refetchOnWindowFocus: false,
  });
  const workflowsQuery = useQuery({
    ...trpc.workflow.list.queryOptions(undefined),
    enabled,
    refetchOnWindowFocus: false,
  });
  const saveMutation = useMutation(trpc.project.setWorkflowDefaults.mutationOptions());

  const defaults = defaultsQuery.data?.defaults ?? EMPTY_WORKFLOW_DEFAULTS;
  const workflows = workflowsQuery.data?.workflows ?? [];

  const optionsByField: Record<WorkflowDefaultField, Array<WorkflowDefaultOption>> = {
    imageWorkflowId: optionsOf("imageWorkflowId", workflows),
    lipSyncWorkflowId: optionsOf("lipSyncWorkflowId", workflows),
    ttsWorkflowId: optionsOf("ttsWorkflowId", workflows),
    videoWorkflowId: optionsOf("videoWorkflowId", workflows),
  };

  const saveDefault = useCallback(
    async (field: WorkflowDefaultField, value: string) => {
      if (!enabled) {
        return;
      }
      setSavingField(field);
      try {
        await saveMutation.mutateAsync({ projectId, [field]: value });
        await queryClient.invalidateQueries(trpc.project.workflowDefaults.queryFilter());
        toast.success("已保存项目默认工作流");
      } catch (error) {
        /* catch-ignore: 失败已通过 toast.error 向用户展示，不重复抛出 */
        toast.error("保存默认工作流失败", errorText(error, "请稍后重试"));
      } finally {
        setSavingField("");
      }
    },
    [enabled, projectId, saveMutation, queryClient, toast, trpc],
  );

  const error =
    defaultsQuery.isError || workflowsQuery.isError
      ? errorText(defaultsQuery.error ?? workflowsQuery.error, "读取项目默认工作流失败")
      : null;

  return {
    defaults,
    error,
    isLoading: defaultsQuery.isLoading || workflowsQuery.isLoading,
    optionsByField,
    saveDefault,
    savingField,
  };
}
