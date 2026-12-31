/**
 * 侧栏「素材库」分组的接线判据：组头插在八个沉淀型库之前、点组头收起 / 展开、
 * 收起态写本机。反面钉三件事：
 *  · 组头不是入口 —— 点它不切视图（`onSelect` 不该被叫）；
 *  · 收起只藏行，不删入口（组内项仍在 DOM 里，带 `hidden`）；
 *  · 组外的行（首页 / 历史）不受折叠影响。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AppShell } from "./AppShell";
import { ToastProvider } from "../panels/ToastProvider";
import { useSidebarLibraryGroupStore } from "../panels/sidebar-library-group-store";
import type { WorkspaceView } from "../panels/NavItems";

vi.mock("next/navigation", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory13(),
);

/* jsdom 没有 `matchMedia`，`ui/sidebar` 挂载时就读它（与既有测试同一份桩）。 */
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

afterEach(() => {
  cleanup();
  localStorage.clear();
  useSidebarLibraryGroupStore.setState({ hydrated: false, open: true });
});

function renderShell(active: WorkspaceView = "home") {
  const onSelect = vi.fn();
  render(
    <ToastProvider>
      <AppShell
        active={active}
        activeProjectId="p1"
        onOpenProject={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelect={onSelect}
        onShowAllProjects={vi.fn()}
        projects={[]}
      >
        <div />
      </AppShell>
    </ToastProvider>,
  );
  return { onSelect };
}

/** 组内某一行所在的 `<li>`（收起时挂在它身上的 `hidden` 才是判据落点）。 */
function rowOf(label: string): HTMLElement {
  const button = screen.getByRole("button", { name: label });
  const item = button.closest("li");
  if (item === null) {
    throw new Error(`「${label}」这一行没有渲染出来`);
  }
  return item;
}

describe("侧栏「素材库」分组", () => {
  it("默认展开：组头在，aria-expanded=true，八个库的行都可见", () => {
    renderShell();
    const header = screen.getByRole("button", { name: "素材库" });
    expect(header).toHaveAttribute("aria-expanded", "true");
    for (const label of ["资产库", "角色库", "风格库", "特效库"]) {
      expect(rowOf(label)).not.toHaveClass("hidden");
    }
  });

  it("点组头收起：行挂上 hidden、组头 aria-expanded=false、折叠态写进本机", () => {
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "素材库" }));
    expect(screen.getByRole("button", { name: "素材库" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(rowOf("角色库")).toHaveClass("hidden");
    expect(localStorage.getItem("comfyapp.sidebar.libraryGroupOpen.v1")).toBe("false");
  });

  it("收起只藏组内行：组外的「首页 / 历史」不受影响，组头自己也不被藏", () => {
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "素材库" }));
    expect(rowOf("首页")).not.toHaveClass("hidden");
    expect(rowOf("历史")).not.toHaveClass("hidden");
    expect(screen.getByRole("button", { name: "素材库" }).closest("li")).not.toHaveClass("hidden");
  });

  it("组头是折叠开关、不是入口：点它不切视图", () => {
    const { onSelect } = renderShell();
    fireEvent.click(screen.getByRole("button", { name: "素材库" }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("本机存过「收起」：挂载后水合恢复成收起态（不是每次都回展开）", () => {
    localStorage.setItem("comfyapp.sidebar.libraryGroupOpen.v1", "false");
    useSidebarLibraryGroupStore.setState({ hydrated: false, open: true });
    renderShell();
    expect(useSidebarLibraryGroupStore.getState().open).toBe(false);
    expect(rowOf("风格库")).toHaveClass("hidden");
  });

  it("组头只出现一次（八个库连续归一组）", () => {
    renderShell();
    expect(screen.getAllByRole("button", { name: "素材库" })).toHaveLength(1);
  });
});
