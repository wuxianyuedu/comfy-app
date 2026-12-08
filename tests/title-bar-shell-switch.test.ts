/**
 * 标题行切换器的纯判据（ISSUE #6294）：只在桌面壳里显示、按钮永远指向另一个去处、
 * 文案说的是「按下去会去哪」、去网页那一路分三档（切换 / 开页 / 说清未运行）。
 *
 * 判的是**判断**不是像素：去处与文案反了，用户会在 ComfyUI 上看见「打开 ComfyUI 网页」
 * （点了原地不动）；动作分档错了，页没开时按下去会什么都不发生还说「已打开」。视图与
 * 动作的接线在 `TitleBarShellSwitch.test.tsx`。
 */
import { describe, expect, it } from "vitest";

import {
  COMFYUI_SHELL_TAB_ID,
  comfyShellSwitchAction,
  shouldShowTitleBarShellSwitch,
  titleBarShellSlot,
  titleBarShellSwitchLabel,
  titleBarShellSwitchTarget,
} from "~/lib/shell/title-bar-derive";

describe("标题行切换器：显示条件", () => {
  it("桌面壳里显示 —— 页还没开也显示（这一颗就是「不必占临时页签」的入口）", () => {
    expect(shouldShowTitleBarShellSwitch({ desktop: true })).toBe(true);
  });

  it("浏览器 / dev 没有这条标题行 ⇒ 不显示", () => {
    expect(shouldShowTitleBarShellSwitch({ desktop: false })).toBe(false);
  });
});

describe("标题行切换器：当前档位与文案", () => {
  it("停在 ComfyUI 页签 = comfyui 档，其余（含别的内嵌页签）都算主应用档", () => {
    expect(titleBarShellSlot(COMFYUI_SHELL_TAB_ID)).toBe("comfyui");
    expect(titleBarShellSlot("main")).toBe("main");
    expect(titleBarShellSlot("other-iframe")).toBe("main");
  });

  it("这一档按下去要去的是另一个去处（不可能按了原地不动）", () => {
    expect(titleBarShellSwitchTarget("main")).toBe("comfyui");
    expect(titleBarShellSwitchTarget("comfyui")).toBe("main");
  });

  it("按钮文案说的是那个去处（按下去会去哪），不是「现在在哪」", () => {
    expect(titleBarShellSwitchLabel("comfyui")).toBe("打开 ComfyUI 网页");
    expect(titleBarShellSwitchLabel("main")).toBe("返回主应用");
  });
});

describe("标题行切换器：主应用那一档按下去走哪一路", () => {
  it("已开 ⇒ 直接切过去，不重载（activate）", () => {
    expect(comfyShellSwitchAction({ comfyTabOpen: true, reachable: true })).toBe("activate");
    /* 页已开着时后端是否在跑不影响这一跳：切过去用的是已经加载好的 iframe。 */
    expect(comfyShellSwitchAction({ comfyTabOpen: true, reachable: false })).toBe("activate");
  });

  it("没开但后端在跑 ⇒ 开页签（open）", () => {
    expect(comfyShellSwitchAction({ comfyTabOpen: false, reachable: true })).toBe("open");
  });

  it("没开且后端不在跑 ⇒ 不做空动作，交给调用方说清「先去启动」", () => {
    expect(comfyShellSwitchAction({ comfyTabOpen: false, reachable: false })).toBe("unavailable");
  });
});
