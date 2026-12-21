/**
 * HTTP 工坊媒体执行器：供 stdio MCP 调用运行中的应用。
 *
 * 通过 tRPC HTTP 端点把媒体执行请求交给应用内的同一入口，避免在 MCP 进程里
 * 直投 ComfyUI/API（第二条执行栈）。
 */
import { safeFetch } from "~/lib/network/outbound-url-core";

import type {
  ComposeInput,
  ComposeResult,
  MediaTaskStatus,
  RenderShotImageInput,
  RenderShotImageResult,
  RenderShotVideoInput,
  RenderShotVideoResult,
  WorkshopMediaExecutor,
} from "~/server/mcp/media-executor";

type TrpcEnvelope<T> = { result?: { data?: { json?: T } } } | T;

function unwrap<T>(payload: unknown): T {
  const obj =
    typeof payload === "object" && payload !== null ? (payload as TrpcEnvelope<T>) : undefined;
  const result =
    obj && typeof obj === "object" && "result" in obj
      ? (obj as { result?: { data?: { json?: T } } }).result
      : undefined;
  const data =
    result && typeof result === "object" && "data" in result
      ? (result as { data?: { json?: T } }).data
      : undefined;
  if (data && typeof data === "object" && "json" in data) {
    return (data as { json: T }).json;
  }
  return payload as T;
}

async function post<T>(base: string, path: string, input: unknown): Promise<T> {
  const res = await safeFetch(`${base.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ json: input }),
    scenario: "llm-upstream",
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`应用请求失败 (${res.status}): ${text.slice(0, 300)}`);
  }
  return unwrap<T>(text ? JSON.parse(text) : null);
}

async function get<T>(base: string, path: string, input: unknown): Promise<T> {
  const encoded = encodeURIComponent(JSON.stringify({ json: input }));
  const res = await safeFetch(`${base.replace(/\/$/, "")}${path}?input=${encoded}`, {
    scenario: "llm-upstream",
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`应用请求失败 (${res.status}): ${text.slice(0, 300)}`);
  }
  return unwrap<T>(text ? JSON.parse(text) : null);
}

export function createHttpMediaExecutor(baseUrl: string): WorkshopMediaExecutor {
  return {
    async renderShotImage(input: RenderShotImageInput): Promise<RenderShotImageResult> {
      return post<RenderShotImageResult>(baseUrl, "/api/trpc/workshop.renderShotImage", input);
    },
    async renderShotVideo(input: RenderShotVideoInput): Promise<RenderShotVideoResult> {
      return post<RenderShotVideoResult>(baseUrl, "/api/trpc/workshop.renderShotVideo", input);
    },
    async compose(input: ComposeInput): Promise<ComposeResult> {
      return post<ComposeResult>(baseUrl, "/api/trpc/workshop.composeFinal", input);
    },
    async getVideoStatus(input: {
      sessionId: string;
      shotId: string;
    }): Promise<MediaTaskStatus & { pending?: boolean; url?: string }> {
      return get(baseUrl, "/api/trpc/workshop.getVideoStatus", input);
    },
    async getTaskStatus(taskId: string): Promise<MediaTaskStatus> {
      return get(baseUrl, "/api/trpc/task.get", { id: taskId });
    },
    async cancelTask(taskId: string): Promise<{ cancelled: boolean }> {
      await post(baseUrl, "/api/trpc/task.cancel", { id: taskId });
      return { cancelled: true };
    },
  };
}
