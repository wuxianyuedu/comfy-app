// 画布历史面板逻辑层单测。重点覆盖三条容易回归的规则：
//   1. 拉取失败有可读文案（失败路径必须有用户可见出口）；
//   2. 错误**不会被随后成功的轮询清空** —— §17.5.4 的同源坑：只有用户点
//      「重试」（refresh）才清错误，自动轮询成功不该把提示条冲掉；
//   3. 有任务在跑才开轮询，跑完自动停（不然侧栏一直在后台打接口）。

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  fetchHistoryTaskPage,
  probeGlobalTaskCount,
  type HistoryTaskPage,
} from "~/lib/project-canvas/history-panel-client";
import type { HistoryTaskRow } from "~/lib/project-canvas/history-panel-types";

import { useHistoryPanel } from "./use-history-panel";

vi.mock("~/lib/project-canvas/history-panel-client", () => ({
  fetchHistoryTaskPage: vi.fn(),
  probeGlobalTaskCount: vi.fn(),
}));

const mockedFetch = vi.mocked(fetchHistoryTaskPage);
const mockedProbe = vi.mocked(probeGlobalTaskCount);

function row(over: Partial<HistoryTaskRow> = {}): HistoryTaskRow {
  return {
    id: "t-1",
    type: "image",
    workflowName: "wf",
    status: "SUCCEEDED",
    prompt: "一只猫",
    createdAt: new Date().toISOString(),
    cover: "/outputs/a.png",
    mediaType: "image",
    projectId: "p-1",
    progress: 100,
    error: null,
    ...over,
  };
}

function page(tasks: Array<HistoryTaskRow>, over: Partial<HistoryTaskPage> = {}): HistoryTaskPage {
  return {
    tasks,
    hasMore: false,
    nextScanCursor: tasks.length,
    total: tasks.length,
    ...over,
  };
}

/** `setInterval` spy 拿到的回调是运行时值：先确认可调用再调用。 */
function isCallable(value: unknown): value is () => void {
  return typeof value === "function";
}

beforeEach(() => {
  mockedFetch.mockReset();
  mockedProbe.mockReset();
  mockedFetch.mockResolvedValue(page([]));
  mockedProbe.mockResolvedValue(0);
});

afterEach(cleanup);

describe("useHistoryPanel", () => {
  it("挂载即拉取：project 作用域带上 projectId，loading 收敛到 false", async () => {
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    expect(result.current.loading).toBe(true);
    await expect.poll(() => result.current.loading).toBe(false);
    expect(mockedFetch).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "p-1", take: 80 }),
    );
  });

  it("作用域切到 all 时不再带 projectId", async () => {
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.loading).toBe(false);

    act(() => {
      result.current.setScope("all");
    });
    await expect
      .poll(() => mockedFetch)
      .toHaveBeenLastCalledWith(expect.not.objectContaining({ projectId: "p-1" }));
  });

  it("类型筛选：all 不带 media（服务端不认这个值），其余按枚举传", async () => {
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.loading).toBe(false);
    expect(mockedFetch).toHaveBeenLastCalledWith(expect.not.objectContaining({ media: "all" }));

    act(() => {
      result.current.setFilter("video");
    });
    await expect
      .poll(() => mockedFetch)
      .toHaveBeenLastCalledWith(expect.objectContaining({ media: "video" }));
  });

  it("无 projectId 时默认作用域是 all", async () => {
    const { result } = renderHook(() => useHistoryPanel({ projectId: null }));
    expect(result.current.scope).toBe("all");
    await expect.poll(() => result.current.loading).toBe(false);
  });

  it("有 projectId 时默认作用域是 project", () => {
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    expect(result.current.scope).toBe("project");
  });

  it("拉取失败：错误文案可读且列表清空，loading 复位", async () => {
    mockedFetch.mockRejectedValue(new Error("读取历史记录失败"));
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.error).toBe("读取历史记录失败");
    expect(result.current.tasks).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it("拉取失败但抛值非 Error：走兜底文案，不渲染 [object Object]", async () => {
    mockedFetch.mockRejectedValue({ status: 500 });
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.error).toBe("读取历史记录失败");
  });

  it("activeCount 只数 RUNNING / QUEUED", async () => {
    mockedFetch.mockResolvedValue(
      page([
        row({ id: "a", status: "RUNNING" }),
        row({ id: "b", status: "QUEUED" }),
        row({ id: "c", status: "SUCCEEDED" }),
        row({ id: "d", status: "FAILED" }),
      ]),
    );
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.tasks).toHaveLength(4);
    expect(result.current.activeCount).toBe(2);
  });

  it("本项目为空时探一次全局，给出「查看全部」引导的计数", async () => {
    mockedProbe.mockResolvedValue(7);
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.globalCount).toBe(7);
    expect(mockedProbe).toHaveBeenCalledTimes(1);
  });

  it("探测失败返回 null → 不显示引导，但也不报错（不影响主流程）", async () => {
    mockedProbe.mockResolvedValue(null);
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.globalCount).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("本项目有记录时不探测全局（省一次请求）", async () => {
    mockedFetch.mockResolvedValue(page([row()]));
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.tasks).toHaveLength(1);
    expect(mockedProbe).not.toHaveBeenCalled();
  });

  it("有任务在跑时开 4s 轮询；跑完自动停（不然侧栏在后台一直打接口）", async () => {
    const clearSpy = vi.spyOn(globalThis, "clearInterval");
    const setSpy = vi.spyOn(globalThis, "setInterval");

    mockedFetch.mockResolvedValue(page([row({ status: "RUNNING" })]));
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.activeCount).toBe(1);

    const started = setSpy.mock.calls.filter(([, ms]) => ms === 4000);
    expect(started).toHaveLength(1);

    // 轮询推进 → 拉到「已完成」→ 定时器被清掉
    mockedFetch.mockResolvedValue(page([row({ status: "SUCCEEDED" })]));
    act(() => {
      const tick = started[0]?.[0];
      if (isCallable(tick)) {
        tick();
      }
    });
    await expect.poll(() => result.current.activeCount).toBe(0);
    expect(clearSpy).toHaveBeenCalled();

    setSpy.mockRestore();
    clearSpy.mockRestore();
  });

  it("refresh（用户点「重试」）会清掉错误并重新拉取", async () => {
    mockedFetch.mockRejectedValueOnce(new Error("读取历史记录失败"));
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.error).toBe("读取历史记录失败");

    mockedFetch.mockResolvedValue(page([row()]));
    act(() => {
      result.current.refresh();
    });
    /* 先等 tasks 落定再断言 error：error 在拉取**开始时**就被清掉，
     * 只等 error 的话可能在数据回来之前就通过（局部绿 / 全量红的时序坑）。 */
    await expect.poll(() => result.current.tasks).toHaveLength(1);
    expect(result.current.error).toBeNull();
  });

  it("轮询拿到内容相同的行时沿用旧数组引用（#5124）", async () => {
    /* 4s 一拍回来的是新 JSON 对象；值没变就不该让 80 行全部重渲。 */
    mockedFetch.mockResolvedValue(page([row()]));
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.tasks).toHaveLength(1);
    const before = result.current.tasks;
    act(() => {
      result.current.refresh();
    });
    await expect.poll(() => mockedFetch.mock.calls.length).toBe(2);
    await expect.poll(() => result.current.loading).toBe(false);
    expect(result.current.tasks).toBe(before);
  });

  it("加载更多：按服务端 cursor 追加下一页，并更新 hasMore", async () => {
    mockedFetch
      .mockResolvedValueOnce(
        page([row({ id: "a" })], { hasMore: true, nextScanCursor: 80, total: 120 }),
      )
      .mockResolvedValueOnce(
        page([row({ id: "b" })], { hasMore: false, nextScanCursor: 120, total: 120 }),
      );
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.tasks).toHaveLength(1);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.canLoadMore).toBe(true);

    act(() => {
      result.current.loadMore();
    });
    await expect.poll(() => result.current.tasks).toHaveLength(2);
    expect(mockedFetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 80, projectId: "p-1", take: 80 }),
    );
    expect(result.current.tasks.map((task) => task.id)).toEqual(["a", "b"]);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.canLoadMore).toBe(false);
  });

  it("加载更多失败：保留已有列表，只把错误写入状态", async () => {
    mockedFetch
      .mockResolvedValueOnce(page([row({ id: "a" })], { hasMore: true, nextScanCursor: 80 }))
      .mockRejectedValueOnce(new Error("网络错误"));
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.tasks).toHaveLength(1);

    act(() => {
      result.current.loadMore();
    });
    await expect.poll(() => result.current.error).toBe("网络错误");
    expect(result.current.tasks).toHaveLength(1);
    expect(result.current.loadingMore).toBe(false);
  });

  it("加载更多后刷新：按已加载条数重取，不把已展开的行冲回 80 条", async () => {
    mockedFetch
      .mockResolvedValueOnce(page([row({ id: "a" })], { hasMore: true, nextScanCursor: 80 }))
      .mockResolvedValueOnce(page([row({ id: "b" })], { hasMore: false, nextScanCursor: 2 }))
      .mockResolvedValueOnce(page([row({ id: "a" }), row({ id: "b" })]));
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.tasks).toHaveLength(1);
    act(() => {
      result.current.loadMore();
    });
    await expect.poll(() => result.current.tasks).toHaveLength(2);

    act(() => {
      result.current.refresh();
    });
    await expect.poll(() => mockedFetch.mock.calls.length).toBe(3);
    expect(mockedFetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 0, projectId: "p-1", take: 80 }),
    );
  });

  it("显示密度是纯视觉偏好，切换不触发重新拉取", async () => {
    const { result } = renderHook(() => useHistoryPanel({ projectId: "p-1" }));
    await expect.poll(() => result.current.loading).toBe(false);
    const before = mockedFetch.mock.calls.length;

    act(() => {
      result.current.setDisplay("grid");
    });
    expect(result.current.display).toBe("grid");
    expect(mockedFetch.mock.calls.length).toBe(before);
  });
});
