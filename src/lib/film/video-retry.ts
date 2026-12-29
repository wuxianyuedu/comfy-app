/* ── 逐镜视频失败分类与失败记录（纯函数，不碰 IO）─────────────────────────────
 *
 * 自主 run 的 render_videos 要回答两个问题：这一镜为什么失败、值不值得自动重试。
 * 失败原因落在 `filmShot.params.videoError`，不可重试标记落在
 * `filmShot.params.videoNonRetryable`；两者由生图/监看链路写入，由重试判决读取。
 *
 * 不可重试的判据只有两类：
 *   1) tRPC `PRECONDITION_FAILED` —— 缺工作流 id、缺首帧等前置条件；
 *   2) 已知的前置条件文案（工作流不存在、缺首帧、产物地址不合法）—— 上游抛的是
 *      裸 `Error`，没有错误码，只能按文案兜住。
 * 其余（模型显存不足、任务超时、被取消、网络错误）都是可重试的。
 */

import { errorCode, errorMessage } from "~/lib/error-message";
import { isPlainRecord } from "~/lib/is-record";

const NON_RETRYABLE_PATTERNS = [
  "工作流不存在",
  "缺少首帧",
  "缺少「工作流库视频工作流 id」",
  "产物地址不合法",
] as const;

export type ShotVideoFailure = {
  nonRetryable: boolean;
  reason: string;
};

/** 把一次失败归成「原因 + 是否可重试」。字符串抛值按原文当原因。 */
export function classifyShotVideoFailure(error: unknown): ShotVideoFailure {
  const reason =
    typeof error === "string" && error.trim() !== ""
      ? error.trim()
      : errorMessage(error, "视频生成失败");
  const nonRetryable =
    errorCode(error) === "PRECONDITION_FAILED" ||
    NON_RETRYABLE_PATTERNS.some((pattern) => reason.includes(pattern));
  return { nonRetryable, reason };
}

/** 从镜头 params 里读上一次视频失败记录；没有记录返回 null。 */
export function shotVideoFailureOfParams(params: unknown): ShotVideoFailure | null {
  if (!isPlainRecord(params)) {
    return null;
  }
  const reason = typeof params["videoError"] === "string" ? params["videoError"].trim() : "";
  if (reason === "") {
    return null;
  }
  return { nonRetryable: params["videoNonRetryable"] === true, reason };
}

/** 写进镜头 params 的失败记录补丁（失败时写、重新排队时清空）。 */
export function shotVideoFailurePatch(failure: ShotVideoFailure): Record<string, unknown> {
  return { videoError: failure.reason, videoNonRetryable: failure.nonRetryable };
}

/** 清掉旧失败记录的 patch（重新排队时调用）。 */
export const SHOT_VIDEO_FAILURE_CLEAR_PATCH: Record<string, unknown> = {
  videoError: "",
  videoNonRetryable: false,
};

/** 尝试次数表按「镜头业务 id」记账；没有业务 id 时退回行 id。 */
export function shotVideoAttemptKey(shot: { id: string; shotId: string | null }): string {
  return shot.shotId !== null && shot.shotId !== "" ? shot.shotId : shot.id;
}
