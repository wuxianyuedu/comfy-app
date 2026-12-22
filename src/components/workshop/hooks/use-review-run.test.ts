// @vitest-environment happy-dom
/**
 * 「一轮 AI 评审」共同骨架的行为契约（规范 11 §11.2）：角色卡评审与剧本评审
 * 共用这一份 —— 无 projectId 不发请求、成功落结果、失败写就地错误并落失败态、
 * 守卫内结果在弹窗关掉后不再落地。
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useReviewRun } from "./use-review-run";

afterEach(cleanup);

describe("useReviewRun", () => {
  it("成功 → 只落成功结果，忙碌位回到 false", async () => {
    const onSuccess = vi.fn();
    const onFailure = vi.fn();
    const { result } = renderHook(() => useReviewRun());
    await act(async () => {
      await result.current.run({
        action: () => Promise.resolve("verdict"),
        failureText: "评审失败",
        onFailure,
        onSuccess,
        projectId: "proj_1",
      });
    });
    expect(onSuccess).toHaveBeenCalledWith("verdict");
    expect(onFailure).not.toHaveBeenCalled();
    expect(result.current.error).toBe("");
    expect(result.current.reviewing).toBe(false);
  });

  it("失败 → 落失败态 + 就地错误文案", async () => {
    const onSuccess = vi.fn();
    const onFailure = vi.fn();
    const { result } = renderHook(() => useReviewRun());
    await act(async () => {
      await result.current.run({
        action: () => Promise.reject(new Error("模型未配置")),
        failureText: "评审失败",
        onFailure,
        onSuccess,
        projectId: "proj_1",
      });
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe("模型未配置");
  });

  it("无 projectId → 根本不发起动作（不发请求）", async () => {
    const action = vi.fn();
    const { result } = renderHook(() => useReviewRun());
    await act(async () => {
      await result.current.run({
        action,
        failureText: "评审失败",
        onSuccess: vi.fn(),
        projectId: "",
      });
    });
    expect(action).not.toHaveBeenCalled();
  });

  it("runWith 用调用方那枚忙碌位：评审与改写各自一门禁用态", async () => {
    const { result } = renderHook(() => useReviewRun());
    expect(result.current.reviewing).toBe(false);
    await act(async () => {
      await result.current.runWith(
        {
          busy: false,
          run: async <T>(fn: () => Promise<T>) => fn(),
          set: vi.fn(),
        },
        {
          action: () => Promise.resolve("ok"),
          failureText: "改写失败",
          onSuccess: vi.fn(),
          projectId: "proj_1",
        },
      );
    });
    expect(result.current.reviewing).toBe(false);
  });
});
