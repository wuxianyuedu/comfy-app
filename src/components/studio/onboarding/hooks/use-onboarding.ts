"use client";

// ── 首次使用引导：读取「能不能开始创作」所需的配置状态（#5862）────────────
// 只做取数与派生：ComfyUI 配置 / 运行态、模型数量、工作流数量。
// 引导视图消费本 hook，不自己发请求（硬规则 10 / 规范 17）。

import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";

/** 完成 / 跳过引导的本地标记；没有这个键 = 还没看过引导。 */
export const ONBOARDING_STORAGE_KEY = "comfyapp:onboarding:v1";

export type OnboardingStatus = {
  comfyConfigured: boolean;
  comfyRunning: boolean;
  modelCount: number;
  workflowCount: number;
};

export function useOnboarding() {
  const trpc = useTRPC();
  const comfyStatusQ = useQuery(trpc.setting.comfyStatus.queryOptions());
  const comfyInstanceQ = useQuery(trpc.setting.comfyInstance.queryOptions());
  const llmQ = useQuery(trpc.llm.configGet.queryOptions());
  const workflowsQ = useQuery(trpc.workflow.list.queryOptions());

  const status = useMemo<OnboardingStatus>(() => {
    const config = llmQ.data?.config;
    const extra = config?.extraModels;
    const extraCount = Array.isArray(extra) ? extra.filter(Boolean).length : 0;
    const model = typeof config?.model === "string" && config.model.trim() !== "" ? 1 : 0;
    return {
      comfyConfigured: comfyInstanceQ.data?.pathConfigured === true,
      comfyRunning: comfyStatusQ.data?.up === true,
      modelCount: extraCount + model,
      workflowCount: workflowsQ.data?.workflows.length ?? 0,
    };
  }, [comfyInstanceQ.data, comfyStatusQ.data, llmQ.data, workflowsQ.data]);

  const refresh = useCallback(async () => {
    await Promise.all([
      comfyStatusQ.refetch(),
      comfyInstanceQ.refetch(),
      llmQ.refetch(),
      workflowsQ.refetch(),
    ]);
  }, [comfyInstanceQ, comfyStatusQ, llmQ, workflowsQ]);

  return {
    loading:
      comfyInstanceQ.isPending || llmQ.isPending || workflowsQ.isPending || comfyStatusQ.isPending,
    refresh,
    status,
  };
}
