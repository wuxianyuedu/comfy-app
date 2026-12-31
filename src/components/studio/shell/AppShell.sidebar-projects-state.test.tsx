/**
 * 侧栏项目分组的降级 / 截断 / 可见操作入口判据：
 * - 服务端列表未拉到或加载中时给出可解释状态与重试；
 * - 超过上限时给出「查看全部（共 N 个）」；
 * - 每个项目行有可聚焦的「项目操作」按钮，点击打开同一份右键菜单。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AppShell } from "./AppShell";
import { ToastProvider } from "../panels/ToastProvider";

vi.mock("next/navigation", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory13(),
);

if (typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {
      void 0;
    },
    removeListener() {
      void 0;
    },
    addEventListener() {
      void 0;
    },
    removeEventListener() {
      void 0;
    },
    dispatchEvent() {
      return false;
    },
  });
}

afterEach(cleanup);

const PROJECTS = [
  { id: "proj_a", name: "城市夜景" },
  { id: "proj_b", name: "角色设定集" },
];

function renderShell(projectsInfo?: {
  loading: boolean;
  onRetry: () => void;
  serverOk: boolean;
  total: number;
}) {
  const onShowAllProjects = vi.fn();
  const onOpenProject = vi.fn();
  render(
    <ToastProvider>
      <AppShell
        active="home"
        activeProjectId="proj_a"
        onOpenProject={onOpenProject}
        onOpenSettings={vi.fn()}
        onSelect={vi.fn()}
        onShowAllProjects={onShowAllProjects}
        projects={PROJECTS}
        {...(projectsInfo === undefined ? {} : { projectsInfo })}
      >
        <div />
      </AppShell>
    </ToastProvider>,
  );
  return { onOpenProject, onShowAllProjects };
}

describe("侧栏项目分组的状态与操作入口", () => {
  it("服务端列表未拉到：显示降级说明与重试，不静默空白", () => {
    const onRetry = vi.fn();
    renderShell({ loading: false, onRetry, serverOk: false, total: 1 });

    expect(screen.getByText("服务端项目列表未拉到，仅显示本地项目")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("加载中给出加载提示", () => {
    renderShell({ loading: true, onRetry: vi.fn(), serverOk: true, total: 0 });
    expect(screen.getByText("正在加载项目…")).toBeTruthy();
  });

  it("超过上限时显示查看全部（共 N 个）并跳转所有项目", () => {
    const { onShowAllProjects } = renderShell({
      loading: false,
      onRetry: vi.fn(),
      serverOk: true,
      total: 12,
    });

    fireEvent.click(screen.getByRole("button", { name: "查看全部（共 12 个）" }));
    expect(onShowAllProjects).toHaveBeenCalledTimes(1);
  });

  it("每行有可聚焦的项目操作按钮，点击打开编辑名称 / 删除项目菜单", () => {
    renderShell();
    const trigger = screen.getByRole("button", { name: "项目操作：城市夜景" });
    fireEvent.click(trigger);
    expect(screen.getByText("编辑名称")).toBeTruthy();
    expect(screen.getByText("删除项目")).toBeTruthy();
  });

  it("项目操作按钮是可聚焦的 button，便于键盘与触屏触达", () => {
    renderShell();
    const trigger = screen.getByRole("button", { name: "项目操作：城市夜景" });
    expect(trigger.tagName).toBe("BUTTON");
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
  });
});
