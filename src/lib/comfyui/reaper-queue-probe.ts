/**
 * RUNNING 对账在 /history 暂无条目时的 /queue 交叉核对。
 *
 * ComfyUI 对未知 prompt 不回 404，而是返回空 `{}`；此时要去 `/queue` 判断它到底
 * 还在处理还是已经丢失。探测结果必须区分「明确不在队列」与「无法确认」：
 * 网络异常、超时、非 200 与响应解析失败都只能落 unknown，留待下一轮重试。
 */
import { logger } from "~/lib/core/logger";
import { safeFetch } from "~/lib/network/outbound-url-core";
import { queueEntries } from "./reaper-core";

export type QueuePresence = "absent" | "queued" | "unknown";

export type MissingHistoryVerdict = {
  reason: string;
  verdict: "failed" | "unknown";
};

/** 这个 prompt 此刻在 ComfyUI 队列里的三态存在性。 */
export async function promptStillQueued(base: string, promptId: string): Promise<QueuePresence> {
  try {
    const q = await safeFetch(`${base}/queue`, {
      signal: AbortSignal.timeout(3000),
      scenario: "llm-upstream",
    });
    if (!q.ok) {
      logger.warn(
        `[comfyui] reaper(running): /queue 返回 ${q.status}，无法确认 prompt ${promptId} 是否仍在队列 — 下次重试`,
      );
      return "unknown";
    }
    const data: unknown = await q.json();
    const all = [...queueEntries(data, "queue_running"), ...queueEntries(data, "queue_pending")];
    return all.some((row) => row["prompt_id"] === promptId) ? "queued" : "absent";
  } catch (error) {
    logger.warn(
      `[comfyui] reaper(running): /queue 探测失败（${
        error instanceof Error ? error.message : "network"
      }），无法确认 prompt ${promptId} 是否仍在队列 — 下次重试`,
    );
    return "unknown";
  }
}

/**
 * 200 + 没有条目：ComfyUI 对未知 prompt **不会**回 404（它返回 `{}`）。
 *
 * 可能是 (a) prompt 还在处理（稍后会出现），也可能是 (b) ComfyUI 从没见过它（孤儿）。
 * 只有 `/queue` 明确回 absent 才判 FAILED；仍在排队或探测失败都落 unknown。
 */
export async function verdictWhenMissing(
  base: string,
  promptId: string,
): Promise<MissingHistoryVerdict> {
  const presence = await promptStillQueued(base, promptId);
  if (presence === "absent") {
    return {
      reason: `dev server 重启后无人在监控，ComfyUI /history 与 /queue 均无此 prompt (${promptId}) — 请重新执行`,
      verdict: "failed",
    };
  }
  if (presence === "queued") {
    return {
      reason: `ComfyUI /history 无条目但 /queue 仍在排队 — 下次重试`,
      verdict: "unknown",
    };
  }
  return {
    reason: `ComfyUI /history 无条目且 /queue 探测失败（无法确认是否仍在队列）— 下次重试`,
    verdict: "unknown",
  };
}
