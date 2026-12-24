// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getActiveId, listProjectsWithServer, mutate } = vi.hoisted(() => ({
  getActiveId: vi.fn(),
  listProjectsWithServer: vi.fn(),
  mutate: vi.fn(),
}));

vi.mock("~/lib/project-canvas/canvas-store", () => ({
  getActiveId,
  listProjectsWithServer,
}));
vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: { run: { start: { mutate } } },
}));

import { useConsoleAgentFilm } from "./use-console-agent-film";

const snap = { action: { kind: "idle" }, run: null };

beforeEach(() => {
  vi.clearAllMocks();
  getActiveId.mockReturnValue("proj_active");
  listProjectsWithServer.mockResolvedValue({
    ok: true,
    entries: [
      { id: "proj_active", name: "月球修理工", origin: "server" },
      { id: "proj_local", name: "只在本机", origin: "local" },
    ],
  });
  mutate.mockResolvedValue(snap);
});

describe("useConsoleAgentFilm", () => {
  it("只列服务端已有项目，并预选当前活跃项目", async () => {
    const { result } = renderHook(() => useConsoleAgentFilm());
    await waitFor(() => {
      expect(result.current.projectsLoading).toBe(false);
    });
    expect(result.current.projects).toEqual([{ id: "proj_active", name: "月球修理工" }]);
    expect(result.current.projectId).toBe("proj_active");
  });

  it("发起动作直接调 tRPC run.start（不是控制台命令）", async () => {
    const { result } = renderHook(() => useConsoleAgentFilm());
    await waitFor(() => {
      expect(result.current.projectsLoading).toBe(false);
    });
    act(() => {
      result.current.setIdea("一个月球修理工捡到旧飞船的短片");
      result.current.setAutoReview(true);
    });

    let startedProjectId: string | null = null;
    await act(async () => {
      startedProjectId = await result.current.start();
    });

    expect(startedProjectId).toBe("proj_active");
    expect(mutate).toHaveBeenCalledWith({
      autoReview: true,
      goal: "一个月球修理工捡到旧飞船的短片",
      projectId: "proj_active",
      source: "ui",
    });
    expect(result.current.busy).toBe(false);
  });

  it("创意为空时不发请求并把原因写进 error", async () => {
    const { result } = renderHook(() => useConsoleAgentFilm());
    await waitFor(() => {
      expect(result.current.projectsLoading).toBe(false);
    });
    let startedProjectId: string | null = "unset";
    await act(async () => {
      startedProjectId = await result.current.start();
    });
    expect(startedProjectId).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
    expect(result.current.error).toContain("一句话创意");
  });

  it("服务端拒绝时把错误原因交给界面，不假装发起成功", async () => {
    mutate.mockRejectedValue(new Error("缺少图像类工作流"));
    const { result } = renderHook(() => useConsoleAgentFilm());
    await waitFor(() => {
      expect(result.current.projectsLoading).toBe(false);
    });
    act(() => {
      result.current.setIdea("月球修理工");
    });
    let startedProjectId: string | null = "unset";
    await act(async () => {
      startedProjectId = await result.current.start();
    });
    expect(startedProjectId).toBeNull();
    expect(result.current.error).toContain("缺少图像类工作流");
    expect(result.current.busy).toBe(false);
  });
});
