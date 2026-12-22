/**
 * 工坊 MCP 媒体执行器接口（纯类型）。
 *
 * MCP 的媒体阶段（生图/生视频/成片）不在 MCP 进程里直投外部通道，而是把活
 * 交给应用内同一执行栈：会话/剧本/角色/分镜仍走纯 Node 编排，这里只定义
 * 「提交/查询/取消」的契约。传输层由入口注入（应用内路由直调服务端函数，
 * stdio 经 HTTP 调运行中的应用）。
 */

import type { SizeSpec } from "~/lib/media/size-presets";

export type RenderShotImageInput = {
  characterId?: string;
  force?: boolean;
  negative?: string;
  prompt?: string;
  referenceImages?: Array<string>;
  referenceRoles?: Array<string>;
  seed?: number;
  sessionId: string;
  shotId?: string;
  size?: SizeSpec;
  /** 走应用侧的工作流出图时使用；缺省由实现自行决定。 */
  workflowId?: string;
};

export type RenderShotImageResult = {
  imageUrl?: string;
  /** 本次实际使用的 seed（应用执行器缺省随机；原样传回可复现）。 */
  seed?: number;
  status: "failed" | "submitted" | "succeeded";
  taskId?: string;
};

export type RenderShotVideoInput = {
  force?: boolean;
  fps?: number;
  frames?: number;
  negative?: string;
  prompt?: string;
  sessionId: string;
  shotId: string;
  useFirstFrame?: boolean;
};

export type RenderShotVideoResult = {
  status: "failed" | "submitted" | "succeeded";
  taskId?: string;
  videoUrl?: string;
};

export type ComposeInput = {
  render?: boolean;
  sessionId: string;
  title?: string;
};

export type ComposeResult = {
  filmId?: string;
  outputPath?: string;
  planPath?: string;
  renderNote?: string;
  status: "failed" | "succeeded";
};

export type MediaTaskStatus = {
  error?: string;
  imageUrl?: string;
  status: "failed" | "pending" | "running" | "succeeded";
  taskId: string;
  videoUrl?: string;
};

export type WorkshopMediaExecutor = {
  cancelTask(taskId: string): Promise<{ cancelled: boolean }>;
  compose(input: ComposeInput): Promise<ComposeResult>;
  getTaskStatus(taskId: string): Promise<MediaTaskStatus>;
  getVideoStatus(input: {
    sessionId: string;
    shotId: string;
  }): Promise<MediaTaskStatus & { pending?: boolean; url?: string }>;
  renderShotImage(input: RenderShotImageInput): Promise<RenderShotImageResult>;
  renderShotVideo(input: RenderShotVideoInput): Promise<RenderShotVideoResult>;
};
