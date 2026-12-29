"use client";

import type React from "react";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import type { WorkflowModesState } from "./WorkflowNode";
import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";
import type { CanvasNodePatch } from "./CanvasNode/hooks/use-node-patch";

export type ImageGenerationPanelProps = {
  d: CanvasNodeData;
  /** image / video / picture —— 决定用哪套类型表（video 用 VIDEO_WORKFLOW_TYPES） */
  kind: "image" | "video" | "picture";
  modelTagLib: Array<{ count: number; id: string; name: string }>;
  onGenerate: () => void;
  /** 顶部 ResultCard 的「替换」回调（image/video 用；picture 忽略） */
  onReplaceResult?: () => void;
  patch: (p: CanvasNodePatch) => void;
  /** 重置「已按工作流播种」标记（ref 在 `use-workflow-io` 里，本组件只拿到出口）。 */
  resetSeededFor: () => void;
  setWfModes: React.Dispatch<React.SetStateAction<WorkflowModesState | null>>;
  wfIO: WorkflowIOMap | null;
  wfIOLoading: boolean;
  wfList: Array<{
    id: string;
    modelTags?: Array<string>;
    name: string;
    sourcePath?: string | null;
    taskType?: string | null;
  }>;
  /** 工作流列表是否仍在加载。为 true 时工作流/模型选择区显示"加载中"而非空态。 */
  wfListLoading?: boolean | undefined;
};
