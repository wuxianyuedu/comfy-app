import { describe, expect, it } from "vitest";

import {
  classifyShotVideoFailure,
  SHOT_VIDEO_FAILURE_CLEAR_PATCH,
  shotVideoAttemptKey,
  shotVideoFailureOfParams,
  shotVideoFailurePatch,
} from "./video-retry";

describe("classifyShotVideoFailure", () => {
  it("PRECONDITION_FAILED 判为不可重试，并保留原因", () => {
    const failure = classifyShotVideoFailure({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少「工作流库视频工作流 id」，无法本地生成",
    });
    expect(failure.nonRetryable).toBe(true);
    expect(failure.reason).toContain("缺少「工作流库视频工作流 id」");
  });

  it("裸 Error 的前置条件文案也判为不可重试（工作流不存在 / 缺首帧）", () => {
    expect(classifyShotVideoFailure(new Error("工作流不存在：wf-9"))).toEqual({
      nonRetryable: true,
      reason: "工作流不存在：wf-9",
    });
    expect(classifyShotVideoFailure("缺少首帧，且没有配置图类工作流").nonRetryable).toBe(true);
  });

  it("显存不足 / 超时 / 取消等运行期失败可重试", () => {
    expect(classifyShotVideoFailure(new Error("显存不足，无法完成生成"))).toEqual({
      nonRetryable: false,
      reason: "显存不足，无法完成生成",
    });
    expect(classifyShotVideoFailure("视频任务被取消")).toEqual({
      nonRetryable: false,
      reason: "视频任务被取消",
    });
  });

  it("取不到原因时回落默认文案", () => {
    expect(classifyShotVideoFailure(null)).toEqual({
      nonRetryable: false,
      reason: "视频生成失败",
    });
  });
});

describe("shotVideoFailureOfParams / patch", () => {
  it("从 params 读出失败原因与不可重试标记；空记录返回 null", () => {
    expect(shotVideoFailureOfParams({ videoError: "显存不足", videoNonRetryable: false })).toEqual({
      nonRetryable: false,
      reason: "显存不足",
    });
    expect(
      shotVideoFailureOfParams({ videoError: "工作流不存在", videoNonRetryable: true }),
    ).toEqual({ nonRetryable: true, reason: "工作流不存在" });
    expect(shotVideoFailureOfParams({ videoError: "" })).toBeNull();
    expect(shotVideoFailureOfParams(null)).toBeNull();
  });

  it("patch 写入记录；清除 patch 把原因清空并复位标记", () => {
    expect(shotVideoFailurePatch({ nonRetryable: true, reason: "缺首帧" })).toEqual({
      videoError: "缺首帧",
      videoNonRetryable: true,
    });
    expect(SHOT_VIDEO_FAILURE_CLEAR_PATCH).toEqual({
      videoError: "",
      videoNonRetryable: false,
    });
  });

  it("尝试次数键优先用镜头业务 id，缺省退回行 id", () => {
    expect(shotVideoAttemptKey({ id: "row-1", shotId: "s-a" })).toBe("s-a");
    expect(shotVideoAttemptKey({ id: "row-1", shotId: null })).toBe("row-1");
    expect(shotVideoAttemptKey({ id: "row-1", shotId: "" })).toBe("row-1");
  });
});
