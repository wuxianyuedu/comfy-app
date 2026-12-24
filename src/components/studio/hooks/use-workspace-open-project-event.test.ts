// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { emitAppEvent } from "~/lib/app-events";

import { useWorkspaceOpenProjectEvent } from "./use-workspace-open-project-event";

describe("useWorkspaceOpenProjectEvent", () => {
  it("收到 workspace:open-project 事件时把项目 id 交给打开回调", () => {
    const onOpenProject = vi.fn();
    const { unmount } = renderHook(() => {
      useWorkspaceOpenProjectEvent(onOpenProject);
    });

    act(() => {
      emitAppEvent("workspace:open-project", { projectId: "proj_1" });
    });

    expect(onOpenProject).toHaveBeenCalledWith("proj_1");
    unmount();
  });

  it("卸载后不再接事件（退订由 useEffect 清理负责）", () => {
    const onOpenProject = vi.fn();
    const { unmount } = renderHook(() => {
      useWorkspaceOpenProjectEvent(onOpenProject);
    });
    unmount();

    act(() => {
      emitAppEvent("workspace:open-project", { projectId: "proj_2" });
    });

    expect(onOpenProject).not.toHaveBeenCalled();
  });
});
