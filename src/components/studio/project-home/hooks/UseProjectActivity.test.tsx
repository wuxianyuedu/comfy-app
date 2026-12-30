/** 活动流轮询（）：挂载即取、30s 再取、无项目不装表；区分加载 / 失败 / 重试。 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetchProjectActivity: vi.fn() }));
vi.mock("~/lib/production/activity-client", () => ({
  fetchProjectActivity: mocks.fetchProjectActivity,
}));

import { useProjectActivity } from "./use-project-activity";

beforeEach(() => {
  vi.useFakeTimers();
  mocks.fetchProjectActivity.mockReset();
  mocks.fetchProjectActivity.mockResolvedValue({ error: null, items: [], ok: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useProjectActivity", () => {
  it("挂载即取一次，30s 后自动再取", async () => {
    const { unmount } = renderHook(() => useProjectActivity("proj_1"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.fetchProjectActivity).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mocks.fetchProjectActivity).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("无项目时不装表、不发请求", async () => {
    const { unmount } = renderHook(() => useProjectActivity(undefined));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.fetchProjectActivity).not.toHaveBeenCalled();
    unmount();
  });

  it("读取失败暴露 error 与 retry，重试成功后恢复", async () => {
    mocks.fetchProjectActivity.mockResolvedValueOnce({
      error: "活动流读取失败（HTTP 500）。",
      items: [],
      ok: false,
    });
    const { result, unmount } = renderHook(() => useProjectActivity("proj_1"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.error).toContain("HTTP 500");
    expect(result.current.loading).toBe(false);

    mocks.fetchProjectActivity.mockResolvedValueOnce({
      error: null,
      items: [{ createdAt: "2026-11-27T10:00:00.000Z", event: "saved", id: "a1" }],
      ok: true,
    });
    act(() => {
      result.current.retry();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.error).toBeNull();
    expect(result.current.items).toHaveLength(1);
    unmount();
  });

  it("切换项目时立即清空旧项目条目并进入加载态", async () => {
    let resolveSecond: ((value: unknown) => void) | null = null;
    mocks.fetchProjectActivity.mockResolvedValueOnce({
      error: null,
      items: [{ createdAt: "2026-11-27T10:00:00.000Z", event: "saved", id: "a1" }],
      ok: true,
    });
    const { result, rerender, unmount } = renderHook(({ id }) => useProjectActivity(id), {
      initialProps: { id: "proj_1" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.items).toHaveLength(1);

    mocks.fetchProjectActivity.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSecond = resolve;
      }),
    );
    rerender({ id: "proj_2" });
    expect(result.current.items).toEqual([]);
    expect(result.current.loading).toBe(true);

    await act(async () => {
      resolveSecond?.({ error: null, items: [], ok: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.loading).toBe(false);
    unmount();
  });
});
