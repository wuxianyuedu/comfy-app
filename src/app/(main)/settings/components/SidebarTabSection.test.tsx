/**
 * `SidebarTabSection` 的视图判据（ISSUE #3623 / #3798 / #3948）。
 *
 * 这一节要判的是**这一格界面长什么样**：配置面里的每一项都给出两档选择、当前
 * 生效值落在选中态上、**没有「保存」那个按钮**（改一档即存本机）、「还原默认」
 * 只在真有本机覆盖时出现。
 *
 * 断言对齐可见行为（选中态 / 按钮显隐 / 点了之后调了哪个动作），不锁样式类。
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useLaunchTimingsEntryStore } from "~/components/studio/logs/launch-timings-entry-store";
import { projectSidebarTabConfig } from "~/lib/shell/sidebar-tab-behavior";
import type { SidebarTabMode } from "~/lib/shell/sidebar-tab-behavior";

const controller = vi.hoisted(() => ({
  section: {
    customized: false,
    draft: null as Record<string, "independent" | "shared"> | null,
    loadError: null as string | null,
    reload: vi.fn(),
    resetToDefault: vi.fn(() => Promise.resolve()),
    resetBusy: false,
    saving: false,
    setMode: vi.fn(),
    status: null as string | null,
  },
}));

vi.mock("../hooks/use-sidebar-tab-section", () => ({
  useSidebarTabSection: () => controller.section,
}));

import { SidebarTabSection } from "./SidebarTabSection";

/* 本仓不在 setup 里注册 testing-library 的自动 cleanup（`globals: false`），
   每份用例自己收尾 —— 与同目录其它用例同款。 */
afterEach(() => {
  cleanup();
  useLaunchTimingsEntryStore.getState().setPlacement("menu");
});

/** 把控制器摆成「没有本机覆盖」的样子（草稿 = 项目默认那份）。 */
function seedController(options?: { customized?: boolean }) {
  controller.section.draft = { ...projectSidebarTabConfig() };
  controller.section.customized = options?.customized ?? false;
  controller.section.loadError = null;
  controller.section.status = null;
}

/** 某一项的那一组单选（可访问名 = 「<项名>的页签行为」）。 */
function groupOf(label: string): HTMLElement {
  const group = screen
    .getAllByRole("radiogroup")
    .find((g) => g.getAttribute("aria-label") === `${label}的页签行为`);
  if (!group) {
    throw new Error(`找不到「${label}的页签行为」radiogroup`);
  }
  return group;
}

/** 组内选中的是哪一档（按选项顺序：切走保留 / 切走即关）。 */
function checkedMode(label: string): string | null {
  const checked = within(groupOf(label))
    .getAllByRole("radio")
    .find((radio) => radio.getAttribute("aria-checked") === "true");
  return checked?.textContent ?? null;
}

describe("SidebarTabSection 的配置面", () => {
  it("配置面里的每一项都给出两档选择，且当前生效值落在选中态上", () => {
    seedController();
    render(<SidebarTabSection />);
    // 二十项全局视图（首页是固定页签，不在配置面内；代码成片 P4-C 新增）+ 启动耗时入口落点一档（ISSUE #5420）
    expect(screen.getAllByRole("radiogroup")).toHaveLength(21);
    expect(checkedMode("模型适配")).toBe("切走保留");
    expect(checkedMode("模型")).toBe("切走即关");
    /* ISSUE #3798：非侧栏的两屏出现在配置面里；出厂默认两屏都是共享档。 */
    expect(checkedMode("设置")).toBe("切走即关");
    expect(checkedMode("UI 控件总览")).toBe("切走即关");
    /* ISSUE #4868：资产库转正后同走一份配置，默认切走保留。 */
    expect(checkedMode("资产库")).toBe("切走保留");
    /* ISSUE #5009：角色库与资产库同族，默认切走保留。 */
    expect(checkedMode("角色库")).toBe("切走保留");
    /* ISSUE #5069：风格库同族，默认切走保留。 */
    expect(checkedMode("风格库")).toBe("切走保留");
    /* ISSUE #5087：脸库同族，默认切走保留。 */
    expect(checkedMode("脸库")).toBe("切走保留");
    /* #5826：特效库同族，默认切走保留。 */
    expect(checkedMode("特效库")).toBe("切走保留");
  });

  it("非侧栏的「UI 控件总览」也能逐项改（ISSUE #3798）", async () => {
    const user = userEvent.setup();
    seedController();
    controller.section.setMode.mockClear();
    render(<SidebarTabSection />);

    /* 出厂默认是切走即关档：点另一档（切走保留）才是一次真改动。 */
    const independent = within(groupOf("UI 控件总览")).getAllByRole("radio")[0];
    if (!independent) {
      throw new Error("「UI 控件总览」组里没有第一个 radio");
    }
    await user.click(independent);

    expect(controller.section.setMode).toHaveBeenCalledTimes(1);
    expect(controller.section.setMode.mock.calls[0]).toEqual([
      "uiKit",
      "independent" satisfies SidebarTabMode,
    ]);
  });

  it("改一档只把那一项交出去（逐项的）", async () => {
    const user = userEvent.setup();
    seedController();
    controller.section.setMode.mockClear();
    render(<SidebarTabSection />);

    /* 出厂默认是切走即关档：点另一档（切走保留）才是一次真改动。 */
    const independent = within(groupOf("模型")).getAllByRole("radio")[0];
    if (!independent) {
      throw new Error("「模型」组里没有第一个 radio");
    }
    await user.click(independent);

    expect(controller.section.setMode).toHaveBeenCalledTimes(1);
    const call = controller.section.setMode.mock.calls[0];
    expect(call?.[0]).toBe("models");
    expect(call?.[1]).toBe("independent" satisfies SidebarTabMode);
  });

  it("配置未到货时显示同形骨架，不拿兜底档位冒充已保存（#5960）", () => {
    controller.section.draft = null;
    controller.section.loadError = null;
    render(<SidebarTabSection />);
    expect(screen.getByText("正在读取页签配置…")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "模型适配的页签行为" })).toBeNull();
    /* 启动耗时入口是本机偏好，不受配置面读取影响，仍可正常操作。 */
    expect(screen.getByRole("radiogroup", { name: "启动耗时入口落点" })).toBeInTheDocument();
  });

  it("读取失败时给出原因与重试出口（#5960）", async () => {
    const user = userEvent.setup();
    controller.section.draft = null;
    controller.section.loadError = "网络断了";
    controller.section.reload.mockClear();
    render(<SidebarTabSection />);
    expect(screen.getByText(/读取页签配置失败：网络断了/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(controller.section.reload).toHaveBeenCalledTimes(1);
  });

  it("启动耗时入口单独成卡，不混进页签清单（#5960）", () => {
    seedController();
    render(<SidebarTabSection />);
    expect(screen.getByText("只存在本机，不随页签配置还原。")).toBeInTheDocument();
    expect(screen.getByText("入口位置")).toBeInTheDocument();
  });

  it("没有「保存」那个按钮了（改一档即存本机，ISSUE #3948）", () => {
    seedController();
    render(<SidebarTabSection />);
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
  });

  it("没有本机覆盖时不出现「还原默认」（给一个点不动的按钮不如不给）", () => {
    seedController({ customized: false });
    render(<SidebarTabSection />);
    expect(screen.queryByRole("button", { name: "还原默认" })).toBeNull();
  });

  it("有本机覆盖时出现「还原默认」，点了就调还原那个动作", async () => {
    const user = userEvent.setup();
    seedController({ customized: true });
    controller.section.resetToDefault.mockClear();
    render(<SidebarTabSection />);

    await user.click(screen.getByRole("button", { name: "还原默认" }));
    expect(controller.section.resetToDefault).toHaveBeenCalledTimes(1);
  });

  /* ISSUE #5420：启动耗时入口落点是本机偏好，与页签行为同住这一节。 */
  it("启动耗时入口给出两档，默认选「收进右上角菜单」", () => {
    seedController();
    useLaunchTimingsEntryStore.getState().setPlacement("menu");
    render(<SidebarTabSection />);
    const group = screen
      .getAllByRole("radiogroup")
      .find((g) => g.getAttribute("aria-label") === "启动耗时入口落点");
    expect(group).toBeTruthy();
    if (!group) {
      throw new Error("找不到启动耗时入口落点 radiogroup");
    }
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(["收进右上角菜单", "侧边栏常驻"]);
    expect(radios[0]?.getAttribute("aria-checked")).toBe("true");
  });

  it("点「侧边栏常驻」直接把落点写进 store（改一格即存）", async () => {
    const user = userEvent.setup();
    seedController();
    useLaunchTimingsEntryStore.getState().setPlacement("menu");
    render(<SidebarTabSection />);
    const group = screen
      .getAllByRole("radiogroup")
      .find((g) => g.getAttribute("aria-label") === "启动耗时入口落点");
    if (!group) {
      throw new Error("找不到启动耗时入口落点 radiogroup");
    }
    const sidebar = within(group).getAllByRole("radio")[1];
    if (!sidebar) {
      throw new Error("第二档不在场");
    }
    await user.click(sidebar);
    expect(useLaunchTimingsEntryStore.getState().placement).toBe("sidebar");
  });

  it("上一次动作的结果念在卡片里", () => {
    seedController();
    controller.section.status = "已保存 —— 只落在这台机器上，不会跟着代码走。";
    render(<SidebarTabSection />);
    expect(screen.getByText(/已保存/)).toBeTruthy();
  });
});
