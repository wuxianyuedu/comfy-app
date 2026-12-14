// @vitest-environment jsdom
// 首页「最近项目」取数的装配判据（ISSUE #6155）。
// 首页此前只读本地索引（`listProjects()`），而侧栏 / 「所有项目」屏读并集
// （`listProjectsWithServer()`）；画布页没打开过就没有 hydrate 对账，服务端独有的
// 项目在首页落成「还没有项目」，同一屏侧栏却列着它。这里判那条分叉。
// 反向验证过：把并集换回「只读本地索引」，第一条必红。
// ISSUE #4600：自动保存（save 事件）就地改那一行，不再每拍全量重拉并集。
import { cleanup, renderHook, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { emitAppEvent } from "~/lib/app-events";
import { RECENT_PROJECT_LIMIT, useRecentProjects } from "./use-recent-projects";

const { getProject, listProjectsWithServer, reapAllEmptyDrafts } = vi.hoisted(() => ({
  getProject: vi.fn(),
  listProjectsWithServer: vi.fn(),
  reapAllEmptyDrafts: vi.fn(),
}));
vi.mock("~/lib/project-canvas/canvas-store", () => ({
  getProject,
  listProjectsWithServer,
  reapAllEmptyDrafts,
}));
/* 相对时间文案不在这条判据的断言面里：固定成一句，避免测试随时钟漂移。 */
vi.mock("~/lib/time-format", () => ({ timeAgo: () => "刚刚修改" }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function entry(
  id: string,
  name: string,
  over: Partial<{
    edges: Array<unknown>;
    nodes: Array<unknown>;
    origin: string;
    updatedAt: number;
  }> = {},
) {
  return {
    id,
    name,
    nodes: [],
    edges: [],
    origin: "both",
    updatedAt: 1000,
    ...over,
  };
}

function entriesOf(count: number) {
  return Array.from({ length: count }, (_, i) => entry(`proj_${i}`, `项目 ${i}`));
}

describe("useRecentProjects", () => {
  it("服务端独有的项目也列出来（ISSUE #6155 的复现判据）", async () => {
    listProjectsWithServer.mockResolvedValue({
      ok: true,
      entries: [
        entry("proj_server", "只在服务端的项目", { origin: "server" }),
        entry("proj_local", "本地那一份", { origin: "local" }),
      ],
    });

    const { result } = renderHook(() => useRecentProjects());

    await expect
      .poll(() => result.current.projects.map((p) => p.id))
      .toEqual(["proj_server", "proj_local"]);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("首读失败给可读错误（与「本来就没有项目」分开），重试重新取数", async () => {
    listProjectsWithServer.mockRejectedValueOnce(new Error("索引读取失败"));
    listProjectsWithServer.mockResolvedValue({ ok: true, entries: [entry("proj_1", "项目 1")] });

    const { result } = renderHook(() => useRecentProjects());

    await expect.poll(() => result.current.error).not.toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.projects).toEqual([]);

    act(() => {
      result.current.retry();
    });

    await expect.poll(() => result.current.projects.map((p) => p.id)).toEqual(["proj_1"]);
    expect(result.current.error).toBeNull();
  });

  it("列表长度收在 RECENT_PROJECT_LIMIT 以内", async () => {
    listProjectsWithServer.mockResolvedValue({ ok: true, entries: entriesOf(20) });

    const { result } = renderHook(() => useRecentProjects());

    await expect.poll(() => result.current.projects).toHaveLength(RECENT_PROJECT_LIMIT);
  });

  it("save 事件：列表内那一行就地更新，不重拉并集（ISSUE #4600）", async () => {
    listProjectsWithServer.mockResolvedValue({ ok: true, entries: entriesOf(2) });
    getProject.mockReturnValue({
      id: "proj_1",
      name: "新名字",
      updatedAt: 2000,
      nodes: [{}],
      edges: [],
    });

    const { result } = renderHook(() => useRecentProjects());
    await expect.poll(() => result.current.projects).toHaveLength(2);
    expect(listProjectsWithServer).toHaveBeenCalledTimes(1);

    act(() => {
      emitAppEvent("comfyapp:canvas-store-changed", { reason: "save", projectId: "proj_1" });
    });

    expect(listProjectsWithServer, "自动保存不触发并集重拉").toHaveBeenCalledTimes(1);
    await expect
      .poll(() => result.current.projects.find((p) => p.id === "proj_1")?.name)
      .toBe("新名字");
    expect(result.current.projects.find((p) => p.id === "proj_1")?.subtitle).toBe(
      "1 节点 · 0 连线",
    );
  });

  it("save 事件：不在当前列表里的行重取并集（可能刚进前 8）", async () => {
    listProjectsWithServer.mockResolvedValue({ ok: true, entries: entriesOf(2) });
    getProject.mockReturnValue(null);

    renderHook(() => useRecentProjects());
    await expect.poll(() => listProjectsWithServer).toHaveBeenCalledTimes(1);

    act(() => {
      emitAppEvent("comfyapp:canvas-store-changed", { reason: "save", projectId: "proj_new" });
    });

    await expect.poll(() => listProjectsWithServer).toHaveBeenCalledTimes(2);
    expect(listProjectsWithServer).toHaveBeenLastCalledWith({ coalesce: true });
  });

  it("结构性变化整表重取；hydrate 不进合并窗（ISSUE #4819）", async () => {
    listProjectsWithServer.mockResolvedValue({ ok: true, entries: entriesOf(2) });

    renderHook(() => useRecentProjects());
    await expect.poll(() => listProjectsWithServer).toHaveBeenCalledTimes(1);

    act(() => {
      emitAppEvent("comfyapp:canvas-store-changed", { reason: "delete", projectId: "proj_1" });
    });
    await expect.poll(() => listProjectsWithServer).toHaveBeenCalledTimes(2);
    expect(listProjectsWithServer).toHaveBeenLastCalledWith({ coalesce: true });

    act(() => {
      emitAppEvent("comfyapp:canvas-store-changed", { reason: "hydrate", projectId: "proj_1" });
    });
    await expect.poll(() => listProjectsWithServer).toHaveBeenCalledTimes(3);
    expect(listProjectsWithServer).toHaveBeenLastCalledWith({ coalesce: false });
  });

  it("dropProject 乐观摘除并重读（事件漏发时也不留已删行）", async () => {
    listProjectsWithServer.mockResolvedValue({ ok: true, entries: entriesOf(2) });

    const { result } = renderHook(() => useRecentProjects());
    await expect.poll(() => result.current.projects).toHaveLength(2);

    act(() => {
      result.current.dropProject("proj_0");
    });

    expect(result.current.projects.map((p) => p.id)).toEqual(["proj_1"]);
    await expect.poll(() => listProjectsWithServer).toHaveBeenCalledTimes(2);
  });
});
