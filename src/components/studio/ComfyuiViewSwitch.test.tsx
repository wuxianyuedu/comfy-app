/**
 * 顶栏标题右侧的「ComfyUI 日志界面 ↔ 网页界面」切换按钮接线（ISSUE #6294）。
 *
 * 用户的现场：在侧栏选中 ComfyUI 后，界面标题右侧要有一枚按钮，随时在「ComfyUI
 * 日志界面」（主应用里的 ComfyUI 视图）与「ComfyUI 网页界面」（内嵌 iframe 页签）
 * 之间来回切，不必为了看网页多占一个临时页签。本轮把此前放在窗口标题行、对所有
 * 视图恒显的落点修正到「顶栏标题右侧、只在 comfyui 视图」。
 *
 * 「只在 comfyui 视图出现」这一维度是 `TopBar` 的条件渲染（`active === "comfyui"`），
 * 由 `TopBar.test.tsx` 判；本文件判这颗按钮自身的行为：在不在（壳形态）、说的是
 * 按下去会去哪、按下去页签真的切了 / 真的能开出来，以及后端没运行时不是一颗按下
 * 去才报错的按钮。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";

import { ComfyuiViewSwitch } from "./ComfyuiViewSwitch";
import { ToastProvider } from "./ToastProvider";

/** 壳形态：`true` = 桌面壳（打 Tauri 注入的全局标记），`false` = 浏览器 / dev。 */
function setShellForm(on: boolean) {
  if (on) {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: { invoke: () => null, transformCallback: () => 0 },
    });
  } else {
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  }
}

/* 状态查询与「开页签」的探测都走 tRPC —— 按本仓既有约定在这两层打桩。
 * 后端快照的 `up` 会随例程翻成「在跑」，所以形状显式放宽到可变布尔。 */
type StatusSnapshot = { base: string; up: boolean };

const { statusState, openComfyAtUrlMock } = vi.hoisted(() => {
  const initial: StatusSnapshot = { base: "http://127.0.0.1:8188", up: false };
  return {
    statusState: {
      data: initial,
      refetch: vi.fn(),
    },
    openComfyAtUrlMock: vi.fn(),
  };
});

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => statusState,
}));

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    setting: { comfyStatus: { queryOptions: () => ({}) } },
  }),
}));

vi.mock("~/components/studio/comfyui/hooks/use-comfyui-control", () => ({
  openComfyAtUrl: openComfyAtUrlMock,
}));

const MAIN_ONLY = {
  tabs: [{ id: MAIN_TAB_ID, label: "主应用", url: null, closable: false }],
  activeTabId: MAIN_TAB_ID,
};

const WITH_COMFY = {
  tabs: [
    { id: MAIN_TAB_ID, label: "主应用", url: null, closable: false },
    { id: "comfyui", label: "ComfyUI", url: "http://127.0.0.1:8188", closable: true },
  ],
  activeTabId: MAIN_TAB_ID,
};

const STATUS_UP = { up: true, base: "http://127.0.0.1:8188" };

beforeEach(() => {
  setShellForm(true);
  statusState.data = { up: false, base: "http://127.0.0.1:8188" };
  statusState.refetch.mockReset();
  statusState.refetch.mockImplementation(() => Promise.resolve({ data: statusState.data }));
  openComfyAtUrlMock.mockReset();
  openComfyAtUrlMock.mockResolvedValue({ target: "embed", detail: "已在页签中打开 ComfyUI" });
});

afterEach(() => {
  cleanup();
  setShellForm(false);
  useShellTabs.setState(MAIN_ONLY);
});

function renderSwitch() {
  return render(
    <ToastProvider>
      <ComfyuiViewSwitch />
    </ToastProvider>,
  );
}

describe("ComfyUI 视图内切换器（ISSUE #6294）", () => {
  it("浏览器 / dev 形态不渲染（网页走系统浏览器新标签，没有内嵌页签可切）", () => {
    setShellForm(false);
    useShellTabs.setState(WITH_COMFY);
    renderSwitch();
    expect(screen.queryByRole("button", { name: "打开 ComfyUI 网页" })).toBeNull();
  });

  it("停在日志界面、ComfyUI 页已开着：文案是「打开 ComfyUI 网页」，按下去切过去且不重探", () => {
    useShellTabs.setState(WITH_COMFY);
    renderSwitch();
    fireEvent.click(screen.getByRole("button", { name: "打开 ComfyUI 网页" }));
    expect(useShellTabs.getState().activeTabId).toBe("comfyui");
    /* 页签一直挂着（切走不卸载）：切回不重载，也就不必再探一次内嵌策略。 */
    expect(openComfyAtUrlMock).not.toHaveBeenCalled();
    expect(statusState.refetch).not.toHaveBeenCalled();
  });

  it("停在 ComfyUI 网页上：文案翻成「返回 ComfyUI 界面」，按下去回到日志界面", () => {
    useShellTabs.setState({ ...WITH_COMFY, activeTabId: "comfyui" });
    renderSwitch();
    fireEvent.click(screen.getByRole("button", { name: "返回 ComfyUI 界面" }));
    expect(useShellTabs.getState().activeTabId).toBe(MAIN_TAB_ID);
  });

  it("页还没开、后端在跑：按下去当场把页开出来（与「打开查看」同一份页签参数）", async () => {
    useShellTabs.setState(MAIN_ONLY);
    statusState.data = STATUS_UP;
    renderSwitch();
    fireEvent.click(screen.getByRole("button", { name: "打开 ComfyUI 网页" }));
    await waitFor(() => {
      expect(openComfyAtUrlMock).toHaveBeenCalled();
    });
    expect(openComfyAtUrlMock.mock.calls[0]?.[0]).toMatchObject({
      base: "http://127.0.0.1:8188",
      url: "http://127.0.0.1:8188",
    });
    /* 按下那一下先问一次**真**状态：缓存那份可能是几分钟前的。 */
    expect(statusState.refetch).toHaveBeenCalled();
  });

  it("页还没开、后端不在跑：按钮直接禁用（不是按了才报错）", () => {
    useShellTabs.setState(MAIN_ONLY);
    statusState.data = { up: false, base: "http://127.0.0.1:8188" };
    renderSwitch();
    expect(screen.getByRole("button", { name: "打开 ComfyUI 网页" })).toBeDisabled();
  });

  it("停在 ComfyUI 网页上时与本机后端无关：后端不在跑也照样能回日志界面", () => {
    useShellTabs.setState({ ...WITH_COMFY, activeTabId: "comfyui" });
    statusState.data = { up: false, base: "" };
    renderSwitch();
    expect(screen.getByRole("button", { name: "返回 ComfyUI 界面" })).toBeEnabled();
  });
});
