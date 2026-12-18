"use client";

import { useAgentRun } from "./use-agent-run";

/** 全局挂载的 run 轮询器：让任意页面都能发现外部 CLI/MCP 启动的 run（本身不渲染 UI）。 */
export const AiRunGlobalPoller = () => {
  useAgentRun();
  return null;
};
