/* ── 逐镜视频重试判决（纯函数）───────────────────────────────────────────────
 *
 * 输入是一条影片里各镜头的现状与本次 run 的尝试次数表，输出三选一：
 *   · null         —— 没有失败镜头；
 *   · kind:"retry" —— 只补失败镜头：给出该等待多久、次数表怎么推进、摘要怎么念；
 *   · kind:"fail"  —— 不自动重试：前置条件错误或已用满 3 次，写明是第几镜与原因。
 *
 * 次数表按镜头业务 id 记账，值含首次提交（首次 = 1）。值为 0 或缺省表示用户显式
 * 重新启动了 run：此时忽略旧的前置条件失败标记，给一次全新的预算（修好配置后能续跑）。
 */

import { shotVideoAttemptKey, shotVideoFailureOfParams } from "~/lib/film/video-retry";
import { backoffDelayMs, FILM_SHOT_VIDEO_RETRY } from "~/lib/retry-policy";

export type VideoRetryShot = {
  id: string;
  /** 镜头在影片里的序号（从 0 起，展示时 +1）。 */
  order: number;
  params: unknown;
  shotId: string | null;
  status: string;
};

export type VideoRetryDecision =
  | { error: string; kind: "fail" }
  | {
      delayMs: number;
      kind: "retry";
      nextAttempts: Record<string, number>;
      summary: string;
    };

function failText(label: string, reason: string, tail: string, timeout = false): string {
  return `${label} ${timeout ? "视频生成超时" : "视频生成失败"}：${reason}（${tail}）；已保留影片与已成功镜头，修复后可重新启动 run 续跑`;
}

function retryDelayMs(previous: number): number {
  if (previous <= 0) {
    return 0;
  }
  return backoffDelayMs({
    attempt: previous - 1,
    baseMs: FILM_SHOT_VIDEO_RETRY.baseMs,
    maxMs: FILM_SHOT_VIDEO_RETRY.maxMs,
    shape: FILM_SHOT_VIDEO_RETRY.shape,
  });
}

export function decideVideoRetry(
  shots: ReadonlyArray<VideoRetryShot>,
  attempts: Record<string, number>,
): VideoRetryDecision | null {
  const failedShots = shots.filter((shot) => shot.status === "FAILED" || shot.status === "TIMEOUT");
  if (failedShots.length === 0) {
    return null;
  }

  const maxAttempts = FILM_SHOT_VIDEO_RETRY.maxAttempts;
  const hasTimeout = failedShots.some((shot) => shot.status === "TIMEOUT");
  const retryScope = hasTimeout ? "失败或超时镜头" : "失败镜头";
  const nextAttempts: Record<string, number> = { ...attempts };
  const details: Array<string> = [];
  let delayMs = 0;
  let nextAttemptMax = 1;

  for (const shot of failedShots) {
    const key = shotVideoAttemptKey(shot);
    const previous = attempts[key] ?? 0;
    const failure = shotVideoFailureOfParams(shot.params);
    const timeout = shot.status === "TIMEOUT";
    const reason = failure === null ? (timeout ? "视频任务超时" : "原因未记录") : failure.reason;
    const label = `镜头 ${shot.order + 1}`;

    if (previous > 0 && failure?.nonRetryable === true) {
      return {
        error: failText(label, reason, "前置条件错误，不会自动重试", timeout),
        kind: "fail",
      };
    }
    if (previous >= maxAttempts) {
      return {
        error: failText(
          label,
          reason,
          `连续 ${maxAttempts} 次生成${timeout ? "超时或失败" : "失败"}，已达自动重试上限，不会自动重试`,
          timeout,
        ),
        kind: "fail",
      };
    }

    const next = previous + 1;
    nextAttempts[key] = next;
    nextAttemptMax = Math.max(nextAttemptMax, next);
    delayMs = Math.max(delayMs, retryDelayMs(previous));
    details.push(`${label}：${reason}`);
  }

  const suffix =
    delayMs > 0
      ? `已自动重试并只重跑${retryScope}（第 ${nextAttemptMax}/${maxAttempts} 次尝试，退避 ${delayMs}ms）`
      : `已重新提交并只重跑${retryScope}（第 ${nextAttemptMax}/${maxAttempts} 次尝试）`;
  return {
    delayMs,
    kind: "retry",
    nextAttempts,
    summary: `${hasTimeout ? "逐镜视频部分超时" : "逐镜视频部分失败"}（${details.join("；")}）；${suffix}`,
  };
}
