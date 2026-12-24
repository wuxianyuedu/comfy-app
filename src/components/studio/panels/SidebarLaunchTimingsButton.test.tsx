/* 侧栏「启动耗时」常驻入口的判据（ISSUE #5420）：
 * 落点为 sidebar 时渲染一颗可点的按钮、点了开同一份面板；落点为 menu 时整个不渲染。 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { SidebarProvider } from "~/components/ui/sidebar";

import { useLaunchTimingsEntryStore } from "../logs/launch-timings-entry-store.ts";
import { SidebarLaunchTimingsButton } from "./SidebarLaunchTimingsButton";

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
  useLaunchTimingsEntryStore.getState().closePanel();
  useLaunchTimingsEntryStore.getState().setPlacement("menu");
});

function renderButton() {
  return render(
    <SidebarProvider>
      <SidebarLaunchTimingsButton />
    </SidebarProvider>,
  );
}

describe("SidebarLaunchTimingsButton", () => {
  it("落点为 menu（默认）时整个不渲染，不给侧栏留空分组", () => {
    useLaunchTimingsEntryStore.getState().setPlacement("menu");
    renderButton();
    expect(screen.queryByRole("button", { name: "启动耗时" })).toBeNull();
  });

  it("落点为 sidebar 时渲染按钮，点了开同一份面板", async () => {
    useLaunchTimingsEntryStore.getState().setPlacement("sidebar");
    const user = userEvent.setup();
    renderButton();
    await user.click(screen.getByRole("button", { name: "启动耗时" }));
    expect(useLaunchTimingsEntryStore.getState().panelOpen).toBe(true);
  });
});
